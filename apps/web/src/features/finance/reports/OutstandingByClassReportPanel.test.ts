// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { outstandingLines } from "./OutstandingByClassReportPanel";

const base = {
  grade_level_id: "grade-1",
  grade_name: "Grade 1",
  grade_name_ar: "الصف الأول",
  section_id: "section-a",
  section_name: "A",
  section_name_ar: "أ",
  currency: "JOD",
  currency_minor_unit: 3,
  students: 2,
  invoices: 3,
  outstanding: "300.000",
  outstanding_minor: 300000,
  overdue: "100.000",
  overdue_minor: 100000,
};

describe("outstandingLines", () => {
  test("names classes in the UI language and totals each currency on its own", () => {
    const lines = outstandingLines(
      [
        base,
        { ...base, section_id: "section-b", section_name: "B", section_name_ar: "ب" },
        {
          ...base,
          grade_level_id: null,
          grade_name: null,
          grade_name_ar: null,
          section_id: null,
          section_name: null,
          section_name_ar: null,
          currency: "USD",
          currency_minor_unit: 2,
          students: 1,
          invoices: 1,
          outstanding_minor: 5000,
          overdue_minor: 0,
        },
      ] as never,
      { arabic: true, unplaced: "بلا شعبة", total: "المجموع" },
    );

    expect(lines.map((line) => [line.grade, line.section, line.currency])).toEqual([
      ["الصف الأول", "أ", "JOD"],
      ["الصف الأول", "ب", "JOD"],
      ["بلا شعبة", "", "USD"],
      ["المجموع", "", "JOD"],
      ["المجموع", "", "USD"],
    ]);
    const jodTotal = lines.find((line) => line.isTotal && line.currency === "JOD")!;
    expect(jodTotal).toMatchObject({
      students: 4,
      invoices: 6,
      outstandingMinor: 600000,
      overdueMinor: 200000,
    });
  });
});
