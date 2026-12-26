import { ERROR_CODES, isServableUploadScanStatus } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { ErpNextError } from "../../../erpnext/client";
import { schoolToday } from "../../../lib/school-today";
import { parseStorageKey } from "../../../lib/storage/keys";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";
import { translateErpNextError as translateSharedErpNextError } from "../erpnext-errors";
import { upsertMapping } from "../id-mappings/service";

import type { TxRunner } from "../../../db/tenant-tx";
import type { StorageService } from "../../../lib/storage";
import type { TenantErpNext } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

// No "expense_claim": ERPNext's Expense Claim lives in the separate HRMS app, which the erpnext image
// does not install, so expenses go in as supplier bills or journal entries.
export type ExpenseDocumentType = "purchase_invoice" | "journal_entry";

const ERPNEXT_RESOURCES: Record<ExpenseDocumentType, string> = {
  purchase_invoice: "/api/resource/Purchase%20Invoice",
  journal_entry: "/api/resource/Journal%20Entry",
};

const ERPNEXT_DOCTYPES: Record<ExpenseDocumentType, string> = {
  purchase_invoice: "Purchase Invoice",
  journal_entry: "Journal Entry",
};

export interface ExpenseRow {
  id: string;
  school_id: string;
  document_type: ExpenseDocumentType;
  category: string;
  vendor: string;
  description: string | null;
  amount: string;
  amount_minor: number;
  currency: string;
  currency_minor_unit: number;
  erpnext_name: string | null;
  erpnext_status: string;
  attachment_url: string | null;
  expense_date: string;
  last_synced_at: Date;
}

export interface ListExpensesParams {
  document_type?: ExpenseDocumentType;
  category?: string;
  date_from?: string;
  date_to?: string;
  limit: number;
  offset: number;
}

export interface CreateExpenseParams {
  document_type: ExpenseDocumentType;
  category: string;
  vendor: string;
  amount: number;
  currency?: string;
  description?: string;
  expense_date?: string;
  attachment_storage_key?: string;
  /** Journal entry only: the cash or bank account the expense was paid from. */
  paid_from_account?: string;
  /** Post it to the ledger at once (ERPNext submit) instead of leaving a draft. */
  submit?: boolean;
}

export type UpdateExpenseParams = Partial<Omit<CreateExpenseParams, "submit">>;

/** An ERPNext account a finance officer can pick: its docname and its name without the suffix. */
export interface ExpenseAccountOption {
  name: string;
  account_name: string;
  account_type: string | null;
}

export interface ExpenseAccountOptions {
  company: string | null;
  expense_accounts: ExpenseAccountOption[];
  paid_from_accounts: ExpenseAccountOption[];
  default_paid_from_account: string | null;
  suppliers: { name: string; supplier_name: string }[];
}

const CACHE_COLUMNS = `
  ec.id,
  ec.school_id,
  ec.document_type::text AS document_type,
  ec.category,
  ec.vendor,
  ec.description,
  ec.amount_minor,
  ec.erpnext_docname AS erpnext_name,
  ec.erpnext_status,
  ec.attachment_storage_key,
  ec.attachment_scan_status::text AS attachment_scan_status,
  ec.expense_date::text AS expense_date,
  ec.last_synced_at,
  c.code AS currency,
  c.minor_unit AS currency_minor_unit
`;

function parseCacheRow(row: Record<string, unknown>, presignedUrl?: string | null): ExpenseRow {
  const minorUnit = row.currency_minor_unit as number;
  const minor = BigInt(row.amount_minor as string | number);

  return {
    id: row.id as string,
    school_id: row.school_id as string,
    document_type: row.document_type as ExpenseDocumentType,
    category: row.category as string,
    vendor: row.vendor as string,
    description: row.description as string | null,
    amount: formatMinorUnits(minor, minorUnit),
    amount_minor: Number(minor),
    currency: row.currency as string,
    currency_minor_unit: minorUnit,
    erpnext_name: row.erpnext_name as string | null,
    erpnext_status: row.erpnext_status as string,
    attachment_url: presignedUrl ?? null,
    expense_date: row.expense_date as string,
    last_synced_at: row.last_synced_at as Date,
  };
}

