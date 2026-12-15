// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../../coded-http-exception";

import { balanceLedgerLines } from "./ledger";
import {
  nameMatches,
  openingBalanceKey,
  parseAmount,
  parseDueDate,
  readOpeningBalanceSheet,
  resolveOpeningBalanceRows,
} from "./parse";

describe("parseAmount", () => {
  test.each([
    ["1250", 1_250_000n],
    ["1,250.500", 1_250_500n],
    ["1,250", 1_250_000n],
    ["1250,5", 1_250_500n],
    ["١٢٥٠٫٥", 1_250_500n],
    ["0.001", 1n],
  ])("%s is %p minor units of a 3-decimal currency", (text, minor) => {
    expect(parseAmount(text, 3)).toEqual({ minor });
  });

  test.each([
    ["", "missing_amount"],
    ["abc", "bad_amount"],
    ["-5", "bad_amount"],
    ["0", "bad_amount"],
    ["1.0001", "amount_precision"],
  ])("%s is refused as %s", (text, issue) => {
    expect(parseAmount(text, 3)).toEqual({ issue } as never);
  });
});

describe("parseDueDate", () => {
  test.each([
    ["2025-09-01", "2025-09-01"],
    ["1/9/2025", "2025-09-01"],
    ["٠١/٠٩/٢٠٢٥", "2025-09-01"],
    ["45901", "2025-09-01"],
    ["", null],
    ["2025-02-30", "bad"],
    ["next week", "bad"],
  ])("%s reads as %p", (text, expected) => {
    expect(parseDueDate(text)).toBe(expected);
  });
});

describe("nameMatches", () => {
  test("every typed word must be one of the student's names, Arabic forms folded", () => {
    expect(nameMatches("أحمد علي", ["احمد محمد علي", "Ahmad Ali"])).toBe(true);
    expect(nameMatches("ahmad", ["احمد محمد علي", "Ahmad Ali"])).toBe(true);
    expect(nameMatches("Omar Ali", ["Ahmad Ali"])).toBe(false);
  });
});

describe("readOpeningBalanceSheet", () => {
  test("finds the columns by English or Arabic header and skips students with no amount", () => {
    const rows = readOpeningBalanceSheet(
      "رقم الطالب,اسم الطالب,المبلغ,الوصف,تاريخ الاستحقاق\nA-1,Sara,100,Fees,2025-09-01\nA-2,Omar,,,\n",
    );
    expect(rows).toEqual([
      {
        line_number: 2,
        admission_number: "A-1",
        student_name: "Sara",
        amount_text: "100",
        description: "Fees",
        due_date_text: "2025-09-01",
      },
    ]);
  });

  test("refuses a sheet without the admission number and amount columns", () => {
    expect(() => readOpeningBalanceSheet("name,description\nSara,Fees\n")).toThrow(
      "admission number column",
    );
  });
});

describe("resolveOpeningBalanceRows", () => {
  const students = [
    { id: "s-1", admission_number: "A-1", names: ["Sara Khalil", "سارة خليل"] },
    { id: "s-2", admission_number: "A-2", names: ["Omar Haddad"] },
  ];
  const context = { schoolId: "school-1", currency: "JOD", minorUnit: 3 };
  const raw = (overrides: Partial<Parameters<typeof resolveOpeningBalanceRows>[0][number]>) => ({
    line_number: 2,
    admission_number: "A-1",
    student_name: "",
    amount_text: "100",
    description: "",
    due_date_text: "",
    ...overrides,
  });

  test("matches students and names every problem row", () => {
    const resolved = resolveOpeningBalanceRows(
      [
        raw({ student_name: "سارة" }),
        raw({ admission_number: "A-9" }),
        raw({ admission_number: "A-2", student_name: "Sara" }),
        raw({ admission_number: "a-2", amount_text: "x" }),
        raw({ admission_number: "A-2", due_date_text: "soon" }),
        raw({ student_name: "Sara" }),
        raw({ admission_number: "" }),
      ],
      students,
      context,
    );
    expect(resolved.map((row) => row.issue)).toEqual([
      null,
      "unknown_student",
      "name_mismatch",
      "bad_amount",
      "bad_due_date",
      "duplicate_row",
      "missing_admission_number",
    ]);
    expect(resolved[0]).toMatchObject({ student_id: "s-1", amount_minor: 100_000n });
  });

  test("the same balance always has the same key, a different one does not", () => {
    const base = {
      schoolId: "school-1",
      studentId: "s-1",
      amountMinor: 100_000n,
      currency: "JOD",
      dueDate: "2025-09-01",
      description: "Fees",
    };
    expect(openingBalanceKey(base)).toBe(openingBalanceKey({ ...base }));
    expect(openingBalanceKey(base)).not.toBe(openingBalanceKey({ ...base, amountMinor: 100_001n }));
    expect(openingBalanceKey(base)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("balanceLedgerLines", () => {
  test("nets each account to one side and totals the debits", () => {
    expect(
      balanceLedgerLines(
        [
          { account: "Cash - S", debit: 1000 },
          { account: "Bank - S", debit: 500.5 },
          { account: "Cash - S", credit: 200 },
          { account: "Capital - S", credit: 1300.5 },
          { account: "Unused - S" },
        ],
        3,
      ),
    ).toEqual({
      lines: [
        { account: "Cash - S", debit_minor: 800_000n, credit_minor: 0n },
        { account: "Bank - S", debit_minor: 500_500n, credit_minor: 0n },
        { account: "Capital - S", debit_minor: 0n, credit_minor: 1_300_500n },
      ],
      total: 1_300_500n,
    });
  });

  test("refuses an entry whose debits and credits differ", () => {
    try {
      balanceLedgerLines(
        [
          { account: "Cash - S", debit: 100 },
          { account: "Capital - S", credit: 99 },
        ],
        3,
      );
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(CodedHttpException);
      expect((error as CodedHttpException).code).toBe("LEDGER_OPENING_UNBALANCED");
    }
  });

  test("refuses an empty entry and a line on both sides", () => {
    expect(() => balanceLedgerLines([{ account: "Cash - S" }], 3)).toThrow("at least one");
    expect(() => balanceLedgerLines([{ account: "Cash - S", debit: 1, credit: 1 }], 3)).toThrow(
      "debit or a credit",
    );
  });
});
