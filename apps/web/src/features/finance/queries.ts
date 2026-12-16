import { useQuery } from "@tanstack/react-query";

import { api } from "../../lib/api";
import { formatNumber } from "../../lib/i18n";

import { formatMoney } from "./shared/money";

import type { Locale } from "../../lib/i18n";
import type { components } from "@studafy/api-client";

/**
 * Mirrors `components["schemas"]["FinanceReportResponse"]` with plain (mutable) arrays. The
 * generated type's `readonly unknown[]` fields lose their array prototype through `api.GET`'s
 * response typing — the same pre-existing `@studafy/api-client` typing gap `NotificationBell.tsx`
 * documents for `notifications` — so fetchers below cast into this shape instead of the generated
 * one, restoring `.map`/`.filter`/`.reduce` without widening to `any`.
 */
export interface FinanceReportResponse {
  report_name: string;
  columns: unknown[];
  rows: unknown[];
  report_summary: unknown[];
  presentation: {
    locale: "en" | "ar";
    direction: "ltr" | "rtl";
    currency: "JOD";
    currency_precision: 3;
    currency_display: Record<string, string>[];
  };
  /** The aging report's students behind each ERPNext Customer (`party`), keyed by that name. */
  party_labels?: Record<string, FinancePartyLabel>;
}

export type FinancePartyLabel = components["schemas"]["FinancePartyLabel"];

export type Payment = components["schemas"]["Payment"];
/** A payment as `GET /api/finance/payments` lists it: with its student's name and family. */
export type PaymentListItem = components["schemas"]["PaymentListItem"];

/** Local calendar date as YYYY-MM-DD, matching `AttendanceHeatMapTile`'s `dateString` helper. */
export function todayIsoDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

// ---------------------------------------------------------------------------
// Report shape helpers
//
// `columns`/`rows`/`report_summary` are `unknown[]` in the OpenAPI contract — ERPNext's own report
// shape, which Studafy passes through rather than re-validating (see
// docs/modules/finance-reports-definitions.md). Everything below narrows that `unknown` defensively:
// a column this dashboard expects but doesn't find means "don't render that part," never a guess.
// ---------------------------------------------------------------------------

export interface ReportColumn {
  fieldname?: string;
  label?: string;
  fieldtype?: string;
}

interface IndexedColumn {
  column: ReportColumn;
  index: number;
}

function isReportColumn(value: unknown): value is ReportColumn {
  return value !== null && typeof value === "object";
}

function indexedColumns(report: FinanceReportResponse): IndexedColumn[] {
  const result: IndexedColumn[] = [];
  report.columns.forEach((column, index) => {
    if (isReportColumn(column)) result.push({ column, index });
  });
  return result;
}

/** A report row's value for one column. ERPNext query reports return rows either positionally
 * (array, matched by column order) or by fieldname (dict) depending on the report's own
 * implementation — both are read the same way here. */
function cellValue(row: unknown, { column, index }: IndexedColumn): unknown {
  // `index` and `column.fieldname` are drawn only from the report's own `columns` metadata, never
  // external input — the same bounded-key shape `role-home.ts` documents for this rule.
  /* eslint-disable security/detect-object-injection */
  if (Array.isArray(row)) return row[index];
  if (row !== null && typeof row === "object" && column.fieldname) {
    return (row as Record<string, unknown>)[column.fieldname];
  }
  /* eslint-enable security/detect-object-injection */
  return undefined;
}

function findColumn(
  columns: readonly IndexedColumn[],
  fieldnames: readonly string[],
): IndexedColumn | undefined {
  for (const fieldname of fieldnames) {
    const found = columns.find((entry) => entry.column.fieldname === fieldname);
    if (found) return found;
  }
  return undefined;
}

