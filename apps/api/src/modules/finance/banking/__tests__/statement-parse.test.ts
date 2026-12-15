// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  parseStatement,
  parseStatementAmount,
  parseStatementDate,
  westernDigits,
} from "../statement-parse";

import type { StatementMapping } from "../statement-parse";

const ACCOUNT = "6f1c2b9e-0000-4000-8000-000000000001";

describe("parseStatementDate", () => {
  test("reads day-first, month-first and ISO dates", () => {
    expect(parseStatementDate("15/12/2026", "DMY")).toBe("2026-12-15");
    expect(parseStatementDate("12/15/2026", "MDY")).toBe("2026-12-15");
    expect(parseStatementDate("2026-12-15", "MDY")).toBe("2026-12-15");
    expect(parseStatementDate("2026/12/15", "DMY")).toBe("2026-12-15");
    expect(parseStatementDate("15.12.26", "DMY")).toBe("2026-12-15");
  });

  test("reads month names, Arabic digits and ignores a time", () => {
    expect(parseStatementDate("15-Dec-2026", "DMY")).toBe("2026-12-15");
    expect(parseStatementDate("5 June 2026", "DMY")).toBe("2026-06-05");
    expect(parseStatementDate("١٥/١٢/٢٠٢٦", "DMY")).toBe("2026-12-15");
    expect(parseStatementDate("15/12/2026 10:42", "DMY")).toBe("2026-12-15");
  });

  test("refuses what is not a date", () => {
    expect(parseStatementDate("31/02/2026", "DMY")).toBeNull();
    expect(parseStatementDate("Total", "DMY")).toBeNull();
    expect(parseStatementDate("", "DMY")).toBeNull();
    expect(parseStatementDate("13/13/2026", "DMY")).toBeNull();
  });
});

