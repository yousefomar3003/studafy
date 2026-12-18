import type { AuditLogEntry, FinanceAuditArea } from "../../admin/audit/queries";
import type { TFunction } from "i18next";

/**
 * The finance activity log's areas, in the order the filter lists them. Typed against the API's
 * `area` enum, so an area added there fails to compile here until it has a label.
 */
export const FINANCE_ACTIVITY_AREAS: readonly FinanceAuditArea[] = [
  "payments",
  "invoices",
  "refunds",
  "fees",
  "expenses",
  "bank",
  "payroll",
  "reports",
  "settings",
  "subscription",
];

type AreaLabels = Record<FinanceAuditArea, string>;

/** Translation keys for each area's filter label. */
export const FINANCE_ACTIVITY_AREA_LABEL_KEYS: AreaLabels = {
  payments: "finance.activity.areas.payments",
  invoices: "finance.activity.areas.invoices",
  refunds: "finance.activity.areas.refunds",
  fees: "finance.activity.areas.fees",
  expenses: "finance.activity.areas.expenses",
  bank: "finance.activity.areas.bank",
  payroll: "finance.activity.areas.payroll",
  reports: "finance.activity.areas.reports",
  settings: "finance.activity.areas.settings",
  subscription: "finance.activity.areas.subscription",
};

/**
 * What an entry did, in the office's words ("Recorded a payment"), not a table name. i18next takes
 * the first key that exists: the table's sentence for this action, then the table's general
 * sentence, then a plain one for the action. Every finance table has a general sentence in
 * `finance.activity.events.<table>.default`.
 */
export function describeFinanceActivity(
  entry: Pick<AuditLogEntry, "target_table" | "action">,
  t: TFunction,
): string {
  const table = entry.target_table;
  return t([
    `finance.activity.events.${table}.${entry.action}`,
    `finance.activity.events.${table}.default`,
    `finance.activity.generic.${entry.action}`,
    "finance.activity.generic.default",
  ]);
}

/** A stored field name as words: `net_total` reads "Net total". */
export function fieldLabel(key: string): string {
  const words = key.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
