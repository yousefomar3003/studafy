/**
 * The slice of ERPNext the bank and petty cash screens use: the school's company, its ledgers, and
 * balances and GL lines of one ledger. Shared by ./service.ts, ./reconciliation.ts and
 * ../petty-cash/service.ts.
 *
 * Account names are ERPNext's own docnames, which carry the company's abbreviation
 * ("Bank - STUD"); nothing here invents a docname ERPNext did not return, except the account_name of
 * a ledger it is asked to create.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { ErpNextError } from "../../../erpnext/client";
import { toMinorUnits } from "../currency";
import { translateErpNextError } from "../erpnext-errors";

import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

export interface ErpNextAccount {
  name: string;
  account_name: string;
  account_type: string | null;
  account_currency: string | null;
  is_group: number;
  disabled: number;
  company: string;
  root_type: string | null;
  parent_account: string | null;
}

const ACCOUNT_FIELDS = [
  "name",
  "account_name",
  "account_type",
  "account_currency",
  "is_group",
  "disabled",
  "company",
  "root_type",
  "parent_account",
];

export function resourcePath(doctype: string, name?: string): string {
  const base = `/api/resource/${encodeURIComponent(doctype)}`;
  return name === undefined ? base : `${base}/${encodeURIComponent(name)}`;
}

export function listQuery(
  fields: readonly string[],
  filters: readonly unknown[][],
  options: { limit?: number; orderBy?: string } = {},
): string {
  return new URLSearchParams({
    fields: JSON.stringify(fields),
    filters: JSON.stringify(filters),
    order_by: options.orderBy ?? "name asc",
    limit_page_length: String(options.limit ?? 500),
  }).toString();
}

/** GET a list of one doctype, ERPNext's failure translated. */
export async function listDocs<T>(
  erpnext: TenantErpNext,
  doctype: string,
  fields: readonly string[],
  filters: readonly unknown[][],
  options: { limit?: number; orderBy?: string; acceptLanguage?: string } = {},
): Promise<T[]> {
  try {
    const response = await erpnext.get<{ data?: T[] }>(
      `${resourcePath(doctype)}?${listQuery(fields, filters, options)}`,
      { acceptLanguage: options.acceptLanguage },
    );
    return response.data.data ?? [];
  } catch (error) {
    translateErpNextError(error);
  }
}

/** GET one document, or null when ERPNext has none by that name. */
export async function getDoc<T>(
  erpnext: TenantErpNext,
  doctype: string,
  name: string,
  acceptLanguage?: string,
): Promise<T | null> {
  try {
    const response = await erpnext.get<{ data?: T }>(resourcePath(doctype, name), {
      acceptLanguage,
    });
    return response.data.data ?? null;
  } catch (error) {
    if (error instanceof ErpNextError && error.status === 404) return null;
    translateErpNextError(error);
  }
}

/** POST a new document (submitted at once when the body carries `docstatus: 1`). */
export async function insertDoc<T>(
  erpnext: TenantErpNext,
  doctype: string,
  body: Record<string, unknown>,
  acceptLanguage?: string,
): Promise<T> {
  try {
    const response = await erpnext.post<{ data: T }>(resourcePath(doctype), body, {
      acceptLanguage,
    });
    return response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }
}

/** PUT changed fields of an existing document; a child table sent replaces the document's rows. */
export async function updateDoc<T>(
  erpnext: TenantErpNext,
  doctype: string,
  name: string,
  body: Record<string, unknown>,
  acceptLanguage?: string,
): Promise<T> {
  try {
    const response = await erpnext.put<{ data: T }>(resourcePath(doctype, name), body, {
      acceptLanguage,
    });
    return response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }
}

/** Call a whitelisted method; its return value is Frappe's `message`. */
export async function callMethod<T>(
  erpnext: TenantErpNext,
  method: string,
  args: Record<string, unknown>,
  acceptLanguage?: string,
): Promise<T> {
  try {
    const response = await erpnext.post<{ message: T }>(`/api/method/${method}`, args, {
      acceptLanguage,
    });
    return response.data.message;
  } catch (error) {
    translateErpNextError(error);
  }
}

