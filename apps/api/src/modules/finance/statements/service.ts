/**
 * Financial statements (trial balance, income statement, balance sheet, cash flow), run by
 * ERPNext's own reports through `frappe.desk.query_report.run`.
 *
 * Why the report endpoints and not a sum of GL Entries: ERPNext's reports already apply what an
 * auditor expects of the books (opening balances, period closing vouchers, the unclosed years'
 * profit, the account tree and its root types, accumulated balances per period for the balance
 * sheet, the cash flow's section mapping). Recomputing that here would be a second set of
 * accounting rules to keep in step. What Studafy adds is a typed shape the web can render (a tree of
 * rows with parent links and amounts in minor units), and an independent tie-out read straight
 * from the general ledger, so a statement that does not balance says so instead of looking right.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { toMinorUnits } from "../currency";
import { translateErpNextError } from "../erpnext-errors";

import { fiscalYearOf, glTotals, ledgerAccounts } from "./ledger";

import type { FiscalYear, GlTotal, LedgerAccount, LedgerCompany } from "./ledger";
import type { SupportedLocale } from "../../../middleware/locale";
import type { TenantErpNext } from "../client/tenant-client";

export const STATEMENT_REPORTS = {
  trial_balance: "Trial Balance",
  income_statement: "Profit and Loss Statement",
  balance_sheet: "Balance Sheet",
  cash_flow: "Cash Flow",
} as const;

export type StatementKind = keyof typeof STATEMENT_REPORTS;
export type Periodicity = "monthly" | "quarterly" | "half_yearly" | "yearly";

const ERP_PERIODICITY: Record<Periodicity, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-Yearly",
  yearly: "Yearly",
};

/** The trial balance's amount columns, in ERPNext's order. */
const TRIAL_BALANCE_COLUMNS = [
  "opening_debit",
  "opening_credit",
  "debit",
  "credit",
  "closing_debit",
  "closing_credit",
] as const;

export interface StatementColumn {
  key: string;
  label: string;
}

export interface StatementRow {
  id: string;
  /** ERPNext's account name (`account_name`), or the section / total line's own label. */
  label: string;
  /** ERPNext's Account docname, for an account row. */
  account: string | null;
  parent_id: string | null;
  indent: number;
  is_group: boolean;
  kind: "account" | "section" | "total";
  /** Minor units per column key. */
  values: Record<string, number>;
}

export interface StatementCheckItem {
  key: string;
  amount_minor: number;
}

export interface StatementChecks {
  balanced: boolean;
  difference_minor: number;
  items: StatementCheckItem[];
}

export interface Statement {
  statement: StatementKind;
  report_name: string;
  company: string;
  from_date: string;
  to_date: string;
  fiscal_year: string | null;
  periodicity: Periodicity | null;
  currency: string;
  currency_minor_unit: number;
  columns: StatementColumn[];
  rows: StatementRow[];
  checks: StatementChecks;
  /** ERPNext's own notes on the run, e.g. a previous year not closed. */
  messages: string[];
}

export interface StatementQuery {
  from_date: string;
  to_date: string;
  periodicity?: Periodicity;
}

interface ErpColumn {
  fieldname?: string;
  label?: string;
  fieldtype?: string;
  hidden?: number | boolean;
}

type ErpRow = Record<string, unknown>;

interface ErpReport {
  columns: ErpColumn[];
  result: unknown[];
  message: unknown;
}

function validationError(message: string): CodedHttpException {
  return new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, message);
}

