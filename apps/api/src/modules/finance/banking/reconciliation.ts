/**
 * Bank reconciliation: imported statement lines (ERPNext Bank Transactions) against the book entries
 * on the account's ledger (Payment and Journal Entries ERPNext has not cleared yet).
 *
 * ERPNext does the reconciling. Both lists are ERPNext's own (bank_reconciliation_tool's
 * get_bank_transactions and the "Bank Reconciliation Statement" report); a confirmed match goes
 * through its reconcile_vouchers, which allocates the line to the vouchers and sets their clearance
 * dates; a quick entry (bank charges, interest) goes through its create_journal_entry_bts, which
 * posts the Journal Entry and reconciles it in one step. Studafy only suggests (./matching.ts),
 * checks that every document named belongs to this school's account, and audits.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, toMinorUnits } from "../currency";

import {
  BANKING_LEDGERS,
  callMethod,
  ensureBankingLedger,
  getAccount,
  getDoc,
  listLedgers,
  resolveCompany,
} from "./erpnext";
import { suggestMatches } from "./matching";
import { getBankAccount } from "./service";

import type { MatchEntry, MatchLine, MatchReason } from "./matching";
import type { BankAccountRow } from "./service";
import type { TenantErpNext } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

const TOOL = "erpnext.accounts.doctype.bank_reconciliation_tool.bank_reconciliation_tool";

interface ErpBankTransaction {
  name: string;
  date: string;
  deposit: number;
  withdrawal: number;
  currency: string;
  description: string | null;
  bank_account: string;
  unallocated_amount: number;
  reference_number: string | null;
}

interface ErpReportRow {
  payment_document?: string;
  payment_entry?: string;
  debit?: number;
  credit?: number;
  posting_date?: string;
  against_account?: string | null;
  reference_no?: string | null;
  ref_date?: string | null;
  clearance_date?: string | null;
}

export interface StatementLineView {
  bank_transaction: string;
  date: string;
  description: string;
  reference: string | null;
  deposit: string;
  withdrawal: string;
  unallocated: string;
}

export interface BookEntryView {
  doctype: "Payment Entry" | "Journal Entry";
  name: string;
  posting_date: string;
  reference_no: string | null;
  reference_date: string | null;
  party: string | null;
  /** Money into the bank (debit) and out of it (credit). */
  deposit: string;
  withdrawal: string;
}

export interface SuggestionView {
  bank_transaction: string;
  kind: "single" | "group" | "bounced_cheque";
  score: number;
  reasons: MatchReason[];
  vouchers: { payment_doctype: string; payment_name: string; amount: string }[];
}

export interface ReconciliationView {
  bank_account_id: string;
  gl_account: string;
  currency: string;
  currency_minor_unit: number;
  from_date: string | null;
  to_date: string;
  statement_lines: StatementLineView[];
  book_entries: BookEntryView[];
  suggestions: SuggestionView[];
  summary: {
    /** The ledger's balance on to_date, as ERPNext's books have it. */
    book_balance: string;
    /** Deposits on the books the bank has not shown yet, and payments it has not paid yet. */
    uncleared_deposits: string;
    uncleared_withdrawals: string;
    /** What the bank's statement should say, given the books and what has not cleared. */
    expected_statement_balance: string;
    /** The last imported statement balance on or before to_date; null when none had one. */
    statement_balance: string | null;
    statement_balance_date: string | null;
    /** statement_balance - expected_statement_balance; null without a statement balance. */
    difference: string | null;
    unmatched_line_count: number;
  };
}

function minor(amount: number | null | undefined, minorUnit: number): bigint {
  return toMinorUnits(Number(amount ?? 0), minorUnit);
}

async function unreconciledLines(
  erpnext: TenantErpNext,
  account: BankAccountRow,
  fromDate: string | null,
  toDate: string,
  acceptLanguage?: string,
): Promise<ErpBankTransaction[]> {
  const result = await callMethod<ErpBankTransaction[] | null>(
    erpnext,
    `${TOOL}.get_bank_transactions`,
    {
      bank_account: account.erpnext_bank_account,
      ...(fromDate ? { from_date: fromDate } : {}),
      to_date: toDate,
    },
    acceptLanguage,
  );
  return result ?? [];
}