/** The school's ERPNext company: recorded when its site was provisioned, else the site's only one. */
export async function resolveCompany(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<string> {
  const [row] = await tx<{ erpnext_company_id: string | null }[]>`
    SELECT erpnext_company_id FROM app.erpnext_site_configs WHERE school_id = ${schoolId}::uuid
  `;
  if (row?.erpnext_company_id) return row.erpnext_company_id;
  const companies = await listDocs<{ name: string }>(erpnext, "Company", ["name"], [], {
    limit: 2,
    acceptLanguage,
  });
  if (companies.length !== 1) {
    throw new CodedHttpException(
      503,
      ERROR_CODES.ERPNEXT_NOT_CONFIGURED,
      "ERPNext company is not configured for this school",
    );
  }
  return companies[0]!.name;
}

export async function companyCurrency(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<string> {
  const doc = await getDoc<{ default_currency?: string | null }>(
    erpnext,
    "Company",
    company,
    acceptLanguage,
  );
  return (doc?.default_currency ?? "JOD").toUpperCase();
}

export async function getAccount(
  erpnext: TenantErpNext,
  name: string,
  acceptLanguage?: string,
): Promise<ErpNextAccount | null> {
  const rows = await listDocs<ErpNextAccount>(
    erpnext,
    "Account",
    ACCOUNT_FIELDS,
    [["name", "=", name]],
    { acceptLanguage },
  );
  return rows[0] ?? null;
}

/** The company's leaf ledgers of one account type ("Bank", "Cash"), enabled ones only. */
export async function listLedgers(
  erpnext: TenantErpNext,
  company: string,
  filters: readonly unknown[][],
  acceptLanguage?: string,
): Promise<ErpNextAccount[]> {
  return listDocs<ErpNextAccount>(
    erpnext,
    "Account",
    ACCOUNT_FIELDS,
    [["company", "=", company], ["is_group", "=", 0], ["disabled", "=", 0], ...filters],
    { acceptLanguage },
  );
}

/**
 * The group a new ledger goes under: the company's group of that account type ("Bank Accounts",
 * "Cash In Hand"), else the group by its standard name.
 */
async function groupFor(
  erpnext: TenantErpNext,
  company: string,
  accountType: "Bank" | "Cash",
  acceptLanguage?: string,
): Promise<string> {
  const standardName = accountType === "Bank" ? "Bank Accounts" : "Cash In Hand";
  const byType = await listDocs<{ name: string }>(
    erpnext,
    "Account",
    ["name"],
    [
      ["company", "=", company],
      ["is_group", "=", 1],
      ["account_type", "=", accountType],
    ],
    { acceptLanguage },
  );
  if (byType[0]) return byType[0].name;
  const byName = await listDocs<{ name: string }>(
    erpnext,
    "Account",
    ["name"],
    [
      ["company", "=", company],
      ["is_group", "=", 1],
      ["account_name", "=", standardName],
    ],
    { acceptLanguage },
  );
  if (byName[0]) return byName[0].name;
  throw new CodedHttpException(
    409,
    ERROR_CODES.CONFLICT_STATE_MISMATCH,
    `ERPNext has no ${accountType.toLowerCase()} account group for the school's company`,
  );
}

/**
 * Create a Bank or Cash ledger under the company's group of that type. An existing leaf ledger of the
 * same name and type is adopted (a retry after a failed request), never duplicated.
 */
export async function createLedger(
  erpnext: TenantErpNext,
  company: string,
  accountType: "Bank" | "Cash",
  accountName: string,
  currency: string,
  acceptLanguage?: string,
): Promise<ErpNextAccount> {
  const [existing] = await listLedgers(
    erpnext,
    company,
    [["account_name", "=", accountName]],
    acceptLanguage,
  );
  if (existing) {
    if (existing.account_type !== accountType) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
        `ERPNext already has an account named ${accountName}`,
      );
    }
    return existing;
  }
  const parent = await groupFor(erpnext, company, accountType, acceptLanguage);
  return insertDoc<ErpNextAccount>(
    erpnext,
    "Account",
    {
      account_name: accountName,
      parent_account: parent,
      company,
      account_type: accountType,
      account_currency: currency,
      is_group: 0,
    },
    acceptLanguage,
  );
}

/**
 * The Modes of Payment that move money through a bank: infra/erpnext/seed/provision.py BANK_MODES,
 * which gives each a default account for the company. Fee payments recorded in these modes (see
 * PAYMENT_MODE_MAP in ../payments/service.ts) are deposited into that account. Keep in step.
 */
