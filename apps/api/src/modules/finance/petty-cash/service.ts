/**
 * Petty cash boxes (app.petty_cash_boxes, 000295).
 *
 * Each box is its own ERPNext Cash ledger under the company's cash group; ERPNext's GL is its
 * balance and its statement. Studafy adds the custodian, the float limit and the cash counts.
 *
 *   - Top-up: a Journal Entry from one of the school's bank ledgers into the box.
 *   - Spending: an ordinary journal-entry expense paid from the box's ledger
 *     (../expenses, whose "paid from" list already offers every Cash ledger).
 *   - Count: what the custodian counted against the book balance on that date; a difference is
 *     posted to "Cash Over and Short" with the reason given.
 */

import { ERROR_CODES, SCHOOL_STAFF_ROLES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import {
  companyCurrency,
  createLedger,
  ensureBankingLedger,
  insertDoc,
  ledgerBalanceMinor,
  ledgerLines,
  resolveCompany,
} from "../banking/erpnext";
import { getBankAccount } from "../banking/service";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";

import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

export interface PettyCashBoxRow {
  id: string;
  name: string;
  gl_account: string;
  custodian: { id: string; display_name: string | null } | null;
  currency: string;
  currency_minor_unit: number;
  float_limit: string | null;
  is_active: boolean;
  /** ERPNext's balance of the box's ledger today; null when ERPNext could not be read. */
  balance: string | null;
  last_count: {
    count_date: string;
    counted: string;
    difference: string;
  } | null;
  created_at: string;
}

interface BoxRecord {
  id: string;
  name: string;
  gl_account: string;
  custodian_user_id: string | null;
  custodian_name: string | null;
  currency: string;
  currency_minor_unit: number;
  float_limit_minor: string | null;
  is_active: boolean;
  created_at: Date;
  last_count_date: string | null;
  last_counted_minor: string | null;
  last_difference_minor: string | null;
}

const BOX_QUERY = `
  SELECT b.id, b.name, b.gl_account, b.custodian_user_id, u.display_name AS custodian_name,
         c.code AS currency, c.minor_unit AS currency_minor_unit,
         b.float_limit_minor::text AS float_limit_minor, b.is_active, b.created_at,
         lc.count_date::text AS last_count_date, lc.counted_minor::text AS last_counted_minor,
         lc.difference_minor::text AS last_difference_minor
  FROM app.petty_cash_boxes AS b
  JOIN app.currencies AS c ON c.id = b.currency_id
  LEFT JOIN app.users AS u ON u.id = b.custodian_user_id AND u.school_id = b.school_id
  LEFT JOIN LATERAL (
    SELECT pc.count_date, pc.counted_minor, pc.difference_minor
    FROM app.petty_cash_counts AS pc
    WHERE pc.school_id = b.school_id AND pc.box_id = b.id
    ORDER BY pc.count_date DESC, pc.created_at DESC
    LIMIT 1
  ) AS lc ON true
`;

function toRow(record: BoxRecord, balanceMinor: bigint | null): PettyCashBoxRow {
  const minorUnit = record.currency_minor_unit;
  const money = (value: string | bigint) => formatMinorUnits(BigInt(value), minorUnit);
  return {
    id: record.id,
    name: record.name,
    gl_account: record.gl_account,
    custodian: record.custodian_user_id
      ? { id: record.custodian_user_id, display_name: record.custodian_name }
      : null,
    currency: record.currency,
    currency_minor_unit: minorUnit,
    float_limit: record.float_limit_minor === null ? null : money(record.float_limit_minor),
    is_active: record.is_active,
    balance: balanceMinor === null ? null : money(balanceMinor),
    last_count:
      record.last_count_date && record.last_counted_minor !== null
        ? {
            count_date: record.last_count_date,
            counted: money(record.last_counted_minor),
            difference: money(record.last_difference_minor ?? "0"),
          }
        : null,
    created_at: record.created_at.toISOString(),
  };
}

async function boxRecord(tx: TransactionSql, schoolId: string, boxId: string): Promise<BoxRecord> {
  const [record] = await tx<BoxRecord[]>`
    ${tx.unsafe(BOX_QUERY)}
    WHERE b.school_id = ${schoolId}::uuid AND b.id = ${boxId}::uuid
  `;
  if (!record) {
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Petty cash box not found");
  }
  return record;
}

async function balanceOrNull(
  erpnext: TenantErpNext,
  record: BoxRecord,
  date: string,
  acceptLanguage?: string,
): Promise<bigint | null> {
  try {
    return await ledgerBalanceMinor(
      erpnext,
      record.gl_account,
      date,
      record.currency_minor_unit,
      acceptLanguage,
    );
  } catch {
    // The list still shows the boxes when ERPNext is down; the balance column says it is unknown.
    return null;
  }
}

export async function listBoxes(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<PettyCashBoxRow[]> {
  const records = await tx<BoxRecord[]>`
    ${tx.unsafe(BOX_QUERY)}
    WHERE b.school_id = ${schoolId}::uuid
    ORDER BY b.is_active DESC, lower(b.name), b.id
  `;
  const today = await schoolToday(tx);
  const balances = await Promise.all(
    records.map((record) => balanceOrNull(erpnext, record, today, acceptLanguage)),
  );
  return records.map((record, index) => toRow(record, balances[index]!));
}

export async function getBox(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  boxId: string,
  acceptLanguage?: string,
): Promise<PettyCashBoxRow> {
  const record = await boxRecord(tx, schoolId, boxId);
  const today = await schoolToday(tx);
  return toRow(record, await balanceOrNull(erpnext, record, today, acceptLanguage));
}

/** The staff member named, refused unless they hold a school staff role here. */
async function assertStaff(tx: TransactionSql, schoolId: string, userId: string): Promise<void> {
  const [row] = await tx<{ found: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM app.user_roles AS ur
      JOIN app.users AS u ON u.id = ur.user_id AND u.school_id = ur.school_id
      WHERE ur.school_id = ${schoolId}::uuid AND ur.user_id = ${userId}::uuid
        AND ur.role::text = ANY(${[...SCHOOL_STAFF_ROLES]}::text[])
        AND u.status <> 'archived'
    ) AS found
  `;
  if (!row?.found) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The custodian must be a member of the school's staff",
    );
  }
}

export interface CustodianOption {
  id: string;
  display_name: string;
}

/** Staff who can keep a box: everyone holding a school staff role, by name. */
export async function listCustodianOptions(
  tx: TransactionSql,
  schoolId: string,
): Promise<CustodianOption[]> {
  return tx<CustodianOption[]>`
    SELECT u.id, coalesce(u.display_name, u.email, u.id::text) AS display_name
    FROM app.users AS u
    WHERE u.school_id = ${schoolId}::uuid AND u.status <> 'archived'
      AND EXISTS (
        SELECT 1 FROM app.user_roles AS ur
        WHERE ur.school_id = u.school_id AND ur.user_id = u.id
          AND ur.role::text = ANY(${[...SCHOOL_STAFF_ROLES]}::text[])
      )
    ORDER BY lower(coalesce(u.display_name, u.email, '')), u.id
    LIMIT 500
  `;
}

export interface CreateBoxParams {
  name: string;
  custodian_user_id?: string | null;
  float_limit?: number | null;
  currency?: string;
}

function positiveMinor(amount: number, minorUnit: number, label: string): bigint {
  const value = toMinorUnits(amount, minorUnit);
  if (value <= 0n || Math.abs(Number(value) / 10 ** minorUnit - amount) > 1e-9) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `${label} must be a positive amount with at most ${minorUnit} decimals`,
    );
  }
  return value;
}

export async function createBox(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  params: CreateBoxParams,
  acceptLanguage?: string,
): Promise<PettyCashBoxRow> {
  const name = params.name.trim();
  if (params.custodian_user_id) await assertStaff(tx, schoolId, params.custodian_user_id);
  const [taken] = await tx<{ id: string }[]>`
    SELECT id FROM app.petty_cash_boxes
    WHERE school_id = ${schoolId}::uuid AND lower(name) = lower(${name})
  `;
  if (taken) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      "A petty cash box already has that name",
    );
  }

  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const currencyCode = (
    params.currency ?? (await companyCurrency(erpnext, company, acceptLanguage))
  ).toUpperCase();
  const currency = await getCurrencyByCode(tx, currencyCode);
  if (!currency) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `Unknown currency: ${currencyCode}`,
    );
  }
  const floatLimit =
    params.float_limit === null || params.float_limit === undefined
      ? null
      : positiveMinor(params.float_limit, currency.minorUnit, "The float limit");

  const ledger = await createLedger(
    erpnext,
    company,
    "Cash",
    `Petty Cash - ${name}`.slice(0, 140),
    currency.code,
    acceptLanguage,
  );

  const [row] = await tx<{ id: string }[]>`
    INSERT INTO app.petty_cash_boxes (
      school_id, name, gl_account, custodian_user_id, currency_id, float_limit_minor, created_by
    ) VALUES (
      ${schoolId}::uuid, ${name}, ${ledger.name}, ${params.custodian_user_id || null}::uuid,
      ${currency.id}::uuid, ${floatLimit === null ? null : floatLimit.toString()}::bigint,
      ${userId}::uuid
    )
    ON CONFLICT (school_id, gl_account) DO NOTHING
    RETURNING id
  `;
  if (!row) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      "Another petty cash box already uses that ledger",
    );
  }

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "petty_cash_boxes",
    targetId: row.id,
    newValues: {
      name,
      gl_account: ledger.name,
      custodian_user_id: params.custodian_user_id ?? null,
      float_limit_minor: floatLimit === null ? null : Number(floatLimit),
      currency: currency.code,
    },
  });

  return getBox(tx, erpnext, schoolId, row.id, acceptLanguage);
}

export interface UpdateBoxParams {
  custodian_user_id?: string | null;
  float_limit?: number | null;
  is_active?: boolean;
}

export async function updateBox(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  boxId: string,
  params: UpdateBoxParams,
  acceptLanguage?: string,
): Promise<PettyCashBoxRow> {
  const before = await boxRecord(tx, schoolId, boxId);
  if (params.custodian_user_id) await assertStaff(tx, schoolId, params.custodian_user_id);
  const floatLimit =
    params.float_limit === undefined
      ? undefined
      : params.float_limit === null
        ? null
        : positiveMinor(params.float_limit, before.currency_minor_unit, "The float limit");

  await tx`
    UPDATE app.petty_cash_boxes
    SET custodian_user_id = ${
      params.custodian_user_id === undefined ? before.custodian_user_id : params.custodian_user_id
    }::uuid,
        float_limit_minor = ${
          floatLimit === undefined
            ? before.float_limit_minor
            : floatLimit === null
              ? null
              : floatLimit.toString()
        }::bigint,
        is_active = ${params.is_active ?? before.is_active},
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${boxId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "petty_cash_boxes",
    targetId: boxId,
    oldValues: {
      custodian_user_id: before.custodian_user_id,
      float_limit_minor:
        before.float_limit_minor === null ? null : Number(before.float_limit_minor),
      is_active: before.is_active,
    },
    newValues: {
      custodian_user_id:
        params.custodian_user_id === undefined
          ? before.custodian_user_id
          : params.custodian_user_id,
      float_limit_minor:
        floatLimit === undefined
          ? before.float_limit_minor === null
            ? null
            : Number(before.float_limit_minor)
          : floatLimit === null
            ? null
            : Number(floatLimit),
      is_active: params.is_active ?? before.is_active,
    },
  });
  return getBox(tx, erpnext, schoolId, boxId, acceptLanguage);
}

// ---------------------------------------------------------------------------
// Top-up
// ---------------------------------------------------------------------------

export interface TopUpParams {
  bank_account_id: string;
  amount: number;
  posting_date?: string;
  reference?: string;
  remarks?: string;
}

export interface JournalResult {
  journal_entry: string;
  box: PettyCashBoxRow;
}

/** A submitted Journal Entry between two ledgers of the company. */
async function postJournal(
  erpnext: TenantErpNext,
  company: string,
  postingDate: string,
  remark: string,
  debitAccount: string,
  creditAccount: string,
  amount: string,
  reference: string | undefined,
  acceptLanguage?: string,
): Promise<string> {
  const value = Number(amount);
  const doc = await insertDoc<{ name: string }>(
    erpnext,
    "Journal Entry",
    {
      company,
      voucher_type: "Journal Entry",
      posting_date: postingDate,
      user_remark: remark.slice(0, 1000),
      ...(reference ? { cheque_no: reference.slice(0, 140), cheque_date: postingDate } : {}),
      accounts: [
        { account: debitAccount, debit_in_account_currency: value },
        { account: creditAccount, credit_in_account_currency: value },
      ],
      docstatus: 1,
    },
    acceptLanguage,
  );
  return doc.name;
}

/**
 * Move cash from a bank account into the box: the bank ledger is credited, the box debited. Refused
 * when the box would then hold more than its float limit.
 */
export async function topUpBox(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  boxId: string,
  params: TopUpParams,
  acceptLanguage?: string,
): Promise<JournalResult> {
  const record = await boxRecord(tx, schoolId, boxId);
  if (!record.is_active) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "This petty cash box is closed",
    );
  }
  const bank = await getBankAccount(tx, schoolId, params.bank_account_id);
  if (bank.currency !== record.currency) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `The bank account is in ${bank.currency}; the box is in ${record.currency}`,
    );
  }
  const minorUnit = record.currency_minor_unit;
  const amount = positiveMinor(params.amount, minorUnit, "The amount");
  const postingDate = params.posting_date ?? (await schoolToday(tx));

  if (record.float_limit_minor !== null) {
    const balance = await ledgerBalanceMinor(
      erpnext,
      record.gl_account,
      postingDate,
      minorUnit,
      acceptLanguage,
    );
    const limit = BigInt(record.float_limit_minor);
    if (balance + amount > limit) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_STATE_MISMATCH,
        `The box would hold ${formatMinorUnits(balance + amount, minorUnit)}, more than its float ` +
          `limit of ${formatMinorUnits(limit, minorUnit)}; top up at most ` +
          `${formatMinorUnits(limit > balance ? limit - balance : 0n, minorUnit)}`,
      );
    }
  }

  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const remark = [`Petty cash top-up: ${record.name}`, params.remarks?.trim()]
    .filter(Boolean)
    .join(" - ");
  const journalEntry = await postJournal(
    erpnext,
    company,
    postingDate,
    remark,
    record.gl_account,
    bank.gl_account,
    formatMinorUnits(amount, minorUnit),
    params.reference?.trim() || undefined,
    acceptLanguage,
  );

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "petty_cash_boxes",
    targetId: boxId,
    newValues: {
      event: "top_up",
      journal_entry: journalEntry,
      amount_minor: Number(amount),
      from_bank_account_id: bank.id,
      posting_date: postingDate,
    },
  });

  return {
    journal_entry: journalEntry,
    box: await getBox(tx, erpnext, schoolId, boxId, acceptLanguage),
  };
}