interface ErpNextExpenseDoc {
  name?: string;
  docstatus?: number | null;
  currency?: string | null;
  total_amount?: number | string | null;
  total_claimed_amount?: number | string | null;
}

function statusFromDocstatus(docstatus: number | null | undefined): string {
  if (docstatus === 1) return "submitted";
  if (docstatus === 2) return "cancelled";
  return "draft";
}

function totalFromDoc(doc: ErpNextExpenseDoc): number {
  return Number(doc.total_amount ?? doc.total_claimed_amount ?? 0);
}

/**
 * Expense-shaped view of the shared translation (ST-121 moved the body to ../erpnext-errors so
 * payments could share it). Only the 404 differs between the two callers.
 */
function translateErpNextError(error: unknown): never {
  translateSharedErpNextError(error, {
    notFound: { code: ERROR_CODES.EXPENSE_NOT_FOUND, message: "Expense not found" },
  });
}

/** ERPNext answered 404: the document is not (or no longer) there. */
function isErpNextNotFound(error: unknown): boolean {
  return error instanceof ErpNextError && error.kind === "http" && error.status === 404;
}

/** An expense whose date is resolved: the request's, or the school's local today (QA-044). */
type DatedExpenseParams = CreateExpenseParams & { expense_date: string };

/**
 * What the payload needs from ERPNext's chart of accounts, resolved before it is built: the
 * school's company, and for a journal entry the account the money left from.
 */
export interface ExpenseLedger {
  company: string | undefined;
  /** Journal entry only: the credit side. Required there; ignored for a purchase invoice. */
  paidFromAccount?: string;
}

/**
 * The ERPNext document for an expense. Exported for tests: its shape is this module's contract with
 * ERPNext.
 *
 * Account names are ERPNext's own docnames, which carry the company's abbreviation
 * ("Administrative Expenses - STUD"); nothing here names an account it did not get from ERPNext.
 *
 *   - purchase_invoice: a supplier's bill, owed until it is paid. ERPNext credits the company's
 *     default payable account (or the supplier's own) itself. The line has no Item, so it names its
 *     unit ("Nos", which ERPNext's setup creates) and the expense account it is booked to.
 *   - journal_entry: an expense paid at once: debit the expense account, credit the cash or bank
 *     account it was paid from. Crediting a payable account here would need a party and leave a
 *     balance nobody owes.
 */
export function toErpNextPayload(
  documentType: ExpenseDocumentType,
  params: DatedExpenseParams,
  schoolId: string,
  ledger: ExpenseLedger,
): Record<string, unknown> {
  const { category, vendor, amount, currency = "JOD", description, expense_date } = params;
  const postingDate = expense_date;
  const company = ledger.company ? { company: ledger.company } : {};
  const docstatus = params.submit ? { docstatus: 1 } : {};

  switch (documentType) {
    case "purchase_invoice":
      return {
        ...company,
        supplier: vendor,
        currency,
        posting_date: postingDate,
        // Without it ERPNext replaces posting_date with today's date on save.
        set_posting_time: 1,
        custom_school_id: schoolId,
        items: [
          {
            item_name: (description ?? `Expense: ${category}`).slice(0, 140),
            description: description ?? `Expense: ${category}`,
            expense_account: category,
            qty: 1,
            uom: "Nos",
            conversion_factor: 1,
            rate: amount,
            amount,
          },
        ],
        ...docstatus,
      };

    case "journal_entry":
      return {
        ...company,
        voucher_type: "Journal Entry",
        posting_date: postingDate,
        user_remark: [vendor, description ?? `Expense: ${category}`].join(": "),
        custom_school_id: schoolId,
        accounts: [
          {
            account: category,
            debit_in_account_currency: amount,
          },
          {
            account: ledger.paidFromAccount,
            credit_in_account_currency: amount,
          },
        ],
        ...docstatus,
      };
  }
}

const SITE_COMPANY_QUERY = "/api/resource/Company";

