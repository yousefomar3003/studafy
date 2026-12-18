import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api } from "../../lib/api";
import { fetchActiveClasses } from "../admin/students/queries";

import type { components } from "@studafy/api-client";

export type AttendanceMetrics = components["schemas"]["AttendanceReportMetrics"];
type AttendanceSummary = components["schemas"]["AttendanceReportSummary"];
type AttendanceTrends = components["schemas"]["AttendanceReportTrends"];

/** No realtime event covers these figures, so the home page polls them like the admin home does. */
const STATS_POLL_MS = 60_000;

export const STATS_PERIODS = ["7", "30", "90", "365"] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];

export const STATS_INTERVALS = ["day", "week", "month"] as const;
export type StatsInterval = (typeof STATS_INTERVALS)[number];

/** Local calendar date as YYYY-MM-DD: "today" is the viewer's day, not UTC's. */
function dateString(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The inclusive range a period covers, ending today. The reports API caps a range at 366
 * inclusive days, so the longest period (365) stays inside it.
 */
export function periodRange(period: StatsPeriod, today = new Date()) {
  const start = new Date(today);
  start.setDate(today.getDate() - (Number(period) - 1));
  return { start_date: dateString(start), end_date: dateString(today) };
}

/** "YYYY-MM-DD" as a local date, so a bucket never shifts a day in a timezone west of UTC. */
export function localDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/**
 * Every bucket start in the inclusive range, aligned as the API aligns them (Postgres
 * `date_trunc`: weeks start on Monday, months on the 1st). The API returns only buckets that hold
 * records, so the chart fills the gaps from this to keep its time axis true.
 */
export function bucketStarts(startDate: string, endDate: string, interval: StatsInterval) {
  const cursor = localDate(startDate);
  const end = localDate(endDate);
  if (interval === "week") cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
  if (interval === "month") cursor.setDate(1);
  const starts: string[] = [];
  while (cursor <= end) {
    starts.push(dateString(cursor));
    if (interval === "day") cursor.setDate(cursor.getDate() + 1);
    else if (interval === "week") cursor.setDate(cursor.getDate() + 7);
    else cursor.setMonth(cursor.getMonth() + 1);
  }
  return starts;
}

/** Attendance rate as the API defines it: present plus late, as a percentage of records. */
export function attendanceRate(metrics: AttendanceMetrics): number {
  return Math.min(100, metrics.present_percent + metrics.late_percent);
}

/**
 * Headcounts for the cards, the people-by-role ring and the accounts chart, for the whole school
 * or one class, with how many of each joined within the period.
 */
export function usePeopleStatsQuery(period: StatsPeriod, classId: string | undefined) {
  const range = periodRange(period);
  return useQuery({
    queryKey: ["school-stats", "people", range, classId ?? null],
    queryFn: async () => {
      const { data } = await api.GET("/api/users/people-stats", {
        params: { query: { ...range, class_id: classId } },
      });
      return data;
    },
    placeholderData: keepPreviousData,
    refetchInterval: STATS_POLL_MS,
  });
}

/**
 * Every active class, for the class filter: the filter narrows the headcounts too, so it lists
 * classes whether or not they have attendance in the period. Shares its cache with the students
 * directory's class filter.
 */
export function useActiveClassesQuery() {
  return useQuery({ queryKey: ["classes", "active"], queryFn: fetchActiveClasses });
}

/**
 * The whole school's attendance for the period, one row per class. Never narrowed to the chosen
 * class: its rows are the class filter's options and the by-class chart, which must keep showing
 * every class while one is selected.
 */
export function useAttendanceByClassQuery(period: StatsPeriod) {
  const range = periodRange(period);
  return useQuery({
    queryKey: ["school-stats", "attendance-by-class", range],
    queryFn: async () => {
      const { data } = await api.GET("/api/attendance/reports/summary", {
        params: { query: { ...range, group_by: "class", limit: 500 } },
      });
      // openapi-fetch's response transform drops Array members from the generated readonly
      // arrays; restore the schema type at this boundary, as the attendance reports adapter does.
      return data as AttendanceSummary | undefined;
    },
    placeholderData: keepPreviousData,
    refetchInterval: STATS_POLL_MS,
  });
}

/** Attendance over the period in day, week or month buckets, for one class or the whole school. */
export function useAttendanceTrendQuery(
  period: StatsPeriod,
  interval: StatsInterval,
  classId: string | undefined,
) {
  const range = periodRange(period);
  return useQuery({
    queryKey: ["school-stats", "attendance-trend", range, interval, classId ?? null],
    queryFn: async () => {
      const { data } = await api.GET("/api/attendance/reports/trends", {
        params: { query: { ...range, interval, class_id: classId } },
      });
      return data as AttendanceTrends | undefined;
    },
    placeholderData: keepPreviousData,
    refetchInterval: STATS_POLL_MS,
  });
}