function toFiniteNumber(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

/** A report figure (or a client-computed total, e.g. a bucket sum) as money: the report's own
 * currency precision rather than JOD's 3 decimal places hardcoded (see `currency.ts` on the API
 * side for why that exponent is never assumed), in the one finance money format. */
export function formatReportMoney(
  value: number,
  report: FinanceReportResponse,
  currency: string = report.presentation.currency,
  locale: Locale = report.presentation.locale,
): string {
  return formatMoney(value, currency, locale, report.presentation.currency_precision);
}

// ---------------------------------------------------------------------------
// Aging buckets — ar-aging ("Accounts Receivable Summary"), one row per party
// ---------------------------------------------------------------------------

/** What an aging bucket covers, read from ERPNext's label: "31-60" or "121-Above". */
export type AgingRange = { from: number; to: number } | { over: number };

/**
 * ERPNext labels its aging buckets "0-30", "31-60" … "121-Above" (the last one translated with the
 * report). Read the numbers, not the words, so the app can say "31–60 days" and "Over 120 days" in
 * the reader's language. `null` for a label with no numbers, which is then shown as it came.
 */
export function agingBucketRange(label: string): AgingRange | null {
  const numbers = (label.match(/\d+/g) ?? []).map(Number);
  const [first, second] = numbers;
  if (first === undefined) return null;
  if (second !== undefined) return { from: first, to: second };
  return { over: Math.max(0, first - 1) };
}

export interface AgingBucket {
  fieldname: string;
  label: string;
  total: number;
}

/** ERPNext names this report's aging columns `range1`..`rangeN`; the API always fixes the filter
 * boundaries at 30/60/90 days (see `buildFilters` in `reports/service.ts`), so these are always
 * "0-30", "31-60", "61-90", "90-Above" in whatever locale the request asked for. */
const AGING_BUCKET_PATTERN = /^range\d+$/i;

/** One bucket per matching column, summed across every party row. Studafy never computes aging
 * itself (see docs/modules/finance-reports-definitions.md) — this only totals what ERPNext already
 * returned, using ERPNext's own column labels. */
/**
 * The report's data rows, without the total row ERPNext appends. ERPNext adds that row positionally
 * (an array) after rows it returns by fieldname (dicts); summing it with the rows it totals would
 * count every amount twice. A report whose rows are all positional is returned whole, since its
 * total row cannot be told apart by shape.
 */
function dataRows(report: FinanceReportResponse): unknown[] {
  const last = report.rows.at(-1);
  const keyed = report.rows.slice(0, -1).some((row) => isRecord(row) && !Array.isArray(row));
  return Array.isArray(last) && keyed ? report.rows.slice(0, -1) : report.rows;
}

export function agingBuckets(report: FinanceReportResponse): AgingBucket[] {
  return indexedColumns(report)
    .filter(
      ({ column }) =>
        column.fieldtype === "Currency" &&
        typeof column.fieldname === "string" &&
        AGING_BUCKET_PATTERN.test(column.fieldname),
    )
    .map((entry) => ({
      fieldname: entry.column.fieldname as string,
      label: entry.column.label ?? (entry.column.fieldname as string),
      total: dataRows(report).reduce<number>(
        (sum, row) => sum + toFiniteNumber(cellValue(row, entry)),
        0,
      ),
    }));
}

// ---------------------------------------------------------------------------
// Report summary cards — collections-vs-due KPI numbers ("collections vs due this term")
// ---------------------------------------------------------------------------

export interface ReportSummaryCard {
  label: string;
  /** Set instead of `label` when the card is labelled by this app rather than by ERPNext. */
  labelKey?: string;
  display: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

/** ERPNext marks a money card `datatype: "Currency"`; a card without a datatype is money too. */
function isMoneyCard(entry: Record<string, unknown>): boolean {
  return entry.datatype === undefined || entry.datatype === "Currency";
}

function cardCurrency(entry: Record<string, unknown>, report: FinanceReportResponse): string {
  return typeof entry.currency === "string" && entry.currency
    ? entry.currency
    : report.presentation.currency;
}

/** The totals the Accounts Receivable report's own total row carries, and how this app names them. */
const TOTAL_ROW_CARDS = [
  { fieldname: "invoiced", labelKey: "finance.tiles.collections.invoiced" },
  { fieldname: "paid", labelKey: "finance.tiles.collections.collected" },
  { fieldname: "outstanding", labelKey: "finance.tiles.collections.outstanding" },
] as const;

/**
 * ERPNext's own `report_summary` cards, verbatim. Studafy does not compute collections or due totals
 * (see docs/modules/finance-reports-definitions.md), so the tile renders ERPNext's figures as-is.
 *
 * ERPNext's Accounts Receivable report returns no `report_summary` at all; its totals live in the
 * positional total row it appends after the data rows. When there are no summary cards, that row's
 * invoiced, paid and outstanding figures are shown instead: still ERPNext's arithmetic, only placed
 * on cards, so the tile is never empty when the report has data.
 */
export function reportSummaryCards(
  report: FinanceReportResponse,
  /** The reader's language; the report's own when not given. */
  locale: Locale = report.presentation.locale,
): ReportSummaryCard[] {
  const cards = report.report_summary.filter(isRecord).map((entry) => {
    const label = typeof entry.label === "string" ? entry.label : "";
    const value = entry.value;
    const display =
      typeof value === "number"
        ? isMoneyCard(entry)
          ? formatReportMoney(value, report, cardCurrency(entry, report), locale)
          : formatNumber(value, locale, { numberingSystem: "latn" })
        : typeof value === "string"
          ? value
          : "—";
    return { label, display };
  });
  return cards.length > 0 ? cards : totalRowCards(report, locale);
}

function totalRowCards(report: FinanceReportResponse, locale: Locale): ReportSummaryCard[] {
  // ERPNext appends its total row positionally (an array) after the dict-shaped data rows.
  const totalRow = report.rows.at(-1);
  if (!Array.isArray(totalRow) || report.rows.length < 2) return [];
  const columns = indexedColumns(report);
  const currencyColumn = findColumn(columns, ["currency"]);
  const currency = String(
    (currencyColumn && cellValue(totalRow, currencyColumn)) || report.presentation.currency,
  );
  return TOTAL_ROW_CARDS.flatMap(({ fieldname, labelKey }) => {
    const column = findColumn(columns, [fieldname]);
    if (!column) return [];
    const value = cellValue(totalRow, column);
    if (typeof value !== "number") return [];
    return [{ label: "", labelKey, display: formatReportMoney(value, report, currency, locale) }];
  });
}

// ---------------------------------------------------------------------------
// Fetchers
// ---------------------------------------------------------------------------

export async function fetchArAgingReport(): Promise<FinanceReportResponse | undefined> {
  const { data } = await api.GET("/api/finance/reports/ar-aging");
  return data as FinanceReportResponse | undefined;
}

export async function fetchCollectionsVsDueReport(): Promise<FinanceReportResponse | undefined> {
  const { data } = await api.GET("/api/finance/reports/collections-vs-due");
  return data as FinanceReportResponse | undefined;
}

const RECENT_PAYMENTS_LIMIT = 10;

export async function fetchRecentPayments(): Promise<{
  payments: PaymentListItem[];
  total: number;
}> {
  const { data } = await api.GET("/api/finance/payments", {
    params: { query: { limit: RECENT_PAYMENTS_LIMIT, offset: 0 } },
  });
  // `readonly Payment[]` loses its array prototype through the generated response type here — the
  // same pre-existing `@studafy/api-client` typing gap `NotificationBell.tsx` documents for
  // `notifications`. The annotation restores it without widening to `any`.
  return {
    payments: (data?.payments ?? []) as PaymentListItem[],
    total: data?.total ?? 0,
  };
}

export const COLLECTIONS_VS_DUE_QUERY_KEY = ["finance", "collections-vs-due"] as const;
export const AR_AGING_QUERY_KEY = ["finance", "ar-aging"] as const;
export const RECENT_PAYMENTS_QUERY_KEY = ["finance", "payments", "recent"] as const;

/**
 * The `collections-vs-due` report. The finance home's summary strip reads its `report_summary`
 * cards and the overdue tile its rows; sharing this hook means the report is fetched once.
 */
export function useCollectionsVsDueQuery() {
  return useQuery({
    queryKey: COLLECTIONS_VS_DUE_QUERY_KEY,
    queryFn: fetchCollectionsVsDueReport,
  });
}
