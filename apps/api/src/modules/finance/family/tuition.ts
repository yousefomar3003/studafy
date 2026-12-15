/**
 * The full-tuition picture a parent sees per child and for the household: pure functions over
 * invoices already read from `app.invoice_cache` (and their plan rows from `app.installment_cache`).
 *
 * ## The figures
 *
 * Per currency, never summed across currencies:
 *
 *   * **This year**: every live invoice that is not a previous-years balance. `gross` is what the fees
 *     came to before discounts (the invoice's total plus its discount), `discount` is the sibling
 *     discount and scholarships the worker put on the invoice as ERPNext's own `discount_amount`,
 *     `net` is what ERPNext bills (`total_amount_minor`), `paid` is net less outstanding (payments
 *     and credit notes alike), and `outstanding` is ERPNext's outstanding amount.
 *   * **Previous balance**: what is still owed on opening-balance invoices (`is_opening`) and on
 *     invoices for an earlier academic year. Kept out of this year's figures.
 *   * **Overdue**: owed and past the school's today, across every invoice. An invoice on a payment
 *     plan is overdue by instalment, not by its own due date (which is its last instalment's).
 *   * **Next due**: the earliest due date from today that still has money owed, and how much is owed
 *     on that date (an instalment, or a whole invoice that is not on a plan).
 *
 * Any submitted invoice for the child's Customer counts, whatever raised it, so an opening balance
 * or a late-fee invoice appears without this module knowing about either.
 */

import { decimalToMinor } from "@studafy/billing";

import { formatMinorUnits } from "../currency";

import type {
  FamilyFeeCategoryTotal,
  FamilyInstallmentSummary,
  FamilyTuitionSummary,
} from "./schemas";

/** One line of an ERPNext Sales Invoice, as the family view shows it. */
export interface TuitionLine {
  itemCode: string;
  itemName: string;
  category: string;
  description: string | null;
  qty: number;
  amountMinor: bigint;
}

/** One instalment of an invoice's payment plan. */
export interface TuitionInstalment {
  dueDate: string;
  outstandingMinor: bigint;
}

/** One live invoice, reduced to what the tuition figures need. */
export interface TuitionInvoice {
  currency: string;
  minorUnit: number;
  totalMinor: bigint;
  outstandingMinor: bigint;
  discountMinor: bigint;
  dueDate: string | null;
  isPreviousBalance: boolean;
  lines: TuitionLine[];
  instalments: TuitionInstalment[];
}

export type InvoicePaymentStatus = "paid" | "partly_paid" | "overdue" | "upcoming";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The invoice-level discount (sibling discount and scholarships), in minor units, never negative. */
export function invoiceDiscountMinor(payload: Record<string, unknown>, minorUnit: number): bigint {
  const discount = decimalToMinor(payload.discount_amount as number | string | null, minorUnit);
  return discount > 0n ? discount : 0n;
}

/** ERPNext's `is_opening` is a Select of "Yes"/"No"; accept the boolean forms too. */
export function isOpeningInvoice(payload: Record<string, unknown>): boolean {
  const value = payload.is_opening;
  return value === "Yes" || value === true || value === 1 || value === "1";
}

/**
 * The invoice's lines from the cached ERPNext document. The worker bills one Item per fee category
 * (the Item code is the category's name), so the code is the category. Lines without an amount are
 * dropped; an invoice cached before its items were known simply has none.
 */
export function invoiceLines(payload: Record<string, unknown>, minorUnit: number): TuitionLine[] {
  const items = Array.isArray(payload.items) ? (payload.items as Record<string, unknown>[]) : [];
  const lines: TuitionLine[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const itemCode = text(item.item_code);
    const itemName = text(item.item_name) || itemCode;
    const category = itemCode || itemName;
    if (!category) continue;
    const qty = Number(item.qty ?? 1);
    const description = text(item.description);
    lines.push({
      itemCode: itemCode || itemName,
      itemName,
      category,
      description: description && description !== itemName ? description : null,
      qty: Number.isFinite(qty) ? qty : 1,
      amountMinor: decimalToMinor(item.amount as number | string | null, minorUnit),
    });
  }
  return lines;
}

/** Owed and past due: by instalment for a plan, else by the invoice's own due date. */
export function overdueMinorOf(invoice: TuitionInvoice, today: string): bigint {
  if (invoice.outstandingMinor <= 0n) return 0n;
  if (invoice.instalments.length > 0) {
    let overdue = 0n;
    for (const row of invoice.instalments) {
      if (row.dueDate < today && row.outstandingMinor > 0n) overdue += row.outstandingMinor;
    }
    return overdue < invoice.outstandingMinor ? overdue : invoice.outstandingMinor;
  }
  return invoice.dueDate !== null && invoice.dueDate < today ? invoice.outstandingMinor : 0n;
}

export function paymentStatusOf(invoice: TuitionInvoice, today: string): InvoicePaymentStatus {
  if (invoice.outstandingMinor <= 0n) return "paid";
  if (overdueMinorOf(invoice, today) > 0n) return "overdue";
  return invoice.outstandingMinor < invoice.totalMinor ? "partly_paid" : "upcoming";
}

/**
 * An instalment row's status as the parent should read it: still owed after its due date is
 * overdue now, whether or not the daily reconciliation has got to it yet.
 */