/** The school's ERPNext company: recorded when its site was provisioned, else the site's only one. */
async function resolveCompany(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<string | undefined> {
  const [row] = await tx<{ erpnext_company_id: string | null }[]>`
    SELECT erpnext_company_id FROM app.erpnext_site_configs WHERE school_id = ${schoolId}::uuid
  `;
  if (row?.erpnext_company_id) return row.erpnext_company_id;
  try {
    const response = await erpnext.get<{ data?: { name: string }[] }>(
      `${SITE_COMPANY_QUERY}?${new URLSearchParams({ limit_page_length: "2" }).toString()}`,
      { acceptLanguage },
    );
    const companies = response.data.data ?? [];
    return companies.length === 1 ? companies[0]!.name : undefined;
  } catch {
    // ERPNext then defaults the company itself, or refuses the document with its own message.
    return undefined;
  }
}

/** The company's default cash account: where a journal-entry expense is paid from by default. */
async function defaultPaidFromAccount(
  erpnext: TenantErpNext,
  company: string | undefined,
  acceptLanguage?: string,
): Promise<string | null> {
  if (!company) return null;
  try {
    const response = await erpnext.get<{ data?: { default_cash_account?: string | null } }>(
      `${SITE_COMPANY_QUERY}/${encodeURIComponent(company)}`,
      { acceptLanguage },
    );
    return response.data.data?.default_cash_account ?? null;
  } catch {
    return null;
  }
}

function listQuery(fields: string[], filters: unknown[][], limit = 500): string {
  return new URLSearchParams({
    fields: JSON.stringify(fields),
    filters: JSON.stringify(filters),
    order_by: "name asc",
    limit_page_length: String(limit),
  }).toString();
}

/**
 * What the expense form offers, read from ERPNext: the company's expense accounts (the category),
 * its cash and bank accounts (what a paid-at-once expense was paid from), and its suppliers (who a
 * supplier bill is from). A list ERPNext does not let the integration user read comes back empty
 * rather than failing the form.
 */
export async function listExpenseAccountOptions(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<ExpenseAccountOptions> {
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const companyFilter = company ? [["company", "=", company]] : [];
  const accountFields = ["name", "account_name", "account_type"];
  const accounts = async (filters: unknown[][]): Promise<ExpenseAccountOption[]> => {
    const response = await erpnext.get<{ data?: ExpenseAccountOption[] }>(
      `/api/resource/Account?${listQuery(accountFields, [
        ...companyFilter,
        ["is_group", "=", 0],
        ["disabled", "=", 0],
        ...filters,
      ])}`,
      { acceptLanguage },
    );
    return (response.data.data ?? []).map((account) => ({
      name: account.name,
      account_name: account.account_name || account.name,
      account_type: account.account_type || null,
    }));
  };

  let expenseAccounts: ExpenseAccountOption[];
  let paidFromAccounts: ExpenseAccountOption[];
  try {
    [expenseAccounts, paidFromAccounts] = await Promise.all([
      accounts([["root_type", "=", "Expense"]]),
      accounts([["account_type", "in", ["Cash", "Bank"]]]),
    ]);
  } catch (error) {
    translateErpNextError(error);
  }

  let suppliers: { name: string; supplier_name: string }[];
  try {
    const response = await erpnext.get<{ data?: { name: string; supplier_name: string | null }[] }>(
      `/api/resource/Supplier?${listQuery(["name", "supplier_name"], [["disabled", "=", 0]])}`,
      { acceptLanguage },
    );
    suppliers = (response.data.data ?? []).map((supplier) => ({
      name: supplier.name,
      supplier_name: supplier.supplier_name || supplier.name,
    }));
  } catch {
    // A role without read access to Supplier: the form then takes the supplier's name as typed.
    suppliers = [];
  }

  return {
    company: company ?? null,
    expense_accounts: expenseAccounts,
    paid_from_accounts: paidFromAccounts,
    default_paid_from_account: await defaultPaidFromAccount(erpnext, company, acceptLanguage),
    suppliers,
  };
}

/** The ledger a payload is built against: the company, and a journal entry's paid-from account. */
async function resolveLedger(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  documentType: ExpenseDocumentType,
  paidFromAccount: string | undefined,
  acceptLanguage?: string,
): Promise<ExpenseLedger> {
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  if (documentType !== "journal_entry") return { company };
  const account =
    paidFromAccount ?? (await defaultPaidFromAccount(erpnext, company, acceptLanguage));
  if (!account) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Choose the cash or bank account this expense was paid from; ERPNext has no default cash " +
        "account for the school's company",
    );
  }
  return { company, paidFromAccount: account };
}

