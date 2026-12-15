/**
 * Government e-invoicing submissions (000301), every few minutes.
 *
 * For every school with e-invoicing on:
 *
 * 1. **Queue.** Submitted invoices dated from the day the school turned it on that are not queued
 *    yet become `pending` documents. The invoice webhook queues them (and credit notes) as they are
 *    issued (apps/api einvoicing/service.ts, queueEInvoiceDocument); this catches any it missed.
 * 2. **Send what is due.** For each document due (new, or a retry whose time has come): read the
 *    invoice from ERPNext, build the provider's document from it and the school's tax settings,
 *    check it, and submit it. A document's identity (number, our UUID, its invoice counter) is
 *    fixed at its first attempt and resent unchanged, so a retry after a lost answer is recognised
 *    by the authority (ALREADY_SUBMITTED, with the original QR) instead of registering it twice.
 *
 * Outcomes: `accepted` (the authority's UUID and the QR stored); `validated` (dry run: built and
 * checked, not sent); `failed` with the reason when the document or settings must be fixed first
 * (a rejection, a document that does not add up), which waits for the officer's retry; and for no
 * usable answer (a timeout, the service down) a resend with backoff, until MAX_ATTEMPTS.
 */

import {
  einvoiceFromErpNext,
  einvoiceNumberOf,
  einvoicePhone,
  einvoicingProvider,
  type EInvoiceCredentials,
  type EInvoiceIssuer,
  type EInvoicingProviderId,
  type ErpNextEInvoiceSource,
  type SubmitOptions,
} from "@studafy/billing";
import { openRecordValue, type RecordKeyring } from "@studafy/records";

import { withSystemTenantTx } from "../../db/tenant-tx";

import { resolveSchoolCredentials } from "./credential-resolver";
import { ErpNextClient } from "./erpnext-client";

import type { Sql, TransactionSql } from "postgres";

/** Automatic attempts before a document with no answer waits for the officer. */
export const EINVOICE_MAX_ATTEMPTS = 8;
const BASE_DELAY_MS = 5 * 60_000;
const MAX_DELAY_MS = 6 * 60 * 60_000;
/** Documents sent per school per run. */
const BATCH = 50;

/** 5 minutes after the first attempt, doubling, at most 6 hours. */
export function einvoiceRetryDelayMs(attempts: number): number {
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
}

export interface EInvoiceLogger {
  info(fields: Record<string, unknown>, msg: string): void;
  warn(fields: Record<string, unknown>, msg: string): void;
  error(fields: Record<string, unknown>, msg: string): void;
}

export interface EInvoiceRunOptions {
  erpnext: { baseUrl: string | undefined; apiKey: string | undefined };
  keyring: RecordKeyring;
  /** The HTTP client the provider uses; tests inject a mock. */
  submit?: SubmitOptions;
  now?: Date;
  schoolIds?: readonly string[];
}

export interface EInvoiceRunResult {
  schools: number;
  queued: number;
  accepted: number;
  validated: number;
  retrying: number;
  failed: number;
}

interface SettingsRow {
  is_enabled: boolean;
  provider: EInvoicingProviderId;
  environment: "dry_run" | "production";
  taxpayer_tin: string;
  income_source_sequence: string;
  registration_name: string;
  payment_method: "cash" | "receivable";
  exempt_category_code: "Z" | "O";
  client_id_ciphertext: Uint8Array | null;
  client_id_mask: string | null;
  secret_key_ciphertext: Uint8Array | null;
  secret_key_mask: string | null;
  credentials_key_id: string | null;
  enabled_from: string;
}

interface DocumentRow {
  id: string;
  erpnext_docname: string;
  document_kind: "invoice" | "credit_note";
  original_docname: string | null;
  student_id: string | null;
  status: string;
  invoice_number: string;
  document_uuid: string;
  icv: string | null;
  attempts: number;
}

