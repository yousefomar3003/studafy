/**
 * The school's bank accounts and their statement imports.
 *
 * A bank account is Studafy's row (app.bank_accounts, 000293) plus two ERPNext records: a Bank
 * Account and the GL ledger it is booked to. The ledger is either one the company already has (a
 * school's first account usually takes the "Bank" ledger its bank modes of payment deposit into, so
 * fee payments by transfer, cheque and card land on it) or a new one under the bank group.
 *
 * A statement import turns the bank's CSV or Excel export into submitted ERPNext Bank Transactions,
 * one per line, skipping lines already imported (app.bank_statement_lines.dedupe_key, 000294).
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode } from "../currency";

import {
  BANK_PAYMENT_MODES,
  callMethod,
  companyCurrency,
  createLedger,
  getAccount,
  getDoc,
  insertDoc,
  listDocs,
  listLedgers,
  resolveCompany,
  updateDoc,
} from "./erpnext";
import { MAX_STATEMENT_ROWS, parseStatement } from "./statement-parse";

import type { BankPaymentMode } from "./erpnext";
import type { ParsedStatementLine, StatementError, StatementMapping } from "./statement-parse";
import type { TenantErpNext } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

export interface BankAccountRow {
  id: string;
  bank_name: string;
  account_name: string;
  iban: string | null;
  account_number: string | null;
  currency: string;
  currency_minor_unit: number;
  gl_account: string;
  erpnext_bank_account: string;
  /** Archived: kept with its history, offered for no new statement import or mode of payment. */
  disabled: boolean;
  statement_mapping: StatementMapping | null;
  last_import: {
    imported_at: string;
    last_date: string | null;
    closing_balance: string | null;
  } | null;
  created_at: string;
}

const ROW_SELECT = `
  ba.id, ba.bank_name, ba.account_name, ba.iban, ba.account_number, ba.gl_account,
  ba.erpnext_bank_account, ba.disabled, ba.statement_mapping, ba.created_at,
  c.code AS currency, c.minor_unit AS currency_minor_unit,
  li.created_at AS last_imported_at, li.last_date::text AS last_import_date,
  li.closing_balance_minor AS last_closing_balance_minor
`;

const ROW_FROM = `
  app.bank_accounts AS ba
  JOIN app.currencies AS c ON c.id = ba.currency_id
  LEFT JOIN LATERAL (
    SELECT bsi.created_at, bsi.last_date, bsi.closing_balance_minor
    FROM app.bank_statement_imports AS bsi
    WHERE bsi.school_id = ba.school_id AND bsi.bank_account_id = ba.id
    ORDER BY bsi.created_at DESC
    LIMIT 1
  ) AS li ON true
`;

function toRow(row: Record<string, unknown>): BankAccountRow {
  const minorUnit = row.currency_minor_unit as number;
  const closing = row.last_closing_balance_minor as string | number | null;
  return {
    id: row.id as string,
    bank_name: row.bank_name as string,
    account_name: row.account_name as string,
    iban: (row.iban as string | null) ?? null,
    account_number: (row.account_number as string | null) ?? null,
    currency: row.currency as string,
    currency_minor_unit: minorUnit,
    gl_account: row.gl_account as string,
    erpnext_bank_account: row.erpnext_bank_account as string,
    disabled: row.disabled as boolean,
    statement_mapping: (row.statement_mapping as StatementMapping | null) ?? null,
    last_import: row.last_imported_at
      ? {
          imported_at: (row.last_imported_at as Date).toISOString(),
          last_date: (row.last_import_date as string | null) ?? null,
          closing_balance: closing === null ? null : formatMinorUnits(BigInt(closing), minorUnit),
        }
      : null,
    created_at: (row.created_at as Date).toISOString(),
  };
}

