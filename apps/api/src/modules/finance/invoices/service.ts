/**
 * Invoice list/detail and batch-generation gateway (ST-202).
 *
 * Reads come from `app.invoice_cache` — the same webhook-fed read model
 * `../invoices/projection.ts` writes — never from ERPNext directly, so the list and detail screens
 * render even while ERPNext is briefly unavailable, matching the read posture
 * `fee-structures/service.ts` documents for its own cache.
 *
 * Batch generation itself does not call ERPNext from this module at all: `createInvoiceBatch` only
 * resolves the target student list and seeds `app.invoice_batches`/`app.invoice_batch_items`; the
 * actual per-student ERPNext calls happen in the worker (`apps/workers/.../billing/invoice.service.ts`,
 * job `GENERATE_BATCH_INVOICES`), which the route enqueues after this transaction commits.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { decodeKeysetCursor, encodeKeysetCursor } from "../../../lib/keyset-cursor";
import { schoolToday } from "../../../lib/school-today";
import { likeContains } from "../../../lib/sql/like";
import { classFilterSql } from "../class-scope";
import { formatMinorUnits } from "../currency";
import { phoneSearchPattern } from "../family-accounts/service";

import type {
  InvoiceBatchItemStatus,
  InvoiceBatchStatus,
  InvoicePaymentState,
  InvoiceStatus,
} from "./schemas";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface InvoiceRow {
  id: string;
  school_id: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  erpnext_docname: string;
  erpnext_status: string;
  total_amount: string;
  total_amount_minor: number;
  outstanding_amount: string;
  outstanding_amount_minor: number;
  currency: string;
  currency_minor_unit: number;
  issued_date: string;
  due_date: string | null;
  last_synced_at: Date;
  is_opening_balance: boolean;
  is_previous_year: boolean;
}

export interface InvoiceLine {
  fee_category: string;
  description: string | null;
  quantity: number;
  amount: number;
}

export interface InvoiceTax {
  description: string;
  rate: number | null;
  amount: number;
}

export interface InvoiceDetail extends InvoiceRow {
  lines: InvoiceLine[];
  net_total: number | null;
  taxes: InvoiceTax[];
  tax_registration_number: string | null;
}

export interface ListInvoicesParams {
  limit: number;
  cursor?: string;
  status?: InvoiceStatus;
  payment_state?: InvoicePaymentState;
  student_id?: string;
  grade_level_id?: string;
  section_id?: string;
  search?: string;
  issued_from?: string;
  issued_to?: string;
  due_from?: string;
  due_to?: string;
}

export interface InvoiceBatchRow {
  id: string;
  school_id: string;
  created_by: string;
  status: InvoiceBatchStatus;
  fee_structure_erpnext_name: string;
  fee_structure_title: string | null;
  period_title: string;
  due_date: string | null;
  target_class_ids: string[] | null;
  target_grades: InvoiceBatchTargetGrade[] | null;
  target_sections: InvoiceBatchTargetSection[] | null;
  total_count: number;
  succeeded_count: number;
  already_existed_count: number;
  failed_count: number;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

export interface InvoiceBatchTargetGrade {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface InvoiceBatchTargetSection extends InvoiceBatchTargetGrade {
  grade_name: string;
  grade_name_ar: string | null;
}

export interface InvoiceBatchItemRow {
  id: string;
  batch_id: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  status: InvoiceBatchItemStatus;
  erpnext_docname: string | null;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface CreateInvoiceBatchParams {
  fee_structure_erpnext_name: string;
  period_title: string;
  due_date?: string;
  /** A payment plan's due dates; the batch's own due date is then the last of them. */
  installment_due_dates?: string[];
  target_class_ids?: string[];
  target_grade_level_ids?: string[];
  target_section_ids?: string[];
  /** Already resolved by the caller with `resolveBillableStudentIds` (finance/students/service.ts). */
  student_ids: string[];
}

const MAX_BATCH_TARGET_STUDENTS = 5000;

// ---------------------------------------------------------------------------
// Row shaping
// ---------------------------------------------------------------------------

