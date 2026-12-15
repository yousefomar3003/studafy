// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../../coded-http-exception";

import {
  balanceSheetChecks,
  glRootBalances,
  runStatement,
  statementColumns,
  statementFilters,
  statementRows,
  trialBalanceChecks,
} from "./service";

import type { LedgerAccount, LedgerCompany } from "./ledger";
import type { TenantErpNext } from "../client/tenant-client";

const YEARS = [
  { name: "2026", year_start_date: "2026-01-01", year_end_date: "2026-12-31" },
  { name: "2025", year_start_date: "2025-01-01", year_end_date: "2025-12-31" },
];

const COMPANY: LedgerCompany = {
  name: "Studafy",
  currency: "JOD",
  minorUnit: 3,
  costCenter: "Main - STUD",
};

const TB_COLUMNS = [
  { fieldname: "account", label: "Account", fieldtype: "Link" },
  { fieldname: "currency", label: "Currency", fieldtype: "Link", hidden: 1 },
  { fieldname: "opening_debit", label: "Opening (Dr)", fieldtype: "Currency" },
  { fieldname: "opening_credit", label: "Opening (Cr)", fieldtype: "Currency" },
  { fieldname: "debit", label: "Debit", fieldtype: "Currency" },
  { fieldname: "credit", label: "Credit", fieldtype: "Currency" },
  { fieldname: "closing_debit", label: "Closing (Dr)", fieldtype: "Currency" },
  { fieldname: "closing_credit", label: "Closing (Cr)", fieldtype: "Currency" },
];

const tb = (
  account: string,
  parent: string | null,
  indent: number,
  group: 0 | 1,
  [od, oc, d, c, cd, cc]: number[],
) => ({
  account,
  account_name: account.replace(" - STUD", ""),
  parent_account: parent,
  indent,
  is_group_account: group,
  opening_debit: od,
  opening_credit: oc,
  debit: d,
  credit: c,
  closing_debit: cd,
  closing_credit: cc,
});

/** The shape ERPNext 15's Trial Balance returns for a small school (real run, 2026-12-15). */
const TB_ROWS = [
  tb("Application of Funds (Assets) - STUD", null, 0, 1, [0, 0, 20953.5, 6550, 14403.5, 0]),
  tb(
    "Current Assets - STUD",
    "Application of Funds (Assets) - STUD",
    1,
    1,
    [0, 0, 20953.5, 6550, 14403.5, 0],
  ),
  tb("Debtors - STUD", "Current Assets - STUD", 2, 0, [0, 0, 14403.5, 6550, 7853.5, 0]),
  tb("Cash - STUD", "Current Assets - STUD", 2, 0, [0, 0, 6550, 0, 6550, 0]),
  tb("Income - STUD", null, 0, 1, [0, 0, 0, 14403.5, 0, 14403.5]),
  tb("Sales - STUD", "Income - STUD", 1, 0, [0, 0, 0, 14403.5, 0, 14403.5]),
  {
    account: "'Total'",
    account_name: "'Total'",
    parent_account: null,
    indent: 0,
    opening_debit: 0,
    opening_credit: 0,
    debit: 20953.5,
    credit: 20953.5,
    closing_debit: 14403.5,
    closing_credit: 14403.5,
  },
];

const ACCOUNTS: LedgerAccount[] = [
  ["Application of Funds (Assets) - STUD", "Asset", null, true],
  ["Debtors - STUD", "Asset", "Receivable", false],
  ["Cash - STUD", "Asset", "Cash", false],
  ["Source of Funds (Liabilities) - STUD", "Liability", null, true],
  ["Creditors - STUD", "Liability", "Payable", false],
  ["Equity - STUD", "Equity", null, true],
  ["Capital Stock - STUD", "Equity", null, false],
  ["Income - STUD", "Income", null, true],
  ["Sales - STUD", "Income", null, false],
  ["Expenses - STUD", "Expense", null, true],
  ["Utility Expenses - STUD", "Expense", null, false],
].map(([name, root_type, account_type, is_group]) => ({
  name: name as string,
  account_name: (name as string).replace(" - STUD", ""),
  root_type: root_type as string,
  account_type: account_type as string | null,
  is_group: is_group as boolean,
  parent_account: null,
}));
const ACCOUNT_MAP = new Map(ACCOUNTS.map((account) => [account.name, account]));