async function projectToCache(
  tx: TransactionSql,
  schoolId: string,
  documentType: ExpenseDocumentType,
  doc: ErpNextExpenseDoc,
  params: DatedExpenseParams,
): Promise<ExpenseRow> {
  const erpnextName = doc.name;
  if (!erpnextName) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext returned a document with no name",
    );
  }

  const currencyCode = (doc.currency ?? params.currency ?? "JOD").toUpperCase();
  const currency = await getCurrencyByCode(tx, currencyCode);
  if (!currency) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      `ERPNext returned an unknown currency: ${currencyCode}`,
    );
  }

  const totalAmount = totalFromDoc(doc) > 0 ? totalFromDoc(doc) : params.amount;
  const totalMinor = toMinorUnits(totalAmount, currency.minorUnit);
  const expenseDate = params.expense_date;

  const [row] = await tx<Record<string, unknown>[]>`
    INSERT INTO app.expense_cache (
      school_id, document_type, category, vendor, description,
      currency_id, amount_minor, erpnext_docname, erpnext_status,
      attachment_storage_key, attachment_scan_status, expense_date, erpnext_payload,
      last_synced_at
    ) VALUES (
      ${schoolId}::uuid,
      ${documentType}::text,
      ${params.category},
      ${params.vendor},
      ${params.description ?? null},
      ${currency.id}::uuid,
      ${totalMinor.toString()}::bigint,
      ${erpnextName},
      ${statusFromDocstatus(doc.docstatus)},
      ${params.attachment_storage_key ?? null},
      ${params.attachment_storage_key ? "scanning" : "unscanned"}::app.upload_scan_status,
      ${expenseDate}::date,
      ${tx.json(doc as unknown as JSONValue)}::jsonb,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (school_id, erpnext_docname) DO UPDATE
      SET document_type        = EXCLUDED.document_type,
          category             = EXCLUDED.category,
          vendor               = EXCLUDED.vendor,
          description          = EXCLUDED.description,
          currency_id          = EXCLUDED.currency_id,
          amount_minor         = EXCLUDED.amount_minor,
          erpnext_status       = EXCLUDED.erpnext_status,
          attachment_storage_key = EXCLUDED.attachment_storage_key,
          -- A new file waits for its malware scan (F-14); the same file keeps its verdict.
          attachment_scan_status = CASE
            WHEN app.expense_cache.attachment_storage_key
                 IS NOT DISTINCT FROM EXCLUDED.attachment_storage_key
            THEN app.expense_cache.attachment_scan_status
            ELSE EXCLUDED.attachment_scan_status
          END,
          expense_date         = EXCLUDED.expense_date,
          erpnext_payload      = EXCLUDED.erpnext_payload,
          last_synced_at       = EXCLUDED.last_synced_at,
          updated_at           = CURRENT_TIMESTAMP
    RETURNING id
  `;

  await upsertMapping(tx, schoolId, "expense", row!.id as string, erpnextName);

  const [projected] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid AND ec.erpnext_docname = ${erpnextName}
  `;

  return parseCacheRow(projected!);
}

/**
 * Whether `key` is one of this school's own `temp/` or `permanent/` objects. An expense's attachment
 * key can arrive from the client (create/update bodies), so it is checked before it is stored and
 * again before it is ever signed: rows saved before the check existed are not trusted either.
 */
export function isOwnAttachmentKey(key: string, schoolId: string): boolean {
  const parsed = parseStorageKey(key);
  return (
    parsed !== null &&
    parsed.schoolId === schoolId &&
    (parsed.category === "temp" || parsed.category === "permanent")
  );
}

/** Refuses a client-supplied attachment key that is not this school's (403, like assertSchoolOwnedKey). */
export function assertOwnAttachmentKey(key: string | undefined, schoolId: string): void {
  if (key !== undefined && !isOwnAttachmentKey(key, schoolId)) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.STORAGE_KEY_FORBIDDEN,
      "Storage key does not belong to this school",
    );
  }
}

/**
 * A short-lived URL for an expense's attachment, or null when there is none, storage is not
 * configured, or the malware scan has not cleared it (F-14).
 */
export async function resolveStorageUrl(
  storage: StorageService | null | undefined,
  schoolId: string,
  storageKey: string | null,
  scanStatus: string | null = "clean",
): Promise<string | null> {
  if (!storageKey || !storage || !isServableUploadScanStatus(scanStatus)) return null;
  // Never sign another school's object, whatever the row says.
  if (!isOwnAttachmentKey(storageKey, schoolId)) return null;
  try {
    const { url } = await storage.presign(storageKey, "GET");
    return url;
  } catch {
    return null;
  }
}

export async function listExpenses(
  tx: TransactionSql,
  schoolId: string,
  params: ListExpensesParams,
): Promise<{ rows: ExpenseRow[]; total: number }> {
  const conditions = tx`ec.school_id = ${schoolId}::uuid`;
  const docTypeFilter = params.document_type
    ? tx` AND ec.document_type = ${params.document_type}::text`
    : tx``;
  const categoryFilter = params.category ? tx` AND ec.category = ${params.category}` : tx``;
  const dateFromFilter = params.date_from
    ? tx` AND ec.expense_date >= ${params.date_from}::date`
    : tx``;
  const dateToFilter = params.date_to ? tx` AND ec.expense_date <= ${params.date_to}::date` : tx``;

  const [rows, [count]] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(CACHE_COLUMNS)}
      FROM app.expense_cache AS ec
      JOIN app.currencies AS c ON c.id = ec.currency_id
      WHERE ${conditions}${docTypeFilter}${categoryFilter}${dateFromFilter}${dateToFilter}
      ORDER BY ec.expense_date DESC, ec.last_synced_at DESC
      LIMIT ${params.limit} OFFSET ${params.offset}
    `,
    tx<{ total: number }[]>`
      SELECT count(*)::int AS total
      FROM app.expense_cache AS ec
      WHERE ${conditions}${docTypeFilter}${categoryFilter}${dateFromFilter}${dateToFilter}
    `,
  ]);

  return { rows: rows.map((r) => parseCacheRow(r)), total: count?.total ?? 0 };
}

