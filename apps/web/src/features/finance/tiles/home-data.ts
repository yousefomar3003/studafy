import { useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { useLocale } from "../../../lib/i18n";
import { formatMinor } from "../reports/statements";

import type { components } from "@studafy/api-client";

export type CollectionsReport = components["schemas"]["CollectionsByMethodReport"];
export type OutstandingByClassRow = components["schemas"]["OutstandingByClassRow"];
export type CollectionMode = "cash" | "bank_transfer" | "card_external" | "cheque" | "other";

/** How long the home's figures are reused before a revisit refetches them. */
export const HOME_STALE_MS = 5 * 60_000;

/** Minor units as the finance pages show money: "1,250.000 JOD", Western digits in both locales. */
export function useMinorMoney() {
  const { locale } = useLocale();
  return (minor: number, unit: number, currency: string) =>
    `${formatMinor(minor, unit, locale)} ${currency}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** A local calendar day as YYYY-MM-DD (not `toISOString`, which is the UTC day). */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "2026-12" for a local date. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/**
 * The last twelve months, this one included: from the first of the month eleven months back to
 * today. A rolling year rather than the calendar year, so a school year running September to June
 * is always seen whole, and well inside the report's 400-day limit.
 */
export function collectionsWindow(today: Date = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth() - 11, 1);
  const months = Array.from({ length: 12 }, (_, index) =>
    monthKey(new Date(start.getFullYear(), start.getMonth() + index, 1)),
  );
  return { from: isoDay(start), to: isoDay(today), months };
}

/**
 * Money received over the last twelve months, by day and method
 * (`GET /api/finance/reports/collections-by-method`): one indexed query on Studafy's own payment
 * records, so it answers while ERPNext is down. Two tiles and the summary strip read it, under the
 * report center's own query key.
 */
export function useCollectionsYear() {
  const { from, to } = collectionsWindow();
  return useQuery({
    queryKey: ["finance", "reports", "collections-by-method", from, to],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/reports/collections-by-method", {
        params: { query: { from_date: from, to_date: to } },
      });
      if (!data) throw new Error("The report returned no data.");
      return data as CollectionsReport;
    },
    staleTime: HOME_STALE_MS,
  });
}

export interface CollectionsSummary {
  currency: string;
  unit: number;
  /** One entry per month of the window, oldest first, zero for a month with no payments. */
  months: { key: string; minor: number }[];
  /** Per method, largest first; methods that received nothing are left out. */
  byMode: { mode: CollectionMode; minor: number; count: number }[];
  totalMinor: number;
  /** Currencies also received but not drawn (money is never added across currencies). */
  otherCurrencies: string[];
}

function decimals(amount: string): number {
  return amount.split(".")[1]?.length ?? 0;
}

/**
 * The window's figures in the school's main currency, the one most payments were made in. Null
 * when nothing was received.
 */
export function summarizeCollections(
  report: CollectionsReport,
  monthKeys: readonly string[],
): CollectionsSummary | null {
  const counts = new Map<string, number>();
  for (const total of report.totals) {
    counts.set(total.currency, (counts.get(total.currency) ?? 0) + total.count);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([currency]) => currency);
  const currency = ranked[0];
  if (!currency) return null;

  const totals = report.totals.filter((total) => total.currency === currency);
  const unit = decimals(totals[0]?.amount ?? "");
  const perMonth = new Map<string, number>();
  for (const row of report.rows) {
    if (row.currency !== currency) continue;
    const key = row.date.slice(0, 7);
    perMonth.set(key, (perMonth.get(key) ?? 0) + row.amount_minor);
  }
  const perMode = new Map<CollectionMode, { minor: number; count: number }>();
  for (const total of totals) {
    const mode: CollectionMode = total.payment_mode ?? "other";
    const entry = perMode.get(mode) ?? { minor: 0, count: 0 };
    entry.minor += total.amount_minor;
    entry.count += total.count;
    perMode.set(mode, entry);
  }

  return {
    currency,
    unit,
    months: monthKeys.map((key) => ({ key, minor: perMonth.get(key) ?? 0 })),
    byMode: [...perMode.entries()]
      .map(([mode, entry]) => ({ mode, ...entry }))
      .filter((entry) => entry.minor > 0)
      .sort((a, b) => b.minor - a.minor),
    totalMinor: totals.reduce((sum, total) => sum + total.amount_minor, 0),
    otherCurrencies: ranked.slice(1),
  };
}

/**
 * What is still owed per grade and section (`GET /api/finance/reports/outstanding-by-class`),
 * from Studafy's own invoice records, under the report center's own query key.
 */
export function useOutstandingByClass() {
  return useQuery({
    queryKey: ["finance", "reports", "outstanding-by-class"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/reports/outstanding-by-class");
      if (!data) throw new Error("The report returned no data.");
      return (data.rows ?? []) as OutstandingByClassRow[];
    },
    staleTime: HOME_STALE_MS,
  });
}

export interface GradeOwing {
  key: string;
  /** Null for students placed in no section this year. */
  name: string | null;
  outstandingMinor: number;
  overdueMinor: number;
}

/**
 * Sections folded into their grade, in the currency owed most, largest first. Grades owing nothing
 * are left out.
 */
export function owingByGrade(
  rows: readonly OutstandingByClassRow[],
  arabic: boolean,
): { currency: string; unit: number; grades: GradeOwing[]; totalMinor: number } | null {
  const perCurrency = new Map<string, number>();
  for (const row of rows) {
    perCurrency.set(row.currency, (perCurrency.get(row.currency) ?? 0) + row.outstanding_minor);
  }
  const currency = [...perCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!currency || (perCurrency.get(currency) ?? 0) <= 0) return null;

  const grades = new Map<string, GradeOwing>();
  let unit = 0;
  for (const row of rows) {
    if (row.currency !== currency) continue;
    unit = row.currency_minor_unit;
    const key = row.grade_level_id ?? "none";
    const grade = grades.get(key) ?? {
      key,
      name: row.grade_level_id ? (arabic && row.grade_name_ar) || row.grade_name || "" : null,
      outstandingMinor: 0,
      overdueMinor: 0,
    };
    grade.outstandingMinor += row.outstanding_minor;
    grade.overdueMinor += row.overdue_minor;
    grades.set(key, grade);
  }
  const list = [...grades.values()]
    .filter((grade) => grade.outstandingMinor > 0)
    .sort((a, b) => b.outstandingMinor - a.outstandingMinor);
  return {
    currency,
    unit,
    grades: list,
    totalMinor: list.reduce((sum, grade) => sum + grade.outstandingMinor, 0),
  };
}