const INVOICE_COLUMNS = `
  ic.id,
  ic.school_id,
  ic.student_id,
  s.first_name,
  s.last_name,
  s.admission_number,
  ic.erpnext_docname,
  ic.erpnext_status,
  ic.total_amount_minor,
  ic.outstanding_amount_minor,
  cur.code AS currency,
  cur.minor_unit AS currency_minor_unit,
  ic.issued_date::text AS issued_date,
  ic.due_date::text AS due_date,
  ic.last_synced_at,
  ic.erpnext_payload,
  coalesce(ic.erpnext_payload ->> 'is_opening', 'No') = 'Yes' AS is_opening_balance,
  app.invoice_is_previous_year(ic.school_id, ic.academic_year_id, ic.issued_date,
                               ic.erpnext_payload) AS is_previous_year
`;

interface RawInvoiceRow {
  id: string;
  school_id: string;
  student_id: string;
  first_name: string;
  last_name: string;
  admission_number: string;
  erpnext_docname: string;
  erpnext_status: string;
  total_amount_minor: string | number;
  outstanding_amount_minor: string | number;
  currency: string;
  currency_minor_unit: number;
  issued_date: string;
  due_date: string | null;
  last_synced_at: Date;
  erpnext_payload: unknown;
  is_opening_balance?: boolean;
  is_previous_year?: boolean;
}

function parseInvoiceRow(row: RawInvoiceRow): InvoiceRow {
  const minorUnit = row.currency_minor_unit;
  const totalMinor = BigInt(row.total_amount_minor);
  const outstandingMinor = BigInt(row.outstanding_amount_minor);

  return {
    id: row.id,
    school_id: row.school_id,
    student_id: row.student_id,
    student_name: [row.first_name, row.last_name].filter(Boolean).join(" "),
    admission_number: row.admission_number,
    erpnext_docname: row.erpnext_docname,
    erpnext_status: row.erpnext_status,
    total_amount: formatMinorUnits(totalMinor, minorUnit),
    total_amount_minor: Number(totalMinor),
    outstanding_amount: formatMinorUnits(outstandingMinor, minorUnit),
    outstanding_amount_minor: Number(outstandingMinor),
    currency: row.currency,
    currency_minor_unit: minorUnit,
    issued_date: row.issued_date,
    due_date: row.due_date,
    last_synced_at: row.last_synced_at,
    is_opening_balance: row.is_opening_balance === true,
    is_previous_year: row.is_previous_year === true,
  };
}

/**
 * ERPNext Sales Invoice Item fields, defensively read. `erpnext_payload.items` is ERPNext's own
 * document, not something this gateway schemas — an item missing `item_code` is dropped rather than
 * guessed at, matching `projection.ts`'s "refuse to guess" posture for the invoice as a whole.
 */
export function parseInvoiceLines(payload: unknown): InvoiceLine[] {
  if (payload === null || typeof payload !== "object") return [];
  const items = (payload as Record<string, unknown>).items;
  if (!Array.isArray(items)) return [];

  const lines: InvoiceLine[] = [];
  for (const item of items) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const feeCategory = record.item_code ?? record.item_name;
    const amount = record.amount ?? record.rate;
    if (typeof feeCategory !== "string" || !feeCategory) continue;
    if (typeof amount !== "number" && typeof amount !== "string") continue;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount)) continue;

    lines.push({
      fee_category: feeCategory,
      description: typeof record.description === "string" ? record.description : null,
      quantity: typeof record.qty === "number" ? record.qty : 1,
      amount: numericAmount,
    });
  }
  return lines;
}

/**
 * ERPNext Sales Taxes and Charges rows (`erpnext_payload.taxes`), read as defensively as the lines.
 * A row with no usable `tax_amount` is dropped.
 */
