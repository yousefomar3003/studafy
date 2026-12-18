import { FINANCE_AUDIT_AREAS } from "@studafy/audit-reporting";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, test } from "bun:test";

import { i18next } from "../../../lib/i18n/i18next";

import { activityFieldKind, activityFieldLabel, createActivityValueFormatter } from "./values";

import type { AuditLogEntry } from "../../admin/audit/queries";
import type { TFunction } from "i18next";

const JOD = { code: "JOD", minor_unit: 3 };

function entry(
  target_table: string,
  new_values: Record<string, unknown> | null,
  old_values: Record<string, unknown> | null = null,
): AuditLogEntry {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    created_at: "2026-12-15T09:30:00.000Z",
    action: old_values ? "update" : "insert",
    actor_id: null,
    actor_name: null,
    actor_email: null,
    target_table,
    target_id: "00000000-0000-4000-8000-000000000002",
    client_ip: null,
    user_agent: null,
    request_id: null,
    old_values,
    new_values,
  };
}

const t = ((...args: Parameters<TFunction>) => i18next.t(...args)) as TFunction;

function formatter(schoolCurrency: typeof JOD | null = JOD, locale: "en" | "ar" = "en") {
  return createActivityValueFormatter({ t, locale, schoolCurrency });
}

afterEach(async () => {
  await i18next.changeLanguage("en");
});

describe("activityFieldLabel", () => {
  test("names fields in English and Arabic", async () => {
    expect(activityFieldLabel("amount_minor", "payment_cache", t)).toBe("Amount");
    expect(activityFieldLabel("fee_structure_id", "fee_structure_cache", t)).toBe(
      "Fee structure id",
    );
    await i18next.changeLanguage("ar");
    expect(activityFieldLabel("amount_minor", "payment_cache", t)).toBe("المبلغ");
    expect(activityFieldLabel("payment_mode", "payment_cache", t)).toBe("طريقة الدفع");
  });

  test("a table's own wording wins over the shared one", () => {
    expect(activityFieldLabel("period", "payroll_runs", t)).toBe("Month");
    expect(activityFieldLabel("period", "invoice_batches", t)).toBe("Period");
    expect(activityFieldLabel("kind", "finance_communications", t)).toBe("Message");
  });

  test("an unnamed field reads as its stored name in words", () => {
    expect(activityFieldLabel("volume_basis", "license_price_settings", t)).toBe("Volume basis");
    expect(activityFieldLabel("weird.key", "payment_cache", t)).toBe("Weird.key");
  });
});

describe("activityFieldKind", () => {
  test("drops bookkeeping columns and hashes", () => {
    for (const key of ["school_id", "created_at", "updated_at", "erpnext_doctype", "file_hash"]) {
      expect({ key, kind: activityFieldKind(key) }).toEqual({ key, kind: "hidden" });
    }
  });

  test("folds ids and accounting references away", () => {
    for (const key of [
      "student_id",
      "student_ids",
      "erpnext_payment_entry_id",
      "erpnext_name",
      "fee_structure_erpnext_name",
      "cancelled_erpnext_entry",
      "stripe_refund_id",
      "journal_entry",
      "custodian_user_id",
      "decided_by",
      "maker_id",
    ]) {
      expect({ key, kind: activityFieldKind(key) }).toEqual({ key, kind: "technical" });
    }
  });

  test("keeps what the office reads", () => {
    for (const key of ["amount_minor", "status", "erpnext_status", "reason", "payment_mode"]) {
      expect({ key, kind: activityFieldKind(key) }).toEqual({ key, kind: "shown" });
    }
  });
});

