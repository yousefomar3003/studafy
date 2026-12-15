/**
 * Opening balance invoices: the dates ERPNext will accept and the document the worker POSTs.
 * Pure functions; the ERPNext round trip is proven against a real site, not here.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  OPENING_BALANCE_FEE_CATEGORY,
  openingInvoiceDates,
  openingInvoicePayload,
} from "../opening-balance";

import type { OpeningBalanceContext } from "../opening-balance";

const fiscalYears = [
  { start: "2025-01-01", end: "2025-12-31" },
  { start: "2026-01-01", end: "2026-12-31" },
];

describe("openingInvoiceDates", () => {
  test("posts on the original due date when it is past and inside a fiscal year", () => {
    expect(openingInvoiceDates("2025-06-30", "2026-12-15", fiscalYears)).toEqual({
      posting_date: "2025-06-30",
      due_date: "2025-06-30",
    });
  });

  test("posts today when the original due date is before every fiscal year", () => {
    expect(openingInvoiceDates("2023-03-01", "2026-12-15", fiscalYears)).toEqual({
      posting_date: "2026-12-15",
      due_date: "2026-12-15",
    });
  });

  test("posts today and keeps a future due date", () => {
    expect(openingInvoiceDates("2027-01-31", "2026-12-15", fiscalYears)).toEqual({
      posting_date: "2026-12-15",
      due_date: "2027-01-31",
    });
  });

  test("posts and falls due today without an original due date", () => {
    expect(openingInvoiceDates(null, "2026-12-15", fiscalYears)).toEqual({
      posting_date: "2026-12-15",
      due_date: "2026-12-15",
    });
  });
});

describe("openingInvoicePayload", () => {
  const context: OpeningBalanceContext = {
    company: "Studafy",
    temporaryAccount: "Temporary Opening - STUD",
    currencyCode: "JOD",
    minorUnit: 3,
    today: "2026-12-15",
    fiscalYears,
  };

  test("is a submitted opening invoice against the temporary account", () => {
    const payload = openingInvoicePayload(
      "school-1",
      "ADM-1",
      {
        id: "row-1",
        student_id: "student-1",
        amount_minor: 125_500n,
        description: "Fees 2025",
        original_due_date: "2025-09-01",
        idempotency_key: "key-1",
      },
      context,
    );
    expect(payload).toMatchObject({
      customer: "ADM-1",
      company: "Studafy",
      currency: "JOD",
      is_opening: "Yes",
      posting_date: "2025-09-01",
      due_date: "2025-09-01",
      set_posting_time: 1,
      custom_school_id: "school-1",
      custom_studafy_idempotency_key: "key-1",
      docstatus: 1,
    });
    expect(payload.items).toEqual([
      {
        item_code: OPENING_BALANCE_FEE_CATEGORY,
        item_name: OPENING_BALANCE_FEE_CATEGORY,
        description: "Fees 2025",
        qty: 1,
        rate: 125.5,
        income_account: "Temporary Opening - STUD",
      },
    ]);
    expect(String(payload.remarks)).toContain("originally due 2025-09-01");
  });

  test("describes a row without a description as a previous balance", () => {
    const payload = openingInvoicePayload(
      "school-1",
      "ADM-2",
      {
        id: "row-2",
        student_id: "student-2",
        amount_minor: 1n,
        description: "  ",
        original_due_date: null,
        idempotency_key: "key-2",
      },
      context,
    );
    expect((payload.items as { description: string; rate: number }[])[0]).toMatchObject({
      description: "Previous balance",
      rate: 0.001,
    });
  });
});