export function parseInvoiceTaxes(payload: unknown): {
  net_total: number | null;
  taxes: InvoiceTax[];
} {
  if (payload === null || typeof payload !== "object") return { net_total: null, taxes: [] };
  const record = payload as Record<string, unknown>;
  const net = Number(record.net_total);
  const rows = Array.isArray(record.taxes) ? record.taxes : [];

  const taxes: InvoiceTax[] = [];
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const tax = row as Record<string, unknown>;
    const amount = Number(tax.tax_amount);
    if (!Number.isFinite(amount)) continue;
    const rate = Number(tax.rate);
    taxes.push({
      description:
        typeof tax.description === "string" && tax.description
          ? tax.description
          : String(tax.account_head ?? "Tax"),
      rate: Number.isFinite(rate) ? rate : null,
      amount,
    });
  }
  return { net_total: record.net_total === undefined || !Number.isFinite(net) ? null : net, taxes };
}

// ---------------------------------------------------------------------------
// Invoice list / detail
// ---------------------------------------------------------------------------

/** `AND`-clause for one payment state; drafts and cancelled invoices are in none. */
function paymentStateSql(tx: TransactionSql, state: InvoicePaymentState | undefined) {
  if (!state) return tx``;
  const live = tx`AND lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')`;
  switch (state) {
    case "unpaid":
      return tx`${live} AND ic.outstanding_amount_minor > 0
        AND ic.outstanding_amount_minor >= ic.total_amount_minor`;
    case "partly_paid":
      return tx`${live} AND ic.outstanding_amount_minor > 0
        AND ic.outstanding_amount_minor < ic.total_amount_minor`;
    case "paid":
      return tx`${live} AND ic.outstanding_amount_minor <= 0`;
    case "overdue":
      return tx`${live} AND ic.outstanding_amount_minor > 0 AND ic.due_date < app.school_today()`;
  }
}

/**
 * Paginated invoices for a school. **Exact-match fast path**: when `search` is given, this first
 * runs a single point lookup on `erpnext_docname` — the invoice number — which hits
 * `uq_invoice_cache_school_erpnext_docname` (migration 000015) as an index equality scan, no join,
 * no `ILIKE`. Only when that finds nothing does it fall back to a joined, paginated `ILIKE` search
 * over the student's name/admission number. The two are genuinely separate queries (not one `OR`
 * clause left to the planner), so "search by number" stays fast regardless of table size. The
 * fallback also matches the family's name and, for a phone-shaped term, a guardian's phone digits.
 */
