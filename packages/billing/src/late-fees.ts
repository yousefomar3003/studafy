/**
 * Late fees on overdue school fees (000300): what the daily job would charge today.
 *
 * Shared by apps/workers (the nightly job that raises the late-fee invoices) and apps/api (the
 * officer's "what will tonight's job charge" preview), so both reach the same answer. Two halves:
 * `loadLateFeeInputs` reads a school's rule, its late items and the charges already made, inside the
 * caller's tenant transaction; `planLateFees` is the pure decision over them.
 *
 * - **What is late.** One instalment of a payment plan (an `installment_cache` row keyed
 *   `<invoice>#<idx>`), or an invoice with no plan, still owing past its due date plus the grace
 *   days. Late-fee invoices themselves are never charged a late fee.
 * - **How much.** A fixed amount, or a percentage of what that item still owes, in minor units
 *   (half up). Only items in the rule's currency are charged.
 * - **How often.** `once`: one charge per item. `monthly`: the first on the day after the grace
 *   ends, another on each monthly anniversary of it while the item is still owed. Only the current
 *   period is charged: turning late fees on never back-charges the months before.
 * - **Cap.** What one invoice has been charged (waived charges not counted) never passes the cap;
 *   the charge that would pass it is cut down to the remainder.
 * - **Exclusions.** Excluded students, and every student of an excluded family, are skipped.
 */

import type { TransactionSql } from "postgres";

export type LateFeeMethod = "fixed" | "percentage";
export type LateFeeRecurrence = "once" | "monthly";

export interface LateFeeRule {
  is_enabled: boolean;
  method: LateFeeMethod;
  fixed_amount_minor: bigint | null;
  /** Percent, e.g. 2.5. */
  percentage: number | null;
  currency_id: string;
  currency_code: string;
  minor_unit: number;
  grace_days: number;
  recurrence: LateFeeRecurrence;
  max_per_invoice_minor: bigint | null;
}

export interface LateItem {
  student_id: string;
  source_invoice: string;
  /** The instalment key (`<invoice>#<idx>`), or the invoice itself when it has no plan. */
  source_item: string;
  due_date: string;
  overdue_minor: bigint;
  currency_id: string;
}

export interface ExistingLateFeeCharge {
  source_invoice: string;
  source_item: string;
  period: string;
  amount_minor: bigint;
  status: "charged" | "waived";
}

export interface LateFeeInputs {
  rule: LateFeeRule | null;
  today: string;
  items: LateItem[];
  existing: ExistingLateFeeCharge[];
  excludedStudentIds: ReadonlySet<string>;
}

export interface PlannedLateFee extends LateItem {
  period: string;
  amount_minor: bigint;
  /** True when the cap cut the charge down. */
  capped: boolean;
}

export type LateFeeSkipReason = "excluded" | "currency" | "capped";

export interface SkippedLateItem extends LateItem {
  period: string;
  reason: LateFeeSkipReason;
}

