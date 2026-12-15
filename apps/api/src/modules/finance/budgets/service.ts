/**
 * Budgets per ERPNext account and fiscal year, and how the year's spending compares with them.
 *
 * Where a budget lives (000291): Studafy's `app.finance_budgets` holds the exact amounts (minor
 * units, a custom split month by month) and is what the budget page, the budget vs actual report and
 * the expense form's warning read. Each row is mirrored to a submitted ERPNext Budget against the
 * company's default cost center, its custom split as a Monthly Distribution, so the books carry
 * the same budget and ERPNext's own Budget Variance Report agrees. ERPNext keeps a split only as
 * percentages and a submitted Budget only changes by cancel-and-amend, so it is the mirror, not the
 * place the page edits. ERPNext is told to warn, never to stop, when a posting goes over: the
 * officer's warning is Studafy's, on the expense form.
 *
 * Actual spending is always ERPNext's general ledger, summed per account and day over the fiscal
 * year (every cost center: a school's books have one). Expenses debit-positive, income
 * credit-positive.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, fromMinorUnits, toMinorUnits } from "../currency";
import { translateErpNextError } from "../erpnext-errors";
import {
  fiscalYearOf,
  fiscalYears,
  glTotals,
  ledgerAccounts,
  ledgerCompany,
} from "../statements/ledger";

import type { TenantErpNext } from "../client/tenant-client";
import type { FiscalYear, LedgerAccount, LedgerCompany } from "../statements/ledger";
import type { TransactionSql } from "postgres";

export type BudgetRootType = "Expense" | "Income";

export interface BudgetRow {
  id: string;
  fiscal_year: string;
  account: string;
  root_type: BudgetRootType;
  currency: string;
  annual_amount_minor: number;
  monthly_split: "equal" | "custom";
  /** Twelve amounts from the fiscal year's first month, for either split. */
  monthly_amounts_minor: number[];
  erpnext_budget_name: string | null;
  updated_by: string;
  updated_at: string;
}

export interface BudgetInput {
  fiscal_year: string;
  account: string;
  annual_amount_minor: number;
  /** Twelve amounts adding up to the year's; null: spread evenly. */
  monthly_amounts_minor: number[] | null;
}

export interface BudgetContext {
  tx: TransactionSql;
  erpnext: TenantErpNext;
  schoolId: string;
  userId: string;
  acceptLanguage?: string;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function badRequest(message: string): CodedHttpException {
  return new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, message);
}

// ---------------------------------------------------------------------------
// Months
// ---------------------------------------------------------------------------

/** The first day of each of the fiscal year's twelve months. */
export function fiscalMonths(year: FiscalYear): string[] {
  const [y, m] = year.year_start_date.split("-").map(Number) as [number, number];
  return Array.from({ length: 12 }, (_, index) => {
    const month = m - 1 + index;
    const yy = y + Math.floor(month / 12);
    const mm = (month % 12) + 1;
    return `${yy}-${String(mm).padStart(2, "0")}-01`;
  });
}

/** Which of the fiscal year's months (0–11) a date is in, or -1 outside the year. */
export function fiscalMonthIndex(year: FiscalYear, date: string): number {
  if (date < year.year_start_date || date > year.year_end_date) return -1;
  const [y0, m0] = year.year_start_date.split("-").map(Number) as [number, number];
  const [y, m] = date.split("-").map(Number) as [number, number];
  const index = (y - y0) * 12 + (m - m0);
  return index >= 0 && index < 12 ? index : -1;
}

/** The year's amount over twelve months; the first months take the remainder's extra units. */
export function equalSplit(annualMinor: number): number[] {
  const base = Math.floor(annualMinor / 12);
  const remainder = annualMinor - base * 12;
  return Array.from({ length: 12 }, (_, index) => base + (index < remainder ? 1 : 0));
}

/**
 * A custom split as ERPNext Monthly Distribution percentages, keyed by month name. Nine decimals
 * (ERPNext stores the field as decimal(21,9)) make the amounts ERPNext derives from them round back
 * to the same minor units; the largest month absorbs the rounding so they add up to exactly 100.
 */
