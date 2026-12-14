/**
 * Instalments of a student's invoice: the rows of its ERPNext payment schedule, as
 * `app.installment_cache` holds them.
 *
 * A payment plan is not a separate ERPNext document. ERPNext's Fee Schedule bills a program or a
 * student group, never one student, so a plan is carried by the student's own Sales Invoice
 * instead: one `payment_schedule` row per due date, the amounts summing to the invoice's total.
 * apps/workers writes that schedule when it raises the invoice; this module turns an invoice into
 * its instalment rows, for apps/workers right after it raises one and for apps/api whenever it
 * re-projects one (the invoice webhook, the re-read after a payment or a credit note, the daily
 * reconciliation). Both must split and settle instalments the same way, which is why this is a
 * package and not a copy.
 *
 * - **Identity.** A row is `<invoice name>#<schedule row idx>` in `erpnext_fee_schedule_id`: the
 *   column predates this design (it held Fee Schedule names) and is the cache's unique key.
 * - **What is paid.** ERPNext only tracks a schedule row's own paid amount when payments name a
 *   payment term, which Studafy's payments do not. What the invoice has been paid (its total less
 *   its outstanding amount: payments and credit notes alike) is allocated to the rows earliest due
 *   date first, the way a parent's payments are applied to a plan.
 * - **Which invoices.** An invoice with a schedule of two or more rows is a plan. A single-row
 *   schedule is just a due date and is not projected, unless the caller raised it from a plan
 *   (`force`) or the invoice already has rows (a plan that was re-read).
 * - **Overdue.** Set only by the daily reconciliation (which also emits the overdue event once), so
 *   a re-projection keeps a row that is still owed `overdue` rather than resetting it.
 */

import type { TransactionSql } from "postgres";

export const INSTALMENT_KEY_SEPARATOR = "#";

export function instalmentKey(invoiceName: string, idx: number): string {
  return `${invoiceName}${INSTALMENT_KEY_SEPARATOR}${idx}`;
}

/** True for an `installment_cache` row that came from an invoice's payment schedule. */
export function isInvoiceInstalmentKey(key: string): boolean {
  return key.includes(INSTALMENT_KEY_SEPARATOR);
}

/** The invoice an instalment row belongs to. */
export function invoiceOfInstalmentKey(key: string): string {
  return key.slice(0, key.lastIndexOf(INSTALMENT_KEY_SEPARATOR));
}

/**
 * Split a total in minor units into `count` instalments that sum to it exactly: equal parts, the
 * few minor units left over going one each to the earliest instalments (1200.500 JOD over three
 * is 400.167, 400.167, 400.166).
 */
export function splitMinorEvenly(totalMinor: bigint, count: number): bigint[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`Cannot split into ${count} instalments`);
  }
  if (totalMinor < 0n) throw new RangeError("Cannot split a negative total");
  const parts = BigInt(count);
  const base = totalMinor / parts;
  const remainder = Number(totalMinor - base * parts);
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1n : 0n));
}

/** Decimal amount to minor units at the currency's own exponent (JOD's is 3). */
export function decimalToMinor(
  amount: number | string | null | undefined,
  minorUnit: number,
): bigint {
  const value = Number(amount ?? 0);
  if (!Number.isFinite(value)) return 0n;
  const scaled = value * 10 ** minorUnit;
  return BigInt(scaled < 0 ? -Math.round(-scaled) : Math.round(scaled));
}

/** Minor units back to the decimal ERPNext expects, at the currency's own precision. */
export function minorToDecimal(minor: bigint, minorUnit: number): number {
  return Number(minor) / 10 ** minorUnit;
}

/** The slice of a Sales Invoice this module reads. */
export interface InvoiceWithSchedule {
  name?: string | null;
  docstatus?: number | null;
  grand_total?: number | string | null;
  rounded_total?: number | string | null;
  outstanding_amount?: number | string | null;
  payment_schedule?: readonly InvoiceScheduleRow[] | null;
}

export interface InvoiceScheduleRow {
  idx?: number | null;
  due_date?: string | null;
  payment_amount?: number | string | null;
}

export type InstalmentStatus = "pending" | "partially_paid" | "paid";

export interface InstalmentProjection {
  key: string;
  due_date: string;
  total_minor: bigint;
  paid_minor: bigint;
  outstanding_minor: bigint;
  status: InstalmentStatus;
}

/** What ERPNext bills for the invoice: the rounded total unless rounding is off (0). */
function invoiceTotalMinor(invoice: InvoiceWithSchedule, minorUnit: number): bigint {
  const rounded = decimalToMinor(invoice.rounded_total, minorUnit);
  return rounded > 0n ? rounded : decimalToMinor(invoice.grand_total, minorUnit);
}

