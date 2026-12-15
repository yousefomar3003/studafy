import {
  loadSiblingDiscountRule,
  loadSiblingStandings,
  minorToDecimal,
  projectInvoiceInstalments,
  siblingPercentageFor,
  splitMinorEvenly,
} from "@studafy/billing";
import { ERROR_CODES } from "@studafy/constants";
import { v5 as uuidv5 } from "uuid";

import { withSystemTenantTx } from "../../db/tenant-tx";

import { resolveSchoolCredentials } from "./credential-resolver";
import { ErpNextClient, ErpNextError } from "./erpnext-client";
import { applySalesTax, type SalesInvoiceItem, type SalesTaxSettings } from "./sales-tax";
import { scholarshipDiscountMinor, type ApprovedScholarship } from "./scholarship-discount";
import {
  claimStudentAiPortions,
  ensureStudentAiFeeCategory,
  markStudentAiPortionsInvoiced,
  studentAiInvoiceItems,
} from "./student-ai-line";
import { ensureStudentCustomer, loadStudentCustomerIdentity } from "./student-customer";

import type { GenerateBatchInvoicesJobData, GenerateInvoiceJobData } from "./schemas";
import type { JSONValue, Sql, TransactionSql } from "postgres";

/** The armed school's local date (app.school_today, migration 000242; QA-044). */
export async function schoolToday(tx: TransactionSql): Promise<string> {
  const [row] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
  return row!.today;
}

const NAMESPACE_DETERMINISTIC = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

/**
 * The Sales Invoice custom field holding the Studafy idempotency key (QA-022): unique and no_copy
 * on every school's site (infra/erpnext/seed/provision.py, ensure_invoice_idempotency_field).
 */
export const INVOICE_IDEMPOTENCY_FIELD = "custom_studafy_idempotency_key";
const SALES_INVOICE_PATH = "/api/resource/Sales%20Invoice";

export interface InvoiceCacheRow {
  id: string;
  school_id: string;
  student_id: string;
  erpnext_docname: string;
  erpnext_status: string;
  total_amount_minor: number;
  outstanding_amount_minor: number;
  issued_date: string;
  due_date: string | null;
  last_synced_at: string;
}

export interface SingleInvoiceResult {
  idempotencyKey: string;
  studentId: string;
  erpnextDocname: string | null;
  status: "created" | "already_exists" | "failed";
  error?: string;
}

export interface BatchInvoiceResult {
  total: number;
  succeeded: number;
  alreadyExisted: number;
  failed: { studentId: string; error: string }[];
}

function makeIdempotencyKey(
  schoolId: string,
  studentId: string,
  feeStructureName: string,
  periodTitle: string,
): string {
  return uuidv5(
    `${schoolId}:${studentId}:${feeStructureName}:${periodTitle}`,
    NAMESPACE_DETERMINISTIC,
  );
}

function statusFromDocstatus(docstatus: number | null | undefined): string {
  if (docstatus === 1) return "submitted";
  if (docstatus === 2) return "cancelled";
  return "draft";
}

export async function getCurrencyRef(
  tx: TransactionSql,
  code: string,
): Promise<{ id: string; code: string; minorUnit: number }> {
  const [row] = await tx<{ id: string; code: string; minor_unit: number }[]>`
    SELECT id, code, minor_unit
    FROM app.currencies
    WHERE code = ${code.toUpperCase()} AND is_active = true
  `;
  if (!row) {
    throw new Error(`Unknown currency: ${code}`);
  }
  return { id: row.id, code: row.code, minorUnit: row.minor_unit };
}

export function toMinorUnits(amount: number, minorUnit: number): bigint {
  if (!Number.isFinite(amount)) {
    throw new RangeError(`Cannot convert non-finite amount to minor units: ${amount}`);
  }
  const scaled = amount * 10 ** minorUnit;
  const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
  return BigInt(rounded);
}

interface FeeStructureComponent {
  fee_category: string;
  amount: number;
  description?: string;
}

export interface ErpNextSalesInvoiceDoc {
  name?: string;
  customer?: string;
  grand_total?: number;
  rounded_total?: number;
  total?: number;
  outstanding_amount?: number;
  currency?: string;
  posting_date?: string;
  due_date?: string;
  docstatus?: number;
  custom_school_id?: string;
  /** "Yes" on an opening balance (000288). */
  is_opening?: string;
  items?: Record<string, unknown>[];
  payment_schedule?: { idx?: number; due_date?: string; payment_amount?: number }[];
}