export function distributionPercentages(
  year: FiscalYear,
  monthly: readonly number[],
  annualMinor: number,
): { month: string; percentage_allocation: number }[] {
  const round9 = (value: number) => Math.round(value * 1e9) / 1e9;
  const percentages = monthly.map((amount) => round9((amount * 100) / annualMinor));
  const drift = round9(100 - percentages.reduce((sum, value) => sum + value, 0));
  if (drift !== 0) {
    const largest = monthly.indexOf(Math.max(...monthly));
    percentages[largest] = round9(percentages[largest]! + drift);
  }
  return fiscalMonths(year).map((start, index) => ({
    month: MONTH_NAMES[Number(start.slice(5, 7)) - 1]!,
    percentage_allocation: percentages[index]!,
  }));
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface DbBudget {
  id: string;
  fiscal_year: string;
  account: string;
  root_type: BudgetRootType;
  currency_code: string;
  annual_amount_minor: string;
  monthly_split: "equal" | "custom";
  monthly_amounts_minor: string[] | null;
  erpnext_budget_name: string | null;
  erpnext_distribution_name: string | null;
  updated_by: string;
  updated_at: Date;
}

function toBudget(row: DbBudget): BudgetRow {
  const annual = Number(row.annual_amount_minor);
  return {
    id: row.id,
    fiscal_year: row.fiscal_year,
    account: row.account,
    root_type: row.root_type,
    currency: row.currency_code,
    annual_amount_minor: annual,
    monthly_split: row.monthly_split,
    monthly_amounts_minor: row.monthly_amounts_minor
      ? row.monthly_amounts_minor.map(Number)
      : equalSplit(annual),
    erpnext_budget_name: row.erpnext_budget_name,
    updated_by: row.updated_by,
    updated_at: row.updated_at.toISOString(),
  };
}

const BUDGET_COLUMNS = `
  id, fiscal_year, account, root_type, currency_code, annual_amount_minor::text,
  monthly_split, monthly_amounts_minor::text[], erpnext_budget_name, erpnext_distribution_name,
  updated_by, updated_at
`;

async function budgetRows(
  tx: TransactionSql,
  schoolId: string,
  fiscalYear: string,
): Promise<DbBudget[]> {
  return tx.unsafe<DbBudget[]>(
    `SELECT ${BUDGET_COLUMNS} FROM app.finance_budgets
     WHERE school_id = $1::uuid AND fiscal_year = $2
     ORDER BY root_type DESC, account`,
    [schoolId, fiscalYear],
  );
}

async function budgetById(tx: TransactionSql, schoolId: string, id: string): Promise<DbBudget> {
  const [row] = await tx.unsafe<DbBudget[]>(
    `SELECT ${BUDGET_COLUMNS} FROM app.finance_budgets WHERE school_id = $1::uuid AND id = $2::uuid
     FOR UPDATE`,
    [schoolId, id],
  );
  if (!row) throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Budget not found");
  return row;
}

export async function getBudget(
  tx: TransactionSql,
  schoolId: string,
  id: string,
): Promise<BudgetRow> {
  return toBudget(await budgetById(tx, schoolId, id));
}

export async function listBudgets(
  tx: TransactionSql,
  schoolId: string,
  fiscalYear: string,
): Promise<BudgetRow[]> {
  return (await budgetRows(tx, schoolId, fiscalYear)).map(toBudget);
}

/** A leaf Income or Expense account of the company: what a budget can be set on. */
function budgetable(account: LedgerAccount): boolean {
  return !account.is_group && (account.root_type === "Expense" || account.root_type === "Income");
}

export interface BudgetSetup {
  company: LedgerCompany;
  years: FiscalYear[];
  today: string;
}

export async function budgetSetup(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
): Promise<BudgetSetup> {
  const company = await ledgerCompany(tx, erpnext, schoolId);
  const years = await fiscalYears(erpnext);
  const today = await schoolToday(tx);
  return { company, years, today };
}

function requireYear(years: readonly FiscalYear[], name: string): FiscalYear {
  const year = years.find((candidate) => candidate.name === name);
  if (!year) throw badRequest(`ERPNext has no fiscal year "${name}"`);
  return year;
}

/** The fiscal year asked for, else the one today is in, else the latest. */
export function chosenYear(setup: BudgetSetup, name: string | undefined): FiscalYear {
  if (name) return requireYear(setup.years, name);
  const year = fiscalYearOf(setup.years, setup.today) ?? setup.years[0];
  if (!year) throw badRequest("ERPNext has no fiscal year for this school yet");
  return year;
}

export async function budgetAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<LedgerAccount[]> {
  return (await ledgerAccounts(erpnext, company, acceptLanguage)).filter(budgetable);
}

// ---------------------------------------------------------------------------
// ERPNext mirror
// ---------------------------------------------------------------------------

const BUDGET = "/api/resource/Budget";
const DISTRIBUTION = "/api/resource/Monthly%20Distribution";

async function erp<T>(call: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await call()).data;
  } catch (error) {
    return translateErpNextError(error);
  }
}

