/**
 * Bank accounts, statement imports, reconciliation and petty cash against an in-memory ERPNext
 * double that speaks the slice of Frappe's REST API and bank reconciliation tool they use: ledgers
 * are created under the right groups, a statement line imported twice is created once (also when an
 * earlier attempt created it in ERPNext and then rolled back), only the school's own lines can be
 * reconciled, and petty cash top-ups and counts post the right Journal Entries.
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
} from "../../src/modules/finance/banking/reconciliation";
import {
  createBankAccount,
  importStatement,
  previewStatement,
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
          Object.assign(doc, {
            allocated_amount: doc.unallocated_amount,
            unallocated_amount: 0,
            status: "Reconciled",
          });
          return ok<T>({ message: doc });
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
    put() {
      throw new Error("fake ERPNext: no PUT expected");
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