/** A plan's due dates, ascending and each once. Empty when the invoice is not on a plan. */
export function planDueDates(dueDates: readonly string[] | undefined): string[] {
  return [...new Set((dueDates ?? []).map((date) => date.trim()).filter(Boolean))].sort();
}

/**
 * The payment schedule for a plan: one row per due date, the invoice's total split evenly in minor
 * units so the rows sum to it exactly (ERPNext refuses a schedule that does not). Amounts only, no
 * `invoice_portion`: ERPNext would recompute each amount from a percentage and round it, and the
 * rounded rows no longer sum to the total.
 */
export function planPaymentSchedule(
  doc: ErpNextSalesInvoiceDoc,
  dueDates: readonly string[],
  minorUnit: number,
): { due_date: string; payment_amount: number }[] {
  const rounded = toMinorUnits(Number(doc.rounded_total ?? 0), minorUnit);
  const total = rounded > 0n ? rounded : toMinorUnits(Number(doc.grand_total ?? 0), minorUnit);
  const parts = splitMinorEvenly(total, dueDates.length);
  return dueDates.map((due_date, index) => ({
    due_date,
    payment_amount: minorToDecimal(parts[index]!, minorUnit),
  }));
}

export class CodedError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "CodedError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function projectToCache(
  tx: TransactionSql,
  schoolId: string,
  doc: ErpNextSalesInvoiceDoc,
  params: {
    studentId: string;
    currencyCode: string;
    idempotencyKey: string;
    /** The year the invoice bills for (its fee structure's, 000290); null when it has none. */
    academicYearId?: string | null;
  },
): Promise<InvoiceCacheRow> {
  const erpnextName = doc.name;
  if (!erpnextName) {
    throw new Error("ERPNext returned a Sales Invoice with no document name");
  }

  const currency = await getCurrencyRef(tx, params.currencyCode);
  const totalAmount = Number(doc.grand_total ?? doc.total ?? 0);
  const outstandingAmount = Number(doc.outstanding_amount ?? doc.grand_total ?? doc.total ?? 0);
  const totalMinor = toMinorUnits(totalAmount, currency.minorUnit);
  const outstandingMinor = toMinorUnits(outstandingAmount, currency.minorUnit);
  const issuedDate = doc.posting_date ?? (await schoolToday(tx));
  const dueDate = doc.due_date ?? null;

  await tx`
    INSERT INTO app.invoice_cache (
      school_id, student_id, currency_id, erpnext_docname, erpnext_status,
      total_amount_minor, outstanding_amount_minor, issued_date, due_date,
      erpnext_payload, last_synced_at, academic_year_id
    ) VALUES (
      ${schoolId}::uuid,
      ${params.studentId}::uuid,
      ${currency.id}::uuid,
      ${erpnextName},
      ${statusFromDocstatus(doc.docstatus)},
      ${totalMinor.toString()}::bigint,
      ${outstandingMinor.toString()}::bigint,
      ${issuedDate}::date,
      ${dueDate !== null ? (dueDate as string) : null}::date,
      ${tx.json(doc as unknown as JSONValue)}::jsonb,
      CURRENT_TIMESTAMP,
      ${params.academicYearId ?? null}::uuid
    )
    ON CONFLICT (school_id, erpnext_docname) DO UPDATE
      SET erpnext_status           = EXCLUDED.erpnext_status,
          -- The webhook may have projected the invoice first, without knowing its year.
          academic_year_id         = COALESCE(EXCLUDED.academic_year_id, app.invoice_cache.academic_year_id),
          total_amount_minor       = EXCLUDED.total_amount_minor,
          outstanding_amount_minor = EXCLUDED.outstanding_amount_minor,
          erpnext_payload          = EXCLUDED.erpnext_payload,
          last_synced_at           = EXCLUDED.last_synced_at,
          updated_at               = CURRENT_TIMESTAMP
  `;

  await tx`
    INSERT INTO app.erpnext_id_mappings (school_id, entity, studafy_id, erpnext_docname)
    VALUES (
      ${schoolId}::uuid,
      'invoice'::app.finance_entity_type,
      ${params.idempotencyKey}::uuid,
      ${erpnextName}
    )
    ON CONFLICT (school_id, entity, studafy_id) DO UPDATE
      SET erpnext_docname = EXCLUDED.erpnext_docname,
          updated_at = CURRENT_TIMESTAMP
      WHERE app.erpnext_id_mappings.erpnext_docname IS DISTINCT FROM EXCLUDED.erpnext_docname
  `;

  const [cached] = await tx<InvoiceCacheRow[]>`
    SELECT id, school_id, student_id, erpnext_docname, erpnext_status,
           total_amount_minor, outstanding_amount_minor,
           issued_date::text AS issued_date,
           due_date::text AS due_date,
           last_synced_at::text AS last_synced_at
    FROM app.invoice_cache
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
  `;

  return cached!;
}

