// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { amountMinor, minorToNumber, signedMinor, sumAmounts, typedMinor } from "./amounts";
import { matchCandidates } from "./candidates";
import {
  guessHeaderRow,
  guessMapping,
  headerNames,
  initialMapping,
  StatementFileError,
  statementRowsFromText,
} from "./statement-file";

import type { Reconciliation } from "./queries";

const ARAB_BANK_EXPORT = [
  "Account Statement,,,,,",
  "Account,0123456789,,,,",
  ",,,,,",
  "Posting Date,Value Date,Description,Cheque No,Debit,Credit,Balance",
  "14/12/2026,14/12/2026,CHQ DEPOSIT,WSC-1001,,300.000,300.000",
  "15/12/2026,15/12/2026,BANK CHARGES,,2.500,,297.500",
].join("\n");

describe("statementRowsFromText", () => {
  test("drops blank rows and trims cells", () => {
    const rows = statementRowsFromText("Date ; Amount \n\n 01/12/2026 ; 5 \n");
    expect(rows).toEqual([
      ["Date", "Amount"],
      ["01/12/2026", "5"],
    ]);
  });

  test("an empty file is refused", () => {
    expect(() => statementRowsFromText("\n , \n")).toThrow(StatementFileError);
  });
});

describe("guessMapping", () => {
  test("finds the header row under a title block and names each column", () => {
    const rows = statementRowsFromText(ARAB_BANK_EXPORT);
    expect(guessHeaderRow(rows)).toBe(3);
    expect(headerNames(rows, 3)).toContain("Cheque No");
    expect(guessMapping(rows)).toEqual({
      header_row: 3,
      date: "Posting Date",
      description: "Description",
      reference: "Cheque No",
      debit: "Debit",
      credit: "Credit",
      amount: null,
      balance: "Balance",
      date_order: "DMY",
      decimal_separator: ".",
    });
  });

  test("reads Arabic headers", () => {
    const rows = statementRowsFromText(
      ["التاريخ,البيان,المرجع,مدين,دائن,الرصيد", "01/12/2026,إيداع,1,,10.000,10.000"].join("\n"),
    );
    const mapping = guessMapping(rows);
    expect(mapping.date).toBe("التاريخ");
    expect(mapping.description).toBe("البيان");
    expect(mapping.reference).toBe("المرجع");
    expect(mapping.debit).toBe("مدين");
    expect(mapping.credit).toBe("دائن");
    expect(mapping.balance).toBe("الرصيد");
  });

  test("a single amount column, month-first dates and decimal commas", () => {
    const rows = statementRowsFromText(
      ["Date;Details;Amount", "12/31/2026;Fee;-1,50", "12/30/2026;Deposit;200,00"].join("\n"),
    );
    const mapping = guessMapping(rows);
    expect(mapping.amount).toBe("Amount");
    expect(mapping.debit).toBeNull();
    expect(mapping.credit).toBeNull();
    expect(mapping.date_order).toBe("MDY");
    expect(mapping.decimal_separator).toBe(",");
  });
});

describe("initialMapping", () => {
  const saved = { ...guessMapping(statementRowsFromText(ARAB_BANK_EXPORT)), header_row: 1 };

  test("keeps a saved mapping, moved to the row its date header is on", () => {
    const rows = statementRowsFromText(ARAB_BANK_EXPORT);
    expect(initialMapping(rows, saved)).toEqual({ ...saved, header_row: 3 });
  });

  test("guesses again when the saved date column is not in the file", () => {
    const rows = statementRowsFromText("Date,Amount\n01/12/2026,5");
    expect(initialMapping(rows, saved).date).toBe("Date");
    expect(initialMapping(rows, saved).amount).toBe("Amount");
  });
});

describe("amounts", () => {
  test("decimal strings in minor units", () => {
    expect(amountMinor("120.500", 3)).toBe(120500);
    expect(amountMinor("-4.250", 3)).toBe(-4250);
    expect(sumAmounts(["200.000", "100.000", "0.250"], 3)).toBe("300.250");
    expect(signedMinor({ deposit: "0.000", withdrawal: "2.500" }, 3)).toBe(-2500);
  });

  test("typed amounts respect the currency's precision", () => {
    expect(typedMinor("12.5", 2)).toBe(1250);
    expect(typedMinor("12.505", 2)).toBeNull();
    expect(typedMinor("0", 3)).toBeNull();
    expect(typedMinor("0", 3, true)).toBe(0);
    expect(typedMinor("-1", 3)).toBeNull();
    expect(minorToNumber(164250, 3)).toBe(164.25);
  });
});

describe("matchCandidates", () => {
  const data = {
    currency_minor_unit: 3,
    statement_lines: [
      {
        bank_transaction: "BTN-6",
        date: "2026-12-14",
        description: "CHQ DEPOSIT",
        reference: "WSC-1004",
        deposit: "150.000",
        withdrawal: "0.000",
        unallocated: "150.000",
      },
      {
        bank_transaction: "BTN-7",
        date: "2026-12-16",
        description: "RETURNED CHQ",
        reference: "WSC-1004",
        deposit: "0.000",
        withdrawal: "150.000",
        unallocated: "150.000",
      },
    ],
    book_entries: [
      {
        doctype: "Payment Entry",
        name: "PAY-1",
        posting_date: "2026-12-14",
        reference_no: "WSC-1001",
        reference_date: null,
        party: "Family",
        deposit: "300.000",
        withdrawal: "0.000",
      },
      {
        doctype: "Journal Entry",
        name: "JV-2",
        posting_date: "2026-12-15",
        reference_no: null,
        reference_date: null,
        party: null,
        deposit: "0.000",
        withdrawal: "120.500",
      },
    ],
  } as unknown as Reconciliation;

  test("a deposit matches money-in entries only", () => {
    const candidates = matchCandidates(data, data.statement_lines[0]!, (entry) => entry.name);
    expect(candidates.map((candidate) => candidate.key)).toEqual([
      "Payment Entry:PAY-1",
      "Bank Transaction:BTN-7",
    ]);
  });

  test("a returned cheque can be matched to the deposit it reverses", () => {
    const candidates = matchCandidates(data, data.statement_lines[1]!, (entry) => entry.name);
    expect(candidates.map((candidate) => candidate.voucher)).toEqual([
      { payment_doctype: "Journal Entry", payment_name: "JV-2" },
      { payment_doctype: "Bank Transaction", payment_name: "BTN-6" },
    ]);
  });
});