/**
 * ERPNext's "Bank Reconciliation Statement": the ledger's uncleared entries up to `toDate`, then its
 * summary rows, the first of which is the ledger's balance. Read in English: the summary rows are
 * told apart by having no payment_document, not by their (translated) labels.
 */
async function uncleared(
  erpnext: TenantErpNext,
  company: string,
  account: BankAccountRow,
  toDate: string,
): Promise<{ entries: ErpReportRow[]; balance: bigint }> {
  const report = await callMethod<{ result?: (ErpReportRow | unknown[])[] }>(
    erpnext,
    "frappe.desk.query_report.run",
    {
      report_name: "Bank Reconciliation Statement",
      filters: {
        company,
        account: account.gl_account,
        report_date: toDate,
        include_pos_transactions: 1,
      },
      ignore_prepared_report: 1,
    },
  );
  const rows = (report?.result ?? []).filter(
    (row): row is ErpReportRow => typeof row === "object" && row !== null && !Array.isArray(row),
  );
  const entries = rows.filter(
    (row) =>
      (row.payment_document === "Payment Entry" || row.payment_document === "Journal Entry") &&
      row.payment_entry,
  );
  const summary = rows.find((row) => !row.payment_document && row.payment_entry);
  const minorUnit = account.currency_minor_unit;
  const balance = summary ? minor(summary.debit, minorUnit) - minor(summary.credit, minorUnit) : 0n;
  return { entries, balance };
}