/**
 * The Sales Invoice already created for this key, if any. Throws when ERPNext cannot answer: the
 * caller must not POST without knowing, or an earlier attempt's invoice would be duplicated.
 */
export async function findInvoiceByKey(
  client: ErpNextClient,
  idempotencyKey: string,
): Promise<ErpNextSalesInvoiceDoc | null> {
  const filters = encodeURIComponent(
    JSON.stringify([[INVOICE_IDEMPOTENCY_FIELD, "=", idempotencyKey]]),
  );
  const fields = encodeURIComponent(JSON.stringify(["name"]));
  const list = await client.get<{ data: { name: string }[] }>(
    `${SALES_INVOICE_PATH}?filters=${filters}&fields=${fields}&limit_page_length=2`,
  );
  const [match] = list.data.data;
  if (!match) return null;
  const doc = await client.get<{ data: ErpNextSalesInvoiceDoc }>(
    `${SALES_INVOICE_PATH}/${encodeURIComponent(match.name)}`,
  );
  return doc.data.data;
}

async function approvedScholarships(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<ApprovedScholarship[]> {
  const rows = await tx<
    {
      discount_type: "percentage" | "fixed";
      percentage: string | null;
      amount_minor: string | null;
      currency_code: string | null;
      fee_category: string | null;
    }[]
  >`
    SELECT sc.discount_type, sc.percentage::text AS percentage, sc.amount_minor::text AS amount_minor,
           c.code AS currency_code, sc.fee_category
    FROM app.scholarship_awards AS a
    JOIN app.scholarships AS sc ON sc.id = a.scholarship_id AND sc.school_id = a.school_id
    LEFT JOIN app.currencies AS c ON c.id = sc.currency_id
    WHERE a.school_id = ${schoolId}::uuid
      AND a.student_id = ${studentId}::uuid
      AND a.status = 'approved'
      AND sc.is_active
  `;
  return rows.map((row) => ({
    ...row,
    amount_minor: row.amount_minor === null ? null : BigInt(row.amount_minor),
  }));
}

/** The school's sales tax settings (000178); null when it never configured them. */
async function salesTaxSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<SalesTaxSettings | null> {
  const [row] = await tx<SalesTaxSettings[]>`
    SELECT s.is_enabled, s.tax_name, s.rate::text AS rate, s.erpnext_account_head,
           s.prices_include_tax,
           coalesce(
             (SELECT array_agg(e.fee_category) FROM app.school_tax_exempt_categories AS e
              WHERE e.school_id = s.school_id),
             '{}'
           ) AS exempt_fee_categories
    FROM app.school_tax_settings AS s
    WHERE s.school_id = ${schoolId}::uuid
  `;
  return row ?? null;
}

/** The school's sibling rule for this student, shaped like a percentage scholarship; null if none. */
async function siblingDiscount(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<ApprovedScholarship | null> {
  const rule = await loadSiblingDiscountRule(tx, schoolId);
  if (!rule?.is_enabled) return null;
  const standings = await loadSiblingStandings(tx, schoolId, [studentId]);
  const percentage = siblingPercentageFor(rule, standings.get(studentId));
  if (percentage === null) return null;
  return {
    discount_type: "percentage",
    percentage,
    amount_minor: null,
    currency_code: null,
    fee_category: rule.fee_category,
  };
}

export async function generateInvoice(
  tx: TransactionSql,
  schoolId: string,
  params: GenerateInvoiceJobData,
  envBaseUrl: string | undefined,
  envApiKey: string | undefined,
): Promise<SingleInvoiceResult> {
  const idempotencyKey = params.idempotencyKey;

  // Two jobs for the same key (a duplicate enqueue, a batch resume racing a single retry) are
  // serialized here; the lock is held until this transaction ends, after the mapping is written.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-invoice:${idempotencyKey}`}, 0))`;

  const existing = await tx<{ erpnext_docname: string | null }[]>`
    SELECT erpnext_docname
    FROM app.erpnext_id_mappings
    WHERE school_id = ${schoolId}::uuid
      AND entity = 'invoice'::app.finance_entity_type
      AND studafy_id = ${idempotencyKey}::uuid
  `;

  if (existing.length > 0 && existing[0].erpnext_docname !== null) {
    return {
      idempotencyKey,
      studentId: params.studentId,
      erpnextDocname: existing[0].erpnext_docname,
      status: "already_exists",
    };
  }

  const credentials = await resolveSchoolCredentials(tx, schoolId, envBaseUrl, envApiKey);
  const client = new ErpNextClient(credentials);

  const [feeStructure] = await tx<
    {
      id: string;
      program_erpnext_name: string | null;
      academic_year_id: string | null;
      currency_id: string;
      erpnext_payload: Record<string, unknown>;
    }[]
  >`
    SELECT fsc.id,
           fsc.program_erpnext_name,
           fsc.academic_year_id,
           c.code AS currency_id,
           fsc.erpnext_payload
    FROM app.fee_structure_cache fsc
    JOIN app.currencies c ON c.id = fsc.currency_id
    WHERE fsc.school_id = ${schoolId}::uuid
      AND fsc.erpnext_docname = ${params.feeStructureErpnextName}
  `;

  if (!feeStructure) {
    throw new CodedError(
      404,
      ERROR_CODES.FEE_STRUCTURE_NOT_FOUND,
      `Fee structure ${params.feeStructureErpnextName} not found`,
    );
  }

  const currencyCode = feeStructure.currency_id;
  const feePayload = feeStructure.erpnext_payload as Record<string, unknown>;
  // ERPNext's own field is `fees_category`; `fee_category` is how Studafy's request named it.
  const rawComponents = (feePayload.components ?? []) as (FeeStructureComponent & {
    fees_category?: string;
  })[];
  const components: FeeStructureComponent[] = rawComponents
    .map((c) => ({ ...c, fee_category: c.fee_category ?? c.fees_category ?? "" }))
    .filter((c) => c.fee_category !== "");

  const student = await loadStudentCustomerIdentity(tx, schoolId, params.studentId);
  const plan = planDueDates(params.dueDates);

  const items: SalesInvoiceItem[] = components.map((c) => ({
    item_code: c.fee_category,
    qty: 1,
    rate: c.amount,
    description: c.description ?? undefined,
  }));

  const payload: Record<string, unknown> & { items: SalesInvoiceItem[] } = {
    customer: student.admissionNumber,
    currency: currencyCode,
    items,
    // The school's own date (QA-044): an invoice raised at 01:00 in Riyadh is that day's.
    posting_date: await schoolToday(tx),
    // Fees are billed to the fils: ERPNext's default would round 1250.500 JOD to 1251 (or 1250) and
    // bill the parent a different amount than the fee structure says.
    disable_rounded_total: 1,
    custom_school_id: schoolId,
    [INVOICE_IDEMPOTENCY_FIELD]: idempotencyKey,
  };

  // The student's approved scholarships (000149) become the invoice's own discount, so ERPNext's
  // grand total, ledger and outstanding amount include it. Only awards approved by the school admin
  // of scholarships still active count; the 000066 award_cache rows from the retired ERPNext design
  // are not read. The school's sibling rule (000151) adds one more percentage for a second or later
  // enrolled child, on the same terms: it adds up with scholarships and the total is capped.
  const scholarships = await approvedScholarships(tx, schoolId, params.studentId);
  const sibling = await siblingDiscount(tx, schoolId, params.studentId);
  if (sibling) scholarships.push(sibling);
  const currency = await getCurrencyRef(tx, currencyCode);
  if (scholarships.length > 0) {
    const discountMinor = scholarshipDiscountMinor(
      components.map((c) => ({
        fee_category: c.fee_category,
        amount_minor: toMinorUnits(c.amount, currency.minorUnit),
      })),
      scholarships,
      currency.code,
    );
    if (discountMinor > 0n) {
      payload.apply_discount_on = "Net Total";
      payload.discount_amount = Number(discountMinor) / 10 ** currency.minorUnit;
    }
  }
  // A plan's invoice is due on its last instalment; ERPNext sets the same from the schedule.
  const dueDate = plan.at(-1) ?? params.dueDate;
  if (dueDate) {
    payload.due_date = dueDate;
  }
  // The student's Student AI portions due by this invoice (000238): their own lines, added after
  // the discounts above were computed on the structure's components, so no discount reduces them.
  const studentAi = studentAiInvoiceItems(
    await claimStudentAiPortions(
      tx,
      schoolId,
      params.studentId,
      dueDate ?? (payload.posting_date as string),
    ),
    currencyCode,
  );
  if (studentAi) {
    await ensureStudentAiFeeCategory(client);
    items.push(...studentAi.items);
  }
  applySalesTax(payload, await salesTaxSettings(tx, schoolId));

  // An invoice only counts once it is submitted: drafts are left out of balances, cannot be paid,
  // and never fire the webhook that projects them and tells the parents. One without a plan is
  // inserted submitted. A plan's schedule is split from ERPNext's own total (discounts and tax
  // included), so its invoice is inserted as a draft first and submitted with the schedule.
  const submit = async (draft: ErpNextSalesInvoiceDoc): Promise<ErpNextSalesInvoiceDoc> => {
    if (draft.docstatus !== 0 || !draft.name) return draft;
    const body: Record<string, unknown> = { docstatus: 1 };
    if (plan.length > 0) {
      body.payment_schedule = planPaymentSchedule(draft, plan, currency.minorUnit);
    }
    const response = await client.put<{ data: ErpNextSalesInvoiceDoc }>(
      `${SALES_INVOICE_PATH}/${encodeURIComponent(draft.name)}`,
      body,
    );
    return response.data.data;
  };

  // Claim-check against ERPNext itself (QA-022): an earlier attempt may have created the invoice
  // and then lost the answer (timeout, proxy 502) or its transaction (killed before COMMIT). Adopt
  // that invoice instead of POSTing a second one -- submitting it if that attempt stopped at the
  // draft. If ERPNext cannot be asked, nothing is sent; the job fails and its retry asks again.
  let doc: ErpNextSalesInvoiceDoc;
  let status: SingleInvoiceResult["status"] = "created";
  try {
    const earlier = await findInvoiceByKey(client, idempotencyKey);
    if (earlier) {
      doc = await submit(earlier);
      status = "already_exists";
    } else {
      // One student's Customer is created once even when two of their invoices are raised at once.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-customer:${schoolId}:${params.studentId}`}, 0))`;
      await ensureStudentCustomer(client, student);
      try {
        const response = await client.post<{ data: ErpNextSalesInvoiceDoc }>(SALES_INVOICE_PATH, {
          ...payload,
          docstatus: plan.length > 0 ? 0 : 1,
        });
        doc = await submit(response.data.data);
      } catch (error) {
        // The unique key field refused a duplicate: someone else's attempt got there first.
        const raced = error instanceof ErpNextError && error.status === 409;
        const adopted = raced ? await findInvoiceByKey(client, idempotencyKey) : null;
        if (!adopted) throw error;
        doc = await submit(adopted);
        status = "already_exists";
      }
    }
  } catch (error) {
    if (error instanceof ErpNextError) {
      throw new CodedError(error.status, ERROR_CODES.INVOICE_GENERATION_FAILED, error.message);
    }
    throw error;
  }

  const row = await projectToCache(tx, schoolId, doc, {
    studentId: params.studentId,
    currencyCode,
    idempotencyKey,
    academicYearId: feeStructure.academic_year_id,
  });
  // The plan's instalments, for the overdue list, the family view and Student AI's due dates. The
  // invoice webhook and every later re-read of the invoice re-project them (apps/api).
  await projectInvoiceInstalments(tx, schoolId, {
    invoice: doc,
    studentId: params.studentId,
    currencyId: currency.id,
    minorUnit: currency.minorUnit,
    feeStructureId: feeStructure.id,
    force: plan.length > 0,
  });
  if (studentAi) {
    await markStudentAiPortionsInvoiced(tx, schoolId, studentAi.portionIds, row.erpnext_docname);
  }

  return {
    idempotencyKey,
    studentId: params.studentId,
    erpnextDocname: row.erpnext_docname,
    status,
  };
}

async function runConcurrent<T>(
  items: T[],
  fn: (item: T) => Promise<SingleInvoiceResult>,
  concurrency: number,
  studentIdOf: (item: T) => string,
): Promise<SingleInvoiceResult[]> {
  const results: SingleInvoiceResult[] = [];
  let index = 0;

  const worker = async (): Promise<void> => {
    while (index < items.length) {
      const current = index++;
      try {
        results[current] = await fn(items[current]);
      } catch (error) {
        results[current] = {
          idempotencyKey: "",
          studentId: studentIdOf(items[current]),
          erpnextDocname: null,
          status: "failed",
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);

  return results;
}

// ---------------------------------------------------------------------------
// Batch generation (ST-202)
//
// Every step below runs its own `withSystemTenantTx(...)` rather than sharing one long-lived
// transaction across the whole run: a batch can target thousands of students and each one makes a
// real ERPNext HTTP call, so holding a single transaction open for the duration would risk
// idle-in-transaction timeouts and long lock waits for no benefit -- nothing here needs cross-item
// atomicity, only per-item atomicity (an item's own invoice_batch_items row and the batch's running
// counters commit together, or not at all). `withSystemTenantTx` (apps/workers/src/db/tenant-tx.ts)
// is the shared "set_config app.school_id + SET LOCAL ROLE studafy_system, no acting user" helper —
// the right one here since a batch job runs unattended, on the school's behalf.
// ---------------------------------------------------------------------------

interface InvoiceBatchItemTarget {
  id: string;
  student_id: string;
}

/** Only flips `pending` -> `processing`, so a retried job that finds the batch already
 * `processing` (a previous attempt got this far before failing) leaves it alone. */
async function markBatchProcessing(sql: Sql, schoolId: string, batchId: string): Promise<void> {
  await withSystemTenantTx(
    sql,
    { schoolId },
    (tx) => tx`
    UPDATE app.invoice_batches
    SET status = 'processing'::app.invoice_batch_status, updated_at = CURRENT_TIMESTAMP
    WHERE id = ${batchId}::uuid AND school_id = ${schoolId}::uuid AND status = 'pending'
  `,
  );
}

async function markBatchTerminal(
  sql: Sql,
  schoolId: string,
  batchId: string,
  status: "completed" | "failed",
): Promise<void> {
  await withSystemTenantTx(
    sql,
    { schoolId },
    (tx) => tx`
    UPDATE app.invoice_batches
    SET status = ${status}::app.invoice_batch_status,
        updated_at = CURRENT_TIMESTAMP,
        completed_at = CURRENT_TIMESTAMP
    WHERE id = ${batchId}::uuid AND school_id = ${schoolId}::uuid
  `,
  );
}

async function loadPendingItems(
  sql: Sql,
  schoolId: string,
  batchId: string,
): Promise<InvoiceBatchItemTarget[]> {
  return withSystemTenantTx(
    sql,
    { schoolId },
    (tx) => tx<InvoiceBatchItemTarget[]>`
    SELECT id, student_id
    FROM app.invoice_batch_items
    WHERE batch_id = ${batchId}::uuid AND school_id = ${schoolId}::uuid AND status = 'pending'
  `,
  );
}

/** Writes one item's outcome and increments the matching counter on the batch header, atomically.
 * `already_exists` maps to `already_existed` -- a prior attempt (or a concurrent duplicate request)
 * already created this invoice, which is success, not failure. */
async function recordItemResult(
  sql: Sql,
  schoolId: string,
  batchId: string,
  itemId: string,
  result: SingleInvoiceResult,
): Promise<void> {
  const itemStatus =
    result.status === "created"
      ? "succeeded"
      : result.status === "already_exists"
        ? "already_existed"
        : "failed";

  await withSystemTenantTx(sql, { schoolId }, async (tx) => {
    await tx`
      UPDATE app.invoice_batch_items
      SET status = ${itemStatus}::app.invoice_batch_item_status,
          erpnext_docname = ${result.erpnextDocname},
          error_message = ${result.error ?? null},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${itemId}::uuid AND batch_id = ${batchId}::uuid
    `;

    if (itemStatus === "succeeded") {
      await tx`
        UPDATE app.invoice_batches
        SET succeeded_count = succeeded_count + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${batchId}::uuid
      `;
    } else if (itemStatus === "already_existed") {
      await tx`
        UPDATE app.invoice_batches
        SET already_existed_count = already_existed_count + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${batchId}::uuid
      `;
    } else {
      await tx`
        UPDATE app.invoice_batches
        SET failed_count = failed_count + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${batchId}::uuid
      `;
    }
  });
}

/** Generates one student's invoice and records the outcome against its `invoice_batch_items` row,
 * in that order. Never throws: a `generateInvoice` failure (ERPNext rejection, credential issue,
 * network error) is captured as a `failed` result and recorded like any other outcome, so one bad
 * student never aborts the run for the rest -- `runConcurrent`'s own catch is therefore a last-resort
 * safety net for a failure in `recordItemResult` itself, in which case the item is deliberately left
 * `pending` (not marked `failed`) so a retried job picks it back up rather than skipping it. */
async function generateAndRecord(
  sql: Sql,
  schoolId: string,
  batchId: string,
  item: InvoiceBatchItemTarget,
  params: GenerateBatchInvoicesJobData,
  envBaseUrl: string | undefined,
  envApiKey: string | undefined,
): Promise<SingleInvoiceResult> {
  const idempotencyKey = makeIdempotencyKey(
    schoolId,
    item.student_id,
    params.feeStructureErpnextName,
    params.periodTitle,
  );

  let result: SingleInvoiceResult;
  try {
    result = await withSystemTenantTx(sql, { schoolId }, (tx) =>
      generateInvoice(
        tx,
        schoolId,
        {
          version: 1,
          schoolId,
          studentId: item.student_id,
          feeStructureErpnextName: params.feeStructureErpnextName,
          idempotencyKey,
          periodTitle: params.periodTitle,
          dueDate: params.dueDate,
          dueDates: params.dueDates,
        },
        envBaseUrl,
        envApiKey,
      ),
    );
  } catch (error) {
    result = {
      idempotencyKey,
      studentId: item.student_id,
      erpnextDocname: null,
      status: "failed",
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }

  await recordItemResult(sql, schoolId, batchId, item.id, result);
  return result;
}

/**
 * Process a batch generation run (ST-202): every `app.invoice_batch_items` row still `pending` for
 * `params.batchId`, seeded ahead of time by `createInvoiceBatch`
 * (apps/api/.../finance/invoices/service.ts). Resumable by construction -- re-running this against
 * the same batch only touches items still `pending`, so a BullMQ retry after a partial failure picks
 * up where the last attempt left off instead of redoing (or re-billing) already-processed students.
 *
 * `isFinalAttempt` marks the batch `failed` if the whole run throws (credential resolution, a
 * database outage) on what the caller believes is the last allowed attempt, so it never gets stuck
 * `processing` forever. If BullMQ's own attempt accounting is off by one and a further retry does
 * run and succeeds, `markBatchTerminal` unconditionally overwrites the status on completion, so an
 * early `failed` self-corrects to `completed` rather than staying wrong.
 */
export async function generateBatchInvoices(
  sql: Sql,
  schoolId: string,
  params: GenerateBatchInvoicesJobData,
  envBaseUrl: string | undefined,
  envApiKey: string | undefined,
  isFinalAttempt: boolean,
): Promise<BatchInvoiceResult> {
  try {
    await markBatchProcessing(sql, schoolId, params.batchId);
    const items = await loadPendingItems(sql, schoolId, params.batchId);

    if (items.length === 0) {
      await markBatchTerminal(sql, schoolId, params.batchId, "completed");
      return { total: 0, succeeded: 0, alreadyExisted: 0, failed: [] };
    }

    const concurrency = 10;
    const results = await runConcurrent(
      items,
      (item) =>
        generateAndRecord(sql, schoolId, params.batchId, item, params, envBaseUrl, envApiKey),
      concurrency,
      (item) => item.student_id,
    );

    await markBatchTerminal(sql, schoolId, params.batchId, "completed");

    const succeeded = results.filter((r) => r.status === "created").length;
    const alreadyExisted = results.filter((r) => r.status === "already_exists").length;
    const failed = results
      .filter((r) => r.status === "failed")
      .map((r) => ({ studentId: r.studentId, error: r.error ?? "Unknown error" }));

    return { total: items.length, succeeded, alreadyExisted, failed };
  } catch (error) {
    if (isFinalAttempt) {
      // Best-effort: if this secondary write also fails, the batch is left `processing` rather
      // than wrongly `failed` -- the original error (thrown below) is what BullMQ acts on either way.
      await markBatchTerminal(sql, schoolId, params.batchId, "failed").catch(() => undefined);
    }
    throw error;
  }
}