export async function listInvoices(
  tx: TransactionSql,
  schoolId: string,
  params: ListInvoicesParams,
): Promise<{ rows: InvoiceRow[]; next_cursor: string | null }> {
  if (params.search) {
    const statusFilter = params.status ? tx` AND ic.erpnext_status = ${params.status}` : tx``;

    const [exact] = await tx<RawInvoiceRow[]>`
      SELECT ${tx.unsafe(INVOICE_COLUMNS)}
      FROM app.invoice_cache ic
      JOIN app.students s ON s.id = ic.student_id AND s.school_id = ic.school_id
      JOIN app.currencies cur ON cur.id = ic.currency_id
      WHERE ic.school_id = ${schoolId}::uuid
        AND ic.erpnext_docname = ${params.search}
        ${statusFilter}
        ${paymentStateSql(tx, params.payment_state)}
        ${classFilterSql(tx, schoolId, tx`ic.student_id`, params)}
    `;
    if (exact) {
      return { rows: [parseInvoiceRow(exact)], next_cursor: null };
    }
  }

  const statusFilter = params.status ? tx` AND ic.erpnext_status = ${params.status}` : tx``;
  const studentFilter = params.student_id
    ? tx` AND ic.student_id = ${params.student_id}::uuid`
    : tx``;
  const phonePattern = params.search ? phoneSearchPattern(params.search) : null;
  const searchFilter = params.search
    ? tx` AND (
        s.first_name ILIKE ${likeContains(params.search)}
        OR s.last_name ILIKE ${likeContains(params.search)}
        OR s.first_name || ' ' || s.last_name ILIKE ${likeContains(params.search)}
        OR s.admission_number ILIKE ${likeContains(params.search)}
        OR EXISTS (
          SELECT 1
          FROM app.parent_child_links AS link
          JOIN app.families AS family
            ON family.id = link.family_id AND family.school_id = link.school_id
          WHERE link.school_id = ic.school_id AND link.student_id = ic.student_id
            AND family.display_name ILIKE ${likeContains(params.search)}
        )
        ${
          phonePattern
            ? tx`OR EXISTS (
                SELECT 1
                FROM app.parent_child_links AS link
                JOIN app.users AS guardian
                  ON guardian.id = link.parent_user_id AND guardian.school_id = link.school_id
                WHERE link.school_id = ic.school_id AND link.student_id = ic.student_id
                  AND regexp_replace(coalesce(guardian.phone, ''), '[^0-9]', '', 'g')
                    LIKE ${phonePattern}
              )`
            : tx``
        }
      )`
    : tx``;
  const paymentStateFilter = paymentStateSql(tx, params.payment_state);
  const classFilter = classFilterSql(tx, schoolId, tx`ic.student_id`, params);
  // Inclusive on both ends. An invoice with no due date never matches a due-date bound.
  const issuedFrom = params.issued_from
    ? tx` AND ic.issued_date >= ${params.issued_from}::date`
    : tx``;
  const issuedTo = params.issued_to ? tx` AND ic.issued_date <= ${params.issued_to}::date` : tx``;
  const dueFrom = params.due_from ? tx` AND ic.due_date >= ${params.due_from}::date` : tx``;
  const dueTo = params.due_to ? tx` AND ic.due_date <= ${params.due_to}::date` : tx``;
  const dateFilter = tx`${issuedFrom}${issuedTo}${dueFrom}${dueTo}`;
  const cursorFilter = params.cursor
    ? (() => {
        const { created_at, id } = decodeKeysetCursor(params.cursor!);
        return tx` AND (ic.last_synced_at, ic.id) < (COALESCE((SELECT k.last_synced_at FROM app.invoice_cache k WHERE k.id = ${id}::uuid), ${created_at}::timestamptz), ${id}::uuid)`;
      })()
    : tx``;

  const limit = params.limit + 1;

  const rows = await tx<RawInvoiceRow[]>`
    SELECT ${tx.unsafe(INVOICE_COLUMNS)}
    FROM app.invoice_cache ic
    JOIN app.students s ON s.id = ic.student_id AND s.school_id = ic.school_id
    JOIN app.currencies cur ON cur.id = ic.currency_id
    WHERE ic.school_id = ${schoolId}::uuid
      ${statusFilter}
      ${studentFilter}
      ${searchFilter}
      ${paymentStateFilter}
      ${classFilter}
      ${dateFilter}
      ${cursorFilter}
    ORDER BY ic.last_synced_at DESC, ic.id DESC
    LIMIT ${limit}
  `;

  const hasMore = rows.length > params.limit;
  const sliced = hasMore ? rows.slice(0, params.limit) : rows;
  const lastRow = sliced[sliced.length - 1];
  const next_cursor =
    hasMore && lastRow ? encodeKeysetCursor(lastRow.last_synced_at, lastRow.id) : null;

  return { rows: sliced.map(parseInvoiceRow), next_cursor };
}

export async function getInvoiceDetail(
  tx: TransactionSql,
  schoolId: string,
  invoiceId: string,
): Promise<InvoiceDetail> {
  const [row] = await tx<RawInvoiceRow[]>`
    SELECT ${tx.unsafe(INVOICE_COLUMNS)}
    FROM app.invoice_cache ic
    JOIN app.students s ON s.id = ic.student_id AND s.school_id = ic.school_id
    JOIN app.currencies cur ON cur.id = ic.currency_id
    WHERE ic.id = ${invoiceId}::uuid AND ic.school_id = ${schoolId}::uuid
  `;

  if (!row) {
    throw new CodedHttpException(404, ERROR_CODES.INVOICE_NOT_FOUND, "Invoice not found");
  }

  // The school's registration number as it stands now: it identifies the school, not this
  // invoice's tax, so a later correction to it is meant to show on reprints.
  const [tax] = await tx<{ registration_number: string | null }[]>`
    SELECT registration_number FROM app.school_tax_settings WHERE school_id = ${schoolId}::uuid
  `;

  return {
    ...parseInvoiceRow(row),
    lines: parseInvoiceLines(row.erpnext_payload),
    ...parseInvoiceTaxes(row.erpnext_payload),
    tax_registration_number: tax?.registration_number ?? null,
  };
}

