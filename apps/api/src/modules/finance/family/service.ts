/**
 * Family financial view aggregation (ST-127).
 *
 * A parent-facing household read: all linked children's invoices, fee-schedule installments, and
 * payment receipts, served from the local read models — `invoice_cache`, `installment_cache`,
 * `payment_cache` — with no ERPNext round trip. ERPNext remains the system of record; the daily
 * reconciliation job (ST-122) keeps the installment arm aligned, and the webhook projections keep
 * the invoice and payment arms fed. This module only reads and presents.
 *
 * ## Where the totals come from
 *
 * Household and per-student balances are derived from `invoice_cache` rows: `total` is billed,
 * `outstanding` is what ERPNext reports remaining, and `paid` is the difference. Receipts are
 * listed but deliberately NOT summed into the balance — an invoice's `outstanding` already reflects
 * every submitted Payment Entry, so adding receipt amounts would count the same money twice.
 *
 * ## Currency grouping
 *
 * Totals are accumulated in minor units (bigint) and grouped by ISO currency code, because JOD is
 * the currency in practice but summing across currencies would be wrong money. The exponent comes
 * from `app.currencies`, never assumed to be 2 (see `currency.ts`).
 *
 * ## Which invoices
 *
 * Every live (submitted, not cancelled) invoice for the child, whatever raised it: a billing batch,
 * an opening balance, a late fee. Drafts and cancelled invoices are left out, as in every officer
 * view; a cancelled invoice keeps its total with nothing outstanding and would otherwise read as
 * paid. The full-tuition figures (this year, previous balance, overdue, next due) are worked out in
 * `tuition.ts`.
 */

import {
  invoiceOfInstalmentKey,
  isInvoiceInstalmentKey,
  loadSiblingDiscountRule,
  loadSiblingStandings,
  siblingPercentageFor,
} from "@studafy/billing";

import { formatMinorUnits } from "../currency";
import { receiptUrlFor } from "../receipts/url";
import { studentAiLinesFor, toFamilyStudentAiLine } from "../student-ai/service";

import {
  feeBreakdown,
  instalmentStatusOn,
  invoiceDiscountMinor,
  invoiceLines,
  isOpeningInvoice,
  overdueMinorOf,
  paymentStatusOf,
  summarizeTuition,
} from "./tuition";

import type {
  FamilyAcademicYear,
  FamilyDiscountSource,
  FamilyFinancialViewResponse,
  FamilyInstallmentSummary,
  FamilyInvoiceSummary,
  FamilyPresentation,
  FamilyStudentSection,
} from "./schemas";
import type { TuitionInvoice } from "./tuition";
import type { SupportedLocale } from "../../../middleware/locale";
import type { TransactionSql } from "postgres";

interface InvoiceCacheRow {
  id: string;
  student_id: string;
  erpnext_docname: string;
  erpnext_status: string;
  issued_date: string;
  due_date: string | null;
  total_amount_minor: bigint;
  outstanding_amount_minor: bigint;
  currency: string;
  currency_minor_unit: number;
  last_synced_at: Date;
  items: unknown;
  discount_amount: string | null;
  is_opening: string | null;
  period_title: string | null;
  academic_year_id: string | null;
  academic_year_name: string | null;
  academic_year_starts_on: string | null;
  is_opening_balance: boolean;
  is_previous_year: boolean;
}

interface InstallmentCacheRow {
  student_id: string;
  erpnext_fee_schedule_id: string;
  fee_structure_id: string | null;
  due_date: string;
  total_amount_minor: bigint;
  paid_amount_minor: bigint;
  outstanding_amount_minor: bigint;
  currency: string;
  currency_minor_unit: number;
  status: "pending" | "partially_paid" | "paid" | "overdue";
  synced_at: Date;
}

type PaymentCacheStatus = "pending" | "confirmed" | "failed" | "reversed";
type PaymentMode = "cash" | "bank_transfer" | "card_external" | "cheque";

interface PaymentCacheRow {
  student_id: string;
  id: string;
  erpnext_docname: string;
  erpnext_invoice_id: string | null;
  amount_minor: bigint;
  currency: string;
  currency_minor_unit: number;
  payment_mode: PaymentMode | null;
  status: PaymentCacheStatus;
  erpnext_status: string;
  receipt_url: string | null;
  payment_date: string;
  confirmed_at: Date | null;
  last_synced_at: Date;
}

