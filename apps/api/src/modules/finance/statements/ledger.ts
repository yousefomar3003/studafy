/**
 * What the financial statements and budgets read from a school's ERPNext books, besides the
 * statements themselves: the company and its currency, the fiscal years, the chart of accounts and
 * general-ledger totals per account. Reads only; every list is the company's own.
 *
 * General-ledger totals are summed by ERPNext (`frappe.client.get_list` over GL Entry with a
 * `group_by`), so a year of postings comes back as one row per account (or per account and day),
 * never as the postings themselves.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { getCurrencyByCode } from "../currency";
import { translateErpNextError } from "../erpnext-errors";

import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

export interface FiscalYear {
  name: string;
  year_start_date: string;
  year_end_date: string;
}

export interface LedgerAccount {
  name: string;
  account_name: string;
  root_type: "Asset" | "Liability" | "Equity" | "Income" | "Expense" | string;
  account_type: string | null;
  is_group: boolean;
  parent_account: string | null;
}

export interface LedgerCompany {
  name: string;
  currency: string;
  minorUnit: number;
  costCenter: string | null;
}

export interface GlTotal {
  account: string;
  /** Present when the totals are per day. */
  posting_date?: string;
  debit: number;
  credit: number;
}

const GET_LIST = "/api/method/frappe.client.get_list";

function listPath(params: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    query.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return `${GET_LIST}?${query.toString()}`;
}

async function getList<T>(
  erpnext: TenantErpNext,
  params: Record<string, unknown>,
  acceptLanguage?: string,
): Promise<T[]> {
  try {
    const response = await erpnext.get<{ message?: T[] }>(listPath(params), {
      ...(acceptLanguage ? { acceptLanguage } : {}),
    });
    return response.data.message ?? [];
  } catch (error) {
    return translateErpNextError(error);
  }
}

/** The school's ERPNext company, recorded when its site was set up. */
export async function companyName(tx: TransactionSql, schoolId: string): Promise<string> {
  const [row] = await tx<{ erpnext_company_id: string | null }[]>`
    SELECT erpnext_company_id FROM app.erpnext_site_configs WHERE school_id = ${schoolId}::uuid
  `;
  if (!row?.erpnext_company_id) {
    throw new CodedHttpException(
      503,
      ERROR_CODES.ERPNEXT_NOT_CONFIGURED,
      "ERPNext company is not configured for this school",
    );
  }
  return row.erpnext_company_id;
}

/** The company, its currency (with Studafy's minor unit for it) and its default cost center. */
export async function ledgerCompany(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
): Promise<LedgerCompany> {
  const name = await companyName(tx, schoolId);
  let doc: { default_currency?: string | null; cost_center?: string | null };
  try {
    const response = await erpnext.get<{ data?: typeof doc }>(
      `/api/resource/Company/${encodeURIComponent(name)}`,
    );
    doc = response.data.data ?? {};
  } catch (error) {
    return translateErpNextError(error);
  }
  const code = (doc.default_currency ?? "JOD").toUpperCase();
  const currency = await getCurrencyByCode(tx, code);
  return {
    name,
    currency: code,
    // An unknown code keeps ERPNext's own two-decimal default rather than failing the report.
    minorUnit: currency?.minorUnit ?? 2,
    costCenter: doc.cost_center ?? null,
  };
}

/** The site's fiscal years, latest first. ERPNext's own (a school's year is usually Jan–Dec). */
export async function fiscalYears(erpnext: TenantErpNext): Promise<FiscalYear[]> {
  const rows = await getList<FiscalYear & { disabled?: number }>(erpnext, {
    doctype: "Fiscal Year",
    fields: ["name", "year_start_date", "year_end_date", "disabled"],
    order_by: "year_start_date desc",
    limit_page_length: 0,
  });
  return rows
    .filter((row) => !row.disabled)
    .map(({ name, year_start_date, year_end_date }) => ({ name, year_start_date, year_end_date }));
}

/** The fiscal year a date falls in, if the site has one. */
export function fiscalYearOf(years: readonly FiscalYear[], date: string): FiscalYear | undefined {
  return years.find((year) => year.year_start_date <= date && date <= year.year_end_date);
}

/** The company's chart of accounts, in ERPNext's tree order. */
export async function ledgerAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<LedgerAccount[]> {
  const rows = await getList<{
    name: string;
    account_name: string | null;
    root_type: string | null;
    account_type: string | null;
    is_group: number | null;
    parent_account: string | null;
  }>(
    erpnext,
    {
      doctype: "Account",
      fields: ["name", "account_name", "root_type", "account_type", "is_group", "parent_account"],
      filters: [["company", "=", company]],
      order_by: "lft asc",
      limit_page_length: 0,
    },
    acceptLanguage,
  );
  return rows.map((row) => ({
    name: row.name,
    account_name: row.account_name || row.name,
    root_type: row.root_type ?? "",
    account_type: row.account_type || null,
    is_group: Boolean(row.is_group),
    parent_account: row.parent_account || null,
  }));
}

export interface GlTotalsQuery {
  /** Inclusive; omitted: from the first posting. */
  fromDate?: string;
  /** Inclusive. */
  toDate: string;
  /** Only these accounts; omitted: every account. */
  accounts?: readonly string[];
  /** One row per account and posting date instead of per account. */
  byDate?: boolean;
}

/** Debit and credit totals per account (or per account and day) from ERPNext's general ledger. */
export async function glTotals(
  erpnext: TenantErpNext,
  company: string,
  query: GlTotalsQuery,
): Promise<GlTotal[]> {
  if (query.accounts && query.accounts.length === 0) return [];
  const filters: unknown[][] = [
    ["company", "=", company],
    ["is_cancelled", "=", 0],
    query.fromDate
      ? ["posting_date", "between", [query.fromDate, query.toDate]]
      : ["posting_date", "<=", query.toDate],
  ];
  if (query.accounts) filters.push(["account", "in", query.accounts]);
  const rows = await getList<GlTotal>(erpnext, {
    doctype: "GL Entry",
    fields: [
      "account",
      ...(query.byDate ? ["posting_date"] : []),
      "sum(debit) as debit",
      "sum(credit) as credit",
    ],
    filters,
    group_by: query.byDate ? "account, posting_date" : "account",
    limit_page_length: 0,
  });
  return rows.map((row) => ({
    account: row.account,
    ...(query.byDate ? { posting_date: String(row.posting_date) } : {}),
    debit: Number(row.debit) || 0,
    credit: Number(row.credit) || 0,
  }));
}