/** Every Budget ERPNext has (draft or submitted) for the account and year on the cost center. */
async function existingBudgets(
  erpnext: TenantErpNext,
  company: LedgerCompany,
  fiscalYear: string,
  account: string,
): Promise<{ name: string; docstatus: number }[]> {
  const query = new URLSearchParams({
    doctype: "Budget",
    fields: JSON.stringify(["name", "docstatus"]),
    filters: JSON.stringify([
      ["company", "=", company.name],
      ["fiscal_year", "=", fiscalYear],
      ["budget_against", "=", "Cost Center"],
      ["cost_center", "=", company.costCenter],
      ["docstatus", "<", 2],
      ["Budget Account", "account", "=", account],
    ]),
    limit_page_length: "0",
  });
  const data = await erp(() =>
    erpnext.get<{ message?: { name: string; docstatus: number }[] }>(
      `/api/method/frappe.client.get_list?${query.toString()}`,
    ),
  );
  return data.message ?? [];
}

/**
 * Takes the account's budget for the year out of ERPNext: a submitted one is cancelled (it stays
 * on record, and the replacement amends it), a draft deleted. Returns the last cancelled name.
 */
async function withdrawBudgets(
  erpnext: TenantErpNext,
  company: LedgerCompany,
  fiscalYear: string,
  account: string,
): Promise<string | null> {
  let cancelled: string | null = null;
  for (const budget of await existingBudgets(erpnext, company, fiscalYear, account)) {
    if (budget.docstatus === 1) {
      await erp(() =>
        erpnext.post(
          "/api/method/frappe.client.cancel",
          { doctype: "Budget", name: budget.name },
          { retry: false },
        ),
      );
      cancelled = budget.name;
    } else {
      await erp(() =>
        erpnext.post(
          "/api/method/frappe.client.delete",
          { doctype: "Budget", name: budget.name },
          { retry: false },
        ),
      );
    }
  }
  return cancelled;
}

async function upsertDistribution(
  erpnext: TenantErpNext,
  name: string,
  year: FiscalYear,
  percentages: { month: string; percentage_allocation: number }[],
): Promise<void> {
  const path = `${DISTRIBUTION}/${encodeURIComponent(name)}`;
  const body = { fiscal_year: year.name, percentages };
  let exists = true;
  try {
    await erpnext.get(path);
  } catch (error) {
    if ((error as { status?: number }).status !== 404) return translateErpNextError(error);
    exists = false;
  }
  await erp(() =>
    exists
      ? erpnext.put(path, body)
      : erpnext.post(DISTRIBUTION, { distribution_id: name, ...body }),
  );
}

