// The full-tuition figures a parent sees (tuition.ts): pure, no database.

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import {
  feeBreakdown,
  instalmentStatusOn,
  invoiceDiscountMinor,
  invoiceLines,
  isOpeningInvoice,
  overdueMinorOf,
  paymentStatusOf,
  summarizeTuition,
} from "./tuition";

import type { TuitionInvoice } from "./tuition";

const TODAY = "2026-12-15";

function invoice(overrides: Partial<TuitionInvoice> = {}): TuitionInvoice {
  return {
    currency: "JOD",
    minorUnit: 3,
    totalMinor: 1_000_000n,
    outstandingMinor: 1_000_000n,
    discountMinor: 0n,
    dueDate: "2027-01-31",
    isPreviousBalance: false,
    lines: [],
    instalments: [],
    ...overrides,
  };
}

describe("reading the cached ERPNext invoice", () => {
  test("lines carry the fee category (the Item code) and the amount in minor units", () => {
    const lines = invoiceLines(
      {
        items: [
          {
            item_code: "Tuition",
            item_name: "Tuition",
            qty: 1,
            amount: 2400,
            description: "Tuition",
          },
          {
            item_code: "Transport",
            item_name: "Bus",
            qty: 1,
            amount: "450.5",
            description: "Zone 2",
          },
          { item_code: "", item_name: "" },
          null,
        ],
      },
      3,
    );
    expect(lines).toEqual([
      {
        itemCode: "Tuition",
        itemName: "Tuition",
        category: "Tuition",
        description: null,
        qty: 1,
        amountMinor: 2_400_000n,
      },
      {
        itemCode: "Transport",
        itemName: "Bus",
        category: "Transport",
        description: "Zone 2",
        qty: 1,
        amountMinor: 450_500n,
      },
    ]);
  });

  test("an invoice cached without items has no lines", () => {
    expect(invoiceLines({}, 3)).toEqual([]);
    expect(invoiceLines({ items: "nope" }, 3)).toEqual([]);
  });

  test("the discount is ERPNext's invoice-level discount_amount, never negative", () => {
    expect(invoiceDiscountMinor({ discount_amount: 304.575 }, 3)).toBe(304_575n);
    expect(invoiceDiscountMinor({ discount_amount: "-5" }, 3)).toBe(0n);
    expect(invoiceDiscountMinor({}, 3)).toBe(0n);
  });

  test("an opening-balance invoice is is_opening 'Yes'", () => {
    expect(isOpeningInvoice({ is_opening: "Yes" })).toBe(true);
    expect(isOpeningInvoice({ is_opening: "No" })).toBe(false);
    expect(isOpeningInvoice({})).toBe(false);
  });
});

describe("overdue and status", () => {
  test("an invoice not on a plan is overdue by its own due date", () => {
    expect(overdueMinorOf(invoice({ dueDate: "2026-12-01" }), TODAY)).toBe(1_000_000n);
    expect(overdueMinorOf(invoice({ dueDate: TODAY }), TODAY)).toBe(0n);
    expect(overdueMinorOf(invoice({ dueDate: null }), TODAY)).toBe(0n);
  });

  test("a plan is overdue by instalment, not by the invoice's (last) due date", () => {
    const plan = invoice({
      dueDate: "2027-04-15",
      outstandingMinor: 1_800_000n,
      totalMinor: 3_000_000n,
      instalments: [
        { dueDate: "2026-10-01", outstandingMinor: 0n },
        { dueDate: "2026-12-01", outstandingMinor: 800_000n },
        { dueDate: "2027-04-15", outstandingMinor: 1_000_000n },
      ],
    });
    expect(overdueMinorOf(plan, TODAY)).toBe(800_000n);
    expect(paymentStatusOf(plan, TODAY)).toBe("overdue");
  });

  test("paid, partly paid and upcoming", () => {
    expect(paymentStatusOf(invoice({ outstandingMinor: 0n }), TODAY)).toBe("paid");
    expect(paymentStatusOf(invoice({ outstandingMinor: 400_000n }), TODAY)).toBe("partly_paid");
    expect(paymentStatusOf(invoice(), TODAY)).toBe("upcoming");
  });

  test("an instalment still owed after its due date reads overdue", () => {
    expect(instalmentStatusOn("pending", "2026-12-01", 5n, TODAY)).toBe("overdue");
    expect(instalmentStatusOn("partially_paid", "2026-12-01", 5n, TODAY)).toBe("overdue");
    expect(instalmentStatusOn("overdue", "2026-12-01", 0n, TODAY)).toBe("paid");
    expect(instalmentStatusOn("pending", "2027-01-01", 5n, TODAY)).toBe("pending");
  });
});

