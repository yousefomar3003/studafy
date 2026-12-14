/**
 * The ERPNext document an expense becomes. Shapes checked against the Journal Entry and Purchase
 * Invoice doctypes of a real site: account docnames carry the company's abbreviation, a journal
 * entry pays from a cash or bank account (a payable account would need a party), and an item-less
 * purchase invoice line must name its unit.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { toErpNextPayload } from "../service";

const SCHOOL = "11111111-1111-4111-8111-111111111111";

const base = {
  category: "Administrative Expenses - STUD",
  vendor: "Office supplies",
  amount: 12.5,
  currency: "JOD",
  expense_date: "2026-12-14",
};

describe("journal entry expense", () => {
  const ledger = { company: "Studafy Demo Academy", paidFromAccount: "Cash - STUD" };

  test("debits the expense account and credits the account it was paid from", () => {
    const payload = toErpNextPayload(
      "journal_entry",
      { ...base, document_type: "journal_entry" },
      SCHOOL,
      ledger,
    );
    expect(payload.company).toBe("Studafy Demo Academy");
    expect(payload.posting_date).toBe("2026-12-14");
    expect(payload.accounts).toEqual([
      { account: "Administrative Expenses - STUD", debit_in_account_currency: 12.5 },
      { account: "Cash - STUD", credit_in_account_currency: 12.5 },
    ]);
    // Never the bare, company-less "Creditors" ERPNext rejects.
    expect(JSON.stringify(payload)).not.toContain('"Creditors"');
  });

  test("is a draft unless asked to post, then submitted", () => {
    const draft = toErpNextPayload(
      "journal_entry",
      { ...base, document_type: "journal_entry" },
      SCHOOL,
      ledger,
    );
    expect(draft).not.toHaveProperty("docstatus");
    const posted = toErpNextPayload(
      "journal_entry",
      { ...base, document_type: "journal_entry", submit: true },
      SCHOOL,
      ledger,
    );
    expect(posted.docstatus).toBe(1);
  });

  test("names the payee in the remark", () => {
    const payload = toErpNextPayload(
      "journal_entry",
      { ...base, document_type: "journal_entry", description: "Printer paper" },
      SCHOOL,
      ledger,
    );
    expect(payload.user_remark).toBe("Office supplies: Printer paper");
  });
});

describe("purchase invoice expense", () => {
  test("bills the supplier on an item-less line booked to the expense account", () => {
    const payload = toErpNextPayload(
      "purchase_invoice",
      { ...base, document_type: "purchase_invoice", vendor: "Al-Noor Stationery", submit: true },
      SCHOOL,
      { company: "Studafy Demo Academy" },
    );
    expect(payload).toMatchObject({
      company: "Studafy Demo Academy",
      supplier: "Al-Noor Stationery",
      currency: "JOD",
      posting_date: "2026-12-14",
      set_posting_time: 1,
      docstatus: 1,
    });
    const [item] = payload.items as Record<string, unknown>[];
    expect(item).toMatchObject({
      expense_account: "Administrative Expenses - STUD",
      qty: 1,
      uom: "Nos",
      rate: 12.5,
    });
    // ERPNext books the credit side to the payable account itself.
    expect(payload).not.toHaveProperty("credit_to");
    expect(payload).not.toHaveProperty("accounts");
  });

  test("omits the company when it is unknown, for ERPNext to default", () => {
    const payload = toErpNextPayload(
      "purchase_invoice",
      { ...base, document_type: "purchase_invoice" },
      SCHOOL,
      { company: undefined },
    );
    expect(payload).not.toHaveProperty("company");
  });
});