// ---------------------------------------------------------------------------
// Cash count
// ---------------------------------------------------------------------------

export interface CountParams {
  counted_amount: number;
  count_date?: string;
  reason?: string;
}

export interface CountRow {
  id: string;
  count_date: string;
  counted: string;
  book: string;
  difference: string;
  reason: string | null;
  journal_entry: string | null;
  counted_by: { id: string; display_name: string | null } | null;
  created_at: string;
}

function countRow(row: Record<string, unknown>, minorUnit: number): CountRow {
  const money = (value: unknown) => formatMinorUnits(BigInt(value as string), minorUnit);
  return {
    id: row.id as string,
    count_date: row.count_date as string,
    counted: money(row.counted_minor),
    book: money(row.book_minor),
    difference: money(row.difference_minor),
    reason: (row.reason as string | null) ?? null,
    journal_entry: (row.journal_entry as string | null) ?? null,
    counted_by: row.counted_by
      ? {
          id: row.counted_by as string,
          display_name: (row.counted_by_name as string | null) ?? null,
        }
      : null,
    created_at: (row.created_at as Date).toISOString(),
  };
}

const COUNT_SELECT = `
  SELECT pc.id, pc.count_date::text AS count_date, pc.counted_minor::text AS counted_minor,
         pc.book_minor::text AS book_minor, pc.difference_minor::text AS difference_minor,
         pc.reason, pc.journal_entry, pc.counted_by, u.display_name AS counted_by_name, pc.created_at
  FROM app.petty_cash_counts AS pc
  LEFT JOIN app.users AS u ON u.id = pc.counted_by AND u.school_id = pc.school_id
`;