export async function getExpense(
  tx: TransactionSql,
  schoolId: string,
  expenseId: string,
  storage?: StorageService | null,
): Promise<ExpenseRow> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid
      AND (ec.id = ${expenseId}::uuid OR ec.erpnext_docname = ${expenseId})
  `;

  if (!row) {
    throw new CodedHttpException(404, ERROR_CODES.EXPENSE_NOT_FOUND, "Expense not found");
  }

  const attachmentUrl = await resolveStorageUrl(
    storage,
    schoolId,
    row.attachment_storage_key as string | null,
    row.attachment_scan_status as string | null,
  );

  return parseCacheRow(row, attachmentUrl);
}

export async function createExpense(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  requested: CreateExpenseParams,
  acceptLanguage?: string,
): Promise<ExpenseRow> {
  const params: DatedExpenseParams = {
    ...requested,
    expense_date: requested.expense_date ?? (await schoolToday(tx)),
  };
  assertOwnAttachmentKey(params.attachment_storage_key, schoolId);
  const ledger = await resolveLedger(
    tx,
    erpnext,
    schoolId,
    params.document_type,
    params.paid_from_account,
    acceptLanguage,
  );
  const payload = toErpNextPayload(params.document_type, params, schoolId, ledger);

  let doc: ErpNextExpenseDoc;
  try {
    const resource = ERPNEXT_RESOURCES[params.document_type];
    const response = await erpnext.post<{ data: ErpNextExpenseDoc }>(resource, payload, {
      acceptLanguage,
    });
    doc = response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, params.document_type, doc, params);

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "expense_cache",
    targetId: schoolId,
    newValues: {
      erpnext_doctype: ERPNEXT_DOCTYPES[params.document_type],
      erpnext_name: row.erpnext_name,
      category: row.category,
      vendor: row.vendor,
      amount_minor: row.amount_minor,
      currency: row.currency,
      erpnext_status: row.erpnext_status,
    },
  });

  return row;
}

export async function updateExpense(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  expenseId: string,
  params: UpdateExpenseParams,
  acceptLanguage?: string,
): Promise<ExpenseRow> {
  assertOwnAttachmentKey(params.attachment_storage_key, schoolId);
  const [before] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid
      AND (ec.id = ${expenseId}::uuid OR ec.erpnext_docname = ${expenseId})
  `;

  if (!before) {
    throw new CodedHttpException(404, ERROR_CODES.EXPENSE_NOT_FOUND, "Expense not found");
  }

  const documentType = before.document_type as ExpenseDocumentType;
  const erpnextName = before.erpnext_name as string;
  const resource = ERPNEXT_RESOURCES[documentType];
  const currencyMinorUnit = before.currency_minor_unit as number;
  if (before.erpnext_status !== "draft") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a draft expense can be changed; ERPNext keeps a posted one as it is",
    );
  }

  const createParams: DatedExpenseParams = {
    document_type: documentType,
    category: params.category ?? (before.category as string),
    vendor: params.vendor ?? (before.vendor as string),
    amount: params.amount ?? Number(before.amount_minor as number) / 10 ** currencyMinorUnit,
    currency: params.currency ?? (before.currency as string),
    description: params.description ?? (before.description as string | undefined),
    expense_date:
      params.expense_date ?? (before.expense_date as string | null) ?? (await schoolToday(tx)),
    attachment_storage_key:
      params.attachment_storage_key ?? (before.attachment_storage_key as string | undefined),
  };

  // A journal entry keeps the account it was paid from unless the change names another.
  const [stored] = await tx<{ paid_from: string | null }[]>`
    SELECT erpnext_payload->'accounts'->1->>'account' AS paid_from
    FROM app.expense_cache
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
  `;
  const ledger = await resolveLedger(
    tx,
    erpnext,
    schoolId,
    documentType,
    params.paid_from_account ?? stored?.paid_from ?? undefined,
    acceptLanguage,
  );
  const payload = toErpNextPayload(documentType, createParams, schoolId, ledger);

  let doc: ErpNextExpenseDoc;
  try {
    const response = await erpnext.put<{ data: ErpNextExpenseDoc }>(
      `${resource}/${encodeURIComponent(erpnextName)}`,
      payload,
      { acceptLanguage },
    );
    doc = response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }

  const row = await projectToCache(tx, schoolId, documentType, doc, createParams);

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "expense_cache",
    targetId: schoolId,
    oldValues: {
      erpnext_name: erpnextName,
      category: before.category as string,
      vendor: before.vendor as string,
      amount_minor: before.amount_minor as number,
      currency: before.currency as string,
      // A replaced receipt is a finance record: its file is kept, and this row is what ties it to
      // the expense (the orphan report treats a key named here as still referenced).
      attachment_storage_key: (before.attachment_storage_key as string | null) ?? null,
    },
    newValues: {
      erpnext_name: row.erpnext_name,
      category: row.category,
      vendor: row.vendor,
      amount_minor: row.amount_minor,
      currency: row.currency,
      attachment_storage_key: createParams.attachment_storage_key ?? null,
    },
  });

  return row;
}