/** The ERPNext filters for a statement. A trial balance runs within one fiscal year. */
export function statementFilters(
  kind: StatementKind,
  company: string,
  query: StatementQuery,
  years: readonly FiscalYear[],
): { filters: Record<string, unknown>; fiscalYear: FiscalYear | undefined } {
  if (query.from_date > query.to_date) {
    throw validationError("from_date must be on or before to_date");
  }
  const fromYear = fiscalYearOf(years, query.from_date);
  const toYear = fiscalYearOf(years, query.to_date);
  if (!fromYear || !toYear) {
    throw validationError(
      "ERPNext has no fiscal year for the dates asked; choose dates within the school's fiscal years",
    );
  }
  if (kind === "trial_balance") {
    if (fromYear.name !== toYear.name) {
      throw validationError(
        `A trial balance covers one fiscal year: ${query.from_date} and ${query.to_date} are in ` +
          `different years`,
      );
    }
    return {
      fiscalYear: fromYear,
      filters: {
        company,
        fiscal_year: fromYear.name,
        from_date: query.from_date,
        to_date: query.to_date,
        // The checks ERPNext's own report screen ticks by default (trial_balance.js).
        with_period_closing_entry_for_opening: 1,
        with_period_closing_entry_for_current_period: 1,
        include_default_book_entries: 1,
        show_net_values: 1,
        show_group_accounts: 1,
        show_zero_values: 0,
      },
    };
  }
  return {
    fiscalYear: fromYear.name === toYear.name ? fromYear : undefined,
    filters: {
      company,
      filter_based_on: "Date Range",
      period_start_date: query.from_date,
      period_end_date: query.to_date,
      from_fiscal_year: fromYear.name,
      to_fiscal_year: toYear.name,
      periodicity: ERP_PERIODICITY[query.periodicity ?? "yearly"],
      // A balance sheet's columns are balances at each period's end; the others are movements.
      accumulated_values: kind === "balance_sheet" ? 1 : 0,
      include_default_book_entries: 1,
      selected_view: "Report",
    },
  };
}

/** ERPNext quotes the labels of the lines it adds itself ("'Total Asset (Debit)'"). */
function unquote(value: unknown): string {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  return text.length >= 2 && text.startsWith("'") && text.endsWith("'") ? text.slice(1, -1) : text;
}

function isSynthetic(value: unknown): boolean {
  return typeof value === "string" && value.length >= 2 && value.startsWith("'");
}

function amount(value: unknown, minorUnit: number): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Number(toMinorUnits(number, minorUnit)) : 0;
}

/** Amount columns, in ERPNext's order (hidden and non-currency columns left out). */
export function statementColumns(kind: StatementKind, columns: ErpColumn[]): StatementColumn[] {
  const currencyColumns = columns.filter(
    (column) =>
      column.fieldname && !column.hidden && column.fieldtype === "Currency" && column.fieldname,
  );
  if (kind === "trial_balance") {
    return TRIAL_BALANCE_COLUMNS.filter((key) =>
      currencyColumns.some((column) => column.fieldname === key),
    ).map((key) => ({
      key,
      label: currencyColumns.find((column) => column.fieldname === key)?.label ?? key,
    }));
  }
  return currencyColumns.map((column) => ({
    key: column.fieldname!,
    label: column.label ?? column.fieldname!,
  }));
}

/** ERPNext's rows as a tree: each row knows its parent row, amounts in minor units. */
export function statementRows(
  kind: StatementKind,
  rows: unknown[],
  columns: readonly StatementColumn[],
  minorUnit: number,
): StatementRow[] {
  const byName = new Map<string, string>();
  const out: StatementRow[] = [];
  const isCashFlow = kind === "cash_flow";
  rows.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const row = raw as ErpRow;
    if (Object.keys(row).length === 0) return; // ERPNext's blank spacer line.
    const name = isCashFlow ? (row.section ?? row.account) : row.account;
    const synthetic = isSynthetic(name) || isSynthetic(row.account_name);
    const hasAmounts = columns.some((column) => row[column.key] !== undefined);
    const id = `r${index}`;
    const parentName = isCashFlow ? row.parent_section : row.parent_account;
    const parentId =
      typeof parentName === "string" && parentName ? (byName.get(parentName) ?? null) : null;
    const isGroup = Boolean(row.is_group ?? row.is_group_account);
    const kindOf: StatementRow["kind"] = synthetic
      ? hasAmounts
        ? "total"
        : "section"
      : isCashFlow && !hasAmounts
        ? "section"
        : "account";
    const label = unquote(
      isCashFlow ? (row.section_name ?? row.section ?? row.account_name) : row.account_name,
    );
    const values: Record<string, number> = {};
    for (const column of columns) {
      if (row[column.key] !== undefined) values[column.key] = amount(row[column.key], minorUnit);
    }
    out.push({
      id,
      label: label || unquote(name),
      account: !synthetic && !isCashFlow && typeof row.account === "string" ? row.account : null,
      parent_id: parentId,
      indent: Math.max(0, Math.round(Number(row.indent) || 0)),
      // A cash flow section heading groups the lines under it.
      is_group: isGroup || (isCashFlow && kindOf === "section"),
      kind: kindOf,
      values,
    });
    if (typeof name === "string" && name && !synthetic) byName.set(name, id);
  });
  // A heading is a group when rows hang under it, whatever ERPNext called it.
  const parents = new Set(out.map((row) => row.parent_id).filter(Boolean));
  for (const row of out) if (parents.has(row.id)) row.is_group = true;
  return out;
}