export async function getReconciliation(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  bankAccountId: string,
  range: { from_date?: string; to_date?: string },
  acceptLanguage?: string,
): Promise<ReconciliationView> {
  const account = await getBankAccount(tx, schoolId, bankAccountId);
  const minorUnit = account.currency_minor_unit;
  const money = (value: bigint) => formatMinorUnits(value, minorUnit);
  const toDate = range.to_date ?? (await schoolToday(tx));
  const fromDate = range.from_date ?? null;
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);

  const [transactions, book, [statement]] = await Promise.all([
    unreconciledLines(erpnext, account, fromDate, toDate, acceptLanguage),
    uncleared(erpnext, company, account, toDate),
    tx<{ balance_minor: string; line_date: string }[]>`
      SELECT balance_minor::text AS balance_minor, line_date::text AS line_date
      FROM app.bank_statement_lines
      WHERE school_id = ${schoolId}::uuid AND bank_account_id = ${bankAccountId}::uuid
        AND balance_minor IS NOT NULL AND line_date <= ${toDate}::date
      ORDER BY line_date DESC, created_at DESC, line_number DESC
      LIMIT 1
    `,
  ]);

  const lines: MatchLine[] = transactions.map((bt) => ({
    name: bt.name,
    date: bt.date,
    deposit_minor: minor(bt.deposit, minorUnit),
    withdrawal_minor: minor(bt.withdrawal, minorUnit),
    unallocated_minor: minor(bt.unallocated_amount, minorUnit),
    reference: bt.reference_number ?? null,
    description: bt.description ?? "",
  }));
  const entries: (MatchEntry & { party: string | null })[] = book.entries.map((row) => ({
    doctype: row.payment_document as MatchEntry["doctype"],
    name: row.payment_entry!,
    posting_date: row.posting_date!,
    reference_date: row.ref_date ?? null,
    debit_minor: minor(row.debit, minorUnit),
    credit_minor: minor(row.credit, minorUnit),
    reference_no: row.reference_no ?? null,
    party: row.against_account ?? null,
  }));

  const suggestions = suggestMatches(lines, entries);

  let unclearedIn = 0n;
  let unclearedOut = 0n;
  for (const entry of entries) {
    unclearedIn += entry.debit_minor;
    unclearedOut += entry.credit_minor;
  }
  const expected = book.balance - unclearedIn + unclearedOut;
  const statementBalance = statement ? BigInt(statement.balance_minor) : null;

  return {
    bank_account_id: account.id,
    gl_account: account.gl_account,
    currency: account.currency,
    currency_minor_unit: minorUnit,
    from_date: fromDate,
    to_date: toDate,
    statement_lines: lines.map((line) => ({
      bank_transaction: line.name,
      date: line.date,
      description: line.description,
      reference: line.reference,
      deposit: money(line.deposit_minor),
      withdrawal: money(line.withdrawal_minor),
      unallocated: money(line.unallocated_minor),
    })),
    book_entries: entries.map((entry) => ({
      doctype: entry.doctype,
      name: entry.name,
      posting_date: entry.posting_date,
      reference_no: entry.reference_no,
      reference_date: entry.reference_date,
      party: entry.party,
      deposit: money(entry.debit_minor),
      withdrawal: money(entry.credit_minor),
    })),
    suggestions: suggestions.map((suggestion) => ({
      bank_transaction: suggestion.bank_transaction,
      kind: suggestion.kind,
      score: suggestion.score,
      reasons: suggestion.reasons,
      vouchers: suggestion.vouchers.map((voucher) => ({
        payment_doctype: voucher.payment_doctype,
        payment_name: voucher.payment_name,
        amount: money(voucher.amount_minor),
      })),
    })),
    summary: {
      book_balance: money(book.balance),
      uncleared_deposits: money(unclearedIn),
      uncleared_withdrawals: money(unclearedOut),
      expected_statement_balance: money(expected),
      statement_balance: statementBalance === null ? null : money(statementBalance),
      statement_balance_date: statement?.line_date ?? null,
      difference: statementBalance === null ? null : money(statementBalance - expected),
      unmatched_line_count: lines.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Confirm matches
// ---------------------------------------------------------------------------

export type VoucherDoctype = "Payment Entry" | "Journal Entry" | "Bank Transaction";

export interface ConfirmMatch {
  bank_transaction: string;
  vouchers: { payment_doctype: VoucherDoctype; payment_name: string }[];
}

export interface MatchResult {
  bank_transaction: string;
  status: string;
  allocated: string;
  unallocated: string;
  cleared: { payment_doctype: string; payment_name: string; clearance_date: string | null }[];
}

interface ErpBankTransactionDoc extends ErpBankTransaction {
  docstatus: number;
  status: string;
  allocated_amount: number;
  payment_entries?: { payment_document: string; payment_entry: string; allocated_amount: number }[];
}

/** The statement line, refused unless it is a submitted line of this school's account. */
async function ownLine(
  erpnext: TenantErpNext,
  account: BankAccountRow,
  name: string,
  acceptLanguage?: string,
): Promise<ErpBankTransactionDoc> {
  const doc = await getDoc<ErpBankTransactionDoc>(
    erpnext,
    "Bank Transaction",
    name,
    acceptLanguage,
  );
  if (!doc || doc.bank_account !== account.erpnext_bank_account || doc.docstatus !== 1) {
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Statement line not found");
  }
  return doc;
}

/** A voucher, refused unless it is a submitted document that touches this account's ledger. */
async function assertOwnVoucher(
  erpnext: TenantErpNext,
  account: BankAccountRow,
  voucher: ConfirmMatch["vouchers"][number],
  acceptLanguage?: string,
): Promise<void> {
  const notFound = () =>
    new CodedHttpException(
      404,
      ERROR_CODES.RESOURCE_NOT_FOUND,
      `${voucher.payment_doctype} ${voucher.payment_name} is not on this bank account`,
    );
  if (voucher.payment_doctype === "Bank Transaction") {
    await ownLine(erpnext, account, voucher.payment_name, acceptLanguage).catch(() => {
      throw notFound();
    });
    return;
  }
  const doc = await getDoc<{
    docstatus: number;
    paid_from?: string;
    paid_to?: string;
    accounts?: { account: string }[];
  }>(erpnext, voucher.payment_doctype, voucher.payment_name, acceptLanguage);
  const touches =
    voucher.payment_doctype === "Payment Entry"
      ? doc?.paid_from === account.gl_account || doc?.paid_to === account.gl_account
      : (doc?.accounts ?? []).some((row) => row.account === account.gl_account);
  if (!doc || doc.docstatus !== 1 || !touches) throw notFound();
}

async function clearanceOf(
  erpnext: TenantErpNext,
  vouchers: ConfirmMatch["vouchers"],
  acceptLanguage?: string,
): Promise<MatchResult["cleared"]> {
  return Promise.all(
    vouchers
      .filter((voucher) => voucher.payment_doctype !== "Bank Transaction")
      .map(async (voucher) => {
        const doc = await getDoc<{ clearance_date?: string | null }>(
          erpnext,
          voucher.payment_doctype,
          voucher.payment_name,
          acceptLanguage,
        );
        return {
          payment_doctype: voucher.payment_doctype,
          payment_name: voucher.payment_name,
          clearance_date: doc?.clearance_date ?? null,
        };
      }),
  );
}

async function lineLocalId(
  tx: TransactionSql,
  schoolId: string,
  bankAccountId: string,
  bankTransaction: string,
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    SELECT id FROM app.bank_statement_lines
    WHERE school_id = ${schoolId}::uuid AND bank_account_id = ${bankAccountId}::uuid
      AND erpnext_bank_transaction = ${bankTransaction}
  `;
  return row?.id ?? bankAccountId;
}

function resultOf(
  doc: ErpBankTransactionDoc,
  minorUnit: number,
  cleared: MatchResult["cleared"],
): MatchResult {
  return {
    bank_transaction: doc.name,
    status: doc.status,
    allocated: formatMinorUnits(minor(doc.allocated_amount, minorUnit), minorUnit),
    unallocated: formatMinorUnits(minor(doc.unallocated_amount, minorUnit), minorUnit),
    cleared,
  };
}

/**
 * Reconcile each statement line to the vouchers the officer confirmed: one payment, several (a
 * deposit of several cheques), or the deposit line a bounced cheque's return cancels out. ERPNext
 * allocates the line and sets each fully allocated voucher's clearance date to the line's date.
 */
export async function confirmMatches(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  bankAccountId: string,
  matches: ConfirmMatch[],
  acceptLanguage?: string,
): Promise<MatchResult[]> {
  const account = await getBankAccount(tx, schoolId, bankAccountId);
  const results: MatchResult[] = [];
  for (const match of matches) {
    const line = await ownLine(erpnext, account, match.bank_transaction, acceptLanguage);
    if (line.unallocated_amount <= 0) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.CONFLICT_STATE_MISMATCH,
        `Statement line ${line.name} is already reconciled`,
      );
    }
    const seen = new Set<string>();
    for (const voucher of match.vouchers) {
      const key = `${voucher.payment_doctype}\u001f${voucher.payment_name}`;
      if (seen.has(key) || voucher.payment_name === line.name) {
        throw new CodedHttpException(
          400,
          ERROR_CODES.VALIDATION_FAILED,
          `${voucher.payment_doctype} ${voucher.payment_name} is named twice`,
        );
      }
      seen.add(key);
      await assertOwnVoucher(erpnext, account, voucher, acceptLanguage);
    }

    const doc = await callMethod<ErpBankTransactionDoc>(
      erpnext,
      `${TOOL}.reconcile_vouchers`,
      {
        bank_transaction_name: line.name,
        // reconcile_vouchers reads `amount` but allocates from the GL itself; sent for its log.
        vouchers: JSON.stringify(
          match.vouchers.map((voucher) => ({
            payment_doctype: voucher.payment_doctype,
            payment_name: voucher.payment_name,
            amount: line.unallocated_amount,
          })),
        ),
      },
      acceptLanguage,
    );
    const cleared = await clearanceOf(erpnext, match.vouchers, acceptLanguage);
    const result = resultOf(doc, account.currency_minor_unit, cleared);
    results.push(result);

    await emitAuditLog(tx, {
      action: "update",
      targetTable: "bank_statement_lines",
      targetId: await lineLocalId(tx, schoolId, bankAccountId, line.name),
      oldValues: { bank_transaction: line.name, status: line.status },
      newValues: {
        bank_transaction: line.name,
        status: result.status,
        allocated: result.allocated,
        vouchers: match.vouchers.map(
          (voucher) => `${voucher.payment_doctype} ${voucher.payment_name}`,
        ),
      },
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Quick entry from an unmatched line
// ---------------------------------------------------------------------------

export type QuickEntryKind = "bank_charges" | "interest" | "other";

export interface QuickEntryParams {
  bank_transaction: string;
  kind: QuickEntryKind;
  /** The other side's ledger; defaults to Bank Charges (money out) or Interest Income (money in). */
  account?: string;
}

/**
 * Book an unmatched line nobody recorded (a bank charge, interest earned): ERPNext posts a Journal
 * Entry between the bank ledger and `account` dated as the line and reconciles the line to it.
 */
export async function createQuickEntry(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  bankAccountId: string,
  params: QuickEntryParams,
  acceptLanguage?: string,
): Promise<MatchResult & { journal_entry: string | null }> {
  const account = await getBankAccount(tx, schoolId, bankAccountId);
  const line = await ownLine(erpnext, account, params.bank_transaction, acceptLanguage);
  if (line.unallocated_amount <= 0 || line.allocated_amount > 0) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a statement line nothing is matched to can be booked as a new entry",
    );
  }
  const moneyOut = line.withdrawal > 0;
  if ((params.kind === "bank_charges" && !moneyOut) || (params.kind === "interest" && moneyOut)) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      params.kind === "bank_charges"
        ? "A bank charge is money out; this line is money in"
        : "Interest earned is money in; this line is money out",
    );
  }
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);

  let secondAccount: string;
  if (params.account) {
    const chosen = await getAccount(erpnext, params.account, acceptLanguage);
    const wanted = moneyOut ? "Expense" : "Income";
    if (
      !chosen ||
      chosen.company !== company ||
      chosen.is_group ||
      chosen.disabled ||
      chosen.root_type !== wanted
    ) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        moneyOut
          ? "Choose one of the company's expense accounts"
          : "Choose one of the company's income accounts",
      );
    }
    secondAccount = chosen.name;
  } else if (params.kind === "other") {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Choose the account to book it to",
    );
  } else {
    secondAccount = await ensureBankingLedger(
      erpnext,
      company,
      params.kind === "bank_charges" ? "bankCharges" : "interestIncome",
      acceptLanguage,
    );
  }

  const doc = await callMethod<ErpBankTransactionDoc>(
    erpnext,
    `${TOOL}.create_journal_entry_bts`,
    {
      bank_transaction_name: line.name,
      // A Bank Entry needs a reference: the bank's own, else the statement line's name.
      reference_number: line.reference_number || line.name,
      reference_date: line.date,
      posting_date: line.date,
      entry_type: "Bank Entry",
      second_account: secondAccount,
    },
    acceptLanguage,
  );
  const journalEntry =
    doc.payment_entries?.find((row) => row.payment_document === "Journal Entry")?.payment_entry ??
    null;
  const cleared = journalEntry
    ? await clearanceOf(
        erpnext,
        [{ payment_doctype: "Journal Entry", payment_name: journalEntry }],
        acceptLanguage,
      )
    : [];
  const result = resultOf(doc, account.currency_minor_unit, cleared);

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "bank_statement_lines",
    targetId: await lineLocalId(tx, schoolId, bankAccountId, line.name),
    oldValues: { bank_transaction: line.name, status: line.status },
    newValues: {
      bank_transaction: line.name,
      status: result.status,
      kind: params.kind,
      account: secondAccount,
      journal_entry: journalEntry,
    },
  });

  return { ...result, journal_entry: journalEntry };
}

export interface QuickEntryAccounts {
  expense_accounts: { name: string; account_name: string }[];
  income_accounts: { name: string; account_name: string }[];
  /** Bank Charges and Interest Income, when the site has them (provision.py creates both). */
  default_bank_charges: string | null;
  default_interest: string | null;
}

/** The ledgers a quick entry can be booked to: the company's expense and income accounts. */
export async function listQuickEntryAccounts(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<QuickEntryAccounts> {
  const company = await resolveCompany(tx, erpnext, schoolId, acceptLanguage);
  const [expense, income] = await Promise.all([
    listLedgers(erpnext, company, [["root_type", "=", "Expense"]], acceptLanguage),
    listLedgers(erpnext, company, [["root_type", "=", "Income"]], acceptLanguage),
  ]);
  const pick = (rows: typeof expense) =>
    rows.map((row) => ({ name: row.name, account_name: row.account_name || row.name }));
  const byName = (rows: typeof expense, accountName: string) =>
    rows.find((row) => row.account_name === accountName)?.name ?? null;
  return {
    expense_accounts: pick(expense),
    income_accounts: pick(income),
    default_bank_charges: byName(expense, BANKING_LEDGERS.bankCharges.accountName),
    default_interest: byName(income, BANKING_LEDGERS.interestIncome.accountName),
  };
}