export function instalmentStatusOn(
  status: FamilyInstallmentSummary["status"],
  dueDate: string,
  outstandingMinor: bigint,
  today: string,
): FamilyInstallmentSummary["status"] {
  if (outstandingMinor <= 0n) return "paid";
  if (dueDate < today) return "overdue";
  return status === "overdue" ? "overdue" : status;
}

/** Dates on which money is owed: each unpaid instalment, or the whole invoice if not on a plan. */
function dueItems(invoice: TuitionInvoice): TuitionInstalment[] {
  if (invoice.outstandingMinor <= 0n) return [];
  if (invoice.instalments.length > 0) {
    return invoice.instalments.filter((row) => row.outstandingMinor > 0n);
  }
  return invoice.dueDate === null
    ? []
    : [{ dueDate: invoice.dueDate, outstandingMinor: invoice.outstandingMinor }];
}

interface Accumulator {
  minorUnit: number;
  gross: bigint;
  discount: bigint;
  net: bigint;
  paid: bigint;
  outstanding: bigint;
  previous: bigint;
  overdue: bigint;
  nextDate: string | null;
  nextAmount: bigint;
}

function money(minor: bigint, minorUnit: number) {
  return { amount: formatMinorUnits(minor, minorUnit), minor: Number(minor) };
}

/** The tuition figures for a set of invoices (one child's, or a household's), per currency. */
export function summarizeTuition(
  invoices: readonly TuitionInvoice[],
  today: string,
): FamilyTuitionSummary[] {
  const byCurrency = new Map<string, Accumulator>();
  for (const invoice of invoices) {
    const acc = byCurrency.get(invoice.currency) ?? {
      minorUnit: invoice.minorUnit,
      gross: 0n,
      discount: 0n,
      net: 0n,
      paid: 0n,
      outstanding: 0n,
      previous: 0n,
      overdue: 0n,
      nextDate: null,
      nextAmount: 0n,
    };
    const outstanding = invoice.outstandingMinor > 0n ? invoice.outstandingMinor : 0n;
    if (invoice.isPreviousBalance) {
      acc.previous += outstanding;
    } else {
      acc.gross += invoice.totalMinor + invoice.discountMinor;
      acc.discount += invoice.discountMinor;
      acc.net += invoice.totalMinor;
      acc.paid += invoice.totalMinor - outstanding;
      acc.outstanding += outstanding;
    }
    acc.overdue += overdueMinorOf(invoice, today);
    for (const item of dueItems(invoice)) {
      if (item.dueDate < today) continue;
      if (acc.nextDate === null || item.dueDate < acc.nextDate) {
        acc.nextDate = item.dueDate;
        acc.nextAmount = item.outstandingMinor;
      } else if (item.dueDate === acc.nextDate) {
        acc.nextAmount += item.outstandingMinor;
      }
    }
    byCurrency.set(invoice.currency, acc);
  }

  return [...byCurrency]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, acc]) => {
      const unit = acc.minorUnit;
      const gross = money(acc.gross, unit);
      const discount = money(acc.discount, unit);
      const net = money(acc.net, unit);
      const paid = money(acc.paid, unit);
      const outstanding = money(acc.outstanding, unit);
      const previous = money(acc.previous, unit);
      const total = money(acc.outstanding + acc.previous, unit);
      const overdue = money(acc.overdue, unit);
      const next = acc.nextDate === null ? null : money(acc.nextAmount, unit);
      return {
        currency,
        currency_minor_unit: unit,
        gross_amount: gross.amount,
        gross_amount_minor: gross.minor,
        discount_amount: discount.amount,
        discount_amount_minor: discount.minor,
        net_amount: net.amount,
        net_amount_minor: net.minor,
        paid_amount: paid.amount,
        paid_amount_minor: paid.minor,
        outstanding_amount: outstanding.amount,
        outstanding_amount_minor: outstanding.minor,
        previous_balance_amount: previous.amount,
        previous_balance_amount_minor: previous.minor,
        total_outstanding_amount: total.amount,
        total_outstanding_amount_minor: total.minor,
        overdue_amount: overdue.amount,
        overdue_amount_minor: overdue.minor,
        next_due_date: acc.nextDate,
        next_due_amount: next?.amount ?? null,
        next_due_amount_minor: next?.minor ?? null,
      };
    });
}

/** This year's invoice lines grouped by fee category per currency, largest first. */
export function feeBreakdown(invoices: readonly TuitionInvoice[]): FamilyFeeCategoryTotal[] {
  const groups = new Map<
    string,
    { category: string; label: string; currency: string; minorUnit: number; amount: bigint }
  >();
  for (const invoice of invoices) {
    if (invoice.isPreviousBalance) continue;
    for (const line of invoice.lines) {
      const key = `${invoice.currency}\u0000${line.category}`;
      const group = groups.get(key) ?? {
        category: line.category,
        label: line.itemName,
        currency: invoice.currency,
        minorUnit: invoice.minorUnit,
        amount: 0n,
      };
      group.amount += line.amountMinor;
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.currency.localeCompare(b.currency) ||
        (a.amount === b.amount ? a.label.localeCompare(b.label) : a.amount > b.amount ? -1 : 1),
    )
    .map((group) => ({
      category: group.category,
      label: group.label,
      currency: group.currency,
      currency_minor_unit: group.minorUnit,
      amount: formatMinorUnits(group.amount, group.minorUnit),
      amount_minor: Number(group.amount),
    }));
}