export async function listBankAccounts(
  tx: TransactionSql,
  schoolId: string,
): Promise<BankAccountRow[]> {
  const rows = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(ROW_SELECT)}
    FROM ${tx.unsafe(ROW_FROM)}
    WHERE ba.school_id = ${schoolId}::uuid
    ORDER BY ba.disabled, lower(ba.bank_name), lower(ba.account_name), ba.id
  `;
  return rows.map(toRow);
}

export async function getBankAccount(
  tx: TransactionSql,
  schoolId: string,
  bankAccountId: string,
): Promise<BankAccountRow> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(ROW_SELECT)}
    FROM ${tx.unsafe(ROW_FROM)}
    WHERE ba.school_id = ${schoolId}::uuid AND ba.id = ${bankAccountId}::uuid
  `;
  if (!row) {
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Bank account not found");
  }
  return toRow(row);
}

/** A disabled account keeps its history but takes nothing new: no statement, no mode of payment. */
function bankAccountDisabled(): CodedHttpException {
  return new CodedHttpException(
    409,
    ERROR_CODES.CONFLICT_STATE_MISMATCH,
    "This bank account is disabled; enable it first",
  );
}

/** An IBAN without spaces, upper case, or null when its ISO 13616 check digits are wrong. */
export function normalizeIban(value: string): string | null {
  const iban = value.replace(/\s+/gu, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/u.test(iban)) return null;
  const rearranged = `${iban.slice(4)}${iban.slice(0, 4)}`;
  let remainder = 0;
  for (const char of rearranged) {
    const digits = /[A-Z]/u.test(char) ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1 ? iban : null;
}

// ---------------------------------------------------------------------------
// Ledgers a bank account can use
// ---------------------------------------------------------------------------

export interface BankLedgerOption {
  name: string;
  account_name: string;
  account_currency: string | null;
  /** The ERPNext Bank Account already on this ledger, if any; choosing it adopts that record. */
  erpnext_bank_account: string | null;
  /** True when a Studafy bank account already uses this ledger. */
  in_use: boolean;
}

export interface BankLedgerOptions {
  company: string;
  currency: string;
  /**
   * The ledger the bank modes of payment (transfer, cheque, card) deposit fee payments into, or
   * null when none has one. A school's first bank account usually belongs on it.
   */
  payment_mode_ledger: string | null;
  ledgers: BankLedgerOption[];
}

export async function listBankLedgerOptions(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<BankLedgerOptions> {
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const [ledgers, bankAccounts, currency, used, modes] = await Promise.all([
    listLedgers(erpnext, company, [["account_type", "=", "Bank"]], acceptLanguage),
    listDocs<{ name: string; account: string | null }>(
      erpnext,
      "Bank Account",
      ["name", "account"],
      [
        ["company", "=", company],
        ["is_company_account", "=", 1],
      ],
      { acceptLanguage },
    ),
    companyCurrency(erpnext, company, acceptLanguage),
    tx<{ gl_account: string }[]>`
      SELECT gl_account FROM app.bank_accounts WHERE school_id = ${schoolId}::uuid
    `,
    bankModeAccounts(erpnext, company, acceptLanguage),
  ]);
  const usedLedgers = new Set(used.map((row) => row.gl_account));
  return {
    company,
    currency,
    payment_mode_ledger: paymentModeLedger(modes),
    ledgers: ledgers.map((ledger) => ({
      name: ledger.name,
      account_name: ledger.account_name || ledger.name,
      account_currency: ledger.account_currency ?? null,
      erpnext_bank_account:
        bankAccounts.find((account) => account.account === ledger.name)?.name ?? null,
      in_use: usedLedgers.has(ledger.name),
    })),
  };
}

// ---------------------------------------------------------------------------
// Where the bank modes of payment deposit
// ---------------------------------------------------------------------------

interface ModeOfPaymentDoc {
  name: string;
  accounts?: { name?: string; company: string; default_account: string | null }[];
}

/** Each bank Mode of Payment the site has, with its default account for the company (or null). */
async function bankModeAccounts(
  erpnext: TenantErpNext,
  company: string,
  acceptLanguage?: string,
): Promise<{ mode_of_payment: BankPaymentMode; default_account: string | null }[]> {
  const docs = await Promise.all(
    BANK_PAYMENT_MODES.map((mode) =>
      getDoc<ModeOfPaymentDoc>(erpnext, "Mode of Payment", mode, acceptLanguage),
    ),
  );
  return BANK_PAYMENT_MODES.flatMap((mode, index) => {
    const doc = docs[index];
    if (!doc) return [];
    const row = (doc.accounts ?? []).find((account) => account.company === company);
    return [{ mode_of_payment: mode, default_account: row?.default_account || null }];
  });
}

/** The ledger most bank modes deposit into; on a tie, the first mode's (provision.py order). */
function paymentModeLedger(modes: readonly { default_account: string | null }[]): string | null {
  const counts = new Map<string, number>();
  for (const mode of modes) {
    if (mode.default_account) {
      counts.set(mode.default_account, (counts.get(mode.default_account) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  for (const [ledger, count] of counts) {
    if (best === null || count > counts.get(best)!) best = ledger;
  }
  return best;
}

export interface PaymentModeAccount {
  mode_of_payment: BankPaymentMode;
  /** The ERPNext ledger payments in this mode are deposited into; null when none is set. */
  default_account: string | null;
  /** The school's bank account on that ledger, if it has one. */
  bank_account_id: string | null;
}

export async function listPaymentModeAccounts(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<{ company: string; modes: PaymentModeAccount[] }> {
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const [modes, accounts] = await Promise.all([
    bankModeAccounts(erpnext, company, acceptLanguage),
    tx<{ id: string; gl_account: string }[]>`
      SELECT id, gl_account FROM app.bank_accounts WHERE school_id = ${schoolId}::uuid
    `,
  ]);
  return {
    company,
    modes: modes.map((mode) => ({
      ...mode,
      bank_account_id:
        accounts.find((account) => account.gl_account === mode.default_account)?.id ?? null,
    })),
  };
}

/**
 * Point one bank Mode of Payment at one of the school's bank accounts: its Mode of Payment Account
 * default for the company becomes that account's ledger, so payments recorded in the mode from now
 * on are deposited there. Payments already recorded stay where they are.
 */
export async function setPaymentModeAccount(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  params: { mode_of_payment: BankPaymentMode; bank_account_id: string },
  acceptLanguage?: string,
): Promise<{ company: string; modes: PaymentModeAccount[] }> {
  const account = await getBankAccount(tx, schoolId, params.bank_account_id);
  if (account.disabled) throw bankAccountDisabled();
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const currency = await companyCurrency(erpnext, company, acceptLanguage);
  if (account.currency !== currency) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `Fee payments are recorded in ${currency}; that bank account is kept in ${account.currency}`,
    );
  }
  const mode = await getDoc<ModeOfPaymentDoc>(
    erpnext,
    "Mode of Payment",
    params.mode_of_payment,
    acceptLanguage,
  );
  if (!mode) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      `ERPNext has no ${params.mode_of_payment} mode of payment`,
    );
  }
  const rows = mode.accounts ?? [];
  const before = rows.find((row) => row.company === company)?.default_account || null;
  if (before !== account.gl_account) {
    // Every company's row is sent back: the table sent replaces the document's rows.
    const accounts = rows.some((row) => row.company === company)
      ? rows.map((row) =>
          row.company === company ? { ...row, default_account: account.gl_account } : row,
        )
      : [...rows, { company, default_account: account.gl_account }];
    await updateDoc(erpnext, "Mode of Payment", mode.name, { accounts }, acceptLanguage);
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "bank_accounts",
      targetId: account.id,
      oldValues: { mode_of_payment: params.mode_of_payment, default_account: before },
      newValues: { mode_of_payment: params.mode_of_payment, default_account: account.gl_account },
    });
  }
  return listPaymentModeAccounts(tx, erpnext, schoolId, acceptLanguage);
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreateBankAccountParams {
  bank_name: string;
  account_name: string;
  iban?: string;
  account_number?: string;
  currency?: string;
  /** An existing Bank ledger to book the account to; omitted, a new one is created. */
  gl_account?: string;
}

export async function createBankAccount(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  params: CreateBankAccountParams,
  acceptLanguage?: string,
): Promise<BankAccountRow> {
  const bankName = params.bank_name.trim();
  const accountName = params.account_name.trim();
  let iban: string | null = null;
  if (params.iban && params.iban.trim() !== "") {
    iban = normalizeIban(params.iban);
    if (!iban) {
      throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "The IBAN is not valid");
    }
  }
  const accountNumber = params.account_number?.trim() || null;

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

  // The ledger: the one chosen, checked; or a new one under the bank group.
  let ledger: string;
  if (params.gl_account) {
    const account = await getAccount(erpnext, params.gl_account, acceptLanguage);
    if (
      !account ||
      account.company !== company ||
      account.is_group ||
      account.disabled ||
      account.account_type !== "Bank"
    ) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        "Choose one of the company's bank ledgers",
      );
    }
    if (account.account_currency && account.account_currency.toUpperCase() !== currency.code) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        `That ledger is kept in ${account.account_currency}, not ${currency.code}`,
      );
    }
    ledger = account.name;
  } else {
    const created = await createLedger(
      erpnext,
      company,
      "Bank",
      `${bankName} - ${accountName}`.slice(0, 140),
      currency.code,
      acceptLanguage,
    );
    ledger = created.name;
  }

  const [taken] = await tx<{ id: string }[]>`
    SELECT id FROM app.bank_accounts
    WHERE school_id = ${schoolId}::uuid AND gl_account = ${ledger}
  `;
  if (taken) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      "Another bank account already uses that ledger",
    );
  }

  // ERPNext's Bank (by name), then its Bank Account. A Bank Account already on the ledger (made by an
  // earlier attempt, or before Studafy managed bank accounts) is adopted: ERPNext allows one per ledger.
  if (!(await getDoc(erpnext, "Bank", bankName, acceptLanguage))) {
    await insertDoc(erpnext, "Bank", { bank_name: bankName }, acceptLanguage);
  }
  const [existing] = await listDocs<{ name: string }>(
    erpnext,
    "Bank Account",
    ["name"],
    [["account", "=", ledger]],
    { acceptLanguage },
  );
  const erpnextBankAccount =
    existing?.name ??
    (
      await insertDoc<{ name: string }>(
        erpnext,
        "Bank Account",
        {
          account_name: accountName,
          bank: bankName,
          account: ledger,
          is_company_account: 1,
          company,
          ...(iban ? { iban } : {}),
          ...(accountNumber ? { bank_account_no: accountNumber } : {}),
        },
        acceptLanguage,
      )
    ).name;

  const [row] = await tx<{ id: string }[]>`
    INSERT INTO app.bank_accounts (
      school_id, bank_name, account_name, iban, account_number, currency_id, gl_account,
      erpnext_bank_account, created_by
    ) VALUES (
      ${schoolId}::uuid, ${bankName}, ${accountName}, ${iban}, ${accountNumber},
      ${currency.id}::uuid, ${ledger}, ${erpnextBankAccount}, ${userId}::uuid
    )
    ON CONFLICT (school_id, erpnext_bank_account) DO NOTHING
    RETURNING id
  `;
  if (!row) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_DUPLICATE_ENTRY,
      "That bank account is already set up",
    );
  }

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "bank_accounts",
    targetId: row.id,
    newValues: {
      bank_name: bankName,
      account_name: accountName,
      iban,
      currency: currency.code,
      gl_account: ledger,
      erpnext_bank_account: erpnextBankAccount,
    },
  });

  return getBankAccount(tx, schoolId, row.id);
}