// ---------------------------------------------------------------------------
// Batch generation
// ---------------------------------------------------------------------------

function parseBatchRow(row: Record<string, unknown>): InvoiceBatchRow {
  return {
    id: row.id as string,
    school_id: row.school_id as string,
    created_by: row.created_by as string,
    status: row.status as InvoiceBatchStatus,
    fee_structure_erpnext_name: row.fee_structure_erpnext_name as string,
    fee_structure_title: (row.fee_structure_title as string | null | undefined) ?? null,
    period_title: row.period_title as string,
    due_date: row.due_date as string | null,
    target_class_ids: row.target_class_ids as string[] | null,
    target_grades: (row.target_grades as InvoiceBatchTargetGrade[] | null | undefined) ?? null,
    target_sections:
      (row.target_sections as InvoiceBatchTargetSection[] | null | undefined) ?? null,
    total_count: row.total_count as number,
    succeeded_count: row.succeeded_count as number,
    already_existed_count: row.already_existed_count as number,
    failed_count: row.failed_count as number,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
    completed_at: row.completed_at as Date | null,
  };
}

// `target_class_ids` is read via a correlated subquery against the junction table
// app.invoice_batch_target_classes (see migration 000107's doc comment for why it's a junction
// table rather than an array column), and the grade and section targets, with their names, from
// 000304's tables the same way — only valid once those rows exist, so createInvoiceBatch reads its
// new batch back through getInvoiceBatch rather than RETURNING it. Grade and section names are
// readable by every role (000147), finance included.
const BATCH_COLUMNS = `
  ib.id, ib.school_id, ib.created_by, ib.status, ib.fee_structure_erpnext_name, ib.period_title,
  (SELECT fsc.title FROM app.fee_structure_cache fsc
     WHERE fsc.school_id = ib.school_id AND fsc.erpnext_docname = ib.fee_structure_erpnext_name)
    AS fee_structure_title,
  ib.due_date::text AS due_date,
  (SELECT array_agg(itc.class_id ORDER BY itc.class_id)
     FROM app.invoice_batch_target_classes itc
     WHERE itc.batch_id = ib.id) AS target_class_ids,
  (SELECT json_agg(json_build_object('id', g.id, 'name', g.name, 'name_ar', g.name_ar)
                   ORDER BY g.sort_order, g.name, g.id)
     FROM app.invoice_batch_target_grades itg
     JOIN app.grade_levels g ON g.id = itg.grade_level_id AND g.school_id = itg.school_id
     WHERE itg.batch_id = ib.id) AS target_grades,
  (SELECT json_agg(json_build_object('id', sec.id, 'name', sec.name, 'name_ar', sec.name_ar,
                                     'grade_name', g.name, 'grade_name_ar', g.name_ar)
                   ORDER BY g.sort_order, g.name, sec.name, sec.id)
     FROM app.invoice_batch_target_sections its
     JOIN app.sections sec ON sec.id = its.section_id AND sec.school_id = its.school_id
     JOIN app.grade_levels g ON g.id = sec.grade_level_id AND g.school_id = sec.school_id
     WHERE its.batch_id = ib.id) AS target_sections,
  ib.total_count, ib.succeeded_count, ib.already_existed_count, ib.failed_count,
  ib.created_at, ib.updated_at, ib.completed_at
`;

/**
 * Create a batch generation run for the already-resolved target students: inserts the `invoice_batches`
 * header, one `invoice_batch_target_classes` / `_grades` / `_sections` row per targeted class,
 * grade or section (if any), and one `pending`
 * `invoice_batch_items` row per student, then returns the batch. Does not enqueue the worker job —
 * the route does that after this transaction commits, so a job is never dispatched for a batch
 * whose insert then rolls back.
 */
