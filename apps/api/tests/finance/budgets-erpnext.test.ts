/**
 * Budgets (000291): saved in Studafy with their exact amounts and mirrored to a submitted ERPNext
 * Budget (cancelled and amended on every change, never set to stop a posting), compared with the
 * general ledger in the budget vs actual report and the expense form's check. ERPNext is an
 * in-memory double speaking the slice of Frappe's REST API used. Requires a live PostgreSQL
 * instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/budgets-erpnext.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../src/coded-http-exception";
import { ErpNextError } from "../../src/erpnext/client";
import {
  budgetSetup,
  budgetVsActual,
  checkExpenseAgainstBudget,
  chosenYear,
  deleteBudget,
  listBudgets,
  saveBudget,
} from "../../src/modules/finance/budgets/service";
import {
  createFullTenant,
  createTestDatabase,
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

const ACCOUNTS = [
  { name: "Expenses - STUD", root_type: "Expense", is_group: 1, parent_account: null },
  { name: "Utility Expenses - STUD", root_type: "Expense", is_group: 0 },
  { name: "Print and Stationery - STUD", root_type: "Expense", is_group: 0 },
  { name: "Sales - STUD", root_type: "Income", is_group: 0 },
  { name: "Cash - STUD", root_type: "Asset", is_group: 0, account_type: "Cash" },
].map((account) => ({
  parent_account: "Expenses - STUD",
  account_type: null,
  ...account,
  account_name: account.name.replace(" - STUD", ""),
}));

/** A school's site: its company, one fiscal year, a chart of accounts and some ledger postings. */
function site() {
  const docs = new Map<string, Map<string, Doc>>();
  const table = (doctype: string) => {
    if (!docs.has(doctype)) docs.set(doctype, new Map());
    return docs.get(doctype)!;
  };
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const gl: { account: string; posting_date: string; debit: number; credit: number }[] = [];
  let budgets = 0;
  const ok = <T>(data: unknown) =>
    Promise.resolve({ data: data as T, status: 200, headers: new Headers() });

  const client = {
    get<T>(path: string) {
      calls.push({ method: "GET", path });
      const url = new URL(`http://erp${path}`);
      if (url.pathname === "/api/resource/Company/Studafy") {
        return ok<T>({ data: { default_currency: "JOD", cost_center: "Main - STUD" } });
      }
      if (url.pathname.startsWith("/api/resource/Monthly%20Distribution/")) {
        const name = decodeURIComponent(url.pathname.split("/").pop()!);
        const doc = table("Monthly Distribution").get(name);
        return doc
          ? ok<T>({ data: doc })
          : Promise.reject(new ErpNextError("Not found", 404, null));
      }
      const doctype = url.searchParams.get("doctype");
      const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as unknown[][];
      if (doctype === "Fiscal Year") {
        return ok<T>({
          message: [{ name: "2026", year_start_date: "2026-01-01", year_end_date: "2026-12-31" }],
        });
      }
      if (doctype === "Account") return ok<T>({ message: ACCOUNTS });
      if (doctype === "Budget") {
        const account = filters.find((f) => f[0] === "Budget Account")?.[3];
        const rows = [...table("Budget").values()].filter(
          (doc) =>
            (doc.docstatus as number) < 2 &&
            (doc.accounts as { account: string }[])[0]!.account === account,
        );
        return ok<T>({ message: rows.map(({ name, docstatus }) => ({ name, docstatus })) });
      }
      if (doctype === "GL Entry") {
        const accounts = (filters.find((f) => f[0] === "account")?.[2] as string[]) ?? [];
        const [from, to] = filters.find((f) => f[0] === "posting_date")![2] as [string, string];
        const byDate = url.searchParams.get("group_by")?.includes("posting_date");
        const rows = gl.filter(
          (row) =>
            accounts.includes(row.account) && row.posting_date >= from && row.posting_date <= to,
        );
        return ok<T>({ message: byDate ? rows : [] });
      }
      return Promise.reject(new ErpNextError(`Unexpected GET ${path}`, 500, null));
    },
    post<T>(path: string, body: Record<string, unknown>) {
      calls.push({ method: "POST", path, body });
      if (path === "/api/resource/Budget") {
        budgets += 1;
        const name = body.amended_from
          ? `${String(body.amended_from)}-${budgets}`
          : `BUDGET-2026-${String(budgets).padStart(5, "0")}`;
        const doc = { ...body, name, docstatus: body.docstatus ?? 0 };
        table("Budget").set(name, doc);
        return ok<T>({ data: doc });
      }
      if (path === "/api/resource/Monthly%20Distribution") {
        const doc = { ...body, name: String(body.distribution_id) };
        table("Monthly Distribution").set(doc.name, doc);
        return ok<T>({ data: doc });
      }
      if (path === "/api/method/frappe.client.cancel") {
        table("Budget").get(String(body.name))!.docstatus = 2;
        return ok<T>({ message: null });
      }
      return Promise.reject(new ErpNextError(`Unexpected POST ${path}`, 500, null));
    },
    put<T>(path: string, body: Record<string, unknown>) {
      calls.push({ method: "PUT", path, body });
      const name = decodeURIComponent(new URL(`http://erp${path}`).pathname.split("/").pop()!);
      Object.assign(table("Monthly Distribution").get(name)!, body);
      return ok<T>({ data: table("Monthly Distribution").get(name) });
    },
  } as unknown as TenantErpNext;

  return { client, docs: table, calls, gl };
}

