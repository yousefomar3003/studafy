import { api } from "../../../lib/api";
import { formatNumber } from "../../../lib/i18n/format";
import { majorAmount } from "../export/excel";

import type { Locale } from "../../../lib/i18n/config";
import type { XlsxCell } from "../../../lib/xlsx-write";
import type { components } from "@studafy/api-client";

export type Statement = components["schemas"]["FinanceStatement"];
export type StatementKind = components["schemas"]["FinanceStatementKind"];
export type StatementRow = Statement["rows"][number];
export type Periodicity = Exclude<components["schemas"]["FinanceStatementPeriodicity"], null>;
export type FiscalYears = components["schemas"]["FinanceFiscalYears"];
export type FiscalYear = FiscalYears["fiscal_years"][number];

export const STATEMENT_KINDS: readonly StatementKind[] = [
  "trial_balance",
  "income_statement",
  "balance_sheet",
  "cash_flow",
];

export const FISCAL_YEARS_QUERY_KEY = ["finance", "fiscal-years"] as const;

export async function fetchFiscalYears(): Promise<FiscalYears> {
  const { data } = await api.GET("/api/finance/fiscal-years");
  if (!data) throw new Error("No fiscal years returned.");
  return data as FiscalYears;
}

export interface StatementFilters {
  fromDate: string;
  toDate: string;
  periodicity?: Periodicity;
}

export async function fetchStatement(
  kind: StatementKind,
  filters: StatementFilters,
): Promise<Statement> {
  const { data } = await api.GET("/api/finance/reports/statements/{statement}", {
    params: {
      path: { statement: kind },
      query: {
        from_date: filters.fromDate,
        to_date: filters.toDate,
        periodicity: kind === "trial_balance" ? undefined : filters.periodicity,
      },
    },
  });
  if (!data) throw new Error("The statement returned no data.");
  return data as unknown as Statement;
}

/**
 * The rows to show: every row whose ancestors are all expanded. `collapsed` holds the ids of group
 * rows the reader folded; folding a row hides everything under it, however deep.
 */
export function visibleRows(
  rows: readonly StatementRow[],
  collapsed: ReadonlySet<string>,
): StatementRow[] {
  const hidden = new Set<string>();
  const shown: StatementRow[] = [];
  for (const row of rows) {
    if (row.parent_id && (hidden.has(row.parent_id) || collapsed.has(row.parent_id))) {
      hidden.add(row.id);
      continue;
    }
    shown.push(row);
  }
  return shown;
}

/** Group rows below the top level: folding these shows a statement's main headings only. */
export function nestedGroupIds(rows: readonly StatementRow[]): string[] {
  return rows.filter((row) => row.is_group && row.parent_id !== null).map((row) => row.id);
}

/** A minor-units amount at the currency's precision, Western digits, grouped: "14,403.500". */
export function formatMinor(minor: number, unit: number, locale: Locale): string {
  return formatNumber(minor / 10 ** unit, locale, {
    minimumFractionDigits: unit,
    maximumFractionDigits: unit,
    numberingSystem: "latn",
  });
}

/**
 * The statement as spreadsheet rows: a title block (school, statement, dates), the header, then
 * every row (folded or not), indented by its depth, amounts as numbers.
 */
export function statementExcelRows(
  statement: Statement,
  title: string,
  headers: { account: string; period: string },
): XlsxCell[][] {
  const unit = statement.currency_minor_unit;
  return [
    [statement.school_name],
    [title],
    [headers.period],
    [],
    [headers.account, ...statement.columns.map((column) => column.label)],
    ...statement.rows.map((row) => [
      `${"    ".repeat(row.indent)}${row.label}`,
      ...statement.columns.map((column) => {
        const value = row.values[column.key];
        return value === undefined ? "" : majorAmount(value, unit);
      }),
    ]),
  ];
}
