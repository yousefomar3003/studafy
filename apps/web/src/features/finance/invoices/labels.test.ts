// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, describe, expect, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";

import { invoiceBatchTargetSummary, invoicePaymentState, paymentStateTone } from "./labels";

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

describe("invoiceBatchTargetSummary", () => {
  const grades = {
    target_grades: [
      { id: "g5", name: "Grade 5", name_ar: "الصف الخامس" },
      { id: "g6", name: "Grade 6", name_ar: null },
    ],
    target_sections: [
      {
        id: "s7a",
        name: "A",
        name_ar: "أ",
        grade_name: "Grade 7",
        grade_name_ar: "الصف السابع",
      },
    ],
    target_class_ids: null,
  };

  afterAll(async () => {
    await i18next.changeLanguage("en");
  });

  test("names the grades and sections a batch billed", () => {
    const t = i18next.getFixedT("en");
    expect(invoiceBatchTargetSummary(grades, t, false)).toBe(
      "Grades: Grade 5, Grade 6 · Sections: Grade 7 A",
    );
  });

  test("uses the Arabic names, falling back to the English one", async () => {
    await i18next.changeLanguage("ar");
    const t = i18next.getFixedT("ar");
    expect(invoiceBatchTargetSummary(grades, t, true)).toBe(
      "الصفوف: الصف الخامس، Grade 6 · الشعب: الصف السابع أ",
    );
  });

  test("an older class target is counted; everyone or picked students have no summary", () => {
    const t = i18next.getFixedT("en");
    const none = { target_grades: null, target_sections: null, target_class_ids: null };
    expect(invoiceBatchTargetSummary({ ...none, target_class_ids: ["c1", "c2"] }, t, false)).toBe(
      "2 classes",
    );
    expect(invoiceBatchTargetSummary(none, t, false)).toBeNull();
  });
});
