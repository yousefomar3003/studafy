/**
 * Student opening balances (000288): what a family owed the school before it moved to Studafy,
 * posted to ERPNext as submitted opening Sales Invoices.
 *
 * The API stages a batch (an uploaded Excel file, or one amount entered by hand) in
 * app.opening_balance_import_rows and, once confirmed, queues `generate-opening-balance-invoices`
 * for it. This job posts every row still `pending`, one at a time, each in its own transaction:
 *
 *   - the Customer is the student's, made sure of exactly as billing does (ensureStudentCustomer);
 *   - the invoice is `is_opening: "Yes"` with one "Opening Balance" line booked to ERPNext's
 *     Temporary Opening account (provision.py ensure_opening_balance_setup), so it is a receivable
 *     the family owes but never this year's income;
 *   - its idempotency key is the row's, derived from the balance's content (API side), and goes
 *     through the same claim-check as every other invoice (QA-022, the
 *     custom_studafy_idempotency_key field and app.erpnext_id_mappings): a row posted by an earlier
 *     attempt, or by an earlier upload of the same file, is adopted, never posted twice.
 *
 * Dates: the original due date is kept when ERPNext can post on it (on or before today, inside a
 * fiscal year it has), so the aging report ages the debt from when it really fell due; otherwise
 * the invoice is posted today and falls due on the original date if that is later, else today.
 */

import { ERROR_CODES } from "@studafy/constants";

import { withSystemTenantTx } from "../../db/tenant-tx";

import { resolveSchoolCredentials } from "./credential-resolver";
import { ErpNextClient, ErpNextError } from "./erpnext-client";
import {
  CodedError,
  findInvoiceByKey,
  getCurrencyRef,
  INVOICE_IDEMPOTENCY_FIELD,
  projectToCache,
  schoolToday,
  type ErpNextSalesInvoiceDoc,
} from "./invoice.service";
import { ensureStudentCustomer, loadStudentCustomerIdentity } from "./student-customer";

import type { Sql, TransactionSql } from "postgres";

/** The Fee Category (and so Item code) every opening balance is billed under. */
export const OPENING_BALANCE_FEE_CATEGORY = "Opening Balance";
const SALES_INVOICE_PATH = "/api/resource/Sales%20Invoice";

export interface OpeningBalanceContext {
  company: string;
  temporaryAccount: string;
  currencyCode: string;
  minorUnit: number;
  today: string;
  fiscalYears: readonly { start: string; end: string }[];
}

export interface OpeningBalanceRow {
  id: string;
  student_id: string;
  amount_minor: bigint;
  description: string | null;
  original_due_date: string | null;
  idempotency_key: string;
}

export interface OpeningBalanceRunResult {
  total: number;
  created: number;
  alreadyExisted: number;
  failed: number;
}

/**
 * The posting and due dates of an opening invoice. ERPNext refuses a due date before the posting
 * date and a posting date outside its fiscal years.
 */
export function openingInvoiceDates(
  originalDueDate: string | null,
  today: string,
  fiscalYears: readonly { start: string; end: string }[],
): { posting_date: string; due_date: string } {
  if (!originalDueDate) return { posting_date: today, due_date: today };
  const postable =
    originalDueDate <= today &&
    fiscalYears.some((year) => year.start <= originalDueDate && originalDueDate <= year.end);
  if (postable) return { posting_date: originalDueDate, due_date: originalDueDate };
  return { posting_date: today, due_date: originalDueDate > today ? originalDueDate : today };
}

/** The ERPNext document for one opening balance. Exported for tests: it is this module's contract. */
export function openingInvoicePayload(
  schoolId: string,
  customer: string,
  row: OpeningBalanceRow,
  context: OpeningBalanceContext,
): Record<string, unknown> {
  const dates = openingInvoiceDates(row.original_due_date, context.today, context.fiscalYears);
  const rate = Number(row.amount_minor) / 10 ** context.minorUnit;
  const text = row.description?.trim() || "Previous balance";
  const original = row.original_due_date ? ` (originally due ${row.original_due_date})` : "";
  return {
    customer,
    company: context.company,
    currency: context.currencyCode,
    is_opening: "Yes",
    posting_date: dates.posting_date,
    // Without it ERPNext replaces posting_date with today's date on save.
    set_posting_time: 1,
    due_date: dates.due_date,
    disable_rounded_total: 1,
    custom_school_id: schoolId,
    [INVOICE_IDEMPOTENCY_FIELD]: row.idempotency_key,
    remarks: `Studafy opening balance${original}: ${text}`.slice(0, 500),
    items: [
      {
        item_code: OPENING_BALANCE_FEE_CATEGORY,
        item_name: OPENING_BALANCE_FEE_CATEGORY,
        description: text,
        qty: 1,
        rate,
        income_account: context.temporaryAccount,
      },
    ],
    docstatus: 1,
  };
}

