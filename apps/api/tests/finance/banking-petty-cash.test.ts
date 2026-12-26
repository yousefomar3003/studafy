/**
 * Bank accounts, statement imports, reconciliation and petty cash against an in-memory ERPNext
 * double that speaks the slice of Frappe's REST API and bank reconciliation tool they use: ledgers
 * are created under the right groups, a statement line imported twice is created once (also when an
 * earlier attempt created it in ERPNext and then rolled back), only the school's own lines can be
 * reconciled, a confirmed match can be undone, the bank modes of payment can be pointed at another
 * account, and petty cash top-ups and counts post the right Journal Entries.
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/banking-petty-cash.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../src/coded-http-exception";
import { ErpNextError } from "../../src/erpnext/client";
import {
  confirmMatches,
  createQuickEntry,
  getReconciliation,
  undoMatch,
} from "../../src/modules/finance/banking/reconciliation";
import {
  createBankAccount,
  importStatement,
  listBankLedgerOptions,
  listPaymentModeAccounts,
  listBankAccounts,
  previewStatement,
  setPaymentModeAccount,
  updateBankAccount,
} from "../../src/modules/finance/banking/service";
import {
  createBox,
  getBoxStatement,
  recordCount,
  topUpBox,
} from "../../src/modules/finance/petty-cash/service";
import {
  assignRole,
  createFullTenant,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TenantErpNext } from "../../src/modules/finance/client/tenant-client";
import type { TenantFixture, TestDatabase } from "../harness";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
}, 60_000);

afterAll(async () => {
  await database?.cleanup();
});

type Doc = Record<string, unknown> & { name: string };
type Filter = [string, string, unknown];

function matches(doc: Doc, [field, op, value]: Filter): boolean {
  const actual = doc[field];
  switch (op) {
    case "=":
      return actual === value;
    case "in":
      return (value as unknown[]).includes(actual);
    case ">":
      return Number(actual) > Number(value);
    case "<=":
      return String(actual) <= String(value);
    case ">=":
      return String(actual) >= String(value);
    default:
      throw new Error(`fake ERPNext: no filter op ${op}`);
  }
}

/** A school's site: the company, its account groups and ledgers, and whatever the tests post. */
function fakeSite() {
  const docs = new Map<string, Map<string, Doc>>();
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const gl: {
    account: string;
    posting_date: string;
    voucher_type: string;
    voucher_no: string;
    debit: number;
    credit: number;
    remarks: string;
  }[] = [];
  const table = (doctype: string) => {
    if (!docs.has(doctype)) docs.set(doctype, new Map());
    return docs.get(doctype)!;
  };
  table("Company").set("Studafy", { name: "Studafy", default_currency: "JOD" });
  const account = (name: string, extra: Partial<Doc>) =>
    table("Account").set(name, {
      name,
      account_name: name.replace(/ - STUD$/u, ""),
      company: "Studafy",
      is_group: 0,
      disabled: 0,
      account_type: null,
      account_currency: "JOD",
      root_type: "Asset",
      parent_account: null,
      ...extra,
    });
  account("Bank Accounts - STUD", { is_group: 1, account_type: "Bank" });
  account("Cash In Hand - STUD", { is_group: 1, account_type: "Cash" });
  account("Indirect Expenses - STUD", { is_group: 1, root_type: "Expense" });
  account("Indirect Income - STUD", { is_group: 1, root_type: "Income" });
  account("Bank - STUD", { account_type: "Bank", parent_account: "Bank Accounts - STUD" });
  account("Office Rent - STUD", {
    root_type: "Expense",
    parent_account: "Indirect Expenses - STUD",
  });
  // provision.py's ensure_bank_mode_accounts: the bank modes deposit into "Bank - STUD". Bank Draft
  // is left out: a site without one of the modes lists the others.
  for (const mode of ["Cheque", "Wire Transfer", "Credit Card"]) {
    table("Mode of Payment").set(mode, {
      name: mode,
      type: "Bank",
      accounts: [
        { name: `${mode}-other`, company: "Other Co", default_account: "Bank - OTHER" },
        { name: `${mode}-stud`, company: "Studafy", default_account: "Bank - STUD" },
      ],
    });
  }

  let sequence = 0;
  const next = (prefix: string) => `${prefix}-${String((sequence += 1)).padStart(5, "0")}`;
  const ok = <T>(data: unknown) =>
    Promise.resolve({ data: data as T, status: 200, headers: new Headers() });
  const parse = (path: string) => {
    const url = new URL(`http://erp${path}`);
    const parts = url.pathname.split("/").map(decodeURIComponent);
    return { url, kind: parts[2], doctype: parts[3]!, name: parts[4] };
  };

  const insert = (doctype: string, body: Record<string, unknown>): Doc => {
    let name: string;
    if (doctype === "Account") {
      name = `${String(body.account_name)} - STUD`;
      if (table("Account").has(name)) throw new ErpNextError("Duplicate account", 409, null);
      body = { root_type: "Asset", disabled: 0, account_type: null, ...body };
    } else if (doctype === "Bank") {
      name = String(body.bank_name);
    } else if (doctype === "Bank Account") {
      name = `${String(body.account_name)} - ${String(body.bank)}`;
    } else if (doctype === "Bank Transaction") {
      name = next("ACC-BTN");
      const amount = Number(body.deposit ?? 0) + Number(body.withdrawal ?? 0);
      body = { ...body, unallocated_amount: amount, allocated_amount: 0, status: "Unreconciled" };
    } else if (doctype === "Journal Entry") {
      name = next("ACC-JV");
      for (const row of body.accounts as Record<string, number | string>[]) {
        gl.push({
          account: String(row.account),
          posting_date: String(body.posting_date),
          voucher_type: "Journal Entry",
          voucher_no: name,
          debit: Number(row.debit_in_account_currency ?? 0),
          credit: Number(row.credit_in_account_currency ?? 0),
          remarks: `Note: ${String(body.user_remark ?? "")}`,
        });
      }
    } else {
      name = next(doctype.toUpperCase().replace(/\s/gu, "-"));
    }
    const doc: Doc = { docstatus: 0, ...body, name };
    table(doctype).set(name, doc);
    return doc;
  };

  const client = {
    get<T>(path: string) {
      const { url, doctype, name } = parse(path);
      if (name) {
        const doc = table(doctype).get(name);
        if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
        return ok<T>({ data: doc });
      }
      const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as Filter[];
      const fields = JSON.parse(url.searchParams.get("fields") ?? "[]") as string[];
      if (doctype === "GL Entry") {
        const rows = gl
          .map((row) => ({ ...row, name: row.voucher_no, is_cancelled: 0 }) as unknown as Doc)
          .filter((row) => filters.every((filter) => matches(row, filter)));
        if (fields.some((field) => field.startsWith("sum("))) {
          return ok<T>({
            data: [
              {
                debit: rows.reduce((sum, row) => sum + Number(row.debit), 0),
                credit: rows.reduce((sum, row) => sum + Number(row.credit), 0),
              },
            ],
          });
        }
        return ok<T>({
          data: rows.map((row) => ({
            ...row,
            debit_in_account_currency: row.debit,
            credit_in_account_currency: row.credit,
            against: null,
            creation: "",
          })),
        });
      }
      const rows = [...table(doctype).values()].filter((doc) =>
        filters.every((filter) => matches(doc, filter)),
      );
      // Frappe's child-table fields ("payment_entries.payment_entry"): one row per child row.
      if (fields.some((field) => field.startsWith("payment_entries."))) {
        return ok<T>({
          data: rows.flatMap((doc) =>
            ((doc.payment_entries ?? []) as Doc[]).map((entry) => ({
              name: doc.name,
              payment_document: entry.payment_document,
              payment_entry: entry.payment_entry,
              voucher_allocated: entry.allocated_amount,
            })),
          ),
        });
      }
      return ok<T>({ data: rows });
    },
    post<T>(path: string, body: Record<string, unknown>) {
      const { kind, doctype } = parse(path);
      if (kind === "method") {
        calls.push({ method: doctype, body });
        if (doctype === "frappe.client.insert_many") {
          const docs = body.docs as Record<string, unknown>[];
          return ok<T>({
            message: docs.map((doc) => insert(String(doc.doctype), doc).name),
          });
        }
        const tool = "erpnext.accounts.doctype.bank_reconciliation_tool.bank_reconciliation_tool.";
        if (doctype === `${tool}get_bank_transactions`) {
          return ok<T>({
            message: [...table("Bank Transaction").values()].filter(
              (doc) => doc.bank_account === body.bank_account && Number(doc.unallocated_amount) > 0,
            ),
          });
        }
        if (doctype === `${tool}reconcile_vouchers`) {
          const doc = table("Bank Transaction").get(String(body.bank_transaction_name))!;
          const vouchers = JSON.parse(String(body.vouchers)) as {
            payment_doctype: string;
            payment_name: string;
          }[];
          let left = Number(doc.unallocated_amount);
          const entries = vouchers.map((voucher) => {
            const paid = table(voucher.payment_doctype).get(voucher.payment_name);
            const amount = Math.min(left, Number(paid?.paid_amount ?? left));
            left -= amount;
            if (paid) paid.clearance_date = doc.date;
            return {
              payment_document: voucher.payment_doctype,
              payment_entry: voucher.payment_name,
              allocated_amount: amount,
            };
          });
          Object.assign(doc, {
            allocated_amount: Number(doc.unallocated_amount) - left,
            unallocated_amount: left,
            status: left === 0 ? "Reconciled" : "Unreconciled",
            payment_entries: entries,
          });
          return ok<T>({ message: doc });
        }
        // Bank Transaction.remove_payment_entries as ERPNext 15 runs it: it removes rows from the
        // list it is iterating, so each call releases every other voucher.
        if (doctype === "run_doc_method" && body.method === "remove_payment_entries") {
          const doc = table(String(body.dt)).get(String(body.dn))!;
          const entries = [...((doc.payment_entries ?? []) as Doc[])];
          const kept = entries.filter((_, index) => index % 2 === 1);
          for (const entry of entries.filter((_, index) => index % 2 === 0)) {
            const paid = table(String(entry.payment_document)).get(String(entry.payment_entry));
            if (paid) paid.clearance_date = null;
          }
          const allocated = kept.reduce((sum, entry) => sum + Number(entry.allocated_amount), 0);
          const amount = Number(doc.deposit ?? 0) + Number(doc.withdrawal ?? 0);
          Object.assign(doc, {
            payment_entries: kept,
            allocated_amount: allocated,
            unallocated_amount: amount - allocated,
            status: allocated === amount ? "Reconciled" : "Unreconciled",
          });
          return ok<T>({ message: null });
        }
        if (doctype === `${tool}create_journal_entry_bts`) {
          const doc = table("Bank Transaction").get(String(body.bank_transaction_name))!;
          const je = insert("Journal Entry", {
            posting_date: body.posting_date,
            accounts: [
              { account: body.second_account, debit_in_account_currency: doc.withdrawal },
              { account: "Bank - STUD", credit_in_account_currency: doc.withdrawal },
            ],
            docstatus: 1,
          });
          Object.assign(doc, {
            allocated_amount: doc.unallocated_amount,
            unallocated_amount: 0,
            status: "Reconciled",
            payment_entries: [{ payment_document: "Journal Entry", payment_entry: je.name }],
          });
          return ok<T>({ message: doc });
        }
        if (doctype === "frappe.desk.query_report.run") {
          return ok<T>({
            message: { result: [{ payment_entry: "balance", debit: 0, credit: 0 }] },
          });
        }
        throw new Error(`fake ERPNext: no method ${doctype}`);
      }
      try {
        return ok<T>({ data: insert(doctype, body) });
      } catch (error) {
        return Promise.reject(error);
      }
    },
    put<T>(path: string, body: Record<string, unknown>) {
      const { doctype, name } = parse(path);
      calls.push({ method: `PUT ${doctype}`, body });
      const doc = table(doctype).get(name!);
      if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
      Object.assign(doc, body);
      return ok<T>({ data: doc });
    },
  } as unknown as TenantErpNext;

  return { client, docs: table, calls, gl };
}