interface TotalsEntry {
  minorUnit: number;
  total: bigint;
  paid: bigint;
  outstanding: bigint;
  previousYears: bigint;
}

function toMinor(value: string | number): bigint {
  return BigInt(value);
}

function toNullableString(value: unknown): string | null {
  return value == null ? null : String(value);
}

function toDate(value: unknown): Date {
  return new Date(value as string | number | Date);
}

function parseInvoiceRow(raw: Record<string, unknown>): InvoiceCacheRow {
  return {
    id: String(raw.id),
    student_id: String(raw.student_id),
    erpnext_docname: String(raw.erpnext_docname),
    erpnext_status: String(raw.erpnext_status),
    issued_date: String(raw.issued_date),
    due_date: toNullableString(raw.due_date),
    total_amount_minor: toMinor(raw.total_amount_minor as string | number),
    outstanding_amount_minor: toMinor(raw.outstanding_amount_minor as string | number),
    currency: String(raw.currency),
    currency_minor_unit: Number(raw.currency_minor_unit),
    last_synced_at: toDate(raw.last_synced_at),
    items: raw.items ?? null,
    discount_amount: toNullableString(raw.discount_amount),
    is_opening: toNullableString(raw.is_opening),
    period_title: toNullableString(raw.period_title),
    academic_year_id: toNullableString(raw.academic_year_id),
    academic_year_name: toNullableString(raw.academic_year_name),
    academic_year_starts_on: toNullableString(raw.academic_year_starts_on),
    is_opening_balance: raw.is_opening_balance === true,
    is_previous_year: raw.is_previous_year === true,
  };
}

function parseInstallmentRow(raw: Record<string, unknown>): InstallmentCacheRow {
  return {
    student_id: String(raw.student_id),
    erpnext_fee_schedule_id: String(raw.erpnext_fee_schedule_id),
    fee_structure_id: toNullableString(raw.fee_structure_id),
    due_date: String(raw.due_date),
    total_amount_minor: toMinor(raw.total_amount_minor as string | number),
    paid_amount_minor: toMinor(raw.paid_amount_minor as string | number),
    outstanding_amount_minor: toMinor(raw.outstanding_amount_minor as string | number),
    currency: String(raw.currency),
    currency_minor_unit: Number(raw.currency_minor_unit),
    status: String(raw.status) as InstallmentCacheRow["status"],
    synced_at: toDate(raw.synced_at),
  };
}

function parsePaymentRow(raw: Record<string, unknown>): PaymentCacheRow {
  return {
    student_id: String(raw.student_id),
    id: String(raw.id),
    erpnext_docname: String(raw.erpnext_docname),
    erpnext_invoice_id: toNullableString(raw.erpnext_invoice_id),
    amount_minor: toMinor(raw.amount_minor as string | number),
    currency: String(raw.currency),
    currency_minor_unit: Number(raw.currency_minor_unit),
    payment_mode: (raw.payment_mode == null
      ? null
      : String(raw.payment_mode)) as PaymentMode | null,
    status: String(raw.status) as PaymentCacheStatus,
    erpnext_status: String(raw.erpnext_status),
    receipt_url: toNullableString(raw.receipt_url),
    payment_date: String(raw.payment_date),
    confirmed_at: raw.confirmed_at == null ? null : toDate(raw.confirmed_at),
    last_synced_at: toDate(raw.last_synced_at),
  };
}

function addTotals(
  acc: Map<string, TotalsEntry>,
  currency: string,
  minorUnit: number,
  total: bigint,
  paid: bigint,
  outstanding: bigint,
  previousYears: bigint,
): void {
  const entry = acc.get(currency) ?? {
    minorUnit,
    total: 0n,
    paid: 0n,
    outstanding: 0n,
    previousYears: 0n,
  };
  entry.total += total;
  entry.paid += paid;
  entry.outstanding += outstanding;
  entry.previousYears += previousYears;
  acc.set(currency, entry);
}

function toCurrencyTotal(currency: string, entry: TotalsEntry) {
  return {
    currency,
    currency_minor_unit: entry.minorUnit,
    total_amount: formatMinorUnits(entry.total, entry.minorUnit),
    total_amount_minor: Number(entry.total),
    paid_amount: formatMinorUnits(entry.paid, entry.minorUnit),
    paid_amount_minor: Number(entry.paid),
    outstanding_amount: formatMinorUnits(entry.outstanding, entry.minorUnit),
    outstanding_amount_minor: Number(entry.outstanding),
    previous_years_outstanding: formatMinorUnits(entry.previousYears, entry.minorUnit),
    previous_years_outstanding_minor: Number(entry.previousYears),
  };
}

