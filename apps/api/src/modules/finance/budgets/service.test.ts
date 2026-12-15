// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import {
  distributionPercentages,
  equalSplit,
  figures,
  fiscalMonthIndex,
  fiscalMonths,
} from "./service";

const SCHOOL_YEAR = {
  name: "2026-2027",
  year_start_date: "2026-09-01",
  year_end_date: "2027-08-31",
};
const CALENDAR_YEAR = { name: "2026", year_start_date: "2026-01-01", year_end_date: "2026-12-31" };

describe("fiscal months", () => {
  test("twelve months from the fiscal year's first, across a calendar year", () => {
    expect(fiscalMonths(SCHOOL_YEAR)).toEqual([
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
      "2027-02-01",
      "2027-03-01",
      "2027-04-01",
      "2027-05-01",
      "2027-06-01",
      "2027-07-01",
      "2027-08-01",
    ]);
    expect(fiscalMonthIndex(SCHOOL_YEAR, "2026-09-01")).toBe(0);
    expect(fiscalMonthIndex(SCHOOL_YEAR, "2027-01-31")).toBe(4);
    expect(fiscalMonthIndex(SCHOOL_YEAR, "2027-08-31")).toBe(11);
    expect(fiscalMonthIndex(SCHOOL_YEAR, "2026-08-31")).toBe(-1);
    expect(fiscalMonthIndex(SCHOOL_YEAR, "2027-09-01")).toBe(-1);
  });
});

describe("splits", () => {
  test("an equal split adds up to the year, the first months taking the remainder", () => {
    const months = equalSplit(1_000_005);
    expect(months.reduce((a, b) => a + b, 0)).toBe(1_000_005);
    expect(months.slice(0, 5)).toEqual([83_334, 83_334, 83_334, 83_334, 83_334]);
    expect(months[11]).toBe(83_333);
  });

  test("custom amounts become percentages that add to 100 and round back to the same fils", () => {
    const monthly = [
      100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000,
      50_000, 150_000,
    ];
    const annual = 1_200_000;
    const percentages = distributionPercentages(CALENDAR_YEAR, monthly, annual);
    expect(percentages[0]).toEqual({ month: "January", percentage_allocation: 8.333333333 });
    expect(percentages[11]!.month).toBe("December");
    const total = percentages.reduce((sum, row) => sum + row.percentage_allocation, 0);
    expect(Math.round(total * 100) / 100).toBe(100);
    // What ERPNext derives from each percentage is the officer's amount, to the fils.
    percentages.forEach((row, index) => {
      expect(Math.round((annual * row.percentage_allocation) / 100)).toBe(monthly[index]!);
    });
  });

  test("a school year's months are named from its own start", () => {
    const percentages = distributionPercentages(SCHOOL_YEAR, equalSplit(1200), 1200);
    expect(percentages.map((row) => row.month).slice(0, 2)).toEqual(["September", "October"]);
  });
});

describe("variance figures", () => {
  test("an expense over its budget is flagged; percent used has one decimal", () => {
    expect(figures("Expense", 150_000, 175_500)).toEqual({
      budget_minor: 150_000,
      actual_minor: 175_500,
      variance_minor: -25_500,
      percent_used: 117,
      over_budget: true,
    });
    expect(figures("Expense", 150_000, 125_500)).toMatchObject({
      variance_minor: 24_500,
      percent_used: 83.7,
      over_budget: false,
    });
    expect(figures("Expense", 0, 10)).toMatchObject({ percent_used: null, over_budget: true });
  });

  test("income above its target is good news, never over budget", () => {
    expect(figures("Income", 100_000, 120_000)).toEqual({
      budget_minor: 100_000,
      actual_minor: 120_000,
      variance_minor: 20_000,
      percent_used: 120,
      over_budget: false,
    });
  });
});