async function asFinance<T>(
  fixture: TenantFixture,
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  let result: T | undefined;
  await database!.sql.begin(async (tx) => {
    await tx`
      SELECT set_config('role', 'studafy_app', true),
             set_config('app.school_id', ${fixture.schoolId}, true),
             set_config('app.user_id', ${fixture.users.ORG_ADMIN.id}, true)
    `;
    result = await fn(tx);
  });
  return result as T;
}

const MAPPING = {
  header_row: 1,
  date: "Date",
  description: "Details",
  reference: "Ref",
  debit: "Debit",
  credit: "Credit",
  balance: "Balance",
  date_order: "DMY" as const,
  decimal_separator: "." as const,
};

const ROWS = [
  ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
  ["01/12/2026", "CHQ DEP", "1001", "", "300.000", "300.000"],
  ["02/12/2026", "Charges", "", "2.500", "", "297.500"],
  ["02/12/2026", "Charges", "", "2.500", "", "295.000"],
];

async function expectCoded(promise: Promise<unknown>, status: number): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CodedHttpException);
  expect(Number((error as CodedHttpException).status)).toBe(status);
}

describeDb("bank accounts and statements", () => {
  test("a new account gets its own Bank ledger, Bank and Bank Account", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const created = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
        bank_name: "Arab Bank",
        account_name: "Current",
        iban: "JO94 CBJO 0010 0000 0000 0131 0003 02",
      }),
    );
    expect(created.gl_account).toBe("Arab Bank - Current - STUD");
    expect(site.docs("Account").get("Arab Bank - Current - STUD")).toMatchObject({
      parent_account: "Bank Accounts - STUD",
      account_type: "Bank",
      account_currency: "JOD",
    });
    expect(site.docs("Bank").has("Arab Bank")).toBe(true);
    expect(site.docs("Bank Account").get("Current - Arab Bank")).toMatchObject({
      account: "Arab Bank - Current - STUD",
      is_company_account: 1,
      iban: "JO94CBJO0010000000000131000302",
    });
    expect(created.iban).toBe("JO94CBJO0010000000000131000302");

    // The existing ledger can be taken once; a second account on it is refused.
    await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
        bank_name: "Housing Bank",
        account_name: "Fees",
        gl_account: "Bank - STUD",
      }),
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        createBankAccount(tx, site.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
          bank_name: "Housing Bank",
          account_name: "Fees 2",
          gl_account: "Bank - STUD",
        }),
      ),
      409,
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        createBankAccount(tx, site.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
          bank_name: "X",
          account_name: "Y",
          iban: "JO00 BAD",
        }),
      ),
      400,
    );
  });

  test("importing a statement twice creates each line once, adopting lines ERPNext already has", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const account = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Current",
      }),
    );
    const upload = { file_name: "dec.csv", rows: ROWS, mapping: MAPPING };

    const preview = await asFinance(fixture, (tx) =>
      previewStatement(tx, fixture.schoolId, account.id, upload),
    );
    expect(preview).toMatchObject({ line_count: 3, new_count: 3, duplicate_count: 0 });

    const first = await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, account.id, upload),
    );
    expect(first).toMatchObject({
      created_count: 3,
      duplicate_count: 0,
      closing_balance: "295.000",
    });
    expect(site.docs("Bank Transaction").size).toBe(3);
    const bt = [...site.docs("Bank Transaction").values()][0]!;
    expect(bt).toMatchObject({
      bank_account: account.erpnext_bank_account,
      company: "Studafy",
      deposit: 300,
      withdrawal: 0,
      reference_number: "1001",
      docstatus: 1,
    });
    expect(String(bt.transaction_id)).toMatch(/^[0-9a-f]{64}$/u);

    const again = await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, account.id, upload),
    );
    expect(again).toMatchObject({ created_count: 0, duplicate_count: 3, import_id: null });
    expect(site.docs("Bank Transaction").size).toBe(3);
    expect(site.calls.filter((call) => call.method === "frappe.client.insert_many")).toHaveLength(
      1,
    );

    // An attempt that created the lines in ERPNext and then rolled back: nothing local, all remote.
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      await tx`DELETE FROM app.bank_statement_lines WHERE bank_account_id = ${account.id}::uuid`;
      await tx`DELETE FROM app.bank_statement_imports WHERE bank_account_id = ${account.id}::uuid`;
    });
    const adopted = await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, account.id, upload),
    );
    expect(adopted).toMatchObject({ created_count: 3 });
    expect(site.docs("Bank Transaction").size).toBe(3);
    expect(site.calls.filter((call) => call.method === "frappe.client.insert_many")).toHaveLength(
      1,
    );

    // The mapping that read the file is saved for the next upload.
    const [saved] = await asFinance(
      fixture,
      (tx) => tx<{ statement_mapping: unknown }[]>`
      SELECT statement_mapping FROM app.bank_accounts WHERE id = ${account.id}::uuid
    `,
    );
    expect(saved!.statement_mapping).toMatchObject({ date: "Date", debit: "Debit" });

    // A file with an error is refused whole.
    await expectCoded(
      asFinance(fixture, (tx) =>
        importStatement(tx, site.client, fixture.schoolId, userId, account.id, {
          ...upload,
          rows: [...ROWS, ["03/12/2026", "Bad", "", "x1", "", ""]],
        }),
      ),
      400,
    );
  });

  test("only this account's lines are reconciled; a bank charge becomes a journal entry", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const account = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Current",
        gl_account: "Bank - STUD",
      }),
    );
    await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, account.id, {
        file_name: "dec.csv",
        rows: ROWS,
        mapping: MAPPING,
      }),
    );
    const foreign = site.docs("Bank Transaction").set("ACC-BTN-OTHER", {
      name: "ACC-BTN-OTHER",
      bank_account: "Someone else - Bank",
      docstatus: 1,
      unallocated_amount: 300,
    });
    expect(foreign.size).toBeGreaterThan(0);
    await expectCoded(
      asFinance(fixture, (tx) =>
        confirmMatches(tx, site.client, fixture.schoolId, account.id, [
          {
            bank_transaction: "ACC-BTN-OTHER",
            vouchers: [{ payment_doctype: "Bank Transaction", payment_name: "ACC-BTN-00004" }],
          },
        ]),
      ),
      404,
    );

    const view = await asFinance(fixture, (tx) =>
      getReconciliation(tx, site.client, fixture.schoolId, account.id, { to_date: "2026-12-31" }),
    );
    expect(view.statement_lines).toHaveLength(3);
    expect(view.summary.statement_balance).toBe("295.000");

    const charge = view.statement_lines.find((line) => line.withdrawal === "2.500")!;
    // Interest is money in; this line is money out.
    await expectCoded(
      asFinance(fixture, (tx) =>
        createQuickEntry(tx, site.client, fixture.schoolId, account.id, {
          bank_transaction: charge.bank_transaction,
          kind: "interest",
        }),
      ),
      400,
    );
    const booked = await asFinance(fixture, (tx) =>
      createQuickEntry(tx, site.client, fixture.schoolId, account.id, {
        bank_transaction: charge.bank_transaction,
        kind: "bank_charges",
      }),
    );
    expect(booked.status).toBe("Reconciled");
    expect(booked.journal_entry).toMatch(/^ACC-JV-/u);
    // Bank Charges did not exist on this site: it was created under Indirect Expenses.
    expect(site.docs("Account").get("Bank Charges - STUD")).toMatchObject({
      parent_account: "Indirect Expenses - STUD",
    });
    const call = site.calls.find((entry) => entry.method.endsWith("create_journal_entry_bts"))!;
    expect(call.body).toMatchObject({
      bank_transaction_name: charge.bank_transaction,
      second_account: "Bank Charges - STUD",
      entry_type: "Bank Entry",
      posting_date: "2026-12-02",
    });
  });

  test("an undone match clears the vouchers' clearance dates and the line is unmatched again", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const account = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Current",
        gl_account: "Bank - STUD",
      }),
    );
    await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, account.id, {
        file_name: "dec.csv",
        rows: ROWS,
        mapping: MAPPING,
      }),
    );
    // Two cheques deposited together: the 300.000 line.
    for (const [name, amount] of [
      ["ACC-PAY-A", 100],
      ["ACC-PAY-B", 200],
    ] as const) {
      site.docs("Payment Entry").set(name, {
        name,
        docstatus: 1,
        paid_to: "Bank - STUD",
        paid_amount: amount,
        clearance_date: null,
      });
    }
    const before = await asFinance(fixture, (tx) =>
      getReconciliation(tx, site.client, fixture.schoolId, account.id, { to_date: "2026-12-31" }),
    );
    expect(before.matched_lines).toEqual([]);
    const deposit = before.statement_lines.find((line) => line.deposit === "300.000")!;

    // Nothing is matched to it yet: nothing to undo.
    await expectCoded(
      asFinance(fixture, (tx) =>
        undoMatch(tx, site.client, fixture.schoolId, account.id, deposit.bank_transaction),
      ),
      409,
    );

    await asFinance(fixture, (tx) =>
      confirmMatches(tx, site.client, fixture.schoolId, account.id, [
        {
          bank_transaction: deposit.bank_transaction,
          vouchers: [
            { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-A" },
            { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-B" },
          ],
        },
      ]),
    );
    expect(site.docs("Payment Entry").get("ACC-PAY-A")!.clearance_date).toBe("2026-12-01");
    const matched = await asFinance(fixture, (tx) =>
      getReconciliation(tx, site.client, fixture.schoolId, account.id, { to_date: "2026-12-31" }),
    );
    expect(matched.statement_lines).toHaveLength(2);
    expect(matched.matched_lines).toEqual([
      {
        bank_transaction: deposit.bank_transaction,
        date: "2026-12-01",
        description: "CHQ DEP",
        reference: "1001",
        deposit: "300.000",
        withdrawal: "0.000",
        allocated: "300.000",
        unallocated: "0.000",
        vouchers: [
          { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-A", allocated: "100.000" },
          { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-B", allocated: "200.000" },
        ],
      },
    ]);

    // Another account's line is not this account's to undo.
    site.docs("Bank Transaction").set("ACC-BTN-OTHER", {
      name: "ACC-BTN-OTHER",
      bank_account: "Someone else - Bank",
      docstatus: 1,
      allocated_amount: 300,
      payment_entries: [{ payment_document: "Payment Entry", payment_entry: "ACC-PAY-X" }],
    });
    await expectCoded(
      asFinance(fixture, (tx) =>
        undoMatch(tx, site.client, fixture.schoolId, account.id, "ACC-BTN-OTHER"),
      ),
      404,
    );

    const undone = await asFinance(fixture, (tx) =>
      undoMatch(tx, site.client, fixture.schoolId, account.id, deposit.bank_transaction),
    );
    expect(undone).toEqual({
      bank_transaction: deposit.bank_transaction,
      status: "Unreconciled",
      allocated: "0.000",
      unallocated: "300.000",
      released: [
        { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-A", clearance_date: null },
        { payment_doctype: "Payment Entry", payment_name: "ACC-PAY-B", clearance_date: null },
      ],
    });
    // ERPNext released one voucher per call: it was called until none was left.
    expect(site.calls.filter((call) => call.method === "run_doc_method")).toHaveLength(2);
    expect(site.docs("Payment Entry").get("ACC-PAY-B")!.clearance_date).toBeNull();

    const after = await asFinance(fixture, (tx) =>
      getReconciliation(tx, site.client, fixture.schoolId, account.id, { to_date: "2026-12-31" }),
    );
    expect(after.statement_lines.map((line) => line.bank_transaction)).toContain(
      deposit.bank_transaction,
    );
    expect(after.matched_lines).toEqual([]);

    const [audit] = await asFinance(
      fixture,
      (tx) => tx<{ old_values: Record<string, unknown>; new_values: Record<string, unknown> }[]>`
        SELECT old_values, new_values FROM app.audit_logs
        WHERE target_table = 'bank_statement_lines' AND new_values->>'allocated' = '0.000'
      `,
    );
    expect(audit!.old_values).toMatchObject({
      bank_transaction: deposit.bank_transaction,
      vouchers: ["Payment Entry ACC-PAY-A", "Payment Entry ACC-PAY-B"],
    });
  });
});

describeDb("where fee payments by bank are deposited", () => {
  test("a new school is offered the ledger the bank modes of payment deposit into", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const options = await asFinance(fixture, (tx) =>
      listBankLedgerOptions(tx, site.client, fixture.schoolId),
    );
    expect(options.payment_mode_ledger).toBe("Bank - STUD");
    expect(options.ledgers.find((ledger) => ledger.name === "Bank - STUD")).toMatchObject({
      in_use: false,
    });
  });

  test("a bank mode of payment can be pointed at another of the school's accounts", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const fees = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Fees",
        gl_account: "Bank - STUD",
      }),
    );
    const current = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Housing Bank",
        account_name: "Current",
      }),
    );
    const dollars = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Housing Bank",
        account_name: "Dollars",
        currency: "USD",
      }),
    );

    const listed = await asFinance(fixture, (tx) =>
      listPaymentModeAccounts(tx, site.client, fixture.schoolId),
    );
    expect(listed.modes).toEqual([
      { mode_of_payment: "Cheque", default_account: "Bank - STUD", bank_account_id: fees.id },
      {
        mode_of_payment: "Wire Transfer",
        default_account: "Bank - STUD",
        bank_account_id: fees.id,
      },
      { mode_of_payment: "Credit Card", default_account: "Bank - STUD", bank_account_id: fees.id },
    ]);
    // Taken, the ledger is still named as the bank modes' one, but no longer free.
    const options = await asFinance(fixture, (tx) =>
      listBankLedgerOptions(tx, site.client, fixture.schoolId),
    );
    expect(options.payment_mode_ledger).toBe("Bank - STUD");
    expect(options.ledgers.find((ledger) => ledger.name === "Bank - STUD")?.in_use).toBe(true);

    const changed = await asFinance(fixture, (tx) =>
      setPaymentModeAccount(tx, site.client, fixture.schoolId, {
        mode_of_payment: "Wire Transfer",
        bank_account_id: current.id,
      }),
    );
    expect(changed.modes[1]).toEqual({
      mode_of_payment: "Wire Transfer",
      default_account: current.gl_account,
      bank_account_id: current.id,
    });
    // Only this company's row changed; the other company's is sent back as it was.
    expect(site.docs("Mode of Payment").get("Wire Transfer")!.accounts).toEqual([
      { name: "Wire Transfer-other", company: "Other Co", default_account: "Bank - OTHER" },
      { name: "Wire Transfer-stud", company: "Studafy", default_account: current.gl_account },
    ]);
    const [audit] = await asFinance(
      fixture,
      (tx) => tx<{ old_values: unknown; new_values: unknown }[]>`
        SELECT old_values, new_values FROM app.audit_logs
        WHERE target_table = 'bank_accounts' AND target_id = ${current.id}::uuid
          AND action = 'update'
      `,
    );
    expect(audit).toMatchObject({
      old_values: { mode_of_payment: "Wire Transfer", default_account: "Bank - STUD" },
      new_values: { mode_of_payment: "Wire Transfer", default_account: current.gl_account },
    });

    // Choosing the account it already deposits into writes nothing.
    const puts = site.calls.filter((call) => call.method === "PUT Mode of Payment").length;
    await asFinance(fixture, (tx) =>
      setPaymentModeAccount(tx, site.client, fixture.schoolId, {
        mode_of_payment: "Wire Transfer",
        bank_account_id: current.id,
      }),
    );
    expect(site.calls.filter((call) => call.method === "PUT Mode of Payment")).toHaveLength(puts);

    // Fee payments are in the company's currency; a dollar account cannot take them.
    await expectCoded(
      asFinance(fixture, (tx) =>
        setPaymentModeAccount(tx, site.client, fixture.schoolId, {
          mode_of_payment: "Cheque",
          bank_account_id: dollars.id,
        }),
      ),
      400,
    );
    // A mode the site does not have.
    await expectCoded(
      asFinance(fixture, (tx) =>
        setPaymentModeAccount(tx, site.client, fixture.schoolId, {
          mode_of_payment: "Bank Draft",
          bank_account_id: current.id,
        }),
      ),
      409,
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        setPaymentModeAccount(tx, site.client, fixture.schoolId, {
          mode_of_payment: "Cheque",
          bank_account_id: "00000000-0000-4000-8000-000000000000",
        }),
      ),
      404,
    );
  });
});

