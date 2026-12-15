/**
 * What payroll posts to ERPNext, which stays the ledger only (no HRMS app): two Journal Entries per
 * run, found again by a tag in their remark so a retry after a lost response adopts the entry ERPNext
 * already made instead of posting it twice.
 *
 * The accounts are looked up by name in the school's company. infra/erpnext/seed/provision.py
 * (`ensure_payroll_accounts`) creates them when a site is set up; PAYROLL_ACCOUNT_NAMES below must
 * match it. None of them has an account type of Payable or Receivable, so no line needs a party (an
 * ERPNext Employee, which Studafy does not create).
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { translateErpNextError } from "../erpnext-errors";

import type { JournalLine, PayrollAccountKey, PayrollAccounts } from "./calculate";
import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

export const PAYROLL_ACCOUNT_NAMES: Readonly<Record<PayrollAccountKey, string>> = {
  salaries: "Salaries and Wages",
  employerContributions: "Employer Social Security",
  payrollPayable: "Payroll Payable",
  statutoryPayable: "Social Security Payable",
  deductionsPayable: "Payroll Deductions Payable",
  advances: "Staff Salary Advances",
};

const JOURNAL_ENTRY = "/api/resource/Journal%20Entry";
const FRAPPE_CANCEL = "/api/method/frappe.client.cancel";

export interface LedgerAccount {
  name: string;
  account_name: string;
  account_type: string | null;
  account_currency: string | null;
}

function translate(error: unknown): never {
  translateErpNextError(error, {
    notFound: { code: ERROR_CODES.PAYROLL_RUN_NOT_FOUND, message: "Payroll journal not found" },
  });
}

function listQuery(fields: string[], filters: unknown[][], limit = 500): string {
  return new URLSearchParams({
    fields: JSON.stringify(fields),
    filters: JSON.stringify(filters),
    order_by: "name asc",
    limit_page_length: String(limit),
  }).toString();
}

export interface PayrollCompany {
  name: string;
  currency: string | null;
  defaultBankAccount: string | null;
  defaultCashAccount: string | null;
}

/** The school's ERPNext company: recorded when its site was provisioned, else the site's only one. */
export async function resolvePayrollCompany(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<PayrollCompany> {
  const [row] = await tx<{ erpnext_company_id: string | null }[]>`
    SELECT erpnext_company_id FROM app.erpnext_site_configs WHERE school_id = ${schoolId}::uuid
  `;
  let name = row?.erpnext_company_id ?? null;
  try {
    if (!name) {
      const response = await erpnext.get<{ data?: { name: string }[] }>(
        `/api/resource/Company?${new URLSearchParams({ limit_page_length: "2" }).toString()}`,
        { acceptLanguage },
      );
      const companies = response.data.data ?? [];
      name = companies.length === 1 ? companies[0]!.name : null;
    }
    if (!name) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.ERPNEXT_NOT_CONFIGURED,
        "The school's ERPNext company is not known; finish the finance setup first",
      );
    }
    const response = await erpnext.get<{
      data?: {
        default_currency?: string | null;
        default_bank_account?: string | null;
        default_cash_account?: string | null;
      };
    }>(`/api/resource/Company/${encodeURIComponent(name)}`, { acceptLanguage });
    const company = response.data.data ?? {};
    return {
      name,
      currency: company.default_currency ?? null,
      defaultBankAccount: company.default_bank_account ?? null,
      defaultCashAccount: company.default_cash_account ?? null,
    };
  } catch (error) {
    if (error instanceof CodedHttpException) throw error;
    translate(error);
  }
}

/** The payroll accounts the company has, by key; a missing one is absent from the map. */
export async function findPayrollAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<Partial<Record<PayrollAccountKey, LedgerAccount>>> {
  const names = Object.values(PAYROLL_ACCOUNT_NAMES);
  let accounts: LedgerAccount[];
  try {
    const response = await erpnext.get<{ data?: LedgerAccount[] }>(
      `/api/resource/Account?${listQuery(
        ["name", "account_name", "account_type", "account_currency"],
        [
          ["company", "=", company],
          ["is_group", "=", 0],
          ["disabled", "=", 0],
          ["account_name", "in", names],
        ],
      )}`,
      { acceptLanguage },
    );
    accounts = response.data.data ?? [];
  } catch (error) {
    translate(error);
  }
  const found: Partial<Record<PayrollAccountKey, LedgerAccount>> = {};
  for (const [key, accountName] of Object.entries(PAYROLL_ACCOUNT_NAMES)) {
    const account = accounts.find((candidate) => candidate.account_name === accountName);
    if (account) found[key as PayrollAccountKey] = account;
  }
  return found;
}

/** The company's cash and bank ledger accounts: what salaries can be paid from. */
export async function listPaymentAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<LedgerAccount[]> {
  try {
    const response = await erpnext.get<{ data?: LedgerAccount[] }>(
      `/api/resource/Account?${listQuery(
        ["name", "account_name", "account_type", "account_currency"],
        [
          ["company", "=", company],
          ["is_group", "=", 0],
          ["disabled", "=", 0],
          ["account_type", "in", ["Cash", "Bank"]],
        ],
      )}`,
      { acceptLanguage },
    );
    return (response.data.data ?? []).map((account) => ({
      ...account,
      account_name: account.account_name || account.name,
      account_type: account.account_type || null,
    }));
  } catch (error) {
    translate(error);
  }
}

