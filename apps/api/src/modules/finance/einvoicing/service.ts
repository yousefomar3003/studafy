/**
 * Government e-invoicing (000301): the school's settings, the queue of documents and the officer's
 * view of them. The worker that builds and submits documents is apps/workers einvoicing.ts.
 *
 * The API credentials (Client-Id, Secret-Key) are sealed with the records keyring (ADR-019, the
 * platform's one encryption of per-school secrets), bound to the school and the field, and never
 * returned: a response carries only whether each is set and its mask.
 */

import { einvoicingProvider, einvoiceNumberOf, type ConnectionCheck } from "@studafy/billing";
import { ERROR_CODES } from "@studafy/constants";
import { openRecordValue, sealRecordValue, type RecordKeyring } from "@studafy/records";

import { CodedHttpException } from "../../../coded-http-exception";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";

import type {
  EInvoiceDocumentList,
  EInvoiceDocumentQuery,
  EInvoiceDocumentView,
  EInvoicingSettings,
  UpdateEInvoicingSettingsBody,
} from "./schemas";
import type { TransactionSql } from "postgres";

const CLIENT_ID_FIELD = "einvoicing.client_id";
const SECRET_KEY_FIELD = "einvoicing.secret_key";

interface SettingsRow {
  is_enabled: boolean;
  provider: "jofotara";
  environment: "dry_run" | "production";
  taxpayer_tin: string | null;
  income_source_sequence: string | null;
  registration_name: string | null;
  payment_method: "receivable" | "cash";
  exempt_category_code: "Z" | "O";
  client_id_ciphertext: Uint8Array | null;
  client_id_mask: string | null;
  secret_key_ciphertext: Uint8Array | null;
  secret_key_mask: string | null;
  credentials_key_id: string | null;
  enabled_from: string | null;
  updated_by: string;
  updated_at: Date;
}