// ---------------------------------------------------------------------------
// Edit, disable and enable
// ---------------------------------------------------------------------------

export interface UpdateBankAccountParams {
  bank_name?: string;
  account_name?: string;
  /** Empty clears it. */
  iban?: string;
  /** Empty clears it. */
  account_number?: string;
  disabled?: boolean;
}

/**
 * Change an account's descriptive details, or disable (archive) or enable it, in Studafy and on its
 * ERPNext Bank Account. The ledger, the currency and the ERPNext docname stay: statement lines,
 * Bank Transactions and cleared payments keep pointing at the same records.
 *
 * A disabled account keeps its statements and can still be reconciled, but takes no new import and
 * no mode of payment. One a bank mode of payment still deposits fee payments into cannot be
 * disabled: those payments would keep landing on an account nobody imports statements for.
 */
export async function updateBankAccount(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  bankAccountId: string,
  params: UpdateBankAccountParams,
  acceptLanguage?: string,
): Promise<BankAccountRow> {
  const before = await getBankAccount(tx, schoolId, bankAccountId);

  const next = {
    bank_name: params.bank_name?.trim() ?? before.bank_name,
    account_name: params.account_name?.trim() ?? before.account_name,
    iban: before.iban,
    account_number:
      params.account_number === undefined
        ? before.account_number
        : params.account_number.trim() || null,
    disabled: params.disabled ?? before.disabled,
  };
  if (params.iban !== undefined) {
    if (params.iban.trim() === "") {
      next.iban = null;
    } else {
      next.iban = normalizeIban(params.iban);
      if (!next.iban) {
        throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "The IBAN is not valid");
      }
    }
  }

  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => next[key] !== before[key],
  );
  if (changed.length === 0) return before;

  if (next.disabled && !before.disabled) {
    const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
    const modes = (await bankModeAccounts(erpnext, company, acceptLanguage)).filter(
      (mode) => mode.default_account === before.gl_account,
    );
    if (modes.length > 0) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_STATE_MISMATCH,
        `Fee payments by ${modes.map((mode) => mode.mode_of_payment).join(", ")} are deposited ` +
          "into this account; choose another account for them first",
      );
    }
  }

  // The ERPNext Bank Account first: if ERPNext refuses (an IBAN it rejects), nothing is saved.
  const erpnextChanges: Record<string, unknown> = {};
  if (changed.includes("bank_name")) {
    if (!(await getDoc(erpnext, "Bank", next.bank_name, acceptLanguage))) {
      await insertDoc(erpnext, "Bank", { bank_name: next.bank_name }, acceptLanguage);
    }
    erpnextChanges.bank = next.bank_name;
  }
  if (changed.includes("account_name")) erpnextChanges.account_name = next.account_name;
  // ERPNext clears a field sent empty.
  if (changed.includes("iban")) erpnextChanges.iban = next.iban ?? "";
  if (changed.includes("account_number"))
    erpnextChanges.bank_account_no = next.account_number ?? "";
  if (changed.includes("disabled")) erpnextChanges.disabled = next.disabled ? 1 : 0;
  await updateDoc(
    erpnext,
    "Bank Account",
    before.erpnext_bank_account,
    erpnextChanges,
    acceptLanguage,
  );

  await tx`
    UPDATE app.bank_accounts
    SET bank_name = ${next.bank_name},
        account_name = ${next.account_name},
        iban = ${next.iban},
        account_number = ${next.account_number},
        disabled = ${next.disabled},
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${bankAccountId}::uuid
  `;

  const oldValues: Record<string, JSONValue> = {};
  const newValues: Record<string, JSONValue> = {};
  for (const key of changed) {
    oldValues[key] = before[key];
    newValues[key] = next[key];
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "bank_accounts",
    targetId: bankAccountId,
    oldValues,
    newValues,
  });

  return getBankAccount(tx, schoolId, bankAccountId);
}