export async function listCounts(
  tx: TransactionSql,
  schoolId: string,
  boxId: string,
): Promise<CountRow[]> {
  const record = await boxRecord(tx, schoolId, boxId);
  const rows = await tx<Record<string, unknown>[]>`
    ${tx.unsafe(COUNT_SELECT)}
    WHERE pc.school_id = ${schoolId}::uuid AND pc.box_id = ${boxId}::uuid
    ORDER BY pc.count_date DESC, pc.created_at DESC
    LIMIT 200
  `;
  return rows.map((row) => countRow(row, record.currency_minor_unit));
}

/**
 * Record a cash count. The book balance is ERPNext's on the count date; a shortage is posted Dr Cash
 * Over and Short, Cr the box, an overage the other way round, and needs a reason.
 */
export async function recordCount(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  boxId: string,
  params: CountParams,
  acceptLanguage?: string,
): Promise<CountRow> {
  const record = await boxRecord(tx, schoolId, boxId);
  const minorUnit = record.currency_minor_unit;
  const counted = toMinorUnits(params.counted_amount, minorUnit);
  if (counted < 0n || Math.abs(Number(counted) / 10 ** minorUnit - params.counted_amount) > 1e-9) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `The counted amount must be zero or more, with at most ${minorUnit} decimals`,
    );
  }
  const countDate = params.count_date ?? (await schoolToday(tx));
  const book = await ledgerBalanceMinor(
    erpnext,
    record.gl_account,
    countDate,
    minorUnit,
    acceptLanguage,
  );
  const difference = counted - book;
  const reason = params.reason?.trim() || null;

  let journalEntry: string | null = null;
  if (difference !== 0n) {
    if (!reason) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        "Give the reason the count differs from the books",
      );
    }
    const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
    const overShort = await ensureBankingLedger(erpnext, company, "cashOverShort", acceptLanguage);
    const shortage = difference < 0n;
    journalEntry = await postJournal(
      erpnext,
      company,
      countDate,
      `Petty cash count ${shortage ? "shortage" : "overage"}: ${record.name} - ${reason}`,
      shortage ? overShort : record.gl_account,
      shortage ? record.gl_account : overShort,
      formatMinorUnits(shortage ? -difference : difference, minorUnit),
      undefined,
      acceptLanguage,
    );
  }

  const [inserted] = await tx<{ id: string }[]>`
    INSERT INTO app.petty_cash_counts (
      school_id, box_id, count_date, counted_minor, book_minor, difference_minor, reason,
      journal_entry, counted_by
    ) VALUES (
      ${schoolId}::uuid, ${boxId}::uuid, ${countDate}::date, ${counted.toString()}::bigint,
      ${book.toString()}::bigint, ${difference.toString()}::bigint, ${reason}, ${journalEntry},
      ${userId}::uuid
    )
    RETURNING id
  `;
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "petty_cash_counts",
    targetId: inserted!.id,
    newValues: {
      box_id: boxId,
      count_date: countDate,
      counted_minor: Number(counted),
      book_minor: Number(book),
      difference_minor: Number(difference),
      reason,
      journal_entry: journalEntry,
    },
  });

  const [row] = await tx<Record<string, unknown>[]>`
    ${tx.unsafe(COUNT_SELECT)}
    WHERE pc.school_id = ${schoolId}::uuid AND pc.id = ${inserted!.id}::uuid
  `;
  return countRow(row!, minorUnit);
}