describe("parseStatementAmount", () => {
  const read = (raw: string, separator: "." | "," = ".") => {
    const result = parseStatementAmount(raw, 3, separator);
    return result.ok ? result.minor : result.code;
  };

  test("reads amounts at the currency's precision", () => {
    expect(read("1,250.500")).toBe(1_250_500n);
    expect(read("12.5")).toBe(12_500n);
    expect(read("300")).toBe(300_000n);
    expect(read("JOD 75.250")).toBe(75_250n);
    expect(read("75.250 د.أ")).toBe(75_250n);
    expect(read("1.250,500", ",")).toBe(1_250_500n);
    expect(read("١٢٣٫٤٥٠")).toBe(123_450n);
  });

  test("reads money out however the bank writes it", () => {
    expect(read("-12.000")).toBe(-12_000n);
    expect(read("(12.000)")).toBe(-12_000n);
    expect(read("12.000-")).toBe(-12_000n);
    expect(read("12.000 DR")).toBe(-12_000n);
    expect(read("12.000 CR")).toBe(12_000n);
  });

  test("blank is no amount; junk and extra decimals are errors", () => {
    expect(read("")).toBeNull();
    expect(read(" - ")).toBeNull();
    expect(read("12.3456")).toBe("too_precise");
    expect(read("12.3.4")).toBe("invalid_amount");
  });

  test("trailing zeros past the precision are fine", () => {
    expect(read("12.50000")).toBe(12_500n);
  });

  test("westernDigits", () => {
    expect(westernDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
  });
});

const DEBIT_CREDIT: StatementMapping = {
  header_row: 3,
  date: "Value Date",
  description: "Narrative",
  reference: "Reference",
  debit: "Debit",
  credit: "Credit",
  balance: "Balance",
  date_order: "DMY",
  decimal_separator: ".",
};

const ROWS = [
  ["Arab Bank - Statement of account", "", "", "", "", ""],
  ["Account 0123456789", "", "", "", "", ""],
  ["Value Date", "Narrative", "Reference", "Debit", "Credit", "Balance"],
  ["", "Opening balance", "", "", "", "1,000.000"],
  ["01/12/2026", "CHQ DEP 001234", "1234", "", "300.000", "1,300.000"],
  ["02/12/2026", "Bank charges", "", "1.500", "", "1,298.500"],
  ["02/12/2026", "Bank charges", "", "1.500", "", "1,297.000"],
  ["03/12/2026", "Transfer in", "TRF-88", "", "450.000", "1,747.000"],
  ["", "Total", "", "3.000", "750.000", ""],
];

describe("parseStatement", () => {
  test("reads lines after the header, skipping balance and total rows", () => {
    const parsed = parseStatement(ROWS, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    expect(parsed.errors).toEqual([]);
    expect(
      parsed.lines.map((line) => [line.row, line.date, line.deposit_minor, line.withdrawal_minor]),
    ).toEqual([
      [5, "2026-12-01", 300_000n, 0n],
      [6, "2026-12-02", 0n, 1_500n],
      [7, "2026-12-02", 0n, 1_500n],
      [8, "2026-12-03", 450_000n, 0n],
    ]);
    expect(parsed.skipped_rows).toBe(2);
    expect(parsed.first_date).toBe("2026-12-01");
    expect(parsed.last_date).toBe("2026-12-03");
    expect(parsed.closing_balance_minor).toBe(1_747_000n);
  });

  test("two identical lines keep different keys, and the same file gives the same keys", () => {
    const first = parseStatement(ROWS, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    const again = parseStatement(ROWS, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    const keys = first.lines.map((line) => line.dedupe_key);
    expect(new Set(keys).size).toBe(4);
    expect(again.lines.map((line) => line.dedupe_key)).toEqual(keys);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/u);
  });

  test("an overlapping statement gives the shared lines the same keys", () => {
    const later = [ROWS[2]!, ROWS[7]!, ["04/12/2026", "Interest", "", "", "2.100", "1,749.100"]];
    const first = parseStatement(ROWS, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    const second = parseStatement(
      later,
      { ...DEBIT_CREDIT, header_row: 1 },
      {
        bankAccountId: ACCOUNT,
        minorUnit: 3,
      },
    );
    expect(second.lines[0]!.dedupe_key).toBe(first.lines[3]!.dedupe_key);
    expect(second.lines[1]!.dedupe_key).not.toBe(first.lines[3]!.dedupe_key);
  });

  test("keys differ per bank account", () => {
    const a = parseStatement(ROWS, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    const b = parseStatement(ROWS, DEBIT_CREDIT, {
      bankAccountId: "6f1c2b9e-0000-4000-8000-000000000002",
      minorUnit: 3,
    });
    expect(a.lines[0]!.dedupe_key).not.toBe(b.lines[0]!.dedupe_key);
  });

  test("a signed amount column, newest first", () => {
    const rows = [
      ["Date", "Details", "Amount", "Balance"],
      ["2026-12-03", "Card settlement", "120.000", "500.000"],
      ["2026-12-02", "Salary JE", "-80.000", "380.000"],
    ];
    const parsed = parseStatement(
      rows,
      {
        header_row: 1,
        date: "Date",
        description: "Details",
        amount: "Amount",
        balance: "Balance",
        date_order: "DMY",
        decimal_separator: ".",
      },
      { bankAccountId: ACCOUNT, minorUnit: 3 },
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines[1]!.withdrawal_minor).toBe(80_000n);
    expect(parsed.closing_balance_minor).toBe(500_000n);
  });

  test("reports a missing column, a bad date and a bad amount with their rows", () => {
    const missing = parseStatement(
      ROWS,
      { ...DEBIT_CREDIT, balance: "Solde" },
      {
        bankAccountId: ACCOUNT,
        minorUnit: 3,
      },
    );
    expect(missing.errors.map((error) => error.code)).toEqual(["missing_column"]);

    const bad = parseStatement(
      [ROWS[2]!, ["32/12/2026", "x", "", "", "1.000", ""], ["01/12/2026", "y", "", "abc", "", ""]],
      { ...DEBIT_CREDIT, header_row: 1 },
      { bankAccountId: ACCOUNT, minorUnit: 3 },
    );
    expect(bad.errors.map((error) => [error.row, error.code])).toEqual([
      [2, "invalid_date"],
      [3, "invalid_amount"],
    ]);
    expect(bad.lines).toEqual([]);
  });

  test("a line with both a debit and a credit is an error", () => {
    const parsed = parseStatement(
      [ROWS[2]!, ["01/12/2026", "x", "", "1.000", "2.000", ""]],
      { ...DEBIT_CREDIT, header_row: 1 },
      { bankAccountId: ACCOUNT, minorUnit: 3 },
    );
    expect(parsed.errors[0]!.code).toBe("both_sides");
  });

  test("a saved mapping finds the header when the title block changed height", () => {
    const shorter = ROWS.slice(1);
    const parsed = parseStatement(shorter, DEBIT_CREDIT, { bankAccountId: ACCOUNT, minorUnit: 3 });
    expect(parsed.header_row).toBe(2);
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines).toHaveLength(4);
  });
});
