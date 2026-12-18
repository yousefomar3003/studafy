import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { periodRange } from "../../school-stats/queries";
import { CLASS_OPTIONS_KEY, fetchClassOptions } from "../invoices/queries";

import type { StatsInterval, StatsPeriod } from "../../school-stats/queries";
import type { components } from "@studafy/api-client";

export type FinanceOverview = components["schemas"]["FinanceOverview"];
export type FinanceOverviewCurrency = components["schemas"]["FinanceOverviewCurrency"];

/** No realtime event covers these figures, so the dashboard polls them like the home statistics. */
const STATS_POLL_MS = 60_000;

/** The finance overview for the period, the whole school or one grade, in `interval` buckets. */
export function useFinanceOverviewQuery(
  period: StatsPeriod,
  interval: StatsInterval,
  gradeId: string | undefined,
) {
  const range = periodRange(period);
  return useQuery({
    queryKey: ["finance-stats", "overview", range, interval, gradeId ?? null],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/reports/overview", {
        params: {
          query: {
            from_date: range.start_date,
            to_date: range.end_date,
            interval,
            grade_level_id: gradeId,
          },
        },
      });
      // openapi-fetch's response transform drops Array members from the generated readonly
      // arrays; restore the schema type at this boundary.
      return data as FinanceOverview | undefined;
    },
    placeholderData: keepPreviousData,
    refetchInterval: STATS_POLL_MS,
  });
}

/** This year's grades, for the grade filter; shares its cache with the invoice list's filters. */
export function useFinanceGradesQuery() {
  return useQuery({ queryKey: CLASS_OPTIONS_KEY, queryFn: fetchClassOptions });
}

/** Minor units as the currency's major amount (500000 with 2 decimals is 5000). */
export function toMajor(minor: number, minorUnit: number): number {
  return minor / 10 ** minorUnit;
}