describe("createActivityValueFormatter", () => {
  test("minor units read as money in the record's own currency", () => {
    const format = formatter();
    const sar = entry("payment_cache", { amount_minor: 125050, currency: "SAR" });
    expect(format("amount_minor", 125050, sar)).toBe("1,250.50 SAR");
    const jod = entry("payment_cache", { amount_minor: 25000, currency: "JOD" });
    expect(format("amount_minor", 25000, jod)).toBe("25.000 JOD");
  });

  test("in Arabic an amount is isolated left to right, so it never reads JOD 25.000", () => {
    const jod = entry("payment_cache", { amount_minor: 25000, currency: "JOD" });
    expect(formatter(JOD, "ar")("amount_minor", 25000, jod)).toBe("\u206625.000 JOD\u2069");
  });

  test("amounts stored as text read as money too", () => {
    const hold = entry("financial_hold_settings", { min_outstanding_minor: "150000" });
    expect(formatter()("min_outstanding_minor", "150000", hold)).toBe("150.000 JOD");
  });

  test("an amount that names no currency is in the school's", () => {
    const budget = entry("finance_budgets", { annual_amount_minor: 1200000 });
    expect(formatter()("annual_amount_minor", 1200000, budget)).toBe("1,200.000 JOD");
    expect(formatter({ code: "AED", minor_unit: 2 })("annual_amount_minor", 1200000, budget)).toBe(
      "12,000.00 AED",
    );
  });

  test("a Studafy bill that names no currency is left as stored", () => {
    const payment = entry("license_payments", { amount_minor: 99000 });
    expect(formatter()("amount_minor", 99000, payment)).toBe("99000");
  });

  test("before the school's currency is known, amounts are left as stored", () => {
    const budget = entry("finance_budgets", { annual_amount_minor: 1200000 });
    expect(formatter(null)("annual_amount_minor", 1200000, budget)).toBe("1200000");
  });

  test("flags, nothing, dates, months, percentages and hidden values", async () => {
    const format = formatter();
    const row = entry("payroll_runs", {});
    expect(format("is_enabled", true, row)).toBe("Yes");
    expect(format("is_enabled", false, row)).toBe("No");
    expect(format("reason", null, row)).toBe("—");
    expect(format("reason", undefined, row)).toBe("—");
    expect(format("paid_on", "2026-11-30", row)).toBe("Nov 30, 2026");
    expect(format("period", "2026-11", row)).toBe("November 2026");
    expect(format("rate", 16, row)).toBe("16%");
    expect(format("bank_name", "[REDACTED]", row)).toBe("Hidden");
    expect(format("confirmed_at", "2026-12-15T09:30:00.000Z", row)).toMatch(/Dec 15, 2026/);

    await i18next.changeLanguage("ar");
    expect(format("is_enabled", true, row)).toBe("نعم");
  });

  test("statuses and methods use the finance screens' own words", async () => {
    const format = formatter();
    const payment = entry("payment_cache", { status: "pending", payment_mode: "bank_transfer" });
    expect(format("status", "pending", payment)).toBe("Pending");
    expect(format("payment_mode", "bank_transfer", payment)).toBe("Bank transfer");
    const refund = entry("refund_requests", { status: "pending_approval" });
    expect(format("status", "pending_approval", refund)).toBe("Pending approval");
    const run = entry("payroll_runs", { status: "approved" });
    expect(format("status", "approved", run)).toBe("Approved");
    // No list of its own: the shared status words.
    const quote = entry("license_quotes", { status: "withdrawn" });
    expect(format("status", "withdrawn", quote)).toBe("Withdrawn");
    // Not a known value: as stored.
    expect(format("status", "Mystery", quote)).toBe("Mystery");

    await i18next.changeLanguage("ar");
    expect(format("status", "withdrawn", quote)).toBe("مسحوب");
  });

  test("an accounting status reads as the record's own page says it", async () => {
    const format = formatter();
    const invoice = entry("invoice_cache", { erpnext_status: "submitted" });
    expect(format("erpnext_status", "submitted", invoice)).toBe("Issued");
    expect(format("erpnext_status", "Partly Paid", invoice)).toBe("Partly Paid");
    const structure = entry("fee_structure_cache", { erpnext_status: "submitted" });
    expect(format("erpnext_status", "submitted", structure)).toBe("Published");
    const expense = entry("expense_cache", { erpnext_status: "submitted" });
    expect(format("erpnext_status", "submitted", expense)).toBe("Submitted");
    expect(format("erpnext_status", "draft", invoice)).toBe("Draft");

    await i18next.changeLanguage("ar");
    expect(format("erpnext_status", "submitted", invoice)).toBe("صادرة");
  });

  test("lists print one item per line, objects as labelled lines", () => {
    const format = formatter();
    const portions = [
      { due_date: "2026-09-01", amount_minor: 30000, first_month: "2026-09" },
      { due_date: "2026-10-01", amount_minor: 30000, first_month: "2026-10" },
    ];
    const row = entry("student_ai_fee_items", { planned_portions: portions });
    expect(format("planned_portions", portions, row)).toBe(
      [
        "Due date: Sep 1, 2026\nAmount: 30.000 JOD\nFirst month: September 2026",
        "Due date: Oct 1, 2026\nAmount: 30.000 JOD\nFirst month: October 2026",
      ].join("\n\n"),
    );
    expect(format("rules", ["SSC: 7.5% / 14.25% (all)"], row)).toBe("SSC: 7.5% / 14.25% (all)");
    expect(format("rules", [], row)).toBe("—");
  });

  test("a nested object names its own currency and drops its ids", () => {
    const refund = {
      stripe_invoice_id: "in_1",
      amount_minor: 1500,
      currency: "USD",
      reason: "duplicate",
    };
    const row = entry("storage_subscriptions", { refund });
    expect(formatter()("refund", refund, row)).toBe(
      "Amount: 15.00 USD\nCurrency: USD\nReason: duplicate",
    );
  });
});

test("Studafy's own bills are exactly the subscription area", () => {
  // The formatter keeps its own copy of these tables so the page needn't bundle audit-reporting.
  const format = formatter();
  for (const table of FINANCE_AUDIT_AREAS.subscription) {
    expect({ table, value: format("amount_minor", 5000, entry(table, {})) }).toEqual({
      table,
      value: "5000",
    });
  }
  for (const [area, tables] of Object.entries(FINANCE_AUDIT_AREAS)) {
    if (area === "subscription") continue;
    for (const table of tables) {
      expect({ table, value: format("amount_minor", 5000, entry(table, {})) }).toEqual({
        table,
        value: "5.000 JOD",
      });
    }
  }
});