// ---------------------------------------------------------------------------
// Statement
// ---------------------------------------------------------------------------

export interface StatementRow {
  posting_date: string;
  voucher_type: string;
  voucher_no: string;
  description: string;
  money_in: string;
  money_out: string;
  balance: string;
}

export interface BoxStatement {
  box_id: string;
  name: string;
  gl_account: string;
  currency: string;
  currency_minor_unit: number;
  from_date: string;
  to_date: string;
  opening_balance: string;
  total_in: string;
  total_out: string;
  closing_balance: string;
  rows: StatementRow[];
}

/** ERPNext's GL remark ("Note: ...\nReference #...") on one line, without its "Note:" prefix. */
function describe(remarks: string | null, against: string | null): string {
  const text = (remarks ?? "")
    .replace(/^\s*Note:\s*/u, "")
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" - ");
  return text || (against ?? "");
}

function dayBefore(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

/** The box's ledger between two dates: opening balance, every movement with a running balance, closing. */
export async function getBoxStatement(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  boxId: string,
  range: { from_date?: string; to_date?: string },
  acceptLanguage?: string,
): Promise<BoxStatement> {
  const record = await boxRecord(tx, schoolId, boxId);
  const minorUnit = record.currency_minor_unit;
  const toDate = range.to_date ?? (await schoolToday(tx));
  const fromDate = range.from_date ?? `${toDate.slice(0, 7)}-01`;
  if (fromDate > toDate) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "The start date is after the end date",
    );
  }
  const [opening, lines] = await Promise.all([
    ledgerBalanceMinor(erpnext, record.gl_account, dayBefore(fromDate), minorUnit, acceptLanguage),
    ledgerLines(erpnext, record.gl_account, fromDate, toDate, acceptLanguage),
  ]);
  const money = (value: bigint) => formatMinorUnits(value, minorUnit);
  let running = opening;
  let totalIn = 0n;
  let totalOut = 0n;
  const rows = lines.map((line) => {
    const moneyIn = toMinorUnits(Number(line.debit_in_account_currency ?? 0), minorUnit);
    const moneyOut = toMinorUnits(Number(line.credit_in_account_currency ?? 0), minorUnit);
    running += moneyIn - moneyOut;
    totalIn += moneyIn;
    totalOut += moneyOut;
    return {
      posting_date: line.posting_date,
      voucher_type: line.voucher_type,
      voucher_no: line.voucher_no,
      description: describe(line.remarks, line.against),
      money_in: money(moneyIn),
      money_out: money(moneyOut),
      balance: money(running),
    };
  });
  return {
    box_id: record.id,
    name: record.name,
    gl_account: record.gl_account,
    currency: record.currency,
    currency_minor_unit: minorUnit,
    from_date: fromDate,
    to_date: toDate,
    opening_balance: money(opening),
    total_in: money(totalIn),
    total_out: money(totalOut),
    closing_balance: money(running),
    rows,
  };
}