function messagesOf(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(messagesOf);
  const text = String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? [text] : [];
}

function sumMinor(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

function lastColumnKey(kind: StatementKind, columns: readonly StatementColumn[]): string | null {
  if (columns.length === 0) return null;
  // Movements end in a "total" column; a balance sheet's last column is the closing balance.
  return kind !== "balance_sheet" && columns.some((column) => column.key === "total")
    ? "total"
    : columns[columns.length - 1]!.key;
}

function rootTotals(
  rows: readonly StatementRow[],
  accounts: ReadonlyMap<string, LedgerAccount>,
  key: string,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== "account" || row.parent_id !== null || !row.account) continue;
    const rootType = accounts.get(row.account)?.root_type ?? "";
    totals.set(rootType, (totals.get(rootType) ?? 0) + (row.values[key] ?? 0));
  }
  return totals;
}

/** Natural balances per root type from general-ledger totals: assets and expenses debit-positive. */
export function glRootBalances(
  totals: readonly GlTotal[],
  accounts: ReadonlyMap<string, LedgerAccount>,
  minorUnit: number,
): Record<"Asset" | "Liability" | "Equity" | "Income" | "Expense" | "unknown", number> {
  const balances = { Asset: 0, Liability: 0, Equity: 0, Income: 0, Expense: 0, unknown: 0 };
  for (const total of totals) {
    const net = amount(total.debit, minorUnit) - amount(total.credit, minorUnit);
    const rootType = accounts.get(total.account)?.root_type;
    switch (rootType) {
      case "Asset":
      case "Expense":
        balances[rootType] += net;
        break;
      case "Liability":
      case "Equity":
      case "Income":
        balances[rootType] -= net;
        break;
      default:
        balances.unknown += net;
    }
  }
  return balances;
}

function check(items: StatementCheckItem[], difference: number): StatementChecks {
  return { balanced: difference === 0, difference_minor: difference, items };
}

/**
 * Trial balance: the leaf accounts' debits equal their credits, at the opening, over the period and
 * at the close. Summed from the rows, not read from ERPNext's own total line.
 */
export function trialBalanceChecks(rows: readonly StatementRow[]): StatementChecks {
  const leaves = rows.filter((row) => row.kind === "account" && !row.is_group);
  const total = (key: string) => sumMinor(leaves.map((row) => row.values[key] ?? 0));
  const items = TRIAL_BALANCE_COLUMNS.map((key) => ({ key, amount_minor: total(key) }));
  const difference =
    Math.abs(total("opening_debit") - total("opening_credit")) +
    Math.abs(total("debit") - total("credit")) +
    Math.abs(total("closing_debit") - total("closing_credit"));
  return check(items, difference);
}

/**
 * Balance sheet: assets = liabilities + equity + the profit or loss not yet closed into equity.
 * Assets, liabilities and equity are the statement's own root lines at its last column; the profit
 * is read independently, from every general-ledger posting up to that date on income and expense
 * accounts (a period closing voucher's postings zero the closed years).
 */
export function balanceSheetChecks(
  rows: readonly StatementRow[],
  columns: readonly StatementColumn[],
  accounts: ReadonlyMap<string, LedgerAccount>,
  gl: ReturnType<typeof glRootBalances>,
): StatementChecks {
  const key = lastColumnKey("balance_sheet", columns);
  const roots = key ? rootTotals(rows, accounts, key) : new Map<string, number>();
  const assets = roots.get("Asset") ?? 0;
  const liabilities = roots.get("Liability") ?? 0;
  const equity = roots.get("Equity") ?? 0;
  const profit = gl.Income - gl.Expense;
  return check(
    [
      { key: "assets", amount_minor: assets },
      { key: "liabilities", amount_minor: liabilities },
      { key: "equity", amount_minor: equity },
      { key: "unclosed_profit_loss", amount_minor: profit },
    ],
    assets - (liabilities + equity + profit),
  );
}

/** Income statement: the statement's income less expenses equals the general ledger's. */
export function incomeStatementChecks(
  rows: readonly StatementRow[],
  columns: readonly StatementColumn[],
  accounts: ReadonlyMap<string, LedgerAccount>,
  gl: ReturnType<typeof glRootBalances>,
): StatementChecks {
  const key = lastColumnKey("income_statement", columns);
  const roots = key ? rootTotals(rows, accounts, key) : new Map<string, number>();
  const income = roots.get("Income") ?? 0;
  const expense = roots.get("Expense") ?? 0;
  const ledgerProfit = gl.Income - gl.Expense;
  return check(
    [
      { key: "income", amount_minor: income },
      { key: "expense", amount_minor: expense },
      { key: "net_profit", amount_minor: income - expense },
      { key: "ledger_net_profit", amount_minor: ledgerProfit },
    ],
    income - expense - ledgerProfit,
  );
}