async function withErpNextSite(fixture: TenantFixture): Promise<void> {
  await database!.sql`
    INSERT INTO app.erpnext_site_configs (
      school_id, site_name, company_name, company_abbr, erpnext_company_id, status
    ) VALUES (
      ${fixture.schoolId}::uuid, ${`b-${fixture.schoolId.slice(0, 8)}.erp.test`}, 'Studafy',
      'STUD', 'Studafy', 'completed'
    )
  `;
}

async function asFinance<T>(fixture: TenantFixture, fn: (tx: TransactionSql) => Promise<T>) {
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

function context(fixture: TenantFixture, tx: TransactionSql, erpnext: TenantErpNext) {
  return { tx, erpnext, schoolId: fixture.schoolId, userId: fixture.users.ORG_ADMIN.id };
}

const MONTHLY = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 50, 150].map((v) => v * 1000);

describeDb("budgets mirrored to ERPNext", () => {
  test("a budget is saved exactly, mirrored as a submitted warn-only ERPNext Budget and audited", async () => {
    const fixture = await createFullTenant(database!.sql);
    await withErpNextSite(fixture);
    const erp = site();

    const saved = await asFinance(fixture, async (tx) => {
      const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
      return saveBudget(context(fixture, tx, erp.client), setup, {
        fiscal_year: "2026",
        account: "Print and Stationery - STUD",
        annual_amount_minor: 1_200_000,
        monthly_amounts_minor: MONTHLY,
      });
    });

    expect(saved).toMatchObject({
      fiscal_year: "2026",
      account: "Print and Stationery - STUD",
      root_type: "Expense",
      currency: "JOD",
      annual_amount_minor: 1_200_000,
      monthly_split: "custom",
      monthly_amounts_minor: MONTHLY,
      erpnext_budget_name: "BUDGET-2026-00001",
    });
    const budget = erp.docs("Budget").get("BUDGET-2026-00001")!;
    expect(budget).toMatchObject({
      budget_against: "Cost Center",
      company: "Studafy",
      cost_center: "Main - STUD",
      fiscal_year: "2026",
      docstatus: 1,
      applicable_on_booking_actual_expenses: 1,
      action_if_annual_budget_exceeded: "Warn",
      action_if_accumulated_monthly_budget_exceeded: "Warn",
      monthly_distribution: `Studafy budget ${saved.id}`,
      accounts: [{ account: "Print and Stationery - STUD", budget_amount: 1200 }],
    });
    const distribution = erp.docs("Monthly Distribution").get(`Studafy budget ${saved.id}`)!;
    expect((distribution.percentages as { month: string }[]).map((p) => p.month)[10]).toBe(
      "November",
    );

    const [audit] = await database!.sql<{ action: string }[]>`
      SELECT action::text FROM app.audit_logs
      WHERE school_id = ${fixture.schoolId}::uuid AND target_table = 'finance_budgets'
        AND target_id = ${saved.id}::uuid
    `;
    expect(audit?.action).toBe("insert");
  });

  test("a change cancels and amends ERPNext's Budget; one budget per account and year", async () => {
    const fixture = await createFullTenant(database!.sql);
    await withErpNextSite(fixture);
    const erp = site();
    const save = (input: Record<string, unknown>, id?: string) =>
      asFinance(fixture, async (tx) => {
        const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
        return saveBudget(
          context(fixture, tx, erp.client),
          setup,
          {
            fiscal_year: "2026",
            account: "Utility Expenses - STUD",
            annual_amount_minor: 600_000,
            monthly_amounts_minor: null,
            ...input,
          },
          id,
        );
      });

    const first = await save({});
    expect(first).toMatchObject({
      monthly_split: "equal",
      erpnext_budget_name: "BUDGET-2026-00001",
    });
    expect(first.monthly_amounts_minor).toEqual(Array.from({ length: 12 }, () => 50_000));

    const changed = await save({ annual_amount_minor: 720_000 }, first.id);
    expect(changed.annual_amount_minor).toBe(720_000);
    expect(changed.erpnext_budget_name).toBe("BUDGET-2026-00001-2");
    expect(erp.docs("Budget").get("BUDGET-2026-00001")!.docstatus).toBe(2);
    expect(erp.docs("Budget").get("BUDGET-2026-00001-2")).toMatchObject({
      docstatus: 1,
      amended_from: "BUDGET-2026-00001",
      monthly_distribution: null,
    });

    await expect(save({})).rejects.toMatchObject({ status: 409 });
    // A group account cannot carry a budget.
    await expect(save({ account: "Expenses - STUD" })).rejects.toBeInstanceOf(CodedHttpException);
    await expect(
      save({ annual_amount_minor: 1000, monthly_amounts_minor: MONTHLY }, first.id),
    ).rejects.toMatchObject({ status: 400 });

    await asFinance(fixture, async (tx) => {
      const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
      await deleteBudget(context(fixture, tx, erp.client), setup, first.id);
    });
    expect(erp.docs("Budget").get("BUDGET-2026-00001-2")!.docstatus).toBe(2);
    expect(await asFinance(fixture, (tx) => listBudgets(tx, fixture.schoolId, "2026"))).toEqual([]);
  });

  test("budget vs actual and the expense check read the general ledger", async () => {
    const fixture = await createFullTenant(database!.sql);
    await withErpNextSite(fixture);
    const erp = site();
    erp.gl.push(
      { account: "Print and Stationery - STUD", posting_date: "2026-11-10", debit: 70, credit: 0 },
      {
        account: "Print and Stationery - STUD",
        posting_date: "2026-12-15",
        debit: 125.5,
        credit: 0,
      },
      { account: "Print and Stationery - STUD", posting_date: "2026-12-16", debit: 0, credit: 5.5 },
      { account: "Sales - STUD", posting_date: "2026-12-01", debit: 0, credit: 900 },
    );

    const report = await asFinance(fixture, async (tx) => {
      const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
      const ctx = context(fixture, tx, erp.client);
      await saveBudget(ctx, setup, {
        fiscal_year: "2026",
        account: "Print and Stationery - STUD",
        annual_amount_minor: 1_200_000,
        monthly_amounts_minor: MONTHLY,
      });
      await saveBudget(ctx, setup, {
        fiscal_year: "2026",
        account: "Sales - STUD",
        annual_amount_minor: 12_000_000,
        monthly_amounts_minor: null,
      });
      return budgetVsActual(ctx, setup, chosenYear(setup, "2026"), 11);
    });

    const stationery = report.rows.find((row) => row.account === "Print and Stationery - STUD")!;
    expect(stationery.account_name).toBe("Print and Stationery");
    expect(stationery.month).toEqual({
      budget_minor: 150_000,
      actual_minor: 120_000,
      variance_minor: 30_000,
      percent_used: 80,
      over_budget: false,
    });
    // November: 70 spent of 50 budgeted.
    expect(stationery.year_to_date).toMatchObject({
      budget_minor: 1_200_000,
      actual_minor: 190_000,
    });
    const sales = report.rows.find((row) => row.account === "Sales - STUD")!;
    expect(sales.month).toMatchObject({ budget_minor: 1_000_000, actual_minor: 900_000 });
    expect(report.totals.map((total) => total.root_type)).toEqual(["Expense", "Income"]);

    const november = await asFinance(fixture, async (tx) => {
      const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
      return budgetVsActual(context(fixture, tx, erp.client), setup, chosenYear(setup, "2026"), 10);
    });
    expect(november.rows.find((row) => row.root_type === "Expense")!.month).toMatchObject({
      budget_minor: 50_000,
      actual_minor: 70_000,
      over_budget: true,
    });

    const check = (amount: number, date: string) =>
      asFinance(fixture, async (tx) => {
        const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
        return checkExpenseAgainstBudget(context(fixture, tx, erp.client), setup, {
          account: "Print and Stationery - STUD",
          amount,
          date,
          currency: "JOD",
        });
      });
    expect(await check(100, "2026-12-20")).toMatchObject({
      budgeted: true,
      annual_budget_minor: 1_200_000,
      actual_minor: 190_000,
      remaining: "1010.000",
      would_exceed: false,
      would_exceed_to_month: false,
    });
    expect(await check(1_010.001, "2026-12-20")).toMatchObject({ would_exceed: true });
    // By the end of February 200 was budgeted and nothing posted yet.
    expect(await check(20, "2026-02-10")).toMatchObject({
      budget_to_month_minor: 200_000,
      would_exceed: false,
      would_exceed_to_month: false,
    });
    expect(
      await asFinance(fixture, async (tx) => {
        const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
        return checkExpenseAgainstBudget(context(fixture, tx, erp.client), setup, {
          account: "Utility Expenses - STUD",
          amount: 5,
        });
      }),
    ).toMatchObject({ budgeted: false, would_exceed: false });
  });

  test("another school never sees a budget", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    await withErpNextSite(fixture);
    const erp = site();
    await asFinance(fixture, async (tx) => {
      const setup = await budgetSetup(tx, erp.client, fixture.schoolId);
      await saveBudget(context(fixture, tx, erp.client), setup, {
        fiscal_year: "2026",
        account: "Utility Expenses - STUD",
        annual_amount_minor: 1,
        monthly_amounts_minor: null,
      });
    });
    const [seen] = await asFinance(
      other,
      (tx) => tx<{ count: number }[]>`SELECT count(*)::int AS count FROM app.finance_budgets`,
    );
    expect(seen!.count).toBe(0);
  });
});
