/**
 * The school's ledger opening entry (000288): starting balances of its cash, bank and other
 * balance-sheet accounts on the go-live date, posted to ERPNext as one submitted Journal Entry with
 * is_opening = "Yes" (voucher type "Opening Entry").
 *
 * Schools never log in to ERPNext, so the accountant enters the balances in Studafy: the form lists
 * the company's leaf balance-sheet accounts, read from ERPNext like the expense form's
 * (`GET /api/finance/expenses/accounts`). Receivable and payable accounts are left out: ERPNext needs
 * a party on every such line, and families' balances are the student opening balances' business.
 *
 * Posted once per school. A row is written (`posting`) and committed before ERPNext is called, so
 * a second request is refused by the unique index rather than posting twice; its id is the Journal
 * Entry's reference number (cheque_no), so an answer lost to a timeout is found again by reading
 * ERPNext rather than guessed. Reversal cancels the entry in ERPNext and frees the slot.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, toMinorUnits } from "../currency";
import { erpNextDefinitelyDidNotWrite, translateErpNextError } from "../erpnext-errors";

import { schoolCurrency, type Actor } from "./service";

import type { Database } from "../../../db/client";
import type { TenantErpNext } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

const JOURNAL_ENTRY_PATH = "/api/resource/Journal%20Entry";

export interface LedgerAccountOption {
  name: string;
  account_name: string;
  account_type: string | null;
  root_type: string | null;
}

export interface LedgerOpeningLine {
  account: string;
  debit: string;
  debit_minor: number;
  credit: string;
  credit_minor: number;
}

export interface LedgerOpeningEntry {
  id: string;
  status: "posting" | "posted" | "failed" | "cancelled";
  posting_date: string;
  currency: string;
  currency_minor_unit: number;
  total: string;
  total_minor: number;
  lines: LedgerOpeningLine[];
  remark: string | null;
  erpnext_docname: string | null;
  created_by: string;
  created_at: string;
  posted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface LedgerOpeningLineInput {
  account: string;
  debit?: number;
  credit?: number;
}

/** A reference ERPNext keeps on the entry, so Studafy can find it again. */
export function ledgerOpeningReference(entryId: string): string {
  return `studafy-opening:${entryId}`;
}

/**
 * The lines in minor units, merged per account, and their totals. Throws unless every line has
 * exactly one side, the account appears in `allowed` (when given), and debits equal credits.
 */
export function balanceLedgerLines(
  lines: readonly LedgerOpeningLineInput[],
  minorUnit: number,
): { lines: { account: string; debit_minor: bigint; credit_minor: bigint }[]; total: bigint } {
  const invalid = (message: string): never => {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, message);
  };
  const merged = new Map<string, { debit_minor: bigint; credit_minor: bigint }>();
  for (const line of lines) {
    const debit = toMinorUnits(line.debit ?? 0, minorUnit);
    const credit = toMinorUnits(line.credit ?? 0, minorUnit);
    if (debit < 0n || credit < 0n) invalid(`${line.account}: amounts cannot be negative`);
    if (debit > 0n && credit > 0n) invalid(`${line.account}: a line is a debit or a credit`);
    if (debit === 0n && credit === 0n) continue;
    const entry = merged.get(line.account) ?? { debit_minor: 0n, credit_minor: 0n };
    entry.debit_minor += debit;
    entry.credit_minor += credit;
    merged.set(line.account, entry);
  }
  const result = [...merged].map(([account, sides]) => {
    // An account debited and credited nets to one side.
    const net = sides.debit_minor - sides.credit_minor;
    return { account, debit_minor: net > 0n ? net : 0n, credit_minor: net < 0n ? -net : 0n };
  });
  const debit = result.reduce((sum, line) => sum + line.debit_minor, 0n);
  const credit = result.reduce((sum, line) => sum + line.credit_minor, 0n);
  if (debit === 0n) invalid("Enter at least one balance");
  if (debit !== credit) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.LEDGER_OPENING_UNBALANCED,
      `Debits (${formatMinorUnits(debit, minorUnit)}) and credits ` +
        `(${formatMinorUnits(credit, minorUnit)}) must be equal`,
    );
  }
  return {
    lines: result.filter((line) => line.debit_minor + line.credit_minor > 0n),
    total: debit,
  };
}

