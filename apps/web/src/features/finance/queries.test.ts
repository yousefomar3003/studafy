// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { agingBucketRange, agingBuckets, formatReportMoney, reportSummaryCards } from "./queries";

import type { FinanceReportResponse } from "./queries";

function report(overrides: Partial<FinanceReportResponse>): FinanceReportResponse {
  return {
    report_name: "Test Report",
    columns: [],
    rows: [],
    report_summary: [],
    presentation: {
      locale: "en",
      direction: "ltr",
      currency: "JOD",
      currency_precision: 3,
      currency_display: [],
    },
    ...overrides,
  } as FinanceReportResponse;
}

describe("agingBuckets", () => {
  const arAgingReport = report({
    columns: [
      { fieldname: "party_name", fieldtype: "Data", label: "Customer" },
      { fieldname: "range1", fieldtype: "Currency", label: "0-30" },
      { fieldname: "range2", fieldtype: "Currency", label: "31-60" },
      { fieldname: "range3", fieldtype: "Currency", label: "61-90" },
      { fieldname: "range4", fieldtype: "Currency", label: "90-Above" },
    ],
    rows: [
      { party_name: "Family A", range1: 100, range2: 0, range3: 0, range4: 0 },
      { party_name: "Family B", range1: 25, range2: 50, range3: 0, range4: 0 },
    ],
  });

  test("sums each ERPNext-named range column across every row, using ERPNext's own labels", () => {
    expect(agingBuckets(arAgingReport)).toEqual([
      { fieldname: "range1", label: "0-30", total: 125 },
      { fieldname: "range2", label: "31-60", total: 50 },
      { fieldname: "range3", label: "61-90", total: 0 },
      { fieldname: "range4", label: "90-Above", total: 0 },
    ]);
  });

  test("reads positional (array) rows the same way as dict rows", () => {
    const positional = report({
      columns: arAgingReport.columns,
      rows: [
        ["Family A", 100, 0, 0, 0],
        ["Family B", 25, 50, 0, 0],
      ],
    });
    expect(agingBuckets(positional).map((bucket) => bucket.total)).toEqual([125, 50, 0, 0]);
  });

  test("does not count ERPNext's appended total row a second time", () => {
    const withTotalRow = report({
      columns: arAgingReport.columns,
      rows: [...arAgingReport.rows, ["", 125, 50, 0, 0]],
    });
    expect(agingBuckets(withTotalRow).map((bucket) => bucket.total)).toEqual([125, 50, 0, 0]);
  });

  test("ignores non-currency and non-range columns", () => {
    const withExtras = report({
      columns: [
        { fieldname: "party_name", fieldtype: "Data" },
        { fieldname: "advance_amount", fieldtype: "Currency" },
        { fieldname: "range1", fieldtype: "Currency", label: "0-30" },
      ],
      rows: [{ party_name: "A", advance_amount: 999, range1: 10 }],
    });
    expect(agingBuckets(withExtras)).toEqual([{ fieldname: "range1", label: "0-30", total: 10 }]);
  });

  test("returns no buckets when the report carries none", () => {
    expect(agingBuckets(report({}))).toEqual([]);
  });
});

describe("reportSummaryCards", () => {
  test("formats money at the report's own currency precision and passes strings through", () => {
    const summaryReport = report({
      report_summary: [
        { label: "Total Outstanding", value: 14836.99, datatype: "Currency" },
        { label: "Collected", value: "500.000" },
        { value: 42 },
        { label: "Invoices", value: 1250, datatype: "Int" },
      ],
    });

    expect(reportSummaryCards(summaryReport)).toEqual([
      { label: "Total Outstanding", display: `14,836.990 JOD` },
      { label: "Collected", display: "500.000" },
      { label: "", display: `42.000 JOD` },
      { label: "Invoices", display: "1,250" },
    ]);
  });

  test("falls back to ERPNext's own total row when the report has no summary", () => {
    const columns = ["voucher_no", "invoiced", "paid", "outstanding", "currency"].map(
      (fieldname) => ({ fieldname, fieldtype: "Data", label: fieldname }),
    );
    const receivables = report({
      columns,
      rows: [
        { voucher_no: "SINV-1", invoiced: 3000, paid: 200, outstanding: 2800, currency: "JOD" },
        ["", 3330, 260, 3070, "JOD"],
      ],
    });

    expect(reportSummaryCards(receivables)).toEqual([
      { label: "", labelKey: "finance.tiles.collections.invoiced", display: `3,330.000 JOD` },
      { label: "", labelKey: "finance.tiles.collections.collected", display: `260.000 JOD` },
      {
        label: "",
        labelKey: "finance.tiles.collections.outstanding",
        display: `3,070.000 JOD`,
      },
    ]);
  });

  test("shows nothing when there is neither a summary nor a total row", () => {
    expect(reportSummaryCards(report({ rows: [{ voucher_no: "SINV-1" }] }))).toEqual([]);
  });
});

describe("formatReportMoney", () => {
  test("uses the report's currency_precision rather than a hardcoded exponent", () => {
    expect(formatReportMoney(12.3, report({}))).toBe(`12.300 JOD`);
  });

  test("keeps the amount left to right in an Arabic report", () => {
    const arabic = report({});
    arabic.presentation = { ...arabic.presentation, locale: "ar", direction: "rtl" };
    expect(formatReportMoney(3400, arabic)).toBe(`\u20663,400.000 JOD\u2069`);
  });
});

describe("agingBucketRange", () => {
  test("reads ERPNext's bucket labels as day ranges", () => {
    expect(agingBucketRange("0-30")).toEqual({ from: 0, to: 30 });
    expect(agingBucketRange("31-60")).toEqual({ from: 31, to: 60 });
    expect(agingBucketRange("121-Above")).toEqual({ over: 120 });
    expect(agingBucketRange("121-أعلى")).toEqual({ over: 120 });
  });

  test("gives up on a label without numbers", () => {
    expect(agingBucketRange("Total")).toBeNull();
  });
});