export async function createInvoiceBatch(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  params: CreateInvoiceBatchParams,
): Promise<InvoiceBatchRow> {
  const studentIds = params.student_ids;

  if (studentIds.length === 0) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.INVOICE_BATCH_NO_STUDENTS,
      "No students matched the batch's target filters",
    );
  }
  if (studentIds.length > MAX_BATCH_TARGET_STUDENTS) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.INVOICE_BATCH_TOO_LARGE,
      `Batch would target ${studentIds.length} students; the maximum is ${MAX_BATCH_TARGET_STUDENTS}`,
    );
  }

  const plan = [...(params.installment_due_dates ?? [])].sort();
  const today = await schoolToday(tx);
  if (plan.length > 0 && plan[0]! < today) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Instalment due dates cannot be before today",
    );
  }
  // ERPNext refuses an invoice due before its posting date (today), so a past due date would only
  // fail every student's invoice one by one after the batch was accepted.
  if (params.due_date && params.due_date < today) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The due date cannot be before today",
    );
  }
  const dueDate = plan.at(-1) ?? params.due_date ?? null;

  const [batch] = await tx<{ id: string }[]>`
    INSERT INTO app.invoice_batches (
      school_id, created_by, fee_structure_erpnext_name, period_title, due_date, total_count
    ) VALUES (
      ${schoolId}::uuid,
      ${userId}::uuid,
      ${params.fee_structure_erpnext_name},
      ${params.period_title},
      ${dueDate},
      ${studentIds.length}
    )
    RETURNING id
  `;
  if (!batch) {
    throw new CodedHttpException(500, ERROR_CODES.VALIDATION_FAILED, "Failed to create batch");
  }
  const batchId = batch.id;

  if (params.target_class_ids && params.target_class_ids.length > 0) {
    await tx`
      INSERT INTO app.invoice_batch_target_classes (batch_id, school_id, class_id)
      SELECT ${batchId}::uuid, ${schoolId}::uuid, class_id
      FROM unnest(${params.target_class_ids}::uuid[]) AS class_id
    `;
  }

  const gradeLevelIds = [...new Set(params.target_grade_level_ids ?? [])];
  if (gradeLevelIds.length > 0) {
    await tx`
      INSERT INTO app.invoice_batch_target_grades (batch_id, school_id, grade_level_id)
      SELECT ${batchId}::uuid, ${schoolId}::uuid, grade_level_id
      FROM unnest(${gradeLevelIds}::uuid[]) AS grade_level_id
    `;
  }
  const sectionIds = [...new Set(params.target_section_ids ?? [])];
  if (sectionIds.length > 0) {
    await tx`
      INSERT INTO app.invoice_batch_target_sections (batch_id, school_id, section_id)
      SELECT ${batchId}::uuid, ${schoolId}::uuid, section_id
      FROM unnest(${sectionIds}::uuid[]) AS section_id
    `;
  }

  await tx`
    INSERT INTO app.invoice_batch_items (batch_id, school_id, student_id)
    SELECT ${batchId}::uuid, ${schoolId}::uuid, student_id
    FROM unnest(${studentIds}::uuid[]) AS student_id
  `;

  // Read back with the targets' names, as the list and detail serve it.
  return getInvoiceBatch(tx, schoolId, batchId);
}