/** The instalments of an invoice, paid earliest due first. Pure. */
export function instalmentsOf(
  invoice: InvoiceWithSchedule,
  minorUnit: number,
): InstalmentProjection[] {
  const name = invoice.name?.trim();
  if (!name) return [];
  const rows = (invoice.payment_schedule ?? [])
    .map((row, position) => ({
      idx: row.idx ?? position + 1,
      due_date: row.due_date?.slice(0, 10) ?? "",
      amount: decimalToMinor(row.payment_amount, minorUnit),
    }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.due_date) && row.amount >= 0n)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.idx - b.idx);

  const outstanding = decimalToMinor(invoice.outstanding_amount, minorUnit);
  const settled = invoiceTotalMinor(invoice, minorUnit) - (outstanding > 0n ? outstanding : 0n);
  let pool = settled > 0n ? settled : 0n;

  return rows.map((row) => {
    const paid = pool >= row.amount ? row.amount : pool;
    pool -= paid;
    const owed = row.amount - paid;
    return {
      key: instalmentKey(name, row.idx),
      due_date: row.due_date,
      total_minor: row.amount,
      paid_minor: paid,
      outstanding_minor: owed,
      status: owed === 0n ? "paid" : paid > 0n ? "partially_paid" : "pending",
    };
  });
}

export interface ProjectInvoiceInstalmentsParams {
  invoice: InvoiceWithSchedule;
  studentId: string;
  currencyId: string;
  minorUnit: number;
  /** The structure the invoice was raised from, when the caller knows it; kept when it does not. */
  feeStructureId?: string | null;
  /** Project even a single-row schedule: the caller raised this invoice from a plan. */
  force?: boolean;
}

/**
 * Write an invoice's instalments into `app.installment_cache` and drop rows it no longer has.
 * A cancelled invoice loses its rows; a draft is not projected. Runs on the caller's tenant
 * transaction. Returns how many rows the invoice now has.
 */
export async function projectInvoiceInstalments(
  tx: TransactionSql,
  schoolId: string,
  params: ProjectInvoiceInstalmentsParams,
): Promise<number> {
  const name = params.invoice.name?.trim();
  if (!name) return 0;
  const prefix = `${name}${INSTALMENT_KEY_SEPARATOR}`;

  if (params.invoice.docstatus === 2) {
    await tx`
      DELETE FROM app.installment_cache
      WHERE school_id = ${schoolId}::uuid AND left(erpnext_fee_schedule_id, ${prefix.length}) = ${prefix}
    `;
    return 0;
  }
  if (params.invoice.docstatus !== 1) return 0;

  const instalments = instalmentsOf(params.invoice, params.minorUnit);
  if (!params.force && instalments.length < 2) {
    const [existing] = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM app.installment_cache
      WHERE school_id = ${schoolId}::uuid AND left(erpnext_fee_schedule_id, ${prefix.length}) = ${prefix}
    `;
    if ((existing?.count ?? 0) === 0) return 0;
  }

  for (const row of instalments) {
    await tx`
      INSERT INTO app.installment_cache (
        school_id, student_id, erpnext_fee_schedule_id, fee_structure_id, due_date,
        total_amount_minor, paid_amount_minor, outstanding_amount_minor, currency_id, status,
        erpnext_payload, synced_at
      ) VALUES (
        ${schoolId}::uuid,
        ${params.studentId}::uuid,
        ${row.key},
        ${params.feeStructureId ?? null}::uuid,
        ${row.due_date}::date,
        ${row.total_minor.toString()}::bigint,
        ${row.paid_minor.toString()}::bigint,
        ${row.outstanding_minor.toString()}::bigint,
        ${params.currencyId}::uuid,
        ${row.status},
        ${tx.json({ sales_invoice: name, due_date: row.due_date })}::jsonb,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (school_id, erpnext_fee_schedule_id) DO UPDATE
        SET student_id               = EXCLUDED.student_id,
            fee_structure_id         = COALESCE(EXCLUDED.fee_structure_id, app.installment_cache.fee_structure_id),
            due_date                 = EXCLUDED.due_date,
            total_amount_minor       = EXCLUDED.total_amount_minor,
            paid_amount_minor        = EXCLUDED.paid_amount_minor,
            outstanding_amount_minor = EXCLUDED.outstanding_amount_minor,
            currency_id              = EXCLUDED.currency_id,
            status                   = CASE
                                         WHEN EXCLUDED.status <> 'paid'
                                          AND app.installment_cache.status = 'overdue'
                                          AND EXCLUDED.due_date = app.installment_cache.due_date
                                         THEN 'overdue'
                                         ELSE EXCLUDED.status
                                       END,
            erpnext_payload          = EXCLUDED.erpnext_payload,
            synced_at                = EXCLUDED.synced_at,
            updated_at               = CURRENT_TIMESTAMP
    `;
  }

  const keys = instalments.map((row) => row.key);
  await tx`
    DELETE FROM app.installment_cache
    WHERE school_id = ${schoolId}::uuid
      AND left(erpnext_fee_schedule_id, ${prefix.length}) = ${prefix}
      AND NOT (erpnext_fee_schedule_id = ANY(${keys}::text[]))
  `;
  return instalments.length;
}