/**
 * Post a draft expense to the ledger: ERPNext submits it (docstatus 1), its journal lines are
 * written, and it can no longer be edited, only cancelled in ERPNext. ERPNext's refusal (a closed
 * period, a missing account) comes back with its own message.
 */
export async function submitExpense(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  expenseId: string,
  acceptLanguage?: string,
  storage?: StorageService | null,
): Promise<ExpenseRow> {
  const [before] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid
      AND (ec.id = ${expenseId}::uuid OR ec.erpnext_docname = ${expenseId})
  `;
  if (!before) {
    throw new CodedHttpException(404, ERROR_CODES.EXPENSE_NOT_FOUND, "Expense not found");
  }
  if (before.erpnext_status !== "draft") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a draft expense can be posted",
    );
  }

  const documentType = before.document_type as ExpenseDocumentType;
  const erpnextName = before.erpnext_name as string;
  let doc: ErpNextExpenseDoc;
  try {
    // Frappe submits a draft whose docstatus is saved as 1, running the same validation as Submit.
    const response = await erpnext.put<{ data: ErpNextExpenseDoc }>(
      `${ERPNEXT_RESOURCES[documentType]}/${encodeURIComponent(erpnextName)}`,
      { docstatus: 1 },
      { acceptLanguage },
    );
    doc = response.data.data;
  } catch (error) {
    translateErpNextError(error);
  }

  const status = statusFromDocstatus(doc.docstatus);
  const [updated] = await tx<{ id: string }[]>`
    UPDATE app.expense_cache
    SET erpnext_status  = ${status},
        erpnext_payload = ${tx.json(doc as unknown as JSONValue)}::jsonb,
        last_synced_at  = CURRENT_TIMESTAMP,
        updated_at      = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
    RETURNING id
  `;

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "expense_cache",
    targetId: updated!.id,
    oldValues: { erpnext_name: erpnextName, erpnext_status: "draft" },
    newValues: { erpnext_name: erpnextName, erpnext_status: status },
  });

  return getExpense(tx, schoolId, updated!.id, storage);
}

/**
 * Delete a draft expense: its ERPNext draft is deleted (a draft was never posted, so there is
 * nothing to cancel), then its row. A posted or cancelled expense is a ledger record and answers
 * 409, also when ERPNext reports the draft was submitted there since the last sync. An ERPNext
 * draft already gone is not an error. Returns the receipt's
 * storage key, if any, for the caller to free once the delete has committed.
 */
export async function deleteExpense(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  expenseId: string,
  acceptLanguage?: string,
): Promise<{ attachmentStorageKey: string | null }> {
  const [before] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(CACHE_COLUMNS)}
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid
      AND (ec.id = ${expenseId}::uuid OR ec.erpnext_docname = ${expenseId})
    FOR UPDATE OF ec
  `;
  if (!before) {
    throw new CodedHttpException(404, ERROR_CODES.EXPENSE_NOT_FOUND, "Expense not found");
  }
  const notDraft = () =>
    new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a draft expense can be deleted; ERPNext keeps a posted one as it is",
    );
  if (before.erpnext_status !== "draft") throw notDraft();

  const id = before.id as string;
  const documentType = before.document_type as ExpenseDocumentType;
  const erpnextName = before.erpnext_name as string | null;
  if (erpnextName) {
    const path = `${ERPNEXT_RESOURCES[documentType]}/${encodeURIComponent(erpnextName)}`;
    let doc: ErpNextExpenseDoc | null = null;
    try {
      doc = (await erpnext.get<{ data: ErpNextExpenseDoc }>(path, { acceptLanguage })).data.data;
    } catch (error) {
      if (!isErpNextNotFound(error)) translateErpNextError(error);
    }
    // Submitted (or cancelled) in ERPNext since the last sync: a ledger record now, kept.
    if (doc && (doc.docstatus ?? 0) !== 0) throw notDraft();
    if (doc) {
      try {
        await erpnext.delete(path, { acceptLanguage });
      } catch (error) {
        if (!isErpNextNotFound(error)) translateErpNextError(error);
      }
    }
  }

  await tx`
    DELETE FROM app.expense_cache WHERE school_id = ${schoolId}::uuid AND id = ${id}::uuid
  `;

  const attachmentStorageKey = (before.attachment_storage_key as string | null) ?? null;
  await emitAuditLog(tx, {
    action: "delete",
    targetTable: "expense_cache",
    targetId: id,
    oldValues: {
      erpnext_doctype: ERPNEXT_DOCTYPES[documentType],
      erpnext_name: erpnextName,
      erpnext_status: "draft",
      category: before.category as string,
      vendor: before.vendor as string,
      amount_minor: Number(before.amount_minor as string | number),
      currency: before.currency as string,
      expense_date: before.expense_date as string,
      attachment_storage_key: attachmentStorageKey,
    },
  });

  return { attachmentStorageKey };
}