/** Cash flow: the statement's net change in cash equals the change in cash and bank accounts. */
export function cashFlowChecks(
  rows: readonly StatementRow[],
  columns: readonly StatementColumn[],
  cashChange: number,
): StatementChecks {
  const key = lastColumnKey("cash_flow", columns);
  // ERPNext's last total line is the net change in cash.
  const totals = rows.filter((row) => row.kind === "total");
  const reported = key && totals.length > 0 ? (totals[totals.length - 1]!.values[key] ?? 0) : 0;
  return check(
    [
      { key: "net_change_in_cash", amount_minor: reported },
      { key: "ledger_change_in_cash", amount_minor: cashChange },
    ],
    reported - cashChange,
  );
}

function dayBefore(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export async function runStatement(
  erpnext: TenantErpNext,
  company: LedgerCompany,
  years: readonly FiscalYear[],
  kind: StatementKind,
  query: StatementQuery,
  locale: SupportedLocale,
  acceptLanguage: string | undefined,
): Promise<Statement> {
  const { filters, fiscalYear } = statementFilters(kind, company.name, query, years);
  const reportName = STATEMENT_REPORTS[kind];
  let report: ErpReport;
  try {
    const response = await erpnext.post<{ message?: Partial<ErpReport> }>(
      "/api/method/frappe.desk.query_report.run",
      { report_name: reportName, filters, ignore_prepared_report: 1 },
      { locale, ...(acceptLanguage ? { acceptLanguage } : {}) },
    );
    const message = response.data.message ?? {};
    report = {
      columns: Array.isArray(message.columns) ? (message.columns as ErpColumn[]) : [],
      result: Array.isArray(message.result) ? message.result : [],
      message: message.message ?? null,
    };
  } catch (error) {
    return translateErpNextError(error);
  }

  const columns = statementColumns(kind, report.columns);
  const rows = statementRows(kind, report.result, columns, company.minorUnit);

  let checks: StatementChecks;
  if (kind === "trial_balance") {
    checks = trialBalanceChecks(rows);
  } else {
    const accountList = await ledgerAccounts(erpnext, company.name, acceptLanguage);
    const accounts = new Map(accountList.map((account) => [account.name, account]));
    if (kind === "cash_flow") {
      const cashAccounts = accountList
        .filter(
          (account) =>
            !account.is_group &&
            (account.account_type === "Cash" || account.account_type === "Bank"),
        )
        .map((account) => account.name);
      const [opening, closing] = await Promise.all([
        glTotals(erpnext, company.name, {
          toDate: dayBefore(query.from_date),
          accounts: cashAccounts,
        }),
        glTotals(erpnext, company.name, { toDate: query.to_date, accounts: cashAccounts }),
      ]);
      const cash = (totals: GlTotal[]) => glRootBalances(totals, accounts, company.minorUnit).Asset;
      checks = cashFlowChecks(rows, columns, cash(closing) - cash(opening));
    } else if (kind === "balance_sheet") {
      const gl = glRootBalances(
        await glTotals(erpnext, company.name, { toDate: query.to_date }),
        accounts,
        company.minorUnit,
      );
      checks = balanceSheetChecks(rows, columns, accounts, gl);
    } else {
      const gl = glRootBalances(
        await glTotals(erpnext, company.name, {
          fromDate: query.from_date,
          toDate: query.to_date,
          accounts: accountList
            .filter((account) => account.root_type === "Income" || account.root_type === "Expense")
            .map((account) => account.name),
        }),
        accounts,
        company.minorUnit,
      );
      checks = incomeStatementChecks(rows, columns, accounts, gl);
    }
  }

  return {
    statement: kind,
    report_name: reportName,
    company: company.name,
    from_date: query.from_date,
    to_date: query.to_date,
    fiscal_year: fiscalYear?.name ?? null,
    periodicity: kind === "trial_balance" ? null : (query.periodicity ?? "yearly"),
    currency: company.currency,
    currency_minor_unit: company.minorUnit,
    columns,
    rows,
    checks,
    messages: messagesOf(report.message),
  };
}