export async function listInvoiceBatches(
  tx: TransactionSql,
  schoolId: string,
  params: { limit: number; cursor?: string },
): Promise<{ rows: InvoiceBatchRow[]; next_cursor: string | null }> {
  const cursorFilter = params.cursor
    ? (() => {
        const { created_at, id } = decodeKeysetCursor(params.cursor!);
        return tx` AND (created_at, id) < (COALESCE((SELECT k.created_at FROM app.invoice_batches k WHERE k.id = ${id}::uuid), ${created_at}::timestamptz), ${id}::uuid)`;
      })()
    : tx``;

  const limit = params.limit + 1;

  const rows = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(BATCH_COLUMNS)}
    FROM app.invoice_batches ib
    WHERE ib.school_id = ${schoolId}::uuid
      ${cursorFilter}
    ORDER BY ib.created_at DESC, ib.id DESC
    LIMIT ${limit}
  `;

  const hasMore = rows.length > params.limit;
  const sliced = hasMore ? rows.slice(0, params.limit) : rows;
  const lastRow = sliced[sliced.length - 1];
  const next_cursor =
    hasMore && lastRow
      ? encodeKeysetCursor(lastRow.created_at as Date, lastRow.id as string)
      : null;

  return { rows: sliced.map(parseBatchRow), next_cursor };
}

export async function getInvoiceBatch(
  tx: TransactionSql,
  schoolId: string,
  batchId: string,
): Promise<InvoiceBatchRow> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(BATCH_COLUMNS)}
    FROM app.invoice_batches ib
    WHERE ib.id = ${batchId}::uuid AND ib.school_id = ${schoolId}::uuid
  `;
  if (!row) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.INVOICE_BATCH_NOT_FOUND,
      "Invoice batch not found",
    );
  }
  return parseBatchRow(row);
}

export async function getInvoiceBatchItems(
  tx: TransactionSql,
  schoolId: string,
  batchId: string,
  params: { limit: number; cursor?: string; status?: InvoiceBatchItemStatus },
): Promise<{ rows: InvoiceBatchItemRow[]; next_cursor: string | null }> {
  // Confirms the batch exists (and belongs to this school) before paging its items, matching
  // `getBulkInviteRecipients`'s shape in bulk-invite-service.ts.
  await getInvoiceBatch(tx, schoolId, batchId);

  const statusFilter = params.status
    ? tx` AND ibi.status = ${params.status}::app.invoice_batch_item_status`
    : tx``;
  const cursorFilter = params.cursor
    ? (() => {
        const { created_at, id } = decodeKeysetCursor(params.cursor!);
        return tx` AND (ibi.created_at, ibi.id) < (COALESCE((SELECT k.created_at FROM app.invoice_batch_items k WHERE k.id = ${id}::uuid), ${created_at}::timestamptz), ${id}::uuid)`;
      })()
    : tx``;

  const limit = params.limit + 1;

  const rows = await tx<
    {
      id: string;
      batch_id: string;
      student_id: string;
      first_name: string;
      last_name: string;
      admission_number: string;
      status: InvoiceBatchItemStatus;
      erpnext_docname: string | null;
      error_message: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    SELECT ibi.id, ibi.batch_id, ibi.student_id,
           s.first_name, s.last_name, s.admission_number,
           ibi.status, ibi.erpnext_docname, ibi.error_message,
           ibi.created_at, ibi.updated_at
    FROM app.invoice_batch_items ibi
    JOIN app.students s ON s.id = ibi.student_id AND s.school_id = ibi.school_id
    WHERE ibi.batch_id = ${batchId}::uuid
      AND ibi.school_id = ${schoolId}::uuid
      ${statusFilter}
      ${cursorFilter}
    ORDER BY ibi.created_at DESC, ibi.id DESC
    LIMIT ${limit}
  `;

  const hasMore = rows.length > params.limit;
  const sliced = hasMore ? rows.slice(0, params.limit) : rows;
  const lastRow = sliced[sliced.length - 1];
  const next_cursor =
    hasMore && lastRow ? encodeKeysetCursor(lastRow.created_at, lastRow.id) : null;

  return {
    rows: sliced.map((row) => ({
      id: row.id,
      batch_id: row.batch_id,
      student_id: row.student_id,
      student_name: [row.first_name, row.last_name].filter(Boolean).join(" "),
      admission_number: row.admission_number,
      status: row.status,
      erpnext_docname: row.erpnext_docname,
      error_message: row.error_message,
      created_at: row.created_at,
      updated_at: row.updated_at,
    })),
    next_cursor,
  };
}