/** An invoice row as the tuition figures read it. */
function toTuitionInvoice(
  row: InvoiceCacheRow,
  instalments: InstallmentCacheRow[],
  currentYearStartsOn: string | null,
): TuitionInvoice {
  const payload = {
    items: row.items,
    discount_amount: row.discount_amount,
    is_opening: row.is_opening,
  };
  const minorUnit = row.currency_minor_unit;
  // Earlier than the year now running: an opening balance, an invoice for an earlier academic year,
  // or (with no year to go by) one issued before this year began.
  const yearStart = row.academic_year_starts_on ?? row.issued_date;
  const isPreviousBalance =
    row.is_previous_year ||
    isOpeningInvoice(payload) ||
    (currentYearStartsOn !== null && yearStart < currentYearStartsOn);
  return {
    currency: row.currency,
    minorUnit,
    totalMinor: row.total_amount_minor,
    outstandingMinor: row.outstanding_amount_minor,
    discountMinor: invoiceDiscountMinor(payload, minorUnit),
    dueDate: row.due_date,
    isPreviousBalance,
    lines: invoiceLines(payload, minorUnit),
    instalments: instalments.map((instalment) => ({
      dueDate: instalment.due_date,
      outstandingMinor: instalment.outstanding_amount_minor,
    })),
  };
}

function toInvoiceSummary(
  row: InvoiceCacheRow,
  tuition: TuitionInvoice,
  instalments: FamilyInstallmentSummary[],
  today: string,
  payRedirectBaseUrl: string | undefined,
): FamilyInvoiceSummary {
  const minorUnit = row.currency_minor_unit;
  const hasOutstanding = row.outstanding_amount_minor > 0n;
  const paid = row.total_amount_minor - row.outstanding_amount_minor;
  const gross = row.total_amount_minor + tuition.discountMinor;
  const overdue = overdueMinorOf(tuition, today);
  return {
    id: row.id,
    erpnext_docname: row.erpnext_docname,
    erpnext_status: row.erpnext_status,
    issued_date: row.issued_date,
    due_date: row.due_date,
    total_amount: formatMinorUnits(row.total_amount_minor, minorUnit),
    total_amount_minor: Number(row.total_amount_minor),
    outstanding_amount: formatMinorUnits(row.outstanding_amount_minor, minorUnit),
    outstanding_amount_minor: Number(row.outstanding_amount_minor),
    currency: row.currency,
    currency_minor_unit: minorUnit,
    is_opening_balance: row.is_opening_balance,
    is_previous_year: tuition.isPreviousBalance,
    pay_online_url: hasOutstanding
      ? buildPayOnlineUrl(payRedirectBaseUrl, row.erpnext_docname, row.student_id)
      : null,
    synced_at: row.last_synced_at.toISOString(),
    payment_status: paymentStatusOf(tuition, today),
    period_title: row.period_title,
    academic_year_id: row.academic_year_id,
    academic_year_name: row.academic_year_name,
    is_opening: isOpeningInvoice({ is_opening: row.is_opening }),
    is_previous_balance: tuition.isPreviousBalance,
    gross_amount: formatMinorUnits(gross, minorUnit),
    gross_amount_minor: Number(gross),
    discount_amount: formatMinorUnits(tuition.discountMinor, minorUnit),
    discount_amount_minor: Number(tuition.discountMinor),
    paid_amount: formatMinorUnits(paid, minorUnit),
    paid_amount_minor: Number(paid),
    overdue_amount: formatMinorUnits(overdue, minorUnit),
    overdue_amount_minor: Number(overdue),
    lines: tuition.lines.map((line) => ({
      item_code: line.itemCode,
      item_name: line.itemName,
      category: line.category,
      description: line.description,
      qty: line.qty,
      amount: formatMinorUnits(line.amountMinor, minorUnit),
      amount_minor: Number(line.amountMinor),
    })),
    installments: instalments,
    pdf_url: `/api/finance/invoices/${row.id}/pdf`,
  };
}