/** Replaces the account's ERPNext Budget for the year with one carrying these amounts. */
async function mirrorToErpNext(
  erpnext: TenantErpNext,
  company: LedgerCompany,
  year: FiscalYear,
  budget: { id: string; account: string; annual: number; monthly: number[] | null },
): Promise<{ budgetName: string; distributionName: string | null }> {
  if (!company.costCenter) {
    throw badRequest(
      `ERPNext company ${company.name} has no default cost center to hold the budget; ` +
        "re-run the school's ERPNext setup",
    );
  }
  let distributionName: string | null = null;
  if (budget.monthly && budget.annual > 0) {
    distributionName = `Studafy budget ${budget.id}`;
    await upsertDistribution(
      erpnext,
      distributionName,
      year,
      distributionPercentages(year, budget.monthly, budget.annual),
    );
  }
  const amendedFrom = await withdrawBudgets(erpnext, company, year.name, budget.account);
  const created = await erp(() =>
    erpnext.post<{ data?: { name?: string } }>(
      BUDGET,
      {
        budget_against: "Cost Center",
        company: company.name,
        cost_center: company.costCenter,
        fiscal_year: year.name,
        monthly_distribution: distributionName,
        ...(amendedFrom ? { amended_from: amendedFrom } : {}),
        // Warn, never stop: going over a budget must not refuse a posting.
        applicable_on_booking_actual_expenses: 1,
        action_if_annual_budget_exceeded: "Warn",
        action_if_accumulated_monthly_budget_exceeded: "Warn",
        accounts: [
          {
            account: budget.account,
            budget_amount: fromMinorUnits(BigInt(budget.annual), company.minorUnit),
          },
        ],
        docstatus: 1,
      },
      { retry: false },
    ),
  );
  const name = created.data?.name;
  if (!name) {
    throw new CodedHttpException(
      503,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext did not return the budget it saved",
    );
  }
  return { budgetName: name, distributionName };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function validateAmounts(input: BudgetInput): number[] | null {
  if (!Number.isSafeInteger(input.annual_amount_minor) || input.annual_amount_minor < 0) {
    throw badRequest("The year's budget must be zero or more");
  }
  const monthly = input.monthly_amounts_minor;
  if (!monthly) return null;
  if (monthly.length !== 12 || monthly.some((v) => !Number.isSafeInteger(v) || v < 0)) {
    throw badRequest("A custom split has twelve amounts of zero or more");
  }
  const total = monthly.reduce((sum, value) => sum + value, 0);
  if (total !== input.annual_amount_minor) {
    throw badRequest("The months of a custom split must add up to the year's budget");
  }
  // Twelve equal shares are the equal split: nothing to distribute.
  const equal = equalSplit(total);
  return monthly.every((value, index) => value === equal[index]) ? null : monthly;
}

export async function saveBudget(
  ctx: BudgetContext,
  setup: BudgetSetup,
  input: BudgetInput,
  budgetId?: string,
): Promise<BudgetRow> {
  const { tx, erpnext, schoolId, userId } = ctx;
  const year = requireYear(setup.years, input.fiscal_year);
  const monthly = validateAmounts(input);
  const accounts = await ledgerAccounts(erpnext, setup.company.name, ctx.acceptLanguage);
  const account = accounts.find((candidate) => candidate.name === input.account);
  if (!account || !budgetable(account)) {
    throw badRequest(
      `"${input.account}" is not an income or expense account of ${setup.company.name} that ` +
        "can carry a budget (a group account cannot)",
    );
  }

  const before = budgetId ? await budgetById(tx, schoolId, budgetId) : null;
  if (before && (before.fiscal_year !== input.fiscal_year || before.account !== input.account)) {
    throw badRequest("A budget's year and account cannot change; delete it and add a new one");
  }

  let id: string;
  if (before) {
    id = before.id;
  } else {
    const [created] = await tx<{ id: string }[]>`
      INSERT INTO app.finance_budgets (
        school_id, fiscal_year, account, root_type, currency_code, annual_amount_minor,
        monthly_split, monthly_amounts_minor, created_by, updated_by
      ) VALUES (
        ${schoolId}::uuid, ${input.fiscal_year}, ${input.account}, ${account.root_type},
        ${setup.company.currency}, ${String(input.annual_amount_minor)}::bigint,
        ${monthly ? "custom" : "equal"},
        ${monthly ? monthly.map(String) : null}::text[]::bigint[],
        ${userId}::uuid, ${userId}::uuid
      )
      ON CONFLICT ON CONSTRAINT uq_finance_budgets_account DO NOTHING
      RETURNING id
    `;
    if (!created) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
        `${input.account} already has a budget for ${input.fiscal_year}; edit that one`,
      );
    }
    id = created.id;
  }

  const mirrored = await mirrorToErpNext(erpnext, setup.company, year, {
    id,
    account: input.account,
    annual: input.annual_amount_minor,
    monthly,
  });

  const [saved] = await tx.unsafe<DbBudget[]>(
    `UPDATE app.finance_budgets SET
       root_type = $3, currency_code = $4, annual_amount_minor = $5::bigint,
       monthly_split = $6, monthly_amounts_minor = $7::text[]::bigint[],
       erpnext_budget_name = $8, erpnext_distribution_name = coalesce($9, erpnext_distribution_name),
       updated_by = $10::uuid, updated_at = greatest(now(), created_at)
     WHERE school_id = $1::uuid AND id = $2::uuid
     RETURNING ${BUDGET_COLUMNS}`,
    [
      schoolId,
      id,
      account.root_type,
      setup.company.currency,
      String(input.annual_amount_minor),
      monthly ? "custom" : "equal",
      monthly ? monthly.map(String) : null,
      mirrored.budgetName,
      mirrored.distributionName,
      userId,
    ],
  );

  await emitAuditLog(tx, {
    action: before ? "update" : "insert",
    targetTable: "finance_budgets",
    targetId: id,
    oldValues: before
      ? {
          annual_amount_minor: Number(before.annual_amount_minor),
          monthly_split: before.monthly_split,
          erpnext_budget_name: before.erpnext_budget_name,
        }
      : undefined,
    newValues: {
      fiscal_year: input.fiscal_year,
      account: input.account,
      annual_amount_minor: input.annual_amount_minor,
      monthly_split: monthly ? "custom" : "equal",
      erpnext_budget_name: mirrored.budgetName,
    },
  });
  return toBudget(saved!);
}