describeDb("editing, disabling and enabling a bank account", () => {
  test("details change in Studafy and on the ERPNext Bank Account; the ledger and docname stay", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const account = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Current",
        iban: "JO94 CBJO 0010 0000 0000 0131 0003 02",
      }),
    );

    const edited = await asFinance(fixture, (tx) =>
      updateBankAccount(tx, site.client, fixture.schoolId, account.id, {
        bank_name: "Housing Bank",
        account_name: "Main",
        iban: "",
        account_number: " 0012345 ",
      }),
    );
    expect(edited).toMatchObject({
      bank_name: "Housing Bank",
      account_name: "Main",
      iban: null,
      account_number: "0012345",
      gl_account: account.gl_account,
      erpnext_bank_account: account.erpnext_bank_account,
      disabled: false,
    });
    expect(site.docs("Bank").has("Housing Bank")).toBe(true);
    expect(site.docs("Bank Account").get(account.erpnext_bank_account)).toMatchObject({
      bank: "Housing Bank",
      account_name: "Main",
      iban: "",
      bank_account_no: "0012345",
    });

    const [audit] = await asFinance(
      fixture,
      (tx) => tx<{ old_values: Record<string, unknown>; new_values: Record<string, unknown> }[]>`
        SELECT old_values, new_values FROM app.audit_logs
        WHERE target_table = 'bank_accounts' AND target_id = ${account.id}::uuid
          AND action = 'update'
      `,
    );
    expect(audit!.old_values).toMatchObject({ bank_name: "Arab Bank", account_name: "Current" });
    expect(audit!.new_values).toMatchObject({ bank_name: "Housing Bank", iban: null });

    // Nothing changed: ERPNext is not written to.
    const puts = site.calls.length;
    await asFinance(fixture, (tx) =>
      updateBankAccount(tx, site.client, fixture.schoolId, account.id, { account_name: "Main" }),
    );
    expect(site.calls.length).toBe(puts);

    await expectCoded(
      asFinance(fixture, (tx) =>
        updateBankAccount(tx, site.client, fixture.schoolId, account.id, { iban: "JO00 BAD" }),
      ),
      400,
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        updateBankAccount(tx, site.client, fixture.schoolId, crypto.randomUUID(), {
          account_name: "X",
        }),
      ),
      404,
    );
  });

  test("a disabled account keeps its history but takes no import or mode of payment", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    // Takes "Bank - STUD", the ledger the bank modes of payment deposit into.
    const fees = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Fees",
        gl_account: "Bank - STUD",
      }),
    );
    const other = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Savings",
      }),
    );
    const upload = { file_name: "dec.csv", rows: ROWS, mapping: MAPPING };
    await asFinance(fixture, (tx) =>
      importStatement(tx, site.client, fixture.schoolId, userId, other.id, upload),
    );

    // Fee payments by bank still land on its ledger: it cannot be disabled.
    await expectCoded(
      asFinance(fixture, (tx) =>
        updateBankAccount(tx, site.client, fixture.schoolId, fees.id, { disabled: true }),
      ),
      409,
    );
    expect(site.docs("Bank Account").get(fees.erpnext_bank_account)?.disabled).toBeUndefined();

    const disabled = await asFinance(fixture, (tx) =>
      updateBankAccount(tx, site.client, fixture.schoolId, other.id, { disabled: true }),
    );
    expect(disabled.disabled).toBe(true);
    expect(disabled.last_import).not.toBeNull();
    expect(site.docs("Bank Account").get(other.erpnext_bank_account)?.disabled).toBe(1);
    const listed = await asFinance(fixture, (tx) => listBankAccounts(tx, fixture.schoolId));
    expect(listed.map((row) => [row.id, row.disabled])).toEqual([
      [fees.id, false],
      [other.id, true],
    ]);

    await expectCoded(
      asFinance(fixture, (tx) => previewStatement(tx, fixture.schoolId, other.id, upload)),
      409,
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        importStatement(tx, site.client, fixture.schoolId, userId, other.id, upload),
      ),
      409,
    );
    await expectCoded(
      asFinance(fixture, (tx) =>
        setPaymentModeAccount(tx, site.client, fixture.schoolId, {
          mode_of_payment: "Cheque",
          bank_account_id: other.id,
        }),
      ),
      409,
    );

    // Reconciliation still reads it.
    const view = await asFinance(fixture, (tx) =>
      getReconciliation(tx, site.client, fixture.schoolId, other.id, { to_date: "2026-12-31" }),
    );
    expect(view.statement_lines.length).toBe(3);

    const enabled = await asFinance(fixture, (tx) =>
      updateBankAccount(tx, site.client, fixture.schoolId, other.id, { disabled: false }),
    );
    expect(enabled.disabled).toBe(false);
    expect(site.docs("Bank Account").get(other.erpnext_bank_account)?.disabled).toBe(0);
  });
});