/**
 * Attach a staged upload to an expense. No transaction is held across object storage
 * (../../storage/staged-promotion.ts): HEAD the staged object; one short transaction finds the
 * expense and charges the quota; copy to permanent/; a second short transaction points the expense
 * at the copy; then the staged copy is dropped. A failure after the copy leaves an unreferenced
 * object, never an expense pointing at a missing one.
 */
export async function confirmAttachment(
  runTx: TxRunner,
  storage: StorageService,
  schoolId: string,
  expenseId: string,
  tempKey: string,
  /** Receives the promoted key, for the caller to hand to the malware scanner after commit (F-14). */
  uploadedKeys: string[] = [],
): Promise<ExpenseRow> {
  const { assertSchoolOwnedKey } = await import("../../../lib/storage/keys");
  const { buildPermanentKey } = await import("../../../lib/storage/keys");
  const { readStagedSize } = await import("../../../lib/storage/promote");
  const { copyStagedUploads, discardStagedUploads, reserveStorage } =
    await import("../../storage/staged-promotion");

  assertSchoolOwnedKey(tempKey, schoolId, "temp");

  const filename = tempKey.split("/").at(-1) ?? "attachment";
  const copy = {
    tempKey,
    permanentKey: buildPermanentKey(schoolId, crypto.randomUUID(), filename),
    sizeBytes: await readStagedSize(storage, tempKey),
  };

  const findExpense = async (tx: TransactionSql): Promise<string> => {
    const [before] = await tx<{ erpnext_name: string }[]>`
      SELECT ec.erpnext_docname AS erpnext_name
      FROM app.expense_cache AS ec
      WHERE ec.school_id = ${schoolId}::uuid
        AND (ec.id = ${expenseId}::uuid OR ec.erpnext_docname = ${expenseId})
    `;
    if (!before) {
      throw new CodedHttpException(404, ERROR_CODES.EXPENSE_NOT_FOUND, "Expense not found");
    }
    return before.erpnext_name;
  };

  await runTx(async (tx) => {
    await findExpense(tx);
    await reserveStorage(tx, copy.sizeBytes);
  });
  await copyStagedUploads(storage, runTx, [copy]);

  const row = await runTx(async (tx) => {
    const erpnextName = await findExpense(tx);
    const [previous] = await tx<{ id: string; attachment_storage_key: string | null }[]>`
      SELECT id, attachment_storage_key FROM app.expense_cache
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
    `;
    await tx`
      UPDATE app.expense_cache
      SET attachment_storage_key = ${copy.permanentKey},
          attachment_scan_status = 'scanning',
          updated_at = CURRENT_TIMESTAMP
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${erpnextName}
    `;
    // A replaced receipt is a finance record: its file is kept, and this row is what ties it to
    // the expense (the orphan report treats a key named here as still referenced).
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "expense_cache",
      targetId: previous!.id,
      oldValues: { attachment_storage_key: previous?.attachment_storage_key ?? null },
      newValues: { attachment_storage_key: copy.permanentKey },
    });

    // No URL yet: the file waits for its malware scan (F-14) and is served once it is clean.
    const [updated] = await tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(CACHE_COLUMNS)}
      FROM app.expense_cache AS ec
      JOIN app.currencies AS c ON c.id = ec.currency_id
      WHERE ec.school_id = ${schoolId}::uuid AND ec.erpnext_docname = ${erpnextName}
    `;
    return parseCacheRow(updated!, null);
  });
  uploadedKeys.push(copy.permanentKey);
  await discardStagedUploads(storage, [copy]);
  return row;
}

export async function getMonthlySummary(
  tx: TransactionSql,
  schoolId: string,
  year: number,
  month: number,
  documentType?: ExpenseDocumentType,
): Promise<{
  categories: {
    category: string;
    total_amount: string;
    total_amount_minor: number;
    count: number;
  }[];
  grand_total: string;
  grand_total_minor: number;
}> {
  const docTypeFilter = documentType ? tx` AND ec.document_type = ${documentType}::text` : tx``;

  const rows = await tx<Record<string, unknown>[]>`
    SELECT
      ec.category,
      sum(ec.amount_minor)::bigint AS amount_minor_total,
      count(*)::int AS count,
      c.minor_unit AS currency_minor_unit
    FROM app.expense_cache AS ec
    JOIN app.currencies AS c ON c.id = ec.currency_id
    WHERE ec.school_id = ${schoolId}::uuid
      AND extract(YEAR FROM ec.expense_date) = ${year}
      AND extract(MONTH FROM ec.expense_date) = ${month}
      ${docTypeFilter}
    GROUP BY ec.category, c.minor_unit
    ORDER BY ec.category
  `;

  let grandTotalMinor = 0n;

  const categories = rows.map((r) => {
    const totalMinor = BigInt(r.amount_minor_total as string);
    const minorUnit = r.currency_minor_unit as number;
    grandTotalMinor += totalMinor;
    return {
      category: r.category as string,
      total_amount: formatMinorUnits(totalMinor, minorUnit),
      total_amount_minor: Number(totalMinor),
      count: r.count as number,
    };
  });

  return {
    categories,
    grand_total: formatMinorUnits(grandTotalMinor, 3),
    grand_total_minor: Number(grandTotalMinor),
  };
}