async function companyOf(tx: TransactionSql, schoolId: string): Promise<string> {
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

/** The company's leaf balance-sheet accounts a line may use. */
export async function listLedgerAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<LedgerAccountOption[]> {
  const query = new URLSearchParams({
    fields: JSON.stringify(["name", "account_name", "account_type", "root_type"]),
    filters: JSON.stringify([
      ["company", "=", company],
      ["is_group", "=", 0],
      ["disabled", "=", 0],
      ["report_type", "=", "Balance Sheet"],
      ["account_type", "not in", ["Receivable", "Payable", "Stock"]],
    ]),
    order_by: "root_type asc, name asc",
    limit_page_length: "1000",
  });
  try {
    const response = await erpnext.get<{ data?: LedgerAccountOption[] }>(
      `/api/resource/Account?${query.toString()}`,
      { acceptLanguage },
    );
    return (response.data.data ?? []).map((account) => ({
      name: account.name,
      account_name: account.account_name || account.name,
      account_type: account.account_type || null,
      root_type: account.root_type || null,
    }));
  } catch (error) {
    return translateErpNextError(error);
  }
}

interface EntryRecord {
  id: string;
  status: LedgerOpeningEntry["status"];
  posting_date: string;
  currency: string;
  minor_unit: number;
  total_debit_minor: string;
  lines: { account: string; debit_minor: string; credit_minor: string }[];
  remark: string | null;
  erpnext_docname: string | null;
  created_by: string;
  created_at: Date;
  posted_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
}

function toEntry(row: EntryRecord): LedgerOpeningEntry {
  const unit = row.minor_unit;
  return {
    id: row.id,
    status: row.status,
    posting_date: row.posting_date,
    currency: row.currency,
    currency_minor_unit: unit,
    total: formatMinorUnits(BigInt(row.total_debit_minor), unit),
    total_minor: Number(row.total_debit_minor),
    lines: row.lines.map((line) => ({
      account: line.account,
      debit: formatMinorUnits(BigInt(line.debit_minor), unit),
      debit_minor: Number(line.debit_minor),
      credit: formatMinorUnits(BigInt(line.credit_minor), unit),
      credit_minor: Number(line.credit_minor),
    })),
    remark: row.remark,
    erpnext_docname: row.erpnext_docname,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    posted_at: row.posted_at?.toISOString() ?? null,
    cancelled_at: row.cancelled_at?.toISOString() ?? null,
    cancel_reason: row.cancel_reason,
  };
}

async function entries(tx: TransactionSql, schoolId: string, id?: string): Promise<EntryRecord[]> {
  return tx<EntryRecord[]>`
    SELECT e.id, e.status, e.posting_date::text AS posting_date, c.code AS currency, c.minor_unit,
           e.total_debit_minor::text AS total_debit_minor, e.lines, e.remark, e.erpnext_docname,
           e.created_by, e.created_at, e.posted_at, e.cancelled_at, e.cancel_reason
    FROM app.ledger_opening_entries AS e
    JOIN app.currencies AS c ON c.id = e.currency_id
    WHERE e.school_id = ${schoolId}::uuid ${id ? tx`AND e.id = ${id}::uuid` : tx``}
    ORDER BY e.created_at DESC
    LIMIT 20
  `;
}

/** The Journal Entry ERPNext has under this entry's reference, if any. */
async function findPosted(
  erpnext: TenantErpNext,
  entryId: string,
): Promise<{ name: string; docstatus: number } | null> {
  const query = new URLSearchParams({
    fields: JSON.stringify(["name", "docstatus"]),
    filters: JSON.stringify([["cheque_no", "=", ledgerOpeningReference(entryId)]]),
    limit_page_length: "5",
  });
  const response = await erpnext.get<{ data?: { name: string; docstatus: number }[] }>(
    `${JOURNAL_ENTRY_PATH}?${query.toString()}`,
  );
  return (response.data.data ?? []).find((row) => row.docstatus === 1) ?? null;
}

/**
 * Settle an entry left `posting` by a request that lost ERPNext's answer: posted if ERPNext has it,
 * failed if not (after a minute, so a request still in flight is not overtaken).
 */
async function settlePosting(
  database: Database,
  actor: Actor,
  erpnext: TenantErpNext,
): Promise<void> {
  const [stuck] = await withTenantTx(
    database,
    actor,
    (tx) => tx<{ id: string; created_at: Date }[]>`
      SELECT id, created_at FROM app.ledger_opening_entries
      WHERE school_id = ${actor.schoolId}::uuid AND status = 'posting'
    `,
  );
  if (!stuck || Date.now() - stuck.created_at.getTime() < 60_000) return;
  let found: { name: string } | null;
  try {
    found = await findPosted(erpnext, stuck.id);
  } catch {
    return;
  }
  await withTenantTx(database, actor, async (tx) => {
    await tx`
      UPDATE app.ledger_opening_entries
      SET status = ${found ? "posted" : "failed"}, erpnext_docname = ${found?.name ?? null},
          posted_at = ${found ? new Date() : null}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${stuck.id}::uuid AND school_id = ${actor.schoolId}::uuid AND status = 'posting'
    `;
  });
}

export async function getLedgerOpening(
  database: Database,
  actor: Actor,
  erpnext: TenantErpNext,
  acceptLanguage?: string,
): Promise<{
  company: string;
  currency: string;
  currency_minor_unit: number;
  accounts: LedgerAccountOption[];
  entry: LedgerOpeningEntry | null;
  history: LedgerOpeningEntry[];
}> {
  await settlePosting(database, actor, erpnext);
  const { company, currency, rows } = await withTenantTx(database, actor, async (tx) => ({
    company: await companyOf(tx, actor.schoolId),
    currency: await schoolCurrency(tx, actor.schoolId),
    rows: await entries(tx, actor.schoolId),
  }));
  const history = rows.map(toEntry);
  return {
    company,
    currency: currency.code,
    currency_minor_unit: currency.minorUnit,
    accounts: await listLedgerAccounts(erpnext, company, acceptLanguage),
    entry: history.find((entry) => entry.status === "posted" || entry.status === "posting") ?? null,
    history,
  };
}

/** Post the school's opening Journal Entry. */
export async function postLedgerOpening(
  database: Database,
  actor: Actor,
  erpnext: TenantErpNext,
  body: { posting_date?: string; remark?: string | null; lines: LedgerOpeningLineInput[] },
  acceptLanguage?: string,
): Promise<LedgerOpeningEntry> {
  const staged = await withTenantTx(database, actor, async (tx) => {
    const currency = await schoolCurrency(tx, actor.schoolId);
    const company = await companyOf(tx, actor.schoolId);
    const balanced = balanceLedgerLines(body.lines, currency.minorUnit);
    const postingDate = body.posting_date ?? (await schoolToday(tx));
    const [live] = await tx<{ id: string }[]>`
      SELECT id FROM app.ledger_opening_entries
      WHERE school_id = ${actor.schoolId}::uuid AND status IN ('posting', 'posted')
    `;
    if (live) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.LEDGER_OPENING_ALREADY_POSTED,
        "The ledger opening entry is already posted; reverse it before posting a new one",
      );
    }
    const lines = balanced.lines.map((line) => ({
      account: line.account,
      debit_minor: line.debit_minor.toString(),
      credit_minor: line.credit_minor.toString(),
    }));
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.ledger_opening_entries (
        school_id, status, posting_date, currency_id, total_debit_minor, lines, remark, created_by
      ) VALUES (
        ${actor.schoolId}::uuid, 'posting', ${postingDate}::date, ${currency.id}::uuid,
        ${balanced.total.toString()}::bigint, ${tx.json(lines as unknown as JSONValue)}::jsonb,
        ${body.remark?.trim() || null}, ${actor.userId}::uuid
      )
      RETURNING id
    `;
    return { id: row!.id, company, currency, postingDate, balanced };
  }).catch((error: unknown) => {
    // Two posts at once: the unique index refused the second.
    if ((error as { code?: string }).code === "23505") {
      throw new CodedHttpException(
        409,
        ERROR_CODES.LEDGER_OPENING_ALREADY_POSTED,
        "The ledger opening entry is already posted; reverse it before posting a new one",
      );
    }
    throw error;
  });

  const unit = staged.currency.minorUnit;
  const reference = ledgerOpeningReference(staged.id);
  const payload = {
    voucher_type: "Opening Entry",
    is_opening: "Yes",
    company: staged.company,
    posting_date: staged.postingDate,
    cheque_no: reference,
    cheque_date: staged.postingDate,
    user_remark: body.remark?.trim() || "Opening balances (Studafy)",
    custom_school_id: actor.schoolId,
    accounts: staged.balanced.lines.map((line) => ({
      account: line.account,
      debit_in_account_currency: formatMinorUnits(line.debit_minor, unit),
      credit_in_account_currency: formatMinorUnits(line.credit_minor, unit),
    })),
    docstatus: 1,
  };

  let docname: string;
  try {
    const response = await erpnext.post<{ data: { name: string } }>(JOURNAL_ENTRY_PATH, payload, {
      acceptLanguage,
    });
    docname = response.data.data.name;
  } catch (error) {
    if (erpNextDefinitelyDidNotWrite(error)) {
      await withTenantTx(
        database,
        actor,
        (tx) => tx`
        UPDATE app.ledger_opening_entries SET status = 'failed', updated_at = CURRENT_TIMESTAMP
        WHERE id = ${staged.id}::uuid AND school_id = ${actor.schoolId}::uuid
      `,
      );
    }
    // Otherwise it stays `posting`; the next read finds it in ERPNext or marks it failed.
    return translateErpNextError(error);
  }

  return withTenantTx(database, actor, async (tx) => {
    await tx`
      UPDATE app.ledger_opening_entries
      SET status = 'posted', erpnext_docname = ${docname}, posted_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${staged.id}::uuid AND school_id = ${actor.schoolId}::uuid
    `;
    await emitAuditLog(tx, {
      action: "insert",
      targetTable: "ledger_opening_entries",
      targetId: staged.id,
      newValues: {
        erpnext_docname: docname,
        posting_date: staged.postingDate,
        total_minor: staged.balanced.total.toString(),
        currency: staged.currency.code,
        lines: staged.balanced.lines.length,
      },
    });
    const [row] = await entries(tx, actor.schoolId, staged.id);
    return toEntry(row!);
  });
}

/** Reverse the posted entry: cancelled in ERPNext, kept here as cancelled with the reason. */
export async function reverseLedgerOpening(
  database: Database,
  actor: Actor,
  erpnext: TenantErpNext,
  entryId: string,
  reason: string,
  acceptLanguage?: string,
): Promise<LedgerOpeningEntry> {
  const [current] = await withTenantTx(database, actor, (tx) =>
    entries(tx, actor.schoolId, entryId),
  );
  if (!current || current.status !== "posted" || !current.erpnext_docname) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.LEDGER_OPENING_NOT_FOUND,
      "No posted ledger opening entry to reverse",
    );
  }
  try {
    await erpnext.post(
      "/api/method/frappe.client.cancel",
      { doctype: "Journal Entry", name: current.erpnext_docname },
      { acceptLanguage },
    );
  } catch (error) {
    // Already cancelled in ERPNext (an earlier attempt whose answer was lost) is what we wanted.
    const doc = await erpnext
      .get<{ data: { docstatus: number } }>(
        `${JOURNAL_ENTRY_PATH}/${encodeURIComponent(current.erpnext_docname)}`,
      )
      .catch(() => null);
    if (doc?.data.data.docstatus !== 2) translateErpNextError(error);
  }
  return withTenantTx(database, actor, async (tx) => {
    await tx`
      UPDATE app.ledger_opening_entries
      SET status = 'cancelled', cancelled_by = ${actor.userId}::uuid,
          cancelled_at = CURRENT_TIMESTAMP, cancel_reason = ${reason.trim()},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${entryId}::uuid AND school_id = ${actor.schoolId}::uuid AND status = 'posted'
    `;
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "ledger_opening_entries",
      targetId: entryId,
      oldValues: { status: "posted" },
      newValues: {
        status: "cancelled",
        erpnext_docname: current.erpnext_docname,
        reason: reason.trim(),
      },
    });
    const [row] = await entries(tx, actor.schoolId, entryId);
    return toEntry(row!);
  });
}
