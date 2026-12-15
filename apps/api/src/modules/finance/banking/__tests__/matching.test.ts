// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { normalizeReference, referenceMatches, suggestMatches } from "../matching";

import type { MatchEntry, MatchLine } from "../matching";

function line(
  name: string,
  date: string,
  amount: bigint,
  extra: Partial<MatchLine> = {},
): MatchLine {
  return {
    name,
    date,
    deposit_minor: amount > 0n ? amount : 0n,
    withdrawal_minor: amount < 0n ? -amount : 0n,
    unallocated_minor: amount > 0n ? amount : -amount,
    reference: null,
    description: "",
    ...extra,
  };
}

function entry(
  name: string,
  date: string,
  amount: bigint,
  extra: Partial<MatchEntry> = {},
): MatchEntry {
  return {
    doctype: "Payment Entry",
    name,
    posting_date: date,
    reference_date: null,
    debit_minor: amount > 0n ? amount : 0n,
    credit_minor: amount < 0n ? -amount : 0n,
    reference_no: null,
    ...extra,
  };
}

describe("references", () => {
  test("compare letters and digits only, without leading zeros", () => {
    expect(normalizeReference(" chq-001234 ")).toBe("CHQ001234");
    expect(normalizeReference("001234")).toBe("1234");
  });

  test("a cheque number on the books is found in the bank's reference or narrative", () => {
    const bank = line("BT-1", "2026-12-01", 300_000n, {
      reference: "1234",
      description: "CHQ DEP",
    });
    expect(referenceMatches(bank, "CHQ-001234")).toBe(true);
    expect(referenceMatches(bank, "CHQ-9999")).toBe(false);
    expect(
      referenceMatches(
        line("BT-2", "2026-12-01", 1n, { description: "TRF REF TRF88 IN" }),
        "TRF-88",
      ),
    ).toBe(true);
    // Short references never match by containment.
    expect(
      referenceMatches(line("BT-3", "2026-12-01", 1n, { description: "FEE 12 DEC" }), "12"),
    ).toBe(false);
  });
});

describe("suggestMatches", () => {
  test("same amount within three days; the reference outranks a closer date", () => {
    const lines = [line("BT-1", "2026-12-05", 300_000n, { reference: "CHQ1234" })];
    const entries = [
      entry("PE-near", "2026-12-05", 300_000n),
      entry("PE-ref", "2026-12-03", 300_000n, { reference_no: "CHQ-1234" }),
      entry("PE-far", "2026-12-01", 300_000n),
    ];
    const [suggestion] = suggestMatches(lines, entries);
    expect(suggestion!.vouchers[0]!.payment_name).toBe("PE-ref");
    expect(suggestion!.reasons).toContain("reference");
  });

  test("nothing outside the window or of a different amount or direction", () => {
    const lines = [line("BT-1", "2026-12-10", 300_000n), line("BT-2", "2026-12-10", -50_000n)];
    const entries = [
      entry("PE-late", "2026-12-14", 300_000n),
      entry("PE-other", "2026-12-10", 300_001n),
      entry("PE-out", "2026-12-10", -300_000n),
      entry("JE-in", "2026-12-10", 50_000n, { doctype: "Journal Entry" }),
    ];
    expect(suggestMatches(lines, entries)).toEqual([]);
  });

  test("a post-dated cheque matches on its reference date", () => {
    const lines = [line("BT-1", "2027-01-04", 300_000n)];
    const entries = [entry("PE-1", "2026-12-14", 300_000n, { reference_date: "2027-01-03" })];
    expect(suggestMatches(lines, entries)[0]!.vouchers[0]!.payment_name).toBe("PE-1");
  });

  test("each entry and line is used once, best score first", () => {
    const lines = [
      line("BT-1", "2026-12-05", 100_000n),
      line("BT-2", "2026-12-05", 100_000n, { reference: "R-5555" }),
    ];
    const entries = [entry("PE-1", "2026-12-05", 100_000n, { reference_no: "R-5555" })];
    const suggestions = suggestMatches(lines, entries);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.bank_transaction).toBe("BT-2");
  });

  test("a deposit of several cheques matches the entries adding up to it", () => {
    const lines = [line("BT-1", "2026-12-05", 750_000n, { description: "CHQ DEPOSIT 3 ITEMS" })];
    const entries = [
      entry("PE-a", "2026-12-04", 300_000n),
      entry("PE-b", "2026-12-04", 200_000n),
      entry("PE-c", "2026-12-05", 250_000n),
      entry("PE-d", "2026-12-05", 999_000n),
    ];
    const [suggestion] = suggestMatches(lines, entries);
    expect(suggestion!.kind).toBe("group");
    expect(suggestion!.vouchers.map((voucher) => voucher.payment_name).sort()).toEqual([
      "PE-a",
      "PE-b",
      "PE-c",
    ]);
    expect(suggestion!.vouchers.reduce((sum, voucher) => sum + voucher.amount_minor, 0n)).toBe(
      750_000n,
    );
  });

  test("a returned cheque pairs with its deposit line", () => {
    const lines = [
      line("BT-dep", "2026-12-01", 300_000n, { reference: "1234" }),
      line("BT-ret", "2026-12-09", -300_000n, { reference: "1234", description: "RETURNED CHQ" }),
    ];
    const [suggestion] = suggestMatches(lines, []);
    expect(suggestion).toMatchObject({
      bank_transaction: "BT-ret",
      kind: "bounced_cheque",
      vouchers: [{ payment_doctype: "Bank Transaction", payment_name: "BT-dep" }],
    });
  });

  test("a withdrawal of the same amount without a cheque sign is not taken for a return", () => {
    const lines = [line("BT-dep", "2026-12-01", 300_000n), line("BT-w", "2026-12-09", -300_000n)];
    expect(suggestMatches(lines, [])).toEqual([]);
  });

  test("a journal entry out of the bank matches a withdrawal", () => {
    const lines = [line("BT-1", "2026-12-31", -1_200_000n, { description: "PAYROLL DEC" })];
    const entries = [entry("JE-pay", "2026-12-30", -1_200_000n, { doctype: "Journal Entry" })];
    expect(suggestMatches(lines, entries)[0]!.vouchers[0]).toMatchObject({
      payment_doctype: "Journal Entry",
      payment_name: "JE-pay",
    });
  });
});