export async function deleteBudget(
  ctx: BudgetContext,
  setup: BudgetSetup,
  budgetId: string,
): Promise<void> {
  const { tx, erpnext, schoolId } = ctx;
  const before = await budgetById(tx, schoolId, budgetId);
  if (setup.company.costCenter) {
    await withdrawBudgets(erpnext, setup.company, before.fiscal_year, before.account);
  }
  await tx`
    DELETE FROM app.finance_budgets WHERE school_id = ${schoolId}::uuid AND id = ${budgetId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "delete",
    targetTable: "finance_budgets",
    targetId: budgetId,
    oldValues: {
      fiscal_year: before.fiscal_year,
      account: before.account,
      annual_amount_minor: Number(before.annual_amount_minor),
      erpnext_budget_name: before.erpnext_budget_name,
    },
  });
}

// ---------------------------------------------------------------------------
// Budget vs actual
// ---------------------------------------------------------------------------

export interface VarianceFigures {
  budget_minor: number;
  actual_minor: number;
  /** Budget less actual: negative when an expense went over (or income fell short). */
  variance_minor: number;
  /** Actual as a percentage of budget, one decimal; null when the budget is zero. */
  percent_used: number | null;
  /** An expense account that spent more than its budget. */
  over_budget: boolean;
}

export interface VarianceRow {
  budget_id: string;
  account: string;
  account_name: string;
  root_type: BudgetRootType;
  month: VarianceFigures;
  year_to_date: VarianceFigures;
  annual: VarianceFigures;
}

export interface VarianceTotals {
  root_type: BudgetRootType;
  month: VarianceFigures;
  year_to_date: VarianceFigures;
  annual: VarianceFigures;
}

export interface VarianceReport {
  fiscal_year: string;
  year_start_date: string;
  year_end_date: string;
  months: string[];
  /** The month the "month" and "year to date" figures run to (0 = the fiscal year's first). */
  through_month: number;
  currency: string;
  currency_minor_unit: number;
  rows: VarianceRow[];
  totals: VarianceTotals[];
}

export function figures(rootType: BudgetRootType, budget: number, actual: number): VarianceFigures {
  return {
    budget_minor: budget,
    actual_minor: actual,
    variance_minor: rootType === "Expense" ? budget - actual : actual - budget,
    percent_used: budget > 0 ? Math.round((actual * 1000) / budget) / 10 : null,
    over_budget: rootType === "Expense" && actual > budget,
  };
}

/** Each account's actual per fiscal month, natural sign (expenses debit, income credit). */
async function monthlyActuals(
  erpnext: TenantErpNext,
  company: LedgerCompany,
  year: FiscalYear,
  budgets: readonly { account: string; root_type: BudgetRootType }[],
): Promise<Map<string, number[]>> {
  const totals = await glTotals(erpnext, company.name, {
    fromDate: year.year_start_date,
    toDate: year.year_end_date,
    accounts: [...new Set(budgets.map((budget) => budget.account))],
    byDate: true,
  });
  const rootOf = new Map(budgets.map((budget) => [budget.account, budget.root_type]));
  const actuals = new Map<string, number[]>();
  for (const total of totals) {
    const index = fiscalMonthIndex(year, total.posting_date ?? "");
    if (index < 0) continue;
    const net =
      Number(toMinorUnits(total.debit, company.minorUnit)) -
      Number(toMinorUnits(total.credit, company.minorUnit));
    const months = actuals.get(total.account) ?? Array.from({ length: 12 }, () => 0);
    months[index]! += rootOf.get(total.account) === "Income" ? -net : net;
    actuals.set(total.account, months);
  }
  return actuals;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export async function budgetVsActual(
  ctx: Pick<BudgetContext, "tx" | "erpnext" | "schoolId" | "acceptLanguage">,
  setup: BudgetSetup,
  year: FiscalYear,
  throughMonth: number | undefined,
): Promise<VarianceReport> {
  const budgets = await listBudgets(ctx.tx, ctx.schoolId, year.name);
  const months = fiscalMonths(year);
  const todayIndex = fiscalMonthIndex(year, setup.today);
  const through =
    throughMonth ?? (todayIndex >= 0 ? todayIndex : setup.today > year.year_end_date ? 11 : 0);
  const [actuals, accounts] = await Promise.all([
    monthlyActuals(ctx.erpnext, setup.company, year, budgets),
    budgets.length > 0
      ? ledgerAccounts(ctx.erpnext, setup.company.name, ctx.acceptLanguage)
      : Promise.resolve([]),
  ]);
  const names = new Map(accounts.map((account) => [account.name, account.account_name]));
  const zeros = Array.from({ length: 12 }, () => 0);

  const rows: VarianceRow[] = budgets.map((budget) => {
    const actual = actuals.get(budget.account) ?? zeros;
    const plan = budget.monthly_amounts_minor;
    return {
      budget_id: budget.id,
      account: budget.account,
      account_name: names.get(budget.account) ?? budget.account,
      root_type: budget.root_type,
      month: figures(budget.root_type, plan[through]!, actual[through]!),
      year_to_date: figures(
        budget.root_type,
        sum(plan.slice(0, through + 1)),
        sum(actual.slice(0, through + 1)),
      ),
      annual: figures(budget.root_type, budget.annual_amount_minor, sum(actual)),
    };
  });

  const totals: VarianceTotals[] = (["Expense", "Income"] as const)
    .map((rootType) => {
      const group = rows.filter((row) => row.root_type === rootType);
      if (group.length === 0) return null;
      const total = (pick: (row: VarianceRow) => VarianceFigures) =>
        figures(
          rootType,
          sum(group.map((row) => pick(row).budget_minor)),
          sum(group.map((row) => pick(row).actual_minor)),
        );
      return {
        root_type: rootType,
        month: total((row) => row.month),
        year_to_date: total((row) => row.year_to_date),
        annual: total((row) => row.annual),
      };
    })
    .filter((total): total is VarianceTotals => total !== null);

  return {
    fiscal_year: year.name,
    year_start_date: year.year_start_date,
    year_end_date: year.year_end_date,
    months,
    through_month: through,
    currency: setup.company.currency,
    currency_minor_unit: setup.company.minorUnit,
    rows,
    totals,
  };
}

// ---------------------------------------------------------------------------
// The expense form's warning
// ---------------------------------------------------------------------------

export interface BudgetCheck {
  budgeted: boolean;
  fiscal_year: string | null;
  account: string;
  currency: string;
  currency_minor_unit: number;
  amount_minor: number;
  annual_budget_minor: number;
  /** Posted to the account so far this fiscal year. */
  actual_minor: number;
  /** What is left of the year's budget before this expense. */
  remaining_minor: number;
  /** Over the year's budget once this expense is posted. */
  would_exceed: boolean;
  /** The budget up to the end of the expense's month, and what was posted up to then. */
  budget_to_month_minor: number;
  actual_to_month_minor: number;
  /** Over the budget accumulated to the expense's month once it is posted. */
  would_exceed_to_month: boolean;
  remaining: string;
}

export async function checkExpenseAgainstBudget(
  ctx: Pick<BudgetContext, "tx" | "erpnext" | "schoolId">,
  setup: BudgetSetup,
  query: { account: string; amount: number; date?: string; currency?: string },
): Promise<BudgetCheck> {
  const date = query.date ?? setup.today;
  const year = fiscalYearOf(setup.years, date);
  const amountMinor = Number(toMinorUnits(query.amount, setup.company.minorUnit));
  const none: BudgetCheck = {
    budgeted: false,
    fiscal_year: year?.name ?? null,
    account: query.account,
    currency: setup.company.currency,
    currency_minor_unit: setup.company.minorUnit,
    amount_minor: amountMinor,
    annual_budget_minor: 0,
    actual_minor: 0,
    remaining_minor: 0,
    would_exceed: false,
    budget_to_month_minor: 0,
    actual_to_month_minor: 0,
    would_exceed_to_month: false,
    remaining: formatMinorUnits(0n, setup.company.minorUnit),
  };
  // An expense in another currency is not compared with a budget in the company's.
  if (!year || (query.currency && query.currency.toUpperCase() !== setup.company.currency)) {
    return none;
  }
  const [row] = await ctx.tx.unsafe<DbBudget[]>(
    `SELECT ${BUDGET_COLUMNS} FROM app.finance_budgets
     WHERE school_id = $1::uuid AND fiscal_year = $2 AND account = $3 AND root_type = 'Expense'`,
    [ctx.schoolId, year.name, query.account],
  );
  if (!row) return none;
  const budget = toBudget(row);
  const actual =
    (await monthlyActuals(ctx.erpnext, setup.company, year, [budget])).get(budget.account) ??
    Array.from({ length: 12 }, () => 0);
  const month = fiscalMonthIndex(year, date);
  const spent = sum(actual);
  const budgetToMonth = sum(budget.monthly_amounts_minor.slice(0, month + 1));
  const actualToMonth = sum(actual.slice(0, month + 1));
  const remaining = budget.annual_amount_minor - spent;
  return {
    ...none,
    budgeted: true,
    annual_budget_minor: budget.annual_amount_minor,
    actual_minor: spent,
    remaining_minor: remaining,
    would_exceed: spent + amountMinor > budget.annual_amount_minor,
    budget_to_month_minor: budgetToMonth,
    actual_to_month_minor: actualToMonth,
    would_exceed_to_month: actualToMonth + amountMinor > budgetToMonth,
    remaining: formatMinorUnits(BigInt(remaining), setup.company.minorUnit),
  };
}