function toInstallmentSummary(
  row: InstallmentCacheRow,
  today: string,
  sequence: number | null,
): FamilyInstallmentSummary {
  const minorUnit = row.currency_minor_unit;
  const fromInvoice = isInvoiceInstalmentKey(row.erpnext_fee_schedule_id);
  return {
    erpnext_fee_schedule_id: row.erpnext_fee_schedule_id,
    fee_structure_id: row.fee_structure_id,
    due_date: row.due_date,
    total_amount: formatMinorUnits(row.total_amount_minor, minorUnit),
    total_amount_minor: Number(row.total_amount_minor),
    paid_amount: formatMinorUnits(row.paid_amount_minor, minorUnit),
    paid_amount_minor: Number(row.paid_amount_minor),
    outstanding_amount: formatMinorUnits(row.outstanding_amount_minor, minorUnit),
    outstanding_amount_minor: Number(row.outstanding_amount_minor),
    currency: row.currency,
    currency_minor_unit: minorUnit,
    status: instalmentStatusOn(row.status, row.due_date, row.outstanding_amount_minor, today),
    invoice_docname: fromInvoice ? invoiceOfInstalmentKey(row.erpnext_fee_schedule_id) : null,
    sequence,
    synced_at: row.synced_at.toISOString(),
  };
}

function toPaymentSummary(row: PaymentCacheRow) {
  const minorUnit = row.currency_minor_unit;
  return {
    id: row.id,
    erpnext_payment_entry_id: row.erpnext_docname,
    erpnext_invoice_id: row.erpnext_invoice_id,
    amount: formatMinorUnits(row.amount_minor, minorUnit),
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    currency_minor_unit: minorUnit,
    payment_mode: row.payment_mode,
    status: row.status,
    erpnext_status: row.erpnext_status,
    receipt_url: receiptUrlFor(row),
    payment_date: row.payment_date,
    confirmed_at: row.confirmed_at ? row.confirmed_at.toISOString() : null,
    last_synced_at: row.last_synced_at.toISOString(),
  };
}

/**
 * The pay-online redirect target for one outstanding invoice.
 *
 * Composition only — the gateway decides no business rule. The base URL is configuration
 * (`PAYMENT_REDIRECT_BASE_URL`), and the invoice/student identity is carried as query parameters
 * for the payment frontend to act on. Null when no base URL is configured.
 */
export function buildPayOnlineUrl(
  baseUrl: string | undefined,
  invoiceId: string,
  studentId: string,
): string | null {
  if (!baseUrl) return null;
  const url = new URL(baseUrl);
  url.searchParams.set("invoice", invoiceId);
  url.searchParams.set("student", studentId);
  return url.toString();
}

/**
 * The school year the tuition figures are for: the active one, else one not over yet (earliest
 * first), else the latest -- the same pick as the student accounts list (`students/accounts.ts`).
 */
async function currentAcademicYear(
  tx: TransactionSql,
  schoolId: string,
): Promise<FamilyAcademicYear | null> {
  const [year] = await tx<FamilyAcademicYear[]>`
    SELECT id, name, name_ar, starts_on::text AS starts_on, ends_on::text AS ends_on
    FROM app.academic_years
    WHERE school_id = ${schoolId}::uuid
    ORDER BY (status = 'active') DESC,
             (ends_on >= app.school_today()) DESC,
             CASE WHEN ends_on >= app.school_today() THEN starts_on END ASC,
             starts_on DESC
    LIMIT 1
  `;
  return year ?? null;
}

/**
 * The scholarships (approved awards of active scholarships) and the sibling discount the school
 * gives each child: the same sources the worker turns into an invoice's discount.
 */