describe("summarizeTuition", () => {
  test("splits this year from earlier years and finds the next payment", () => {
    const [summary, ...rest] = summarizeTuition(
      [
        // This year, on a plan: 1200.500 paid, so the first instalment is settled.
        invoice({
          totalMinor: 3_045_750n,
          outstandingMinor: 1_845_250n,
          dueDate: "2027-04-15",
          instalments: [
            { dueDate: "2026-12-20", outstandingMinor: 0n },
            { dueDate: "2027-02-15", outstandingMinor: 830_000n },
            { dueDate: "2027-04-15", outstandingMinor: 1_015_250n },
          ],
        }),
        // This year, a sibling's 10% off.
        invoice({
          totalMinor: 2_741_175n,
          outstandingMinor: 2_741_175n,
          discountMinor: 304_575n,
          dueDate: "2027-01-31",
        }),
        // Carried from last year: owed, past due, and not part of this year.
        invoice({
          totalMinor: 500_000n,
          outstandingMinor: 200_000n,
          dueDate: "2026-06-30",
          isPreviousBalance: true,
        }),
      ],
      TODAY,
    );
    expect(rest).toEqual([]);
    expect(summary).toEqual({
      currency: "JOD",
      currency_minor_unit: 3,
      gross_amount: "6091.500",
      gross_amount_minor: 6_091_500,
      discount_amount: "304.575",
      discount_amount_minor: 304_575,
      net_amount: "5786.925",
      net_amount_minor: 5_786_925,
      paid_amount: "1200.500",
      paid_amount_minor: 1_200_500,
      outstanding_amount: "4586.425",
      outstanding_amount_minor: 4_586_425,
      previous_balance_amount: "200.000",
      previous_balance_amount_minor: 200_000,
      total_outstanding_amount: "4786.425",
      total_outstanding_amount_minor: 4_786_425,
      overdue_amount: "200.000",
      overdue_amount_minor: 200_000,
      next_due_date: "2027-01-31",
      next_due_amount: "2741.175",
      next_due_amount_minor: 2_741_175,
    });
  });

  test("adds up everything owed on the same next due date", () => {
    const [summary] = summarizeTuition(
      [invoice({ outstandingMinor: 100n }), invoice({ outstandingMinor: 250n })],
      TODAY,
    );
    expect(summary!.next_due_date).toBe("2027-01-31");
    expect(summary!.next_due_amount_minor).toBe(350);
  });

  test("never sums across currencies", () => {
    const summaries = summarizeTuition(
      [
        invoice(),
        invoice({ currency: "USD", minorUnit: 2, totalMinor: 5000n, outstandingMinor: 0n }),
      ],
      TODAY,
    );
    expect(summaries.map((row) => [row.currency, row.net_amount])).toEqual([
      ["JOD", "1000.000"],
      ["USD", "50.00"],
    ]);
    expect(summaries[1]!.next_due_date).toBeNull();
    expect(summaries[1]!.next_due_amount).toBeNull();
  });

  test("an empty set has no summary", () => {
    expect(summarizeTuition([], TODAY)).toEqual([]);
  });
});

describe("feeBreakdown", () => {
  test("groups this year's lines by category, largest first, and skips earlier years", () => {
    const line = (category: string, amountMinor: bigint) => ({
      itemCode: category,
      itemName: category,
      category,
      description: null,
      qty: 1,
      amountMinor,
    });
    expect(
      feeBreakdown([
        invoice({ lines: [line("Tuition", 2_400_000n), line("Books", 120_250n)] }),
        invoice({ lines: [line("Tuition", 2_400_000n), line("Transport", 450_500n)] }),
        invoice({ isPreviousBalance: true, lines: [line("Opening Balance", 9_000_000n)] }),
      ]).map((row) => [row.category, row.amount]),
    ).toEqual([
      ["Tuition", "4800.000"],
      ["Transport", "450.500"],
      ["Books", "120.250"],
    ]);
  });
});
