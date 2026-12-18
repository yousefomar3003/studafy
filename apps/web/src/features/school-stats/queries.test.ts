// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { attendanceRate, bucketStarts, periodRange } from "./queries";

describe("bucketStarts", () => {
  test("lists every day in the inclusive range", () => {
    expect(bucketStarts("2026-02-27", "2026-03-02", "day")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
  });

  test("starts weeks on Monday, as Postgres date_trunc does", () => {
    // 2026-12-16 is a Wednesday; its week starts on Monday 2026-12-14.
    expect(bucketStarts("2026-12-16", "2026-12-29", "week")).toEqual([
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ]);
  });

  test("starts months on the 1st and crosses the year", () => {
    expect(bucketStarts("2026-11-20", "2027-01-05", "month")).toEqual([
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
    ]);
  });
});

describe("periodRange", () => {
  test("ends today and counts today as the period's last day", () => {
    expect(periodRange("7", new Date(2026, 11, 16))).toEqual({
      start_date: "2026-12-10",
      end_date: "2026-12-16",
    });
  });

  test("keeps the longest period inside the API's 366-day limit", () => {
    const { start_date, end_date } = periodRange("365", new Date(2028, 2, 1));
    const days = (Date.parse(end_date) - Date.parse(start_date)) / 86_400_000 + 1;
    expect(days).toBe(365);
  });
});

describe("attendanceRate", () => {
  test("counts late as attended and never exceeds 100", () => {
    const metrics = {
      total_records: 3,
      present_count: 2,
      absent_count: 0,
      late_count: 1,
      excused_count: 0,
      present_percent: 66.67,
      absent_percent: 0,
      late_percent: 33.34,
      excused_percent: 0,
    };
    expect(attendanceRate(metrics)).toBe(100);
  });
});