describe("statement filters", () => {
  test("a trial balance runs within one fiscal year, with ERPNext's screen defaults", () => {
    const { filters, fiscalYear } = statementFilters(
      "trial_balance",
      "Studafy",
      { from_date: "2026-01-01", to_date: "2026-06-30" },
      YEARS,
    );
    expect(fiscalYear?.name).toBe("2026");
    expect(filters).toMatchObject({
      company: "Studafy",
      fiscal_year: "2026",
      from_date: "2026-01-01",
      to_date: "2026-06-30",
      show_net_values: 1,
      show_group_accounts: 1,
      with_period_closing_entry_for_opening: 1,
    });
    expect(() =>
      statementFilters(
        "trial_balance",
        "Studafy",
        { from_date: "2025-09-01", to_date: "2026-06-30" },
        YEARS,
      ),
    ).toThrow(CodedHttpException);
  });

  test("the other statements take a date range and periodicity; a balance sheet accumulates", () => {
    const pl = statementFilters(
      "income_statement",
      "Studafy",
      { from_date: "2025-09-01", to_date: "2026-08-31", periodicity: "monthly" },
      YEARS,
    );
    expect(pl.filters).toMatchObject({
      filter_based_on: "Date Range",
      period_start_date: "2025-09-01",
      period_end_date: "2026-08-31",
      from_fiscal_year: "2025",
      to_fiscal_year: "2026",
      periodicity: "Monthly",
      accumulated_values: 0,
    });
    const bs = statementFilters(
      "balance_sheet",
      "Studafy",
      { from_date: "2026-01-01", to_date: "2026-12-31", periodicity: "quarterly" },
      YEARS,
    );
    expect(bs.filters).toMatchObject({ periodicity: "Quarterly", accumulated_values: 1 });
  });

  test("dates outside every fiscal year are refused", () => {
    expect(() =>
      statementFilters(
        "cash_flow",
        "Studafy",
        { from_date: "2020-01-01", to_date: "2020-12-31" },
        YEARS,
      ),
    ).toThrow(CodedHttpException);
  });
});

describe("statement rows", () => {
  test("ERPNext's rows become a tree with amounts in minor units", () => {
    const columns = statementColumns("trial_balance", TB_COLUMNS);
    expect(columns.map((column) => column.key)).toEqual([
      "opening_debit",
      "opening_credit",
      "debit",
      "credit",
      "closing_debit",
      "closing_credit",
    ]);
    const rows = statementRows("trial_balance", TB_ROWS, columns, 3);
    const byLabel = new Map(rows.map((row) => [row.label, row]));
    expect(byLabel.get("Application of Funds (Assets)")).toMatchObject({
      parent_id: null,
      is_group: true,
      kind: "account",
    });
    expect(byLabel.get("Debtors")).toMatchObject({
      account: "Debtors - STUD",
      parent_id: byLabel.get("Current Assets")!.id,
      indent: 2,
      is_group: false,
      values: { debit: 14_403_500, credit: 6_550_000, closing_debit: 7_853_500 },
    });
    expect(byLabel.get("Total")).toMatchObject({ kind: "total", account: null });
  });

  test("cash flow headings group their lines", () => {
    const columns = [{ key: "total", label: "Total" }];
    const rows = statementRows(
      "cash_flow",
      [
        { section: "Cash Flow from Operations", section_name: "'Cash Flow from Operations'" },
        {
          section: "Net Change in Accounts Receivable",
          section_name: "Net Change in Accounts Receivable",
          parent_section: "Cash Flow from Operations",
          indent: 1,
          total: -7853.5,
        },
        { section: "'Net Change in Cash'", section_name: "'Net Change in Cash'", total: 6550 },
        {},
      ],
      columns,
      3,
    );
    expect(rows.map((row) => [row.label, row.kind, row.is_group])).toEqual([
      ["Cash Flow from Operations", "section", true],
      ["Net Change in Accounts Receivable", "account", false],
      ["Net Change in Cash", "total", false],
    ]);
    expect(rows[1]!.parent_id).toBe(rows[0]!.id);
    expect(rows[1]!.values.total).toBe(-7_853_500);
  });
});