async function discountSourcesFor(
  tx: TransactionSql,
  schoolId: string,
  studentIds: string[],
): Promise<Map<string, FamilyDiscountSource[]>> {
  const result = new Map<string, FamilyDiscountSource[]>();
  const add = (studentId: string, source: FamilyDiscountSource) => {
    const list = result.get(studentId) ?? [];
    list.push(source);
    result.set(studentId, list);
  };

  const awards = await tx<
    {
      student_id: string;
      name: string;
      discount_type: "percentage" | "fixed";
      percentage: string | null;
      amount_minor: string | null;
      currency: string | null;
      minor_unit: number | null;
      fee_category: string | null;
    }[]
  >`
    SELECT award.student_id, scholarship.name, scholarship.discount_type,
           scholarship.percentage::text AS percentage, scholarship.amount_minor::text AS amount_minor,
           currency.code AS currency, currency.minor_unit, scholarship.fee_category
    FROM app.scholarship_awards AS award
    JOIN app.scholarships AS scholarship
      ON scholarship.id = award.scholarship_id AND scholarship.school_id = award.school_id
    LEFT JOIN app.currencies AS currency ON currency.id = scholarship.currency_id
    WHERE award.school_id = ${schoolId}::uuid
      AND award.student_id = ANY(${studentIds}::uuid[])
      AND award.status = 'approved'
      AND scholarship.is_active
    ORDER BY scholarship.name, scholarship.id
  `;
  for (const award of awards) {
    const fixed = award.discount_type === "fixed" && award.amount_minor !== null;
    add(award.student_id, {
      kind: "scholarship",
      name: award.name,
      percentage: fixed ? null : award.percentage,
      amount: fixed ? formatMinorUnits(BigInt(award.amount_minor!), award.minor_unit ?? 3) : null,
      currency: fixed ? award.currency : null,
      fee_category: award.fee_category,
    });
  }

  const rule = await loadSiblingDiscountRule(tx, schoolId);
  if (rule?.is_enabled) {
    const standings = await loadSiblingStandings(tx, schoolId, studentIds);
    for (const studentId of studentIds) {
      const percentage = siblingPercentageFor(rule, standings.get(studentId));
      if (percentage === null) continue;
      add(studentId, {
        kind: "sibling",
        name: "",
        percentage,
        amount: null,
        currency: null,
        fee_category: rule.fee_category,
      });
    }
  }
  return result;
}

/**
 * Aggregate every cached finance record for the family's students into the view response.
 *
 * Access to the family must already have been resolved by the caller (see `familyCustomers` in
 * `../reports/service`); this function only reads rows it is given permission to read by tenant
 * RLS and the caller-supplied student set.
 */