export const BANK_PAYMENT_MODES = ["Cheque", "Wire Transfer", "Credit Card", "Bank Draft"] as const;

export type BankPaymentMode = (typeof BANK_PAYMENT_MODES)[number];

/** The ledgers infra/erpnext/seed/provision.py BANKING_LEDGERS creates; keep the names in step. */
export const BANKING_LEDGERS = {
  bankCharges: { accountName: "Bank Charges", rootType: "Expense", group: "Indirect Expenses" },
  interestIncome: { accountName: "Interest Income", rootType: "Income", group: "Indirect Income" },
  cashOverShort: {
    accountName: "Cash Over and Short",
    rootType: "Expense",
    group: "Indirect Expenses",
  },
} as const;

export type BankingLedger = keyof typeof BANKING_LEDGERS;

/**
 * One of the banking ledgers by its account_name, created under the company's indirect expense or
 * income group when the site was provisioned before provision.py made it.
 */
export async function ensureBankingLedger(
  erpnext: TenantErpNext,
  company: string,
  ledger: BankingLedger,
  acceptLanguage?: string,
): Promise<string> {
  const spec = BANKING_LEDGERS[ledger];
  const [existing] = await listDocs<{ name: string }>(
    erpnext,
    "Account",
    ["name"],
    [
      ["company", "=", company],
      ["account_name", "=", spec.accountName],
      ["is_group", "=", 0],
    ],
    { acceptLanguage },
  );
  if (existing) return existing.name;
  const groups = await listDocs<{ name: string; account_name: string }>(
    erpnext,
    "Account",
    ["name", "account_name"],
    [
      ["company", "=", company],
      ["is_group", "=", 1],
      ["root_type", "=", spec.rootType],
    ],
    { acceptLanguage },
  );
  const parent = groups.find((group) => group.account_name === spec.group) ?? groups[0];
  if (!parent) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      `ERPNext has no ${spec.rootType.toLowerCase()} account group for the school's company`,
    );
  }
  const created = await insertDoc<{ name: string }>(
    erpnext,
    "Account",
    {
      account_name: spec.accountName,
      parent_account: parent.name,
      company,
      is_group: 0,
    },
    acceptLanguage,
  );
  return created.name;
}

/** A ledger's balance (debit - credit, in the account's currency) at the end of `date`, in minor units. */
export async function ledgerBalanceMinor(
  erpnext: TenantErpNext,
  account: string,
  date: string,
  minorUnit: number,
  acceptLanguage?: string,
): Promise<bigint> {
  const [row] = await listDocs<{ debit: number | null; credit: number | null }>(
    erpnext,
    "GL Entry",
    ["sum(debit_in_account_currency) as debit", "sum(credit_in_account_currency) as credit"],
    [
      ["account", "=", account],
      ["is_cancelled", "=", 0],
      ["posting_date", "<=", date],
    ],
    { orderBy: "posting_date asc", acceptLanguage },
  );
  return (
    toMinorUnits(Number(row?.debit ?? 0), minorUnit) -
    toMinorUnits(Number(row?.credit ?? 0), minorUnit)
  );
}

export interface GlLine {
  posting_date: string;
  voucher_type: string;
  voucher_no: string;
  debit_in_account_currency: number;
  credit_in_account_currency: number;
  remarks: string | null;
  against: string | null;
  creation: string;
}

/** A ledger's GL lines between two dates (inclusive), oldest first. Cancelled vouchers are left out. */
export async function ledgerLines(
  erpnext: TenantErpNext,
  account: string,
  from: string,
  to: string,
  acceptLanguage?: string,
): Promise<GlLine[]> {
  return listDocs<GlLine>(
    erpnext,
    "GL Entry",
    [
      "posting_date",
      "voucher_type",
      "voucher_no",
      "debit_in_account_currency",
      "credit_in_account_currency",
      "remarks",
      "against",
      "creation",
    ],
    [
      ["account", "=", account],
      ["is_cancelled", "=", 0],
      ["posting_date", ">=", from],
      ["posting_date", "<=", to],
    ],
    { orderBy: "posting_date asc, creation asc", limit: 5000, acceptLanguage },
  );
}