async function loadSettings(tx: TransactionSql, schoolId: string): Promise<SettingsRow | null> {
  const [row] = await tx<SettingsRow[]>`
    SELECT is_enabled, provider, environment, taxpayer_tin, income_source_sequence,
           registration_name, payment_method, exempt_category_code, client_id_ciphertext,
           client_id_mask, secret_key_ciphertext, secret_key_mask, credentials_key_id,
           enabled_from::text AS enabled_from
    FROM app.school_einvoicing_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  return row?.is_enabled ? row : null;
}

/** The sealed API credentials, opened. Never logged: callers pass them straight to the provider. */
export function openEInvoiceCredentials(
  keyring: RecordKeyring,
  schoolId: string,
  settings: Pick<
    SettingsRow,
    | "client_id_ciphertext"
    | "client_id_mask"
    | "secret_key_ciphertext"
    | "secret_key_mask"
    | "credentials_key_id"
  >,
): EInvoiceCredentials | null {
  if (
    !settings.client_id_ciphertext ||
    !settings.secret_key_ciphertext ||
    !settings.credentials_key_id
  ) {
    return null;
  }
  const open = (fieldId: string, ciphertext: Uint8Array, mask: string | null) =>
    String(
      openRecordValue(
        keyring,
        { schoolId, subjectKind: "school_credential", subjectId: schoolId, fieldId },
        { ciphertext, keyId: settings.credentials_key_id!, mask: mask ?? "" },
      ).unwrap(),
    );
  return {
    clientId: open("einvoicing.client_id", settings.client_id_ciphertext, settings.client_id_mask),
    secretKey: open(
      "einvoicing.secret_key",
      settings.secret_key_ciphertext,
      settings.secret_key_mask,
    ),
  };
}

/** Queue the school's submitted invoices since it turned e-invoicing on that are not queued yet. */
async function queueMissing(
  tx: TransactionSql,
  schoolId: string,
  settings: SettingsRow,
  now: Date,
): Promise<number> {
  const rows = await tx`
    INSERT INTO app.einvoice_documents (
      school_id, provider, erpnext_docname, document_kind, student_id, invoice_number, next_attempt_at
    )
    SELECT ic.school_id, ${settings.provider}, ic.erpnext_docname, 'invoice', ic.student_id,
           replace(ic.erpnext_docname, '/', '_'), ${now}
    FROM app.invoice_cache AS ic
    WHERE ic.school_id = ${schoolId}::uuid
      AND ic.erpnext_status = 'submitted'
      AND ic.issued_date >= ${settings.enabled_from}::date
    ON CONFLICT (school_id, erpnext_docname) DO NOTHING
    RETURNING id
  `;
  return rows.length;
}

/** The guardian's phone for the buyer block: the family's primary parent first. */
async function guardianPhone(
  tx: TransactionSql,
  schoolId: string,
  studentId: string | null,
): Promise<string | null> {
  if (!studentId) return null;
  const rows = await tx<{ phone: string | null }[]>`
    SELECT u.phone
    FROM app.parent_child_links AS l
    JOIN app.users AS u ON u.id = l.parent_user_id AND u.school_id = l.school_id
    LEFT JOIN app.families AS f ON f.id = l.family_id AND f.school_id = l.school_id
    WHERE l.school_id = ${schoolId}::uuid AND l.student_id = ${studentId}::uuid AND u.phone IS NOT NULL
    ORDER BY (f.primary_parent_user_id = l.parent_user_id) DESC NULLS LAST, l.created_at
  `;
  for (const row of rows) {
    const phone = einvoicePhone(row.phone);
    if (phone) return phone;
  }
  return null;
}

async function taxTreatment(tx: TransactionSql, schoolId: string, exemptCode: "Z" | "O") {
  const [row] = await tx<{ is_enabled: boolean; exempt: string[] }[]>`
    SELECT s.is_enabled,
           coalesce((SELECT array_agg(e.fee_category) FROM app.school_tax_exempt_categories AS e
                     WHERE e.school_id = s.school_id), '{}') AS exempt
    FROM app.school_tax_settings AS s
    WHERE s.school_id = ${schoolId}::uuid
  `;
  return {
    taxEnabled: row?.is_enabled ?? false,
    exemptFeeCategories: row?.exempt ?? [],
    exemptCategoryCode: exemptCode,
  };
}

type Settled =
  | {
      status: "accepted";
      qr: string;
      governmentUuid: string | null;
      governmentNumber: string | null;
      xml: string;
      raw: unknown;
    }
  | { status: "validated"; xml: string }
  | { status: "failed"; error: string; xml?: string; raw?: unknown }
  | { status: "retry"; error: string; sent: boolean; xml?: string; raw?: unknown };

/** Build, check and (in production) send one document. Writes nothing; the caller records it. */
async function attempt(
  tx: TransactionSql,
  schoolId: string,
  settings: SettingsRow,
  document: DocumentRow,
  icv: number,
  client: ErpNextClient,
  options: EInvoiceRunOptions,
): Promise<Settled> {
  let invoice: ErpNextEInvoiceSource & { docstatus?: number };
  try {
    invoice = (
      await client.get<{ data: ErpNextEInvoiceSource & { docstatus?: number } }>(
        `/api/resource/Sales%20Invoice/${encodeURIComponent(document.erpnext_docname)}`,
      )
    ).data.data;
  } catch (error) {
    return {
      status: "retry",
      sent: false,
      error: `ERPNext could not be read: ${(error as Error).message}`,
    };
  }
  if (invoice.docstatus !== 1) {
    return {
      status: "failed",
      error: "The invoice is not submitted in ERPNext (draft or cancelled)",
    };
  }

  let original = null;
  if (document.document_kind === "credit_note") {
    const [row] = await tx<{ invoice_number: string; document_uuid: string; status: string }[]>`
      SELECT invoice_number, document_uuid, status FROM app.einvoice_documents
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${document.original_docname}
    `;
    if (!row) {
      return {
        status: "failed",
        error: "The original invoice was not e-invoiced, so its credit note cannot be",
      };
    }
    if (row.status !== "accepted" && row.status !== "validated") {
      return {
        status: "retry",
        sent: false,
        error: "Waiting for the original invoice to be accepted first",
      };
    }
    const source = (
      await client.get<{ data: ErpNextEInvoiceSource }>(
        `/api/resource/Sales%20Invoice/${encodeURIComponent(document.original_docname!)}`,
      )
    ).data.data;
    const rounded = Number(source.rounded_total ?? 0);
    const total = rounded > 0 ? rounded : Number(source.grand_total ?? 0);
    const [currency] = await tx<{ minor_unit: number }[]>`
      SELECT minor_unit FROM app.currencies WHERE code = ${(source.currency ?? "JOD").toUpperCase()}
    `;
    original = {
      number: row.invoice_number,
      uuid: row.document_uuid,
      totalMinor: BigInt(Math.round(Math.abs(total) * 10 ** (currency?.minor_unit ?? 3))),
      items: source.items ?? [],
    };
  }

  const [currency] = await tx<{ minor_unit: number }[]>`
    SELECT minor_unit FROM app.currencies WHERE code = ${(invoice.currency ?? "JOD").toUpperCase()}
  `;
  if (!currency) return { status: "failed", error: `Unknown currency ${invoice.currency ?? ""}` };

  // A waived late fee's credit note carries the officer's reason.
  const [waiver] = await tx<{ waive_reason: string | null }[]>`
    SELECT waive_reason FROM app.late_fee_charges
    WHERE school_id = ${schoolId}::uuid AND waiver_credit_note = ${document.erpnext_docname}
  `;

  const tax = await taxTreatment(tx, schoolId, settings.exempt_category_code);
  const built = einvoiceFromErpNext({
    invoice,
    number: document.invoice_number,
    uuid: document.document_uuid,
    icv,
    minorUnit: currency.minor_unit,
    tax,
    buyer: {
      name: invoice.customer_name?.trim() || null,
      idScheme: "NIN",
      id: null,
      phone: await guardianPhone(tx, schoolId, document.student_id),
      postalZone: null,
      countrySubentity: null,
    },
    original,
    reason: waiver?.waive_reason ?? null,
  });
  if (!built.document) return { status: "failed", error: built.problems.join("; ") };

  const issuer: EInvoiceIssuer = {
    tin: settings.taxpayer_tin,
    incomeSourceSequence: settings.income_source_sequence,
    registrationName: settings.registration_name,
    track: tax.taxEnabled ? "general_sales" : "income",
    paymentMethod: settings.payment_method,
  };
  const provider = einvoicingProvider(settings.provider);
  const xml = provider.build(built.document, issuer);
  const problems = provider.validate(xml);
  if (problems.length > 0) return { status: "failed", error: problems.join("; "), xml };
  if (settings.environment !== "production") return { status: "validated", xml };

  const credentials = openEInvoiceCredentials(options.keyring, schoolId, settings);
  if (!credentials)
    return { status: "failed", error: "The e-invoicing API credentials are not set", xml };
  const outcome = await provider.submit(xml, credentials, options.submit);
  if (outcome.outcome === "accepted") {
    return {
      status: "accepted",
      qr: outcome.qr!,
      governmentUuid: outcome.governmentUuid,
      governmentNumber: outcome.governmentNumber,
      xml,
      raw: outcome.raw,
    };
  }
  if (outcome.outcome === "rejected") {
    return {
      status: "failed",
      error: outcome.errors.join("; ") || "Rejected",
      xml,
      raw: outcome.raw,
    };
  }
  return { status: "retry", sent: true, error: outcome.errors.join("; "), xml, raw: outcome.raw };
}

/** Process one due document in its own transaction (row-locked). */
async function processDocument(
  sql: Sql,
  schoolId: string,
  documentId: string,
  client: ErpNextClient,
  options: EInvoiceRunOptions,
  now: Date,
): Promise<"accepted" | "validated" | "retrying" | "failed" | "skipped"> {
  // The invoice counter is taken once, at the first attempt, and committed before anything is
  // sent: every resend carries the same number, UUID and counter.
  await withSystemTenantTx(sql, { schoolId }, async (tx) => {
    const [pending] = await tx<{ id: string }[]>`
      SELECT id FROM app.einvoice_documents
      WHERE school_id = ${schoolId}::uuid AND id = ${documentId}::uuid AND icv IS NULL
      FOR UPDATE SKIP LOCKED
    `;
    if (!pending) return;
    await tx`
      WITH counter AS (
        UPDATE app.school_einvoicing_settings SET last_icv = last_icv + 1
        WHERE school_id = ${schoolId}::uuid
        RETURNING last_icv
      )
      UPDATE app.einvoice_documents
      SET icv = (SELECT last_icv FROM counter), updated_at = CURRENT_TIMESTAMP
      WHERE id = ${documentId}::uuid
    `;
  });

  return withSystemTenantTx(sql, { schoolId }, async (tx) => {
    const settings = await loadSettings(tx, schoolId);
    if (!settings) return "skipped";
    const [document] = await tx<DocumentRow[]>`
      SELECT id, erpnext_docname, document_kind, original_docname, student_id, status,
             invoice_number, document_uuid, icv::text AS icv, attempts
      FROM app.einvoice_documents
      WHERE school_id = ${schoolId}::uuid AND id = ${documentId}::uuid
        AND status IN ('pending', 'submitted', 'failed') AND next_attempt_at <= ${now}
        AND icv IS NOT NULL
      FOR UPDATE SKIP LOCKED
    `;
    if (!document) return "skipped";
    const icv = Number(document.icv);

    const result = await attempt(tx, schoolId, settings, document, icv, client, options);
    const attempts = document.attempts + 1;
    const xml = "xml" in result ? (result.xml ?? null) : null;
    const raw = "raw" in result && result.raw !== undefined ? tx.json(result.raw as never) : null;

    if (result.status === "accepted") {
      await tx`
        UPDATE app.einvoice_documents SET
          status = 'accepted', icv = ${icv}, attempts = ${attempts}, last_attempt_at = ${now},
          next_attempt_at = NULL, last_error = NULL, government_uuid = ${result.governmentUuid},
          government_number = ${result.governmentNumber}, qr_payload = ${result.qr},
          submitted_xml = ${xml}, response = ${raw}, accepted_at = ${now}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${document.id}::uuid
      `;
      return "accepted";
    }
    if (result.status === "validated") {
      await tx`
        UPDATE app.einvoice_documents SET
          status = 'validated', icv = ${icv}, attempts = ${attempts}, last_attempt_at = ${now},
          next_attempt_at = NULL, last_error = NULL, submitted_xml = ${xml}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${document.id}::uuid
      `;
      return "validated";
    }
    if (result.status === "retry" && attempts < EINVOICE_MAX_ATTEMPTS) {
      const next = new Date(now.getTime() + einvoiceRetryDelayMs(attempts));
      // Sent with no answer: 'submitted', resent as it is. Never sent: back to where it was.
      const status = result.sent
        ? "submitted"
        : document.status === "failed"
          ? "failed"
          : document.status;
      await tx`
        UPDATE app.einvoice_documents SET
          status = ${status}, icv = ${icv}, attempts = ${attempts}, last_attempt_at = ${now},
          next_attempt_at = ${next}, last_error = ${result.error},
          submitted_xml = coalesce(${xml}, submitted_xml), response = coalesce(${raw}, response),
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ${document.id}::uuid
      `;
      return "retrying";
    }
    const error =
      result.status === "retry"
        ? `No answer after ${attempts} attempts: ${result.error}`
        : result.error;
    await tx`
      UPDATE app.einvoice_documents SET
        status = 'failed', icv = ${icv}, attempts = ${attempts}, last_attempt_at = ${now},
        next_attempt_at = NULL, last_error = ${error.slice(0, 4000)},
        submitted_xml = coalesce(${xml}, submitted_xml), response = coalesce(${raw}, response),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${document.id}::uuid
    `;
    return "failed";
  });
}

export async function runEInvoiceSubmissions(
  sql: Sql,
  log: EInvoiceLogger,
  options: EInvoiceRunOptions,
): Promise<EInvoiceRunResult> {
  const now = options.now ?? new Date();
  const result: EInvoiceRunResult = {
    schools: 0,
    queued: 0,
    accepted: 0,
    validated: 0,
    retrying: 0,
    failed: 0,
  };
  const schools = await sql<{ id: string }[]>`SELECT id::text AS id FROM app.schools ORDER BY id`;
  for (const { id: schoolId } of schools) {
    if (options.schoolIds && !options.schoolIds.includes(schoolId)) continue;
    try {
      const prepared = await withSystemTenantTx(sql, { schoolId }, async (tx) => {
        const settings = await loadSettings(tx, schoolId);
        if (!settings) return null;
        // Due as of this run's clock, so what is queued now is sent in this same run.
        const queued = await queueMissing(tx, schoolId, settings, now);
        const due = await tx<{ id: string }[]>`
          SELECT id FROM app.einvoice_documents
          WHERE school_id = ${schoolId}::uuid
            AND status IN ('pending', 'submitted', 'failed')
            AND next_attempt_at IS NOT NULL AND next_attempt_at <= ${now}
          ORDER BY next_attempt_at, created_at
          LIMIT ${BATCH}
        `;
        if (due.length === 0) return { queued, due, client: null };
        const credentials = await resolveSchoolCredentials(
          tx,
          schoolId,
          options.erpnext.baseUrl,
          options.erpnext.apiKey,
        );
        return { queued, due, client: new ErpNextClient(credentials) };
      });
      if (!prepared) continue;
      result.schools += 1;
      result.queued += prepared.queued;
      for (const { id } of prepared.due) {
        try {
          const outcome = await processDocument(sql, schoolId, id, prepared.client!, options, now);
          if (outcome === "accepted") result.accepted += 1;
          else if (outcome === "validated") result.validated += 1;
          else if (outcome === "retrying") result.retrying += 1;
          else if (outcome === "failed") result.failed += 1;
        } catch (err) {
          log.error(
            { err, school_id: schoolId, einvoice_document_id: id },
            "e-invoice attempt failed",
          );
          result.failed += 1;
        }
      }
    } catch (err) {
      log.error({ err, school_id: schoolId }, "e-invoicing run failed for a school");
    }
  }
  if (result.schools > 0) log.info({ ...result }, "e-invoicing run complete");
  return result;
}
