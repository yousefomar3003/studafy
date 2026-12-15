// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { equalSplit, minorToInput, parseMinor } from "../budgets/queries";

import { varianceLines } from "./BudgetVsActualReportPanel";
import { formatMinor, nestedGroupIds, statementExcelRows, visibleRows } from "./statements";

import type { Statement, StatementRow } from "./statements";
import type { VarianceReport } from "../budgets/queries";

function row(partial: Partial<StatementRow> & Pick<StatementRow, "id" | "label">): StatementRow {
  return {
    account: partial.label,
    parent_id: null,
    indent: 0,
    is_group: false,
    kind: "account",
    values: {},
    ...partial,
  };
}

// Assets > Current Assets > (Cash, Bank); then a total row at the top level.
const ROWS: StatementRow[] = [
  row({ id: "r0", label: "Assets", is_group: true, values: { total: 5000 } }),
  row({
    id: "r1",
    label: "Current Assets",
    parent_id: "r0",
    indent: 1,
    is_group: true,
    values: { total: 5000 },
  }),
  row({ id: "r2", label: "Cash", parent_id: "r1", indent: 2, values: { total: 2000 } }),
  row({ id: "r3", label: "Bank", parent_id: "r1", indent: 2, values: { total: 3000 } }),
  row({ id: "r4", label: "Total Asset", account: null, kind: "total", values: { total: 5000 } }),
];

describe("visibleRows", () => {
  test("shows everything when nothing is folded", () => {
    expect(visibleRows(ROWS, new Set()).map((r) => r.id)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  test("folding a group hides every row under it, however deep", () => {
    expect(visibleRows(ROWS, new Set(["r0"])).map((r) => r.id)).toEqual(["r0", "r4"]);
    expect(visibleRows(ROWS, new Set(["r1"])).map((r) => r.id)).toEqual(["r0", "r1", "r4"]);
  });
});

describe("nestedGroupIds", () => {
  test("lists group rows below the top level only", () => {
    expect(nestedGroupIds(ROWS)).toEqual(["r1"]);
  });
});

describe("formatMinor", () => {
  test("keeps the currency's precision and Western digits in either language", () => {
    expect(formatMinor(14403500, 3, "en")).toBe("14,403.500");
    expect(formatMinor(-1250, 2, "en")).toBe("-12.50");
    expect(formatMinor(14403500, 3, "ar")).toMatch(/^14.403.500$/);
  });
});

describe("statementExcelRows", () => {
  test("writes a title block, the header and every row indented, amounts as numbers", () => {
    const statement = {
      statement: "balance_sheet",
      report_name: "Balance Sheet",
      company: "Studafy School",
      school_name: "Studafy School",
      from_date: "2026-01-01",
      to_date: "2026-12-31",
      fiscal_year: "2026",
      periodicity: "yearly",
      currency: "JOD",
      currency_minor_unit: 3,
      columns: [{ key: "total", label: "2026" }],
      rows: ROWS,
      checks: { balanced: true, difference_minor: 0, items: [] },
      messages: [],
    } as unknown as Statement;

    const sheet = statementExcelRows(statement, "Balance sheet", {
      account: "Account",
      period: "2026-01-01 to 2026-12-31",
    });

    expect(sheet.slice(0, 5)).toEqual([
      ["Studafy School"],
      ["Balance sheet"],
      ["2026-01-01 to 2026-12-31"],
      [],
      ["Account", "2026"],
    ]);
    expect(sheet[7]).toEqual(["        Cash", 2]);
    expect(sheet).toHaveLength(5 + ROWS.length);
  });
});

describe("budget amounts", () => {
  test("parseMinor reads plain amounts at the currency's precision and rejects the rest", () => {
    expect(parseMinor("12.5", 3)).toBe(12500);
    expect(parseMinor("1,200", 3)).toBe(1200000);
    expect(parseMinor("0", 2)).toBe(0);
    expect(parseMinor("1.2345", 3)).toBeNull();
    expect(parseMinor("-5", 3)).toBeNull();
    expect(parseMinor("abc", 3)).toBeNull();
  });

  test("minorToInput shows every decimal place", () => {
    expect(minorToInput(12500, 3)).toBe("12.500");
  });

  test("equalSplit spreads the year over twelve months, the first months taking the remainder", () => {
    const months = equalSplit(1000005);
    expect(months).toHaveLength(12);
    expect(months.reduce((sum, month) => sum + month, 0)).toBe(1000005);
    expect(months.slice(8, 10)).toEqual([83334, 83333]);
  });
});

describe("varianceLines", () => {
  const figures = (budget: number, actual: number) => ({
    budget_minor: budget,
    actual_minor: actual,
    variance_minor: budget - actual,
    percent_used: budget === 0 ? null : Math.round((actual / budget) * 1000) / 10,
    over_budget: actual > budget,
  });

  test("lists expenses then income, each followed by its total, for the chosen view", () => {
    const report = {
      fiscal_year: "2026",
      year_start_date: "2026-01-01",
      year_end_date: "2026-12-31",
      months: [],
      through_month: 11,
      currency: "JOD",
      currency_minor_unit: 3,
      rows: [
        {
          budget_id: "b-income",
          account: "Tuition Fees - STUD",
          account_name: "Tuition Fees",
          root_type: "Income",
          month: figures(10, 5),
          year_to_date: figures(100, 50),
          annual: figures(120, 50),
        },
        {
          budget_id: "b-stationery",
          account: "Print and Stationery - STUD",
          account_name: "Print and Stationery",
          root_type: "Expense",
          month: figures(150000, 125500),
          year_to_date: figures(1200000, 1300000),
          annual: figures(1200000, 1300000),
        },
      ],
      totals: [
        {
          root_type: "Expense",
          month: figures(150000, 125500),
          year_to_date: figures(1200000, 1300000),
          annual: figures(1200000, 1300000),
        },
        {
          root_type: "Income",
          month: figures(10, 5),
          year_to_date: figures(100, 50),
          annual: figures(120, 50),
        },
      ],
    } as unknown as VarianceReport;

    const lines = varianceLines(report, "year_to_date", (rootType) => `Total ${rootType}`);

    expect(lines.map((line) => line.label)).toEqual([
      "Print and Stationery",
      "Total Expense",
      "Tuition Fees",
      "Total Income",
    ]);
    expect(lines[0]?.figures.over_budget).toBe(true);
    expect(lines[1]?.isTotal).toBe(true);
    expect(lines[2]?.figures.budget_minor).toBe(100);
  });
});