async function loadRow(tx: TransactionSql, schoolId: string): Promise<SettingsRow | null> {
  const [row] = await tx<SettingsRow[]>`
    SELECT is_enabled, provider, environment, taxpayer_tin, income_source_sequence,
           registration_name, payment_method, exempt_category_code, client_id_ciphertext,
           client_id_mask, secret_key_ciphertext, secret_key_mask, credentials_key_id,
           enabled_from::text AS enabled_from, updated_by, updated_at
    FROM app.school_einvoicing_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  return row ?? null;
}

async function taxTrack(tx: TransactionSql, schoolId: string): Promise<"income" | "general_sales"> {
  const [row] = await tx<{ is_enabled: boolean }[]>`
    SELECT is_enabled FROM app.school_tax_settings WHERE school_id = ${schoolId}::uuid
  `;
  return row?.is_enabled ? "general_sales" : "income";
}

export async function getEInvoicingSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<EInvoicingSettings> {
  const row = await loadRow(tx, schoolId);
  const tax_track = await taxTrack(tx, schoolId);
  if (!row) {
    return {
      configured: false,
      is_enabled: false,
      provider: "jofotara",
      environment: "dry_run",
      taxpayer_tin: null,
      income_source_sequence: null,
      registration_name: null,
      payment_method: "receivable",
      exempt_category_code: "Z",
      tax_track,
      client_id_set: false,
      client_id_mask: null,
      secret_key_set: false,
      secret_key_mask: null,
      enabled_from: null,
      updated_by: null,
      updated_at: null,
    };
  }
  return {
    configured: true,
    is_enabled: row.is_enabled,
    provider: row.provider,
    environment: row.environment,
    taxpayer_tin: row.taxpayer_tin,
    income_source_sequence: row.income_source_sequence,
    registration_name: row.registration_name,
    payment_method: row.payment_method,
    exempt_category_code: row.exempt_category_code,
    tax_track,
    client_id_set: row.client_id_ciphertext !== null,
    client_id_mask: row.client_id_mask,
    secret_key_set: row.secret_key_ciphertext !== null,
    secret_key_mask: row.secret_key_mask,
    enabled_from: row.enabled_from,
    updated_by: row.updated_by,
    updated_at: row.updated_at.toISOString(),
  };
}

function seal(keyring: RecordKeyring, schoolId: string, fieldId: string, value: string) {
  return sealRecordValue(
    keyring,
    { schoolId, subjectKind: "school_credential", subjectId: schoolId, fieldId },
    "short_text",
    value,
  );
}

export async function saveEInvoicingSettings(
  tx: TransactionSql,
  keyring: RecordKeyring,
  schoolId: string,
  userId: string,
  body: UpdateEInvoicingSettingsBody,
): Promise<void> {
  const before = await loadRow(tx, schoolId);
  const keepCredentials = !body.clear_credentials;
  // A credential not given keeps the stored one, which is only usable under the key it was sealed
  // with: if the keyring has moved on, both are resealed together from the stored values.
  let clientId = body.client_id ?? null;
  let secretKey = body.secret_key ?? null;
  // clear_credentials forgets the stored ones (new ones given with it are kept).
  if (keepCredentials && before?.credentials_key_id) {
    const open = (field: string, ciphertext: Uint8Array | null, mask: string | null) =>
      ciphertext
        ? String(
            openRecordValue(
              keyring,
              { schoolId, subjectKind: "school_credential", subjectId: schoolId, fieldId: field },
              { ciphertext, keyId: before.credentials_key_id!, mask: mask ?? "" },
            ).unwrap(),
          )
        : null;
    clientId ??= open(CLIENT_ID_FIELD, before.client_id_ciphertext, before.client_id_mask);
    secretKey ??= open(SECRET_KEY_FIELD, before.secret_key_ciphertext, before.secret_key_mask);
  }
  const sealedClient = clientId ? seal(keyring, schoolId, CLIENT_ID_FIELD, clientId) : null;
  const sealedSecret = secretKey ? seal(keyring, schoolId, SECRET_KEY_FIELD, secretKey) : null;
  const keyId = sealedClient?.keyId ?? sealedSecret?.keyId ?? null;

  if (body.is_enabled && body.environment === "production" && (!sealedClient || !sealedSecret)) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The Client-Id and Secret-Key are required to submit e-invoices in production",
    );
  }
  // The first day documents are sent from: when it is first turned on, never moved back.
  const enabledFrom = before?.enabled_from ?? (body.is_enabled ? await schoolToday(tx) : null);

  await tx`
    INSERT INTO app.school_einvoicing_settings (
      school_id, is_enabled, provider, environment, taxpayer_tin, income_source_sequence,
      registration_name, payment_method, exempt_category_code, client_id_ciphertext, client_id_mask,
      secret_key_ciphertext, secret_key_mask, credentials_key_id, enabled_from, updated_by
    ) VALUES (
      ${schoolId}::uuid, ${body.is_enabled}, 'jofotara', ${body.environment}, ${body.taxpayer_tin},
      ${body.income_source_sequence}, ${body.registration_name}, ${body.payment_method},
      ${body.exempt_category_code}, ${sealedClient ? Buffer.from(sealedClient.ciphertext) : null},
      ${sealedClient?.mask ?? null}, ${sealedSecret ? Buffer.from(sealedSecret.ciphertext) : null},
      ${sealedSecret?.mask ?? null}, ${keyId}, ${enabledFrom}::date, ${userId}::uuid
    )
    ON CONFLICT (school_id) DO UPDATE SET
      is_enabled = EXCLUDED.is_enabled,
      environment = EXCLUDED.environment,
      taxpayer_tin = EXCLUDED.taxpayer_tin,
      income_source_sequence = EXCLUDED.income_source_sequence,
      registration_name = EXCLUDED.registration_name,
      payment_method = EXCLUDED.payment_method,
      exempt_category_code = EXCLUDED.exempt_category_code,
      client_id_ciphertext = EXCLUDED.client_id_ciphertext,
      client_id_mask = EXCLUDED.client_id_mask,
      secret_key_ciphertext = EXCLUDED.secret_key_ciphertext,
      secret_key_mask = EXCLUDED.secret_key_mask,
      credentials_key_id = EXCLUDED.credentials_key_id,
      enabled_from = EXCLUDED.enabled_from,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `;
  // The audit row records that a credential changed, never its value.
  await emitAuditLog(tx, {
    action: before ? "update" : "insert",
    targetTable: "school_einvoicing_settings",
    targetId: schoolId,
    oldValues: before
      ? {
          is_enabled: before.is_enabled,
          environment: before.environment,
          taxpayer_tin: before.taxpayer_tin,
          income_source_sequence: before.income_source_sequence,
        }
      : undefined,
    newValues: {
      is_enabled: body.is_enabled,
      environment: body.environment,
      taxpayer_tin: body.taxpayer_tin,
      income_source_sequence: body.income_source_sequence,
      registration_name: body.registration_name,
      payment_method: body.payment_method,
      exempt_category_code: body.exempt_category_code,
      client_id_changed: body.client_id !== undefined || body.clear_credentials,
      secret_key_changed: body.secret_key !== undefined || body.clear_credentials,
    },
  });
}

/** Ask the provider whether the stored credentials work, without registering any invoice. */
export async function testEInvoicingConnection(
  tx: TransactionSql,
  keyring: RecordKeyring,
  schoolId: string,
  options: { fetch?: typeof fetch } = {},
): Promise<ConnectionCheck> {
  const row = await loadRow(tx, schoolId);
  if (!row?.client_id_ciphertext || !row.secret_key_ciphertext || !row.credentials_key_id) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Save the Client-Id and Secret-Key before testing the connection",
    );
  }
  const open = (field: string, ciphertext: Uint8Array, mask: string | null) =>
    String(
      openRecordValue(
        keyring,
        { schoolId, subjectKind: "school_credential", subjectId: schoolId, fieldId: field },
        { ciphertext, keyId: row.credentials_key_id!, mask: mask ?? "" },
      ).unwrap(),
    );
  return einvoicingProvider(row.provider).testConnection(
    {
      clientId: open(CLIENT_ID_FIELD, row.client_id_ciphertext, row.client_id_mask),
      secretKey: open(SECRET_KEY_FIELD, row.secret_key_ciphertext, row.secret_key_mask),
    },
    options,
  );
}

// ---------------------------------------------------------------------------------------------------
// Queueing documents (the invoice webhook)
// ---------------------------------------------------------------------------------------------------

/**
 * Queue a submitted ERPNext invoice or credit note for e-invoicing, when the school has it on and
 * the document is dated from the day it was turned on. A credit note is queued only when the
 * invoice it reverses was e-invoiced (the authority needs the original's identity). Idempotent.
 * Returns whether a document was queued.
 */
export async function queueEInvoiceDocument(
  tx: TransactionSql,
  schoolId: string,
  doc: {
    name?: unknown;
    posting_date?: unknown;
    is_return?: unknown;
    return_against?: unknown;
    docstatus?: unknown;
  },
): Promise<boolean> {
  const name = typeof doc.name === "string" ? doc.name.trim() : "";
  if (!name || (typeof doc.docstatus === "number" && doc.docstatus !== 1)) return false;
  const [settings] = await tx<{ provider: string; enabled_from: string }[]>`
    SELECT provider, enabled_from::text AS enabled_from FROM app.school_einvoicing_settings
    WHERE school_id = ${schoolId}::uuid AND is_enabled
  `;
  if (!settings) return false;
  const posted = typeof doc.posting_date === "string" ? doc.posting_date : "";
  if (posted && posted < settings.enabled_from) return false;

  const credit = Number(doc.is_return ?? 0) === 1;
  const original =
    credit && typeof doc.return_against === "string" ? doc.return_against.trim() : null;
  if (credit) {
    if (!original) return false;
    const [known] = await tx`
      SELECT 1 FROM app.einvoice_documents
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${original}
    `;
    if (!known) return false;
  }
  const rows = await tx`
    INSERT INTO app.einvoice_documents (
      school_id, provider, erpnext_docname, document_kind, original_docname, student_id,
      invoice_number, next_attempt_at
    )
    SELECT ${schoolId}::uuid, ${settings.provider}, ${name}, ${credit ? "credit_note" : "invoice"},
           ${original},
           (SELECT ic.student_id FROM app.invoice_cache AS ic
            WHERE ic.school_id = ${schoolId}::uuid AND ic.erpnext_docname = ${original ?? name}),
           ${einvoiceNumberOf(name)}, CURRENT_TIMESTAMP
    ON CONFLICT (school_id, erpnext_docname) DO NOTHING
    RETURNING id
  `;
  return rows.length > 0;
}

// ---------------------------------------------------------------------------------------------------
// The officer's view
// ---------------------------------------------------------------------------------------------------

interface DocumentRow {
  id: string;
  erpnext_docname: string;
  document_kind: "invoice" | "credit_note";
  original_docname: string | null;
  student_id: string | null;
  student_name: string | null;
  status: EInvoiceDocumentView["status"];
  invoice_number: string;
  document_uuid: string;
  icv: string | null;
  attempts: number;
  next_attempt_at: Date | null;
  last_attempt_at: Date | null;
  last_error: string | null;
  government_uuid: string | null;
  qr_payload: string | null;
  accepted_at: Date | null;
  created_at: Date;
}

function toView(row: DocumentRow): EInvoiceDocumentView {
  return {
    ...row,
    icv: row.icv === null ? null : Number(row.icv),
    next_attempt_at: row.next_attempt_at?.toISOString() ?? null,
    last_attempt_at: row.last_attempt_at?.toISOString() ?? null,
    accepted_at: row.accepted_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
  };
}

function selectDocuments(tx: TransactionSql) {
  return tx`
    SELECT d.id, d.erpnext_docname, d.document_kind, d.original_docname, d.student_id,
           coalesce(s.preferred_name, s.first_name) || ' ' || s.last_name AS student_name,
           d.status, d.invoice_number, d.document_uuid, d.icv::text AS icv, d.attempts,
           d.next_attempt_at, d.last_attempt_at, d.last_error, d.government_uuid, d.qr_payload,
           d.accepted_at, d.created_at
    FROM app.einvoice_documents AS d
    LEFT JOIN app.students AS s ON s.id = d.student_id AND s.school_id = d.school_id
  `;
}

export async function listEInvoiceDocuments(
  tx: TransactionSql,
  schoolId: string,
  query: EInvoiceDocumentQuery,
): Promise<EInvoiceDocumentList> {
  const where = tx`
    d.school_id = ${schoolId}::uuid
    ${query.status ? tx`AND d.status = ${query.status}` : tx``}
    ${query.erpnext_docname ? tx`AND d.erpnext_docname = ${query.erpnext_docname}` : tx``}
  `;
  const rows = await tx<DocumentRow[]>`
    ${selectDocuments(tx)}
    WHERE ${where}
    ORDER BY d.created_at DESC, d.id
    LIMIT ${query.limit} OFFSET ${query.offset}
  `;
  const [{ total }] = await tx<{ total: number }[]>`
    SELECT count(*)::int AS total FROM app.einvoice_documents AS d WHERE ${where}
  `;
  const counts = await tx<{ status: EInvoiceDocumentView["status"]; count: number }[]>`
    SELECT status, count(*)::int AS count FROM app.einvoice_documents
    WHERE school_id = ${schoolId}::uuid GROUP BY status ORDER BY status
  `;
  return { data: rows.map(toView), total, counts };
}

export async function getEInvoiceDocument(
  tx: TransactionSql,
  schoolId: string,
  id: string,
): Promise<EInvoiceDocumentView> {
  const [row] = await tx<DocumentRow[]>`
    ${selectDocuments(tx)}
    WHERE d.school_id = ${schoolId}::uuid AND d.id = ${id}::uuid
  `;
  if (!row)
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "E-invoice not found");
  return toView(row);
}

/**
 * Send a failed document again on the worker's next run, with the same identity (number, UUID,
 * invoice counter), after the officer has fixed what it failed on. A document only validated in
 * the dry run can be sent the same way once the school is in production.
 */
export async function retryEInvoiceDocument(
  tx: TransactionSql,
  schoolId: string,
  id: string,
): Promise<void> {
  const [row] = await tx<{ status: string; last_error: string | null }[]>`
    UPDATE app.einvoice_documents AS d SET
      status = 'pending', attempts = 0, next_attempt_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    FROM app.einvoice_documents AS before
    WHERE d.school_id = ${schoolId}::uuid AND d.id = ${id}::uuid AND before.id = d.id
      AND d.status IN ('failed', 'validated')
    RETURNING before.status, before.last_error
  `;
  if (!row) {
    await getEInvoiceDocument(tx, schoolId, id);
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a failed or dry-run e-invoice can be sent again",
    );
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "einvoice_documents",
    targetId: id,
    oldValues: { status: row.status, last_error: row.last_error },
    newValues: { status: "pending" },
  });
}

/** An invoice's accepted e-invoice QR, for printed invoices and receipts. */
export async function einvoiceQrFor(
  tx: TransactionSql,
  schoolId: string,
  erpnextDocname: string | null,
): Promise<string | null> {
  if (!erpnextDocname) return null;
  const [row] = await tx<{ qr_payload: string | null }[]>`
    SELECT qr_payload FROM app.einvoice_documents
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextDocname} AND status = 'accepted'
  `;
  return row?.qr_payload ?? null;
}
