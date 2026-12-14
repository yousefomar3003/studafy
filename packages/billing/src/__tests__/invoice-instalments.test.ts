// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  instalmentKey,
  instalmentsOf,
  invoiceOfInstalmentKey,
  isInvoiceInstalmentKey,
  splitMinorEvenly,
} from "../invoice-instalments";

describe("splitMinorEvenly", () => {
  test("parts sum to the total, the leftover going to the earliest instalments", () => {
    expect(splitMinorEvenly(1_200_500n, 3)).toEqual([400_167n, 400_167n, 400_166n]);
  });

  test("twelve monthly instalments of a whole amount", () => {
    const parts = splitMinorEvenly(1_000_000n, 12);
    expect(parts).toHaveLength(12);
    expect(parts.reduce((sum, part) => sum + part, 0n)).toBe(1_000_000n);
  });

  test("refuses a count below one", () => {
    expect(() => splitMinorEvenly(100n, 0)).toThrow(RangeError);
  });
});

describe("instalment keys", () => {
  test("round-trip the invoice name", () => {
    const key = instalmentKey("ACC-SINV-2026-00007", 2);
    expect(key).toBe("ACC-SINV-2026-00007#2");
    expect(isInvoiceInstalmentKey(key)).toBe(true);
    expect(invoiceOfInstalmentKey(key)).toBe("ACC-SINV-2026-00007");
    expect(isInvoiceInstalmentKey("EDU-FSH-2026-00001")).toBe(false);
  });
});

describe("instalmentsOf", () => {
  const invoice = {
    name: "ACC-SINV-2026-00007",
    docstatus: 1,
    grand_total: 1200.5,
    rounded_total: 0,
    outstanding_amount: 1200.5,
    payment_schedule: [
      { idx: 2, due_date: "2027-02-15", payment_amount: 400.167 },
      { idx: 1, due_date: "2027-01-15", payment_amount: 400.167 },
      { idx: 3, due_date: "2027-03-15", payment_amount: 400.166 },
    ],
  };

  test("one instalment per schedule row, earliest first, nothing paid", () => {
    const rows = instalmentsOf(invoice, 3);
    expect(rows.map((row) => row.key)).toEqual([
      "ACC-SINV-2026-00007#1",
      "ACC-SINV-2026-00007#2",
      "ACC-SINV-2026-00007#3",
    ]);
    expect(rows.map((row) => row.status)).toEqual(["pending", "pending", "pending"]);
    expect(rows[0]!.outstanding_minor).toBe(400_167n);
  });

  test("a payment settles the earliest instalments first", () => {
    const rows = instalmentsOf({ ...invoice, outstanding_amount: 700.5 }, 3);
    expect(rows.map((row) => [row.status, row.paid_minor, row.outstanding_minor])).toEqual([
      ["paid", 400_167n, 0n],
      ["partially_paid", 99_833n, 300_334n],
      ["pending", 0n, 400_166n],
    ]);
  });

  test("a fully paid invoice has every instalment paid", () => {
    const rows = instalmentsOf({ ...invoice, outstanding_amount: 0 }, 3);
    expect(rows.every((row) => row.status === "paid")).toBe(true);
  });

  test("the rounded total is what was billed when rounding is on", () => {
    const rows = instalmentsOf(
      {
        name: "SINV-1",
        grand_total: 999.6,
        rounded_total: 1000,
        outstanding_amount: 500,
        payment_schedule: [
          { idx: 1, due_date: "2027-01-01", payment_amount: 500 },
          { idx: 2, due_date: "2027-02-01", payment_amount: 500 },
        ],
      },
      3,
    );
    expect(rows.map((row) => row.status)).toEqual(["paid", "pending"]);
  });

  test("an invoice with no name has no instalments", () => {
    expect(instalmentsOf({ ...invoice, name: null }, 3)).toEqual([]);
  });
});
