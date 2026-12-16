import { formatDate, formatNumber } from "../../../lib/i18n";
import { feeStructureStatusLabel } from "../fees/labels";
import { invoiceStatusLabel } from "../invoices/labels";
import { formatMinorMoney } from "../shared/money";

import { fieldLabel } from "./events";

import type { Locale } from "../../../lib/i18n";
import type { AuditFieldKind } from "../../admin/audit/AuditDiffModal";
import type { AuditLogEntry } from "../../admin/audit/queries";
import type { TFunction } from "i18next";

/** The school's own currency, as `GET /api/audit/logs` reports it. */
export interface ActivityCurrency {
  code: string;
  minor_unit: number;
}

// ---------------------------------------------------------------------------
// Which fields a finance officer sees
// ---------------------------------------------------------------------------

/** Bookkeeping columns: who/when is already in the row, and the rest means nothing to the office. */
const HIDDEN_FIELDS = new Set([
  "school_id",
  "created_at",
  "updated_at",
  // The document type is fixed by the kind of change ("Recorded a payment" is a Payment Entry).
  "erpnext_doctype",
  // Where a file sits in storage, and the fee structure cache's "never synced before" marker.
  "attachment_storage_key",
  "storage_key",
  "cached",
  // Which Stripe mode (test or live) a storage add-on ran in.
  "stripe_livemode",
  "current_livemode",
]);

/** References kept for whoever has to trace the record, folded away under "Technical details". */
const TECHNICAL_FIELDS = new Set([
  "id",
  "journal_entry",
  "bank_transaction",
  "vouchers",
  "waiver_credit_note",
  "cancelled_erpnext_entry",
  "replaces",
  "requested_by",
  "decided_by",
  "unassigned_by",
  "fee_structure",
  "payment_link",
  "source_item",
]);

/** Accounting fields that read as plain settings, not references. */
const SHOWN_ERPNEXT_FIELDS = new Set(["erpnext_status", "erpnext_account_head"]);

/**
 * Where a changed field goes in "What changed". Internal ids, the accounting system's document
 * names and payment-provider references are technical (a uuid or "ACC-PAY-2026-00012" tells the
 * office nothing a row's description doesn't); timestamps of the row itself and hashes are dropped.
 */
export function activityFieldKind(key: string): AuditFieldKind {
  if (HIDDEN_FIELDS.has(key) || /(^|_)(hash|checksum)$/.test(key)) return "hidden";
  if (SHOWN_ERPNEXT_FIELDS.has(key)) return "shown";
  if (
    TECHNICAL_FIELDS.has(key) ||
    /_ids?$/.test(key) ||
    /(^|_)(erpnext|stripe)_/.test(key) ||
    /_(user_id|by)$/.test(key) ||
    /^(maker|checker)_id$/.test(key)
  ) {
    return "technical";
  }
  return "shown";
}

// ---------------------------------------------------------------------------
// Field names
// ---------------------------------------------------------------------------

/** A stored key as an i18next key segment; anything else (dots, spaces) is not looked up. */
const KEY_SEGMENT = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * A field's name in the reader's language: the table's own wording when the same column means
 * something else there (`period` is a payroll month, `kind` a message type), then the shared
 * wording, then the stored name in words ("Net total") for a field no one has named yet.
 */
export function activityFieldLabel(key: string, table: string, t: TFunction): string {
  if (!KEY_SEGMENT.test(key)) return fieldLabel(key);
  return t([`finance.activity.tableFields.${table}.${key}`, `finance.activity.fields.${key}`], {
    defaultValue: fieldLabel(key),
  });
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/**
 * Where a field's values already have words elsewhere in the finance screens, keyed
 * `<table>.<field>` (one table's meaning) or `<field>` (every table's). Statuses with no list of
 * their own fall back to `finance.activity.values.status`.
 */
const VALUE_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    payment_mode: "finance.paymentMode",
    payout_mode: "financeReports.adjustments.payoutMode",
    reason_code: "financeReports.adjustments.reasonCode",
    recurrence: "finance.lateFees.settings.recurrences",
    environment: "finance.einvoicing.settings.environments",
    erpnext_status: "finance.docStatus",
    statutory_preset: "payroll.presets",
    "refund_requests.kind": "financeReports.adjustments.refundKind",
    "finance_communications.kind": "finance.families.messages.kinds",
    "school_late_fee_settings.method": "finance.lateFees.settings.methods",
    "school_einvoicing_settings.payment_method": "finance.einvoicing.settings.paymentMethods",
    "payment_cache.status": "finance.paymentStatus",
    "refund_requests.status": "financeReports.adjustments.refundStatus",
    "scholarship_awards.status": "financeReports.adjustments.scholarships.status",
    "late_fee_charges.status": "finance.lateFees.status",
    "opening_balance_imports.status": "finance.openingBalances.status",
    "einvoice_documents.status": "finance.einvoicing.status",
    "invoice_batches.status": "finance.invoices.batchStatus",
    "payroll_runs.status": "payroll.status",
  }),
);

/**
 * Studafy's own bills (licence, storage, subscription refunds) can be priced in a currency other
 * than the school's; an amount there that does not name its currency is left as stored rather than
 * guessed. Every other finance table is the school's own books, kept in the school's currency.
 */
function billedByStudafy(table: string): boolean {
  return (
    table.startsWith("license_") ||
    table.startsWith("storage_") ||
    table === "subscriptions" ||
    table === "subscription_refund_requests" ||
    table === "plan_prices"
  );
}

const PERCENT_FIELDS = new Set(["rate", "percentage", "employee_rate", "employer_rate"]);

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_ONLY = /^(\d{4})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const INTEGER = /^-?\d+$/;