// ---------------------------------------------------------------------------
// Statement mapping
// ---------------------------------------------------------------------------

export async function saveStatementMapping(
  tx: TransactionSql,
  schoolId: string,
  bankAccountId: string,
  mapping: StatementMapping,
): Promise<BankAccountRow> {
  const before = await getBankAccount(tx, schoolId, bankAccountId);
  await tx`
    UPDATE app.bank_accounts
    SET statement_mapping = ${tx.json(mapping as unknown as JSONValue)}::jsonb,
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${bankAccountId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "bank_accounts",
    targetId: bankAccountId,
    oldValues: { statement_mapping: (before.statement_mapping ?? null) as unknown as JSONValue },
    newValues: { statement_mapping: mapping as unknown as JSONValue },
  });
  return getBankAccount(tx, schoolId, bankAccountId);
}

// ---------------------------------------------------------------------------
// Statement import
// ---------------------------------------------------------------------------

export interface StatementUpload {
  file_name: string;
  rows: string[][];
  mapping: StatementMapping;
}

export interface StatementPreviewLine {
  row: number;
  date: string;
  description: string;
  reference: string | null;
  deposit: string;
  withdrawal: string;
  balance: string | null;
  /** Already imported (this file before, or an overlapping statement): skipped on import. */
  duplicate: boolean;
}

export interface StatementPreview {
  /** 1-based row the column headers were read from (found near the top if not where the mapping said). */
  header_row: number;
  lines: StatementPreviewLine[];
  errors: StatementError[];
  line_count: number;
  new_count: number;
  duplicate_count: number;
  skipped_rows: number;
  first_date: string | null;
  last_date: string | null;
  closing_balance: string | null;
  total_deposits: string;
  total_withdrawals: string;
}

interface ParsedUpload {
  account: BankAccountRow;
  headerRow: number;
  lines: ParsedStatementLine[];
  errors: StatementError[];
  skipped: number;
  firstDate: string | null;
  lastDate: string | null;
  closingMinor: bigint | null;
  existing: Set<string>;
}

async function parseUpload(
  tx: TransactionSql,
  schoolId: string,
  bankAccountId: string,
  upload: StatementUpload,
): Promise<ParsedUpload> {
  const account = await getBankAccount(tx, schoolId, bankAccountId);
  if (account.disabled) throw bankAccountDisabled();
  if (upload.rows.length > MAX_STATEMENT_ROWS + upload.mapping.header_row) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `A statement can have at most ${MAX_STATEMENT_ROWS} lines; split the file`,
    );
  }
  const parsed = parseStatement(upload.rows, upload.mapping, {
    bankAccountId,
    minorUnit: account.currency_minor_unit,
  });
  const keys = parsed.lines.map((line) => line.dedupe_key);
  const existingRows =
    keys.length === 0
      ? []
      : await tx<{ dedupe_key: string }[]>`
          SELECT dedupe_key FROM app.bank_statement_lines
          WHERE school_id = ${schoolId}::uuid AND bank_account_id = ${bankAccountId}::uuid
            AND dedupe_key = ANY(${keys}::text[])
        `;
  return {
    account,
    headerRow: parsed.header_row,
    lines: parsed.lines,
    errors: parsed.errors,
    skipped: parsed.skipped_rows,
    firstDate: parsed.first_date,
    lastDate: parsed.last_date,
    closingMinor: parsed.closing_balance_minor,
    existing: new Set(existingRows.map((row) => row.dedupe_key)),
  };
}

function previewOf(parsed: ParsedUpload): StatementPreview {
  const minorUnit = parsed.account.currency_minor_unit;
  const money = (minor: bigint) => formatMinorUnits(minor, minorUnit);
  let deposits = 0n;
  let withdrawals = 0n;
  const lines = parsed.lines.map((line) => {
    deposits += line.deposit_minor;
    withdrawals += line.withdrawal_minor;
    return {
      row: line.row,
      date: line.date,
      description: line.description,
      reference: line.reference,
      deposit: money(line.deposit_minor),
      withdrawal: money(line.withdrawal_minor),
      balance: line.balance_minor === null ? null : money(line.balance_minor),
      duplicate: parsed.existing.has(line.dedupe_key),
    };
  });
  const duplicates = lines.filter((line) => line.duplicate).length;
  return {
    header_row: parsed.headerRow,
    lines,
    errors: parsed.errors,
    line_count: lines.length,
    new_count: lines.length - duplicates,
    duplicate_count: duplicates,
    skipped_rows: parsed.skipped,
    first_date: parsed.firstDate,
    last_date: parsed.lastDate,
    closing_balance: parsed.closingMinor === null ? null : money(parsed.closingMinor),
    total_deposits: money(deposits),
    total_withdrawals: money(withdrawals),
  };
}

/** What an import would do, without doing it: every line, the errors, and which are already in. */
export async function previewStatement(
  tx: TransactionSql,
  schoolId: string,
  bankAccountId: string,
  upload: StatementUpload,
): Promise<StatementPreview> {
  return previewOf(await parseUpload(tx, schoolId, bankAccountId, upload));
}

export interface StatementImportResult {
  import_id: string | null;
  line_count: number;
  created_count: number;
  duplicate_count: number;
  first_date: string | null;
  last_date: string | null;
  closing_balance: string | null;
}

/** Bank Transactions per ERPNext insert_many call (it refuses more than 200). */
const INSERT_BATCH = 100;

/**
 * Import a statement: refuse a file with errors, skip lines already imported, create the rest as
 * submitted ERPNext Bank Transactions (adopting any an earlier failed attempt already created, by
 * transaction_id), record them, and save the mapping for the next upload.
 */
export async function importStatement(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  bankAccountId: string,
  upload: StatementUpload,
  acceptLanguage?: string,
): Promise<StatementImportResult> {
  const parsed = await parseUpload(tx, schoolId, bankAccountId, upload);
  if (parsed.errors.length > 0) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `The statement has ${parsed.errors.length} error(s); fix them and upload it again`,
    );
  }
  const { account } = parsed;
  const minorUnit = account.currency_minor_unit;
  const fresh = parsed.lines.filter((line) => !parsed.existing.has(line.dedupe_key));
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const major = (minor: bigint) => Number(formatMinorUnits(minor, minorUnit));

  // Lines an earlier attempt created in ERPNext before its own transaction rolled back.
  const created = new Map<string, string>();
  const lookUp = async (keys: string[]) => {
    for (let start = 0; start < keys.length; start += INSERT_BATCH) {
      const found = await listDocs<{ name: string; transaction_id: string }>(
        erpnext,
        "Bank Transaction",
        ["name", "transaction_id"],
        [
          ["bank_account", "=", account.erpnext_bank_account],
          ["transaction_id", "in", keys.slice(start, start + INSERT_BATCH)],
          ["docstatus", "=", 1],
        ],
        { acceptLanguage, limit: INSERT_BATCH * 2 },
      );
      for (const doc of found) created.set(doc.transaction_id, doc.name);
    }
  };
  await lookUp(fresh.map((line) => line.dedupe_key));

  const missing = fresh.filter((line) => !created.has(line.dedupe_key));
  for (let start = 0; start < missing.length; start += INSERT_BATCH) {
    const batch = missing.slice(start, start + INSERT_BATCH);
    await callMethod(
      erpnext,
      "frappe.client.insert_many",
      {
        docs: batch.map((line) => ({
          doctype: "Bank Transaction",
          date: line.date,
          bank_account: account.erpnext_bank_account,
          company,
          currency: account.currency,
          description: line.description,
          reference_number: line.reference ?? undefined,
          transaction_id: line.dedupe_key,
          deposit: major(line.deposit_minor),
          withdrawal: major(line.withdrawal_minor),
          docstatus: 1,
        })),
      },
      acceptLanguage,
    );
  }
  if (missing.length > 0) await lookUp(missing.map((line) => line.dedupe_key));
  const unaccounted = fresh.filter((line) => !created.has(line.dedupe_key));
  if (unaccounted.length > 0) {
    throw new CodedHttpException(
      502,
      ERROR_CODES.ERPNEXT_UNAVAILABLE,
      "ERPNext did not record every statement line; import the statement again",
    );
  }

  if (fresh.length === 0) {
    await rememberMapping(tx, schoolId, account, {
      ...upload.mapping,
      header_row: parsed.headerRow,
    });
    return {
      import_id: null,
      line_count: parsed.lines.length,
      created_count: 0,
      duplicate_count: parsed.lines.length,
      first_date: parsed.firstDate,
      last_date: parsed.lastDate,
      closing_balance:
        parsed.closingMinor === null ? null : formatMinorUnits(parsed.closingMinor, minorUnit),
    };
  }

  const [imported] = await tx<{ id: string }[]>`
    INSERT INTO app.bank_statement_imports (
      school_id, bank_account_id, file_name, imported_by, line_count, created_count,
      duplicate_count, first_date, last_date, closing_balance_minor
    ) VALUES (
      ${schoolId}::uuid, ${bankAccountId}::uuid, ${upload.file_name.trim().slice(0, 255)},
      ${userId}::uuid, ${parsed.lines.length}, ${fresh.length},
      ${parsed.lines.length - fresh.length}, ${parsed.firstDate}::date, ${parsed.lastDate}::date,
      ${parsed.closingMinor === null ? null : parsed.closingMinor.toString()}::bigint
    )
    RETURNING id
  `;
  // ON CONFLICT: a concurrent import of the same file got there first; its rows stand.
  for (const line of fresh) {
    await tx`
      INSERT INTO app.bank_statement_lines (
        school_id, bank_account_id, import_id, line_number, line_date, description, reference,
        deposit_minor, withdrawal_minor, balance_minor, dedupe_key, erpnext_bank_transaction
      ) VALUES (
        ${schoolId}::uuid, ${bankAccountId}::uuid, ${imported!.id}::uuid, ${line.row},
        ${line.date}::date, ${line.description}, ${line.reference},
        ${line.deposit_minor.toString()}::bigint, ${line.withdrawal_minor.toString()}::bigint,
        ${line.balance_minor === null ? null : line.balance_minor.toString()}::bigint,
        ${line.dedupe_key}, ${created.get(line.dedupe_key)!}
      )
      ON CONFLICT (school_id, bank_account_id, dedupe_key) DO NOTHING
    `;
  }
  await rememberMapping(tx, schoolId, account, {
    ...upload.mapping,
    header_row: parsed.headerRow,
  });

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "bank_statement_imports",
    targetId: imported!.id,
    newValues: {
      bank_account_id: bankAccountId,
      file_name: upload.file_name,
      line_count: parsed.lines.length,
      created_count: fresh.length,
      duplicate_count: parsed.lines.length - fresh.length,
      first_date: parsed.firstDate,
      last_date: parsed.lastDate,
    },
  });

  return {
    import_id: imported!.id,
    line_count: parsed.lines.length,
    created_count: fresh.length,
    duplicate_count: parsed.lines.length - fresh.length,
    first_date: parsed.firstDate,
    last_date: parsed.lastDate,
    closing_balance:
      parsed.closingMinor === null ? null : formatMinorUnits(parsed.closingMinor, minorUnit),
  };
}

/** The mapping that just read a statement cleanly becomes the account's saved one. */
async function rememberMapping(
  tx: TransactionSql,
  schoolId: string,
  account: BankAccountRow,
  mapping: StatementMapping,
): Promise<void> {
  await tx`
    UPDATE app.bank_accounts
    SET statement_mapping = ${tx.json(mapping as unknown as JSONValue)}::jsonb,
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${account.id}::uuid
  `;
}