describe("tie-outs", () => {
  test("a trial balance's leaf debits equal its credits", () => {
    const columns = statementColumns("trial_balance", TB_COLUMNS);
    const checks = trialBalanceChecks(statementRows("trial_balance", TB_ROWS, columns, 3));
    expect(checks.balanced).toBe(true);
    expect(checks.items).toContainEqual({ key: "debit", amount_minor: 20_953_500 });
    expect(checks.items).toContainEqual({ key: "credit", amount_minor: 20_953_500 });

    const broken = TB_ROWS.map((row) =>
      row.account === "Cash - STUD" ? { ...row, debit: 6549, closing_debit: 6549 } : row,
    );
    const unbalanced = trialBalanceChecks(statementRows("trial_balance", broken, columns, 3));
    expect(unbalanced.balanced).toBe(false);
    expect(unbalanced.difference_minor).toBe(2_000);
  });

  test("assets = liabilities + equity + the ledger's unclosed profit", () => {
    const columns = [{ key: "dec_2026", label: "Dec 2026" }];
    const rows = statementRows(
      "balance_sheet",
      [
        {
          account: "Application of Funds (Assets) - STUD",
          account_name: "Application of Funds (Assets)",
          parent_account: "",
          indent: 0,
          is_group: 1,
          dec_2026: 1500,
        },
        {
          account: "Source of Funds (Liabilities) - STUD",
          account_name: "Source of Funds (Liabilities)",
          parent_account: "",
          indent: 0,
          is_group: 1,
          dec_2026: 200,
        },
        {
          account: "Equity - STUD",
          account_name: "Equity",
          parent_account: "",
          indent: 0,
          is_group: 1,
          dec_2026: 1000,
        },
        { account: "'Provisional Profit / Loss (Credit)'", dec_2026: 300 },
      ],
      columns,
      3,
    );
    const gl = glRootBalances(
      [
        { account: "Cash - STUD", debit: 1500, credit: 0 },
        { account: "Creditors - STUD", debit: 0, credit: 200 },
        { account: "Capital Stock - STUD", debit: 0, credit: 1000 },
        { account: "Sales - STUD", debit: 0, credit: 500 },
        { account: "Utility Expenses - STUD", debit: 200, credit: 0 },
      ],
      ACCOUNT_MAP,
      3,
    );
    expect(gl.Income - gl.Expense).toBe(300_000);
    const checks = balanceSheetChecks(rows, columns, ACCOUNT_MAP, gl);
    expect(checks).toEqual({
      balanced: true,
      difference_minor: 0,
      items: [
        { key: "assets", amount_minor: 1_500_000 },
        { key: "liabilities", amount_minor: 200_000 },
        { key: "equity", amount_minor: 1_000_000 },
        { key: "unclosed_profit_loss", amount_minor: 300_000 },
      ],
    });
  });
});

describe("runStatement", () => {
  test("posts ERPNext's report run and checks the trial balance", async () => {
    const posts: unknown[][] = [];
    const erpnext = {
      post: (...args: unknown[]) => {
        posts.push(args);
        return Promise.resolve({
          data: { message: { columns: TB_COLUMNS, result: TB_ROWS, message: null } },
          status: 200,
          headers: new Headers(),
        });
      },
      get: () => Promise.reject(new Error("a trial balance reads no ledger totals")),
    } as unknown as TenantErpNext;

    const statement = await runStatement(
      erpnext,
      COMPANY,
      YEARS,
      "trial_balance",
      { from_date: "2026-01-01", to_date: "2026-12-31" },
      "ar",
      "ar-JO",
    );
    expect(posts[0]![0]).toBe("/api/method/frappe.desk.query_report.run");
    expect(posts[0]![1]).toMatchObject({
      report_name: "Trial Balance",
      ignore_prepared_report: 1,
      filters: { company: "Studafy", fiscal_year: "2026" },
    });
    expect(posts[0]![2]).toEqual({ locale: "ar", acceptLanguage: "ar-JO" });
    expect(statement).toMatchObject({
      statement: "trial_balance",
      fiscal_year: "2026",
      periodicity: null,
      currency: "JOD",
      currency_minor_unit: 3,
      checks: { balanced: true },
    });
  });

  test("checks a cash flow against the change in cash and bank accounts", async () => {
    const gets: string[] = [];
    const erpnext = {
      post: () =>
        Promise.resolve({
          data: {
            message: {
              columns: [{ fieldname: "total", label: "Total", fieldtype: "Currency" }],
              result: [{ section: "'Net Change in Cash'", total: 6550 }],
            },
          },
          status: 200,
          headers: new Headers(),
        }),
      get: (path: string) => {
        const params = new URL(`http://erp${path}`).searchParams;
        gets.push(`${params.get("doctype")} ${params.get("filters")}`);
        const doctype = params.get("doctype");
        const opening = params.get("filters")!.includes('"2025-12-31"');
        const message =
          doctype === "Account"
            ? ACCOUNTS.map((account) => ({ ...account, is_group: account.is_group ? 1 : 0 }))
            : [{ account: "Cash - STUD", debit: opening ? 100 : 6650, credit: 0 }];
        return Promise.resolve({ data: { message }, status: 200, headers: new Headers() });
      },
    } as unknown as TenantErpNext;

    const statement = await runStatement(
      erpnext,
      COMPANY,
      YEARS,
      "cash_flow",
      { from_date: "2026-01-01", to_date: "2026-12-31" },
      "en",
      undefined,
    );
    expect(statement.checks).toEqual({
      balanced: true,
      difference_minor: 0,
      items: [
        { key: "net_change_in_cash", amount_minor: 6_550_000 },
        { key: "ledger_change_in_cash", amount_minor: 6_550_000 },
      ],
    });
    // Only the cash and bank accounts' postings are summed.
    expect(gets.filter((path) => path.includes("GL Entry"))).toHaveLength(2);
    expect(gets.find((path) => path.includes("GL Entry"))).toContain(
      '["account","in",["Cash - STUD"]]',
    );
  });
});