/**
 * The accounts a journal needs, or a 409 naming the ones the company lacks. A school cannot log in to
 * ERPNext, so the remedy is Studafy's: re-running the site setup creates them.
 */
export function requireAccounts(
  found: Partial<Record<PayrollAccountKey, LedgerAccount>>,
  needed: readonly PayrollAccountKey[],
): PayrollAccounts {
  const missing = needed.filter((key) => !found[key]);
  if (missing.length > 0) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      `ERPNext has no ${missing.map((key) => `"${PAYROLL_ACCOUNT_NAMES[key]}"`).join(", ")} ` +
        "account for the school; ask Studafy support to re-run the finance setup",
    );
  }
  const accounts = {} as PayrollAccounts;
  for (const key of Object.keys(PAYROLL_ACCOUNT_NAMES) as PayrollAccountKey[]) {
    accounts[key] = found[key]?.name ?? "";
  }
  return accounts;
}

/** Minor units as the decimal ERPNext takes, exact at the currency's precision. */
export function toDecimal(minor: number, minorUnit: number): number {
  return Number((minor / 10 ** minorUnit).toFixed(minorUnit));
}

export interface JournalRequest {
  company: string;
  postingDate: string;
  /** Unique to this run and purpose; written into the remark and used to find the entry again. */
  tag: string;
  remark: string;
  voucherType: "Journal Entry" | "Bank Entry" | "Cash Entry";
  lines: readonly JournalLine[];
  minorUnit: number;
  /** Bank and cash entries: the transfer or cheque reference ERPNext requires on them. */
  reference?: { no: string; date: string };
}

export function journalPayload(request: JournalRequest, schoolId: string): Record<string, unknown> {
  return {
    company: request.company,
    voucher_type: request.voucherType,
    posting_date: request.postingDate,
    user_remark: `${request.remark} ${request.tag}`,
    custom_school_id: schoolId,
    ...(request.reference
      ? { cheque_no: request.reference.no, cheque_date: request.reference.date }
      : {}),
    accounts: request.lines.map((line) => ({
      account: line.account,
      ...(line.debit_minor > 0
        ? { debit_in_account_currency: toDecimal(line.debit_minor, request.minorUnit) }
        : {}),
      ...(line.credit_minor > 0
        ? { credit_in_account_currency: toDecimal(line.credit_minor, request.minorUnit) }
        : {}),
    })),
    docstatus: 1,
  };
}

interface JournalDoc {
  name: string;
  docstatus?: number;
  total_debit?: number | string;
}

/**
 * Post a submitted Journal Entry and return its name. A submitted entry already carrying the tag (an
 * earlier attempt whose response was lost) is adopted when its total matches, and cancelled and
 * replaced when it does not (the run was edited in between).
 */
export async function postJournal(
  erpnext: TenantErpNext,
  schoolId: string,
  request: JournalRequest,
  acceptLanguage?: string,
): Promise<string> {
  const expectedDebit = request.lines.reduce((sum, line) => sum + line.debit_minor, 0);
  try {
    const existing = await erpnext.get<{ data?: JournalDoc[] }>(
      `${JOURNAL_ENTRY}?${listQuery(
        ["name", "docstatus", "total_debit"],
        [
          ["company", "=", request.company],
          ["docstatus", "=", 1],
          ["user_remark", "like", `%${request.tag}%`],
        ],
        5,
      )}`,
      { acceptLanguage },
    );
    for (const doc of existing.data.data ?? []) {
      const total = Math.round(Number(doc.total_debit ?? 0) * 10 ** request.minorUnit);
      if (total === expectedDebit) return doc.name;
      await cancelJournal(erpnext, doc.name, acceptLanguage);
    }
    const response = await erpnext.post<{ data: JournalDoc }>(
      JOURNAL_ENTRY,
      journalPayload(request, schoolId),
      { acceptLanguage },
    );
    const name = response.data.data?.name;
    if (!name) {
      throw new CodedHttpException(
        502,
        ERROR_CODES.ERPNEXT_UNAVAILABLE,
        "ERPNext returned a journal entry with no name",
      );
    }
    return name;
  } catch (error) {
    if (error instanceof CodedHttpException) throw error;
    translate(error);
  }
}

/** Cancel a submitted Journal Entry. One that is already cancelled counts as done. */
export async function cancelJournal(
  erpnext: TenantErpNext,
  name: string,
  acceptLanguage?: string,
): Promise<void> {
  try {
    const response = await erpnext.get<{ data?: JournalDoc }>(
      `${JOURNAL_ENTRY}/${encodeURIComponent(name)}`,
      { acceptLanguage },
    );
    if (response.data.data?.docstatus === 2) return;
    await erpnext.post(FRAPPE_CANCEL, { doctype: "Journal Entry", name }, { acceptLanguage });
  } catch (error) {
    translate(error);
  }
}