describeDb("petty cash", () => {
  test("top-up within the float, spending, and a short count posted to Cash Over and Short", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = fakeSite();
    const userId = fixture.users.ORG_ADMIN.id;
    const custodian = await createUser(database!.sql, fixture.schoolId, {
      displayName: "Huda Custodian",
    });
    await assignRole(database!.sql, fixture.schoolId, custodian.id, "FINANCE");
    const bank = await asFinance(fixture, (tx) =>
      createBankAccount(tx, site.client, fixture.schoolId, userId, {
        bank_name: "Arab Bank",
        account_name: "Current",
        gl_account: "Bank - STUD",
      }),
    );

    // A parent is not staff and cannot keep the box.
    await expectCoded(
      asFinance(fixture, (tx) =>
        createBox(tx, site.client, fixture.schoolId, userId, {
          name: "Front office",
          custodian_user_id: fixture.users.PARENT.id,
        }),
      ),
      400,
    );
    const box = await asFinance(fixture, (tx) =>
      createBox(tx, site.client, fixture.schoolId, userId, {
        name: "Front office",
        custodian_user_id: custodian.id,
        float_limit: 250,
      }),
    );
    expect(box.gl_account).toBe("Petty Cash - Front office - STUD");
    expect(site.docs("Account").get(box.gl_account)).toMatchObject({
      parent_account: "Cash In Hand - STUD",
      account_type: "Cash",
    });
    expect(box.custodian?.display_name).toBe("Huda Custodian");

    const topUp = await asFinance(fixture, (tx) =>
      topUpBox(tx, site.client, fixture.schoolId, box.id, {
        bank_account_id: bank.id,
        amount: 200,
        posting_date: "2026-12-01",
      }),
    );
    expect(site.docs("Journal Entry").get(topUp.journal_entry)).toMatchObject({
      docstatus: 1,
      accounts: [
        { account: box.gl_account, debit_in_account_currency: 200 },
        { account: "Bank - STUD", credit_in_account_currency: 200 },
      ],
    });
    expect(topUp.box.balance).toBe("200.000");

    // Over the float limit: 200 + 60 > 250.
    await expectCoded(
      asFinance(fixture, (tx) =>
        topUpBox(tx, site.client, fixture.schoolId, box.id, {
          bank_account_id: bank.id,
          amount: 60,
          posting_date: "2026-12-01",
        }),
      ),
      409,
    );

    // An expense paid from the box (the expenses flow posts this journal entry).
    site.gl.push({
      account: box.gl_account,
      posting_date: "2026-12-02",
      voucher_type: "Journal Entry",
      voucher_no: "ACC-JV-EXP",
      debit: 0,
      credit: 35.75,
      remarks: "Note: Stationery",
    });

    await expectCoded(
      asFinance(fixture, (tx) =>
        recordCount(tx, site.client, fixture.schoolId, custodian.id, box.id, {
          counted_amount: 160,
          count_date: "2026-12-03",
        }),
      ),
      400,
    );
    const count = await asFinance(fixture, (tx) =>
      recordCount(tx, site.client, fixture.schoolId, custodian.id, box.id, {
        counted_amount: 160,
        count_date: "2026-12-03",
        reason: "Coins missing",
      }),
    );
    expect(count).toMatchObject({
      counted: "160.000",
      book: "164.250",
      difference: "-4.250",
      reason: "Coins missing",
    });
    expect(site.docs("Journal Entry").get(count.journal_entry!)).toMatchObject({
      accounts: [
        { account: "Cash Over and Short - STUD", debit_in_account_currency: 4.25 },
        { account: box.gl_account, credit_in_account_currency: 4.25 },
      ],
    });

    // A count that agrees posts nothing.
    const agreed = await asFinance(fixture, (tx) =>
      recordCount(tx, site.client, fixture.schoolId, custodian.id, box.id, {
        counted_amount: 160,
        count_date: "2026-12-03",
      }),
    );
    expect(agreed).toMatchObject({ difference: "0.000", journal_entry: null });

    const statement = await asFinance(fixture, (tx) =>
      getBoxStatement(tx, site.client, fixture.schoolId, box.id, {
        from_date: "2026-12-01",
        to_date: "2026-12-31",
      }),
    );
    expect(statement).toMatchObject({
      opening_balance: "0.000",
      total_in: "200.000",
      total_out: "40.000",
      closing_balance: "160.000",
    });
    expect(statement.rows.map((row) => row.balance)).toEqual(["200.000", "164.250", "160.000"]);
    expect(statement.rows[1]!.description).toBe("Stationery");
  });
});
