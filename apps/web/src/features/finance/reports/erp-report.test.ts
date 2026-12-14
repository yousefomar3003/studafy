// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  cellDisplay,
  columnAlign,
  reportColumns,
  reportDisplayColumns,
  reportExcelRows,
} from "./erp-report";

import type { FinanceReportResponse } from "../queries";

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
  };
}

describe("reportColumns", () => {
  test("keeps only well-formed column objects", () => {
    const result = reportColumns(
      report({ columns: [{ fieldname: "a", label: "A" }, "not-a-column", null, 42] }),
    );
    expect(result).toEqual([{ fieldname: "a", label: "A" }]);
  });
});

describe("cellDisplay", () => {
  test("reads a positional (array) row by column index", () => {
    const r = report({
      columns: [{ fieldname: "party_name", fieldtype: "Data" }],
      rows: [["Nour Family"]],
    });
    expect(cellDisplay(r, 0, { fieldname: "party_name", fieldtype: "Data" }, 0)).toBe(
      "Nour Family",
    );
  });

  test("reads a keyed (dict) row by fieldname", () => {
    const r = report({
      columns: [{ fieldname: "party_name", fieldtype: "Data" }],
      rows: [{ party_name: "Haddad Family" }],
    });
    expect(cellDisplay(r, 0, { fieldname: "party_name", fieldtype: "Data" }, 0)).toBe(
      "Haddad Family",
    );
  });

  test("prefers the API's own currency_display string over formatting the raw number again", () => {
    const r = report({
      columns: [{ fieldname: "outstanding_amount", fieldtype: "Currency" }],
      rows: [{ outstanding_amount: 120 }],
      presentation: {
        locale: "en",
        direction: "ltr",
        currency: "JOD",
        currency_precision: 3,
        currency_display: [{ outstanding_amount: "120.000" }],
      },
    });
    expect(cellDisplay(r, 0, { fieldname: "outstanding_amount", fieldtype: "Currency" }, 0)).toBe(
      "120.000",
    );
  });

  test("falls back to the raw value when there is no matching currency_display entry", () => {
    const r = report({
      columns: [{ fieldname: "outstanding_amount", fieldtype: "Currency" }],
      rows: [{ outstanding_amount: 120 }],
    });
    expect(cellDisplay(r, 0, { fieldname: "outstanding_amount", fieldtype: "Currency" }, 0)).toBe(
      "120",
    );
  });

  test("renders a missing value as an em dash, not blank or 'undefined'", () => {
    const r = report({
      columns: [{ fieldname: "voucher_no", fieldtype: "Data" }],
      rows: [{}],
    });
    expect(cellDisplay(r, 0, { fieldname: "voucher_no", fieldtype: "Data" }, 0)).toBe("—");
  });
});

describe("columnAlign", () => {
  test("right-aligns numeric-shaped columns", () => {
    expect(columnAlign({ fieldtype: "Currency" })).toBe("end");
    expect(columnAlign({ fieldtype: "Int" })).toBe("end");
    expect(columnAlign({ fieldtype: "Float" })).toBe("end");
  });

  test("left-aligns everything else", () => {
    expect(columnAlign({ fieldtype: "Data" })).toBe("start");
    expect(columnAlign({})).toBe("start");
  });
});

describe("reportDisplayColumns", () => {
  const headers = {
    columnFallback: (number: number) => `Column ${number}`,
    student: "Student",
    family: "Family",
    className: "Class",
  };

  test("names each Customer's student, family and class after the Customer column", () => {
    const r = report({
      columns: [
        { fieldname: "party", fieldtype: "Link", label: "Customer" },
        { fieldname: "range1", fieldtype: "Currency", label: "0-30" },
      ],
      rows: [
        { party: "A-001", range1: 120.5 },
        { party: "UNKNOWN", range1: 10 },
      ],
      party_labels: {
        "A-001": {
          student_id: "student-1",
          student_name: "Omar Saleh",
          family_id: "family-1",
          family_name: "Saleh Family",
          class_label: "Grade 1 · A",
        },
      },
    });
    const columns = reportDisplayColumns(r, headers);
    expect(columns.map((column) => column.header)).toEqual([
      "Customer",
      "Student",
      "Family",
      "Class",
      "0-30",
    ]);
    expect(reportExcelRows(columns, 2)).toEqual([
      ["Customer", "Student", "Family", "Class", "0-30"],
      ["A-001", "Omar Saleh", "Saleh Family", "Grade 1 · A", 120.5],
      ["UNKNOWN", "", "", "", 10],
    ]);
    expect(columns[1]!.display(1)).toBe("—");
  });

  test("adds nothing to a report without party labels", () => {
    const r = report({
      columns: [{ fieldname: "party", fieldtype: "Link", label: "Customer" }],
      rows: [{ party: "A-001" }],
    });
    expect(reportDisplayColumns(r, headers).map((column) => column.header)).toEqual(["Customer"]);
  });
});