const DAY_FORMAT: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
const MONTH_FORMAT: Intl.DateTimeFormatOptions = { year: "numeric", month: "long" };
const TIME_FORMAT: Intl.DateTimeFormatOptions = {
  ...DAY_FORMAT,
  hour: "numeric",
  minute: "2-digit",
};

const REDACTED = "[REDACTED]";
const NO_LABEL = "\u0000";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function currencyCodeIn(record: Record<string, unknown> | null): string | null {
  const code = record?.currency ?? record?.currency_code;
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : null;
}

/** ISO 4217 decimal places, from the platform (`JOD` 3, `SAR` 2); 2 for a code it doesn't know. */
function minorUnitOf(code: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export interface ActivityValueContext {
  t: TFunction;
  locale: Locale;
  /** Null until the first page arrives (or for a school without one). */
  schoolCurrency: ActivityCurrency | null;
}

/**
 * Builds `formatValue` for the finance activity log's "What changed": amounts stored in minor units
 * as money in their currency ("25.000 JOD", isolated left to right in Arabic), dates and times in the reader's language, yes/no for
 * flags, statuses and methods in the words the finance screens already use, "—" for nothing.
 * Lists print one item per line; objects inside them print as "Field: value".
 */
export function createActivityValueFormatter({ t, locale, schoolCurrency }: ActivityValueContext) {
  const number = (value: number) => formatNumber(value, locale, { numberingSystem: "latn" });

  function money(minor: number, code: string | null): string {
    if (code === null) return String(minor);
    const unit =
      schoolCurrency && schoolCurrency.code === code
        ? schoolCurrency.minor_unit
        : minorUnitOf(code);
    return formatMinorMoney(minor, unit, code, locale);
  }

  /** An accounting status in the words the record's own page uses: an invoice is "Issued", a fee
   * structure "Published", anything else the shared document words ("Submitted"). */
  function accountingStatusLabel(table: string, value: string): string | null {
    const own =
      table === "invoice_cache"
        ? invoiceStatusLabel(value, t)
        : table === "fee_structure_cache"
          ? feeStructureStatusLabel(value, t)
          : value;
    return own === value ? null : own;
  }

  function enumLabel(key: string, value: string, table: string): string | null {
    if (!KEY_SEGMENT.test(value) || !KEY_SEGMENT.test(key)) return null;
    const keys: string[] = [];
    const tablePrefix = VALUE_LABELS.get(`${table}.${key}`);
    const fieldPrefix = VALUE_LABELS.get(key);
    if (tablePrefix) keys.push(`${tablePrefix}.${value}`);
    if (fieldPrefix) keys.push(`${fieldPrefix}.${value}`);
    keys.push(`finance.activity.values.${key}.${value}`);
    if (/(^|_)status$/.test(key))
      keys.push(`finance.activity.values.status.${value.toLowerCase()}`);
    // i18next treats an empty default as none, so a value with no words comes back as a marker.
    const label = t(keys, { defaultValue: NO_LABEL });
    return label === NO_LABEL ? null : label;
  }

  function scalar(key: string, value: unknown, table: string, currency: string | null): string {
    if (value === null || value === undefined) return "—";
    if (typeof value === "boolean") {
      return t(value ? "finance.activity.values.yes" : "finance.activity.values.no");
    }
    if (key.endsWith("_minor")) {
      const minor =
        typeof value === "number"
          ? value
          : typeof value === "string" && INTEGER.test(value)
            ? Number(value)
            : null;
      if (minor !== null && Number.isSafeInteger(minor)) return money(minor, currency);
    }
    if (typeof value === "number") {
      return PERCENT_FIELDS.has(key) ? `${number(value)}%` : number(value);
    }
    if (typeof value === "string") {
      if (value === REDACTED) return t("finance.activity.values.redacted");
      const day = DATE_ONLY.exec(value);
      if (day) {
        return formatDate(
          new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])),
          locale,
          DAY_FORMAT,
        );
      }
      const month = MONTH_ONLY.exec(value);
      if (month)
        return formatDate(
          new Date(Number(month[1]), Number(month[2]) - 1, 1),
          locale,
          MONTH_FORMAT,
        );
      if (DATE_TIME.test(value)) {
        const at = new Date(value);
        if (!Number.isNaN(at.getTime())) return formatDate(at, locale, TIME_FORMAT);
      }
      const accounting = key === "erpnext_status" ? accountingStatusLabel(table, value) : null;
      return accounting ?? enumLabel(key, value, table) ?? value;
    }
    return JSON.stringify(value);
  }

  function format(key: string, value: unknown, table: string, currency: string | null): string {
    if (Array.isArray(value)) {
      if (value.length === 0) return "—";
      return value
        .map((item) => format(key, item, table, currency))
        .join(value.some((item) => asRecord(item)) ? "\n\n" : "\n");
    }
    const record = asRecord(value);
    if (record) {
      const own = currencyCodeIn(record) ?? currency;
      return Object.entries(record)
        .filter(([field]) => activityFieldKind(field) === "shown")
        .map(
          ([field, inner]) =>
            `${activityFieldLabel(field, table, t)}: ${format(field, inner, table, own)}`,
        )
        .join("\n");
    }
    return scalar(key, value, table, currency);
  }

  return (key: string, value: unknown, entry: AuditLogEntry): string => {
    const table = entry.target_table;
    const named = currencyCodeIn(entry.new_values) ?? currencyCodeIn(entry.old_values) ?? null;
    const currency = named ?? (billedByStudafy(table) ? null : (schoolCurrency?.code ?? null));
    return format(key, value, table, currency);
  };
}