export async function aggregateFamilyFinancialView(
  tx: TransactionSql,
  schoolId: string,
  familyId: string,
  studentIds: string[],
  locale: SupportedLocale,
  payRedirectBaseUrl: string | undefined,
): Promise<FamilyFinancialViewResponse> {
  const presentation: FamilyPresentation = {
    locale,
    direction: locale === "ar" ? "rtl" : "ltr",
    currency: "JOD",
    currency_precision: 3,
  };

  const reconciled = await tx<{ job_run_at: Date }[]>`
    SELECT job_run_at
    FROM app.finance_reconciliation_logs
    WHERE school_id = ${schoolId}::uuid
    ORDER BY job_run_at DESC
    LIMIT 1
  `;
  const reconciledAt = reconciled[0]?.job_run_at.toISOString() ?? null;
  const currentYear = await currentAcademicYear(tx, schoolId);

  if (studentIds.length === 0) {
    return {
      family_id: familyId,
      students: [],
      household_totals: [],
      household_tuition_summary: [],
      current_academic_year: currentYear,
      data_as_of: null,
      reconciled_at: reconciledAt,
      presentation,
    };
  }

  const [[{ today }], students, invoices, installments, payments] = await Promise.all([
    tx<{ today: string }[]>`SELECT app.school_today()::text AS today`,
    tx<{ id: string; admission_number: string; name: string }[]>`
      SELECT id, admission_number,
             coalesce(preferred_name, first_name) || ' ' || last_name AS name
      FROM app.students
      WHERE school_id = ${schoolId}::uuid AND id = ANY(${studentIds}::uuid[])
    `,
    // Where each invoice came from: the billing batch that raised it (its period title, and its
    // fee structure's academic year), else the academic year its issue date falls in.
    tx<Record<string, unknown>[]>`
      SELECT ic.id, ic.student_id, ic.erpnext_docname, ic.erpnext_status,
             ic.issued_date::text AS issued_date, ic.due_date::text AS due_date,
             ic.total_amount_minor, ic.outstanding_amount_minor,
             ic.last_synced_at, c.code AS currency, c.minor_unit AS currency_minor_unit,
             ic.erpnext_payload -> 'items' AS items,
             ic.erpnext_payload ->> 'discount_amount' AS discount_amount,
             ic.erpnext_payload ->> 'is_opening' AS is_opening,
             origin.period_title,
             year.id AS academic_year_id, year.name AS academic_year_name,
             year.starts_on::text AS academic_year_starts_on,
             coalesce(ic.erpnext_payload ->> 'is_opening', 'No') = 'Yes' AS is_opening_balance,
             app.invoice_is_previous_year(ic.school_id, ic.academic_year_id, ic.issued_date,
                                          ic.erpnext_payload) AS is_previous_year
      FROM app.invoice_cache AS ic
      JOIN app.currencies AS c ON c.id = ic.currency_id
      LEFT JOIN LATERAL (
        SELECT batch.period_title, structure.academic_year_id
        FROM app.invoice_batch_items AS item
        JOIN app.invoice_batches AS batch
          ON batch.id = item.batch_id AND batch.school_id = item.school_id
        LEFT JOIN app.fee_structure_cache AS structure
          ON structure.school_id = batch.school_id
         AND structure.erpnext_docname = batch.fee_structure_erpnext_name
        WHERE item.school_id = ic.school_id
          AND item.student_id = ic.student_id
          AND item.erpnext_docname = ic.erpnext_docname
        ORDER BY item.created_at DESC
        LIMIT 1
      ) AS origin ON true
      LEFT JOIN LATERAL (
        SELECT y.id, y.name, y.starts_on
        FROM app.academic_years AS y
        WHERE y.school_id = ic.school_id
          AND CASE
                -- The year billing stamped on the invoice (000290), else its fee structure's.
                WHEN ic.academic_year_id IS NOT NULL THEN y.id = ic.academic_year_id
                WHEN origin.academic_year_id IS NOT NULL THEN y.id = origin.academic_year_id
                ELSE ic.issued_date BETWEEN y.starts_on AND y.ends_on
              END
        ORDER BY y.starts_on DESC
        LIMIT 1
      ) AS year ON true
      WHERE ic.school_id = ${schoolId}::uuid AND ic.student_id = ANY(${studentIds}::uuid[])
        AND lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')
      ORDER BY ic.issued_date DESC, ic.erpnext_docname
    `,
    tx<Record<string, unknown>[]>`
      SELECT fsc.student_id, fsc.erpnext_fee_schedule_id, fsc.fee_structure_id,
             fsc.due_date::text AS due_date,
             fsc.total_amount_minor, fsc.paid_amount_minor, fsc.outstanding_amount_minor,
             fsc.status, fsc.synced_at, c.code AS currency, c.minor_unit AS currency_minor_unit
      FROM app.installment_cache AS fsc
      JOIN app.currencies AS c ON c.id = fsc.currency_id
      WHERE fsc.school_id = ${schoolId}::uuid AND fsc.student_id = ANY(${studentIds}::uuid[])
      ORDER BY fsc.due_date ASC, fsc.erpnext_fee_schedule_id
    `,
    tx<Record<string, unknown>[]>`
      SELECT pc.student_id, pc.id,
             pc.erpnext_docname, pc.erpnext_invoice_id,
             pc.amount_minor, pc.payment_mode, pc.status, pc.erpnext_status, pc.receipt_url,
             pc.payment_date::text AS payment_date, pc.confirmed_at, pc.last_synced_at,
             c.code AS currency, c.minor_unit AS currency_minor_unit
      FROM app.payment_cache AS pc
      JOIN app.currencies AS c ON c.id = pc.currency_id
      WHERE pc.school_id = ${schoolId}::uuid AND pc.student_id = ANY(${studentIds}::uuid[])
      ORDER BY pc.payment_date DESC, pc.erpnext_docname
    `,
  ]);

  // The Student AI line (000238): read after the caches, on the same transaction. Its row policy
  // limits a parent to their own children on top of the family scoping above.
  const studentAiLines = await studentAiLinesFor(tx, schoolId, studentIds);
  const discountSources = await discountSourcesFor(tx, schoolId, studentIds);

  const studentsById = new Map(students.map((student) => [student.id, student]));

  const invoiceRows = invoices.map(parseInvoiceRow);
  const installmentRows = installments.map(parseInstallmentRow);
  const paymentRows = payments.map(parsePaymentRow);

  // A plan's rows, by the invoice they belong to (already earliest due first).
  const plansByInvoice = new Map<string, InstallmentCacheRow[]>();
  for (const row of installmentRows) {
    if (!isInvoiceInstalmentKey(row.erpnext_fee_schedule_id)) continue;
    const docname = invoiceOfInstalmentKey(row.erpnext_fee_schedule_id);
    const plan = plansByInvoice.get(docname) ?? [];
    plan.push(row);
    plansByInvoice.set(docname, plan);
  }
  const sequenceOf = (row: InstallmentCacheRow): number | null => {
    if (!isInvoiceInstalmentKey(row.erpnext_fee_schedule_id)) return null;
    const plan = plansByInvoice.get(invoiceOfInstalmentKey(row.erpnext_fee_schedule_id)) ?? [];
    const index = plan.indexOf(row);
    return index < 0 ? null : index + 1;
  };
  const liveDocnames = new Set(invoiceRows.map((row) => row.erpnext_docname));

  const householdTotals = new Map<string, TotalsEntry>();
  const householdTuition: TuitionInvoice[] = [];
  const sections: FamilyStudentSection[] = [];
  const currentYearStartsOn = currentYear?.starts_on ?? null;

  for (const studentId of studentIds) {
    const studentInvoices = invoiceRows.filter((row) => row.student_id === studentId);
    // A plan row of an invoice that is no longer live (cancelled since) is not shown.
    const studentInstallments = installmentRows.filter(
      (row) =>
        row.student_id === studentId &&
        (!isInvoiceInstalmentKey(row.erpnext_fee_schedule_id) ||
          liveDocnames.has(invoiceOfInstalmentKey(row.erpnext_fee_schedule_id))),
    );
    const studentPayments = paymentRows.filter((row) => row.student_id === studentId);

    const studentTotals = new Map<string, TotalsEntry>();
    const studentTuition: TuitionInvoice[] = [];
    const invoiceSummaries: FamilyInvoiceSummary[] = [];
    for (const row of studentInvoices) {
      addTotals(
        studentTotals,
        row.currency,
        row.currency_minor_unit,
        row.total_amount_minor,
        row.total_amount_minor - row.outstanding_amount_minor,
        row.outstanding_amount_minor,
        0n,
      );
      const plan = plansByInvoice.get(row.erpnext_docname) ?? [];
      const tuition = toTuitionInvoice(row, plan, currentYearStartsOn);
      if (tuition.isPreviousBalance) {
        addTotals(
          studentTotals,
          row.currency,
          row.currency_minor_unit,
          0n,
          0n,
          0n,
          row.outstanding_amount_minor,
        );
      }
      studentTuition.push(tuition);
      invoiceSummaries.push(
        toInvoiceSummary(
          row,
          tuition,
          plan.map((instalment, index) => toInstallmentSummary(instalment, today, index + 1)),
          today,
          payRedirectBaseUrl,
        ),
      );
    }
    for (const [currency, entry] of studentTotals) {
      addTotals(
        householdTotals,
        currency,
        entry.minorUnit,
        entry.total,
        entry.paid,
        entry.outstanding,
        entry.previousYears,
      );
    }
    householdTuition.push(...studentTuition);

    const student = studentsById.get(studentId);
    sections.push({
      student_id: studentId,
      student_name: student?.name ?? "",
      customer_ids: student ? [student.admission_number] : [],
      invoices: invoiceSummaries,
      installments: studentInstallments.map((row) =>
        toInstallmentSummary(row, today, sequenceOf(row)),
      ),
      payments: studentPayments.map(toPaymentSummary),
      totals: [...studentTotals].map(([currency, entry]) => toCurrencyTotal(currency, entry)),
      tuition_summary: summarizeTuition(studentTuition, today),
      fee_breakdown: feeBreakdown(studentTuition),
      discount_sources: discountSources.get(studentId) ?? [],
      // Parents read this view: the line without any amount (the school tells them the price).
      student_ai_lines: (studentAiLines.get(studentId) ?? []).map(toFamilyStudentAiLine),
    });
  }

  const syncedTimes = [
    ...invoiceRows.map((row) => row.last_synced_at),
    ...installmentRows.map((row) => row.synced_at),
    ...paymentRows.map((row) => row.last_synced_at),
  ];
  const dataAsOf =
    syncedTimes.length > 0
      ? new Date(Math.max(...syncedTimes.map((d) => d.getTime()))).toISOString()
      : null;

  return {
    family_id: familyId,
    students: sections,
    household_totals: [...householdTotals].map(([currency, entry]) =>
      toCurrencyTotal(currency, entry),
    ),
    household_tuition_summary: summarizeTuition(householdTuition, today),
    current_academic_year: currentYear,
    data_as_of: dataAsOf,
    reconciled_at: reconciledAt,
    presentation,
  };
}