export interface LateFeePlan {
  charges: PlannedLateFee[];
  skipped: SkippedLateItem[];
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(date: string): { y: number; m: number; d: number } {
  const match = ISO_DATE.exec(date);
  if (!match) throw new RangeError(`Not an ISO date: ${date}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function formatDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** `date` plus `days` calendar days. */
export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDate(date);
  const value = new Date(Date.UTC(y, m - 1, d + days));
  return formatDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
}

/** `date` plus `months` months, the day clamped to the month's last (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const { y, m, d } = parseDate(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return formatDate(year, month, Math.min(d, last));
}

/**
 * The period an item is charged for today, or null when it is not yet late enough. The first
 * charge day is the day after the grace ends (due date + grace days + 1).
 */
export function currentLateFeePeriod(
  dueDate: string,
  graceDays: number,
  recurrence: LateFeeRecurrence,
  today: string,
): string | null {
  const first = addDays(dueDate, graceDays + 1);
  if (today < first) return null;
  if (recurrence === "once") return "once";
  let n = 1;
  while (addMonths(first, n) <= today) n += 1;
  return `month-${n}`;
}

/** The charge for an item owing `overdueMinor`, before the cap. */
export function lateFeeAmountMinor(rule: LateFeeRule, overdueMinor: bigint): bigint {
  if (rule.method === "fixed") return rule.fixed_amount_minor ?? 0n;
  const hundredths = BigInt(Math.round((rule.percentage ?? 0) * 100));
  // percent * 100 = basis points of a percent; / 10000 with half-up rounding.
  return (overdueMinor * hundredths + 5000n) / 10000n;
}

/** What the job charges today, in due-date order. Pure. */
export function planLateFees(inputs: LateFeeInputs): LateFeePlan {
  const plan: LateFeePlan = { charges: [], skipped: [] };
  const rule = inputs.rule;
  if (!rule?.is_enabled) return plan;

  const charged = new Set(
    inputs.existing.map((charge) => `${charge.source_item}|${charge.period}`),
  );
  const invoiceTotals = new Map<string, bigint>();
  for (const charge of inputs.existing) {
    if (charge.status !== "charged") continue;
    invoiceTotals.set(
      charge.source_invoice,
      (invoiceTotals.get(charge.source_invoice) ?? 0n) + charge.amount_minor,
    );
  }

  const items = [...inputs.items].sort(
    (a, b) => a.due_date.localeCompare(b.due_date) || a.source_item.localeCompare(b.source_item),
  );
  for (const item of items) {
    if (item.overdue_minor <= 0n) continue;
    const period = currentLateFeePeriod(
      item.due_date,
      rule.grace_days,
      rule.recurrence,
      inputs.today,
    );
    if (period === null || charged.has(`${item.source_item}|${period}`)) continue;
    if (inputs.excludedStudentIds.has(item.student_id)) {
      plan.skipped.push({ ...item, period, reason: "excluded" });
      continue;
    }
    if (item.currency_id !== rule.currency_id) {
      plan.skipped.push({ ...item, period, reason: "currency" });
      continue;
    }
    let amount = lateFeeAmountMinor(rule, item.overdue_minor);
    let capped = false;
    if (rule.max_per_invoice_minor !== null) {
      const left = rule.max_per_invoice_minor - (invoiceTotals.get(item.source_invoice) ?? 0n);
      if (amount > left) {
        amount = left;
        capped = true;
      }
    }
    if (amount <= 0n) {
      plan.skipped.push({ ...item, period, reason: "capped" });
      continue;
    }
    invoiceTotals.set(item.source_invoice, (invoiceTotals.get(item.source_invoice) ?? 0n) + amount);
    plan.charges.push({ ...item, period, amount_minor: amount, capped });
  }
  return plan;
}

interface RuleRow {
  is_enabled: boolean;
  method: LateFeeMethod;
  fixed_amount_minor: string | null;
  percentage: string | null;
  currency_id: string;
  currency_code: string;
  minor_unit: number;
  grace_days: number;
  recurrence: LateFeeRecurrence;
  max_per_invoice_minor: string | null;
}

/** The school's late-fee rule (000300), or null when it never saved one. */
export async function loadLateFeeRule(
  tx: TransactionSql,
  schoolId: string,
): Promise<LateFeeRule | null> {
  const [row] = await tx<RuleRow[]>`
    SELECT s.is_enabled, s.method, s.fixed_amount_minor::text AS fixed_amount_minor,
           s.percentage::text AS percentage, s.currency_id, c.code AS currency_code,
           c.minor_unit, s.grace_days, s.recurrence,
           s.max_per_invoice_minor::text AS max_per_invoice_minor
    FROM app.school_late_fee_settings AS s
    JOIN app.currencies AS c ON c.id = s.currency_id
    WHERE s.school_id = ${schoolId}::uuid
  `;
  if (!row) return null;
  return {
    ...row,
    fixed_amount_minor: row.fixed_amount_minor === null ? null : BigInt(row.fixed_amount_minor),
    percentage: row.percentage === null ? null : Number(row.percentage),
    max_per_invoice_minor:
      row.max_per_invoice_minor === null ? null : BigInt(row.max_per_invoice_minor),
  };
}

/**
 * Everything `planLateFees` needs for one school, read in the caller's tenant transaction. Items
 * are read only when the rule is on. "Today" is the school's own date (app.school_today).
 */
export async function loadLateFeeInputs(
  tx: TransactionSql,
  schoolId: string,
): Promise<LateFeeInputs> {
  const [{ today }] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
  const rule = await loadLateFeeRule(tx, schoolId);
  if (!rule?.is_enabled) {
    return { rule, today, items: [], existing: [], excludedStudentIds: new Set() };
  }
  // The latest due date that is past its grace today; anything due on or before it may be late.
  const lastLateDue = addDays(today, -(rule.grace_days + 1));

  const items = await tx<
    {
      student_id: string;
      source_invoice: string;
      source_item: string;
      due_date: string;
      overdue_minor: string;
      currency_id: string;
    }[]
  >`
    WITH late_fee_invoices AS (
      SELECT erpnext_invoice FROM app.late_fee_charges
      WHERE school_id = ${schoolId}::uuid AND erpnext_invoice IS NOT NULL
    )
    SELECT ic.student_id, inv.erpnext_docname AS source_invoice,
           ic.erpnext_fee_schedule_id AS source_item, ic.due_date::text AS due_date,
           ic.outstanding_amount_minor::text AS overdue_minor, ic.currency_id
    FROM app.installment_cache AS ic
    JOIN app.invoice_cache AS inv
      ON inv.school_id = ic.school_id
     AND inv.erpnext_docname = split_part(ic.erpnext_fee_schedule_id, '#', 1)
    WHERE ic.school_id = ${schoolId}::uuid
      AND ic.erpnext_fee_schedule_id LIKE '%#%'
      AND inv.erpnext_status = 'submitted'
      AND inv.outstanding_amount_minor > 0
      AND ic.outstanding_amount_minor > 0
      AND ic.due_date <= ${lastLateDue}::date
      AND inv.erpnext_docname NOT IN (SELECT erpnext_invoice FROM late_fee_invoices)
    UNION ALL
    SELECT inv.student_id, inv.erpnext_docname, inv.erpnext_docname, inv.due_date::text,
           inv.outstanding_amount_minor::text, inv.currency_id
    FROM app.invoice_cache AS inv
    WHERE inv.school_id = ${schoolId}::uuid
      AND inv.erpnext_status = 'submitted'
      AND inv.outstanding_amount_minor > 0
      AND inv.due_date IS NOT NULL
      AND inv.due_date <= ${lastLateDue}::date
      AND inv.erpnext_docname NOT IN (SELECT erpnext_invoice FROM late_fee_invoices)
      AND NOT EXISTS (
        SELECT 1 FROM app.installment_cache AS ic
        WHERE ic.school_id = inv.school_id
          AND ic.erpnext_fee_schedule_id LIKE '%#%'
          AND split_part(ic.erpnext_fee_schedule_id, '#', 1) = inv.erpnext_docname
      )
  `;

  const existing = await tx<
    {
      source_invoice: string;
      source_item: string;
      period: string;
      amount_minor: string;
      status: "charged" | "waived";
    }[]
  >`
    SELECT source_invoice, source_item, period, amount_minor::text AS amount_minor, status
    FROM app.late_fee_charges
    WHERE school_id = ${schoolId}::uuid
      AND source_invoice = ANY(${[...new Set(items.map((item) => item.source_invoice))]}::text[])
  `;

  const excluded = await tx<{ student_id: string }[]>`
    SELECT e.student_id FROM app.late_fee_exclusions AS e
    WHERE e.school_id = ${schoolId}::uuid AND e.student_id IS NOT NULL
    UNION
    SELECT l.student_id FROM app.late_fee_exclusions AS e
    JOIN app.parent_child_links AS l ON l.school_id = e.school_id AND l.family_id = e.family_id
    WHERE e.school_id = ${schoolId}::uuid AND e.family_id IS NOT NULL
  `;

  return {
    rule,
    today,
    items: items.map((item) => ({ ...item, overdue_minor: BigInt(item.overdue_minor) })),
    existing: existing.map((charge) => ({ ...charge, amount_minor: BigInt(charge.amount_minor) })),
    excludedStudentIds: new Set(excluded.map((row) => row.student_id)),
  };
}
