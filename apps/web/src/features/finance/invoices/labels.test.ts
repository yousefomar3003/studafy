// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { invoicePaymentState, paymentStateTone } from "./labels";

const TODAY = "2026-12-14";

function invoice(overrides: Partial<Parameters<typeof invoicePaymentState>[0]> = {}) {
  return {
    erpnext_status: "Unpaid",
    total_amount_minor: 250000,
    outstanding_amount_minor: 250000,
    due_date: "2026-12-31",
    ...overrides,
  } as Parameters<typeof invoicePaymentState>[0];
}

describe("invoicePaymentState", () => {
  test("matches the list's payment-status filter", () => {
    expect(invoicePaymentState(invoice(), TODAY)).toBe("unpaid");
    expect(invoicePaymentState(invoice({ outstanding_amount_minor: 100000 }), TODAY)).toBe(
      "partly_paid",
    );
    expect(invoicePaymentState(invoice({ outstanding_amount_minor: 0 }), TODAY)).toBe("paid");
    expect(invoicePaymentState(invoice({ due_date: "2026-12-01" }), TODAY)).toBe("overdue");
    expect(
      invoicePaymentState(invoice({ due_date: "2026-12-01", outstanding_amount_minor: 0 }), TODAY),
    ).toBe("paid");
  });

  test("a draft or cancelled invoice has no payment state", () => {
    expect(invoicePaymentState(invoice({ erpnext_status: "Draft" }), TODAY)).toBeNull();
    expect(invoicePaymentState(invoice({ erpnext_status: "cancelled" }), TODAY)).toBeNull();
  });

  test("tones", () => {
    expect(paymentStateTone("paid")).toBe("success");
    expect(paymentStateTone("overdue")).toBe("danger");
    expect(paymentStateTone("partly_paid")).toBe("warning");
  });
});