/** Make sure the "Opening Balance" Fee Category (and its Item) exists. Idempotent. */
export async function ensureOpeningBalanceFeeCategory(client: ErpNextClient): Promise<void> {
  const path = `/api/resource/Fee%20Category/${encodeURIComponent(OPENING_BALANCE_FEE_CATEGORY)}`;
  try {
    await client.get(path);
    return;
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
  try {
    await client.post("/api/resource/Fee%20Category", {
      category_name: OPENING_BALANCE_FEE_CATEGORY,
      description: "What a family owed before the school moved to Studafy",
    });
  } catch (error) {
    if ((error as { status?: number }).status !== 409) throw error;
  }
}

function listPath(doctype: string, filters: unknown[], fields: string[], limit = 50): string {
  return (
    `/api/resource/${encodeURIComponent(doctype)}?filters=${encodeURIComponent(JSON.stringify(filters))}` +
    `&fields=${encodeURIComponent(JSON.stringify(fields))}&limit_page_length=${limit}`
  );
}

/** The school's company, its Temporary Opening account, its fiscal years and the batch currency. */
export async function loadOpeningBalanceContext(
  tx: TransactionSql,
  client: ErpNextClient,
  schoolId: string,
  currencyCode: string,
): Promise<OpeningBalanceContext> {
  const [site] = await tx<{ erpnext_company_id: string | null }[]>`
    SELECT erpnext_company_id FROM app.erpnext_site_configs WHERE school_id = ${schoolId}::uuid
  `;
  let company = site?.erpnext_company_id ?? null;
  if (!company) {
    const companies = await client.get<{ data: { name: string }[] }>(
      listPath("Company", [], ["name"], 2),
    );
    if (companies.data.data.length === 1) company = companies.data.data[0]!.name;
  }
  if (!company) {
    throw new CodedError(503, ERROR_CODES.ERPNEXT_NOT_CONFIGURED, "No ERPNext company for school");
  }
  const accounts = await client.get<{ data: { name: string }[] }>(
    listPath(
      "Account",
      [
        ["company", "=", company],
        ["account_type", "=", "Temporary"],
        ["is_group", "=", 0],
        ["disabled", "=", 0],
      ],
      ["name"],
      1,
    ),
  );
  const temporaryAccount = accounts.data.data[0]?.name;
  if (!temporaryAccount) {
    throw new CodedError(
      503,
      ERROR_CODES.ERPNEXT_NOT_CONFIGURED,
      `ERPNext company ${company} has no Temporary Opening account; re-run provision.py setup`,
    );
  }
  const years = await client.get<{ data: { year_start_date: string; year_end_date: string }[] }>(
    listPath("Fiscal Year", [["disabled", "=", 0]], ["year_start_date", "year_end_date"], 100),
  );
  const currency = await getCurrencyRef(tx, currencyCode);
  return {
    company,
    temporaryAccount,
    currencyCode: currency.code,
    minorUnit: currency.minorUnit,
    today: await schoolToday(tx),
    fiscalYears: years.data.data.map((year) => ({
      start: year.year_start_date,
      end: year.year_end_date,
    })),
  };
}

/**
 * Post one opening balance, or adopt the invoice an earlier attempt or upload posted for it.
 * Runs on the caller's system tenant transaction.
 */
export async function postOpeningBalance(
  tx: TransactionSql,
  schoolId: string,
  client: ErpNextClient,
  context: OpeningBalanceContext,
  row: OpeningBalanceRow,
): Promise<{ status: "created" | "already_exists"; docname: string }> {
  const key = row.idempotency_key;
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-invoice:${key}`}, 0))`;

  const [mapped] = await tx<{ erpnext_docname: string | null }[]>`
    SELECT erpnext_docname FROM app.erpnext_id_mappings
    WHERE school_id = ${schoolId}::uuid
      AND entity = 'invoice'::app.finance_entity_type
      AND studafy_id = ${key}::uuid
  `;
  if (mapped?.erpnext_docname) return { status: "already_exists", docname: mapped.erpnext_docname };

  const student = await loadStudentCustomerIdentity(tx, schoolId, row.student_id);
  let doc: ErpNextSalesInvoiceDoc;
  let status: "created" | "already_exists" = "created";
  try {
    const earlier = await findInvoiceByKey(client, key);
    if (earlier) {
      doc = earlier;
      status = "already_exists";
    } else {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-customer:${schoolId}:${row.student_id}`}, 0))`;
      const customer = await ensureStudentCustomer(client, student);
      try {
        const response = await client.post<{ data: ErpNextSalesInvoiceDoc }>(
          SALES_INVOICE_PATH,
          openingInvoicePayload(schoolId, customer, row, context),
        );
        doc = response.data.data;
      } catch (error) {
        const raced = error instanceof ErpNextError && error.status === 409;
        const adopted = raced ? await findInvoiceByKey(client, key) : null;
        if (!adopted) throw error;
        doc = adopted;
        status = "already_exists";
      }
    }
  } catch (error) {
    if (error instanceof ErpNextError) {
      throw new CodedError(error.status, ERROR_CODES.INVOICE_GENERATION_FAILED, error.message);
    }
    throw error;
  }

  const cached = await projectToCache(tx, schoolId, doc, {
    studentId: row.student_id,
    currencyCode: context.currencyCode,
    idempotencyKey: key,
    academicYearId: null,
  });
  return { status, docname: cached.erpnext_docname };
}

async function setImportStatus(
  sql: Sql,
  schoolId: string,
  importId: string,
  status: "processing" | "completed" | "failed",
): Promise<void> {
  await withSystemTenantTx(
    sql,
    { schoolId },
    (tx) => tx`
      UPDATE app.opening_balance_imports
      SET status = ${status},
          completed_at = CASE WHEN ${status} = 'processing' THEN completed_at ELSE CURRENT_TIMESTAMP END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
        AND status <> 'validated'
    `,
  );
}

async function recordOutcome(
  sql: Sql,
  schoolId: string,
  importId: string,
  rowId: string,
  outcome: "created" | "already_existed" | "failed",
  docname: string | null,
  error: string | null,
): Promise<void> {
  await withSystemTenantTx(sql, { schoolId }, async (tx) => {
    const updated = await tx`
      UPDATE app.opening_balance_import_rows
      SET outcome = ${outcome}, erpnext_docname = ${docname},
          error_message = ${error === null ? null : error.slice(0, 1000)},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${rowId}::uuid AND school_id = ${schoolId}::uuid AND outcome = 'pending'
    `;
    if (updated.count === 0) return;
    const column =
      outcome === "created"
        ? tx`created_count = created_count + 1`
        : outcome === "already_existed"
          ? tx`already_existed_count = already_existed_count + 1`
          : tx`failed_count = failed_count + 1`;
    await tx`
      UPDATE app.opening_balance_imports
      SET ${column}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
    `;
  });
}

/**
 * Post every pending row of an import. Resumable: a retry only sees rows still pending. One row's
 * failure is recorded on it and never stops the rest; a failure to reach ERPNext at all (no
 * credentials, no Temporary Opening account) throws, leaving the rows pending for the retry.
 */
export async function processOpeningBalanceImport(
  sql: Sql,
  schoolId: string,
  importId: string,
  envBaseUrl: string | undefined,
  envApiKey: string | undefined,
  isFinalAttempt = true,
): Promise<OpeningBalanceRunResult> {
  try {
    const setup = await withSystemTenantTx(sql, { schoolId }, async (tx) => {
      const [batch] = await tx<{ currency_code: string; status: string }[]>`
        SELECT c.code AS currency_code, i.status
        FROM app.opening_balance_imports AS i
        JOIN app.currencies AS c ON c.id = i.currency_id
        WHERE i.id = ${importId}::uuid AND i.school_id = ${schoolId}::uuid
      `;
      if (!batch || batch.status === "validated") return null;
      const rows = await tx<(Omit<OpeningBalanceRow, "amount_minor"> & { amount_minor: string })[]>`
        SELECT id, student_id, amount_minor::text AS amount_minor, description,
               original_due_date::text AS original_due_date, idempotency_key
        FROM app.opening_balance_import_rows
        WHERE import_id = ${importId}::uuid AND school_id = ${schoolId}::uuid
          AND outcome = 'pending'
        ORDER BY line_number
      `;
      const credentials = await resolveSchoolCredentials(tx, schoolId, envBaseUrl, envApiKey);
      const client = new ErpNextClient(credentials);
      const context =
        rows.length === 0
          ? null
          : await loadOpeningBalanceContext(tx, client, schoolId, batch.currency_code);
      if (context) await ensureOpeningBalanceFeeCategory(client);
      return {
        client,
        context,
        rows: rows.map((row) => ({ ...row, amount_minor: BigInt(row.amount_minor) })),
      };
    });
    if (!setup) return { total: 0, created: 0, alreadyExisted: 0, failed: 0 };

    await setImportStatus(sql, schoolId, importId, "processing");
    const result: OpeningBalanceRunResult = {
      total: setup.rows.length,
      created: 0,
      alreadyExisted: 0,
      failed: 0,
    };
    for (const row of setup.rows) {
      try {
        const posted = await withSystemTenantTx(sql, { schoolId }, (tx) =>
          postOpeningBalance(tx, schoolId, setup.client, setup.context!, row),
        );
        const outcome = posted.status === "created" ? "created" : "already_existed";
        await recordOutcome(sql, schoolId, importId, row.id, outcome, posted.docname, null);
        if (outcome === "created") result.created += 1;
        else result.alreadyExisted += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        await recordOutcome(sql, schoolId, importId, row.id, "failed", null, message);
        result.failed += 1;
      }
    }
    await setImportStatus(sql, schoolId, importId, "completed");
    return result;
  } catch (error) {
    if (isFinalAttempt) {
      await setImportStatus(sql, schoolId, importId, "failed").catch(() => undefined);
    }
    throw error;
  }
}
