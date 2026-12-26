import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

type Schemas = components["schemas"];

export type BankAccount = Schemas["FinanceBankAccount"];
export type BankLedgerOptions = Schemas["FinanceBankLedgerOptions"];
export type CreateBankAccountBody = Schemas["FinanceCreateBankAccountBody"];
export type UpdateBankAccountBody = Schemas["FinanceUpdateBankAccountBody"];
export type StatementMapping = Schemas["FinanceStatementMapping"];
export type StatementPreview = Schemas["FinanceStatementPreview"];
export type StatementPreviewLine = Schemas["FinanceStatementPreviewLine"];
export type StatementImportResult = Schemas["FinanceStatementImportResult"];
export type Reconciliation = Schemas["FinanceReconciliation"];
export type StatementLine = Schemas["FinanceReconciliationStatementLine"];
export type BookEntry = Schemas["FinanceReconciliationBookEntry"];
export type MatchSuggestion = Schemas["FinanceReconciliationSuggestion"];
export type ConfirmMatch = Schemas["FinanceConfirmMatch"];
export type ConfirmMatchVoucher = Schemas["FinanceConfirmMatchVoucher"];
export type MatchResult = Schemas["FinanceMatchResult"];
export type QuickEntryBody = Schemas["FinanceQuickEntryBody"];
export type QuickEntryAccounts = Schemas["FinanceQuickEntryAccounts"];
export type MatchedLine = Schemas["FinanceReconciliationMatchedLine"];
export type UndoMatchResult = Schemas["FinanceUndoMatchResult"];
export type PaymentModeAccounts = Schemas["FinancePaymentModeAccounts"];
export type PaymentModeAccount = Schemas["FinancePaymentModeAccount"];
export type SetPaymentModeAccountBody = Schemas["FinanceSetPaymentModeAccountBody"];

/** Everything under this key is refetched after an import, a match or a quick entry. */
export const BANKING_QUERY_KEY = ["finance", "banking"] as const;
export const BANK_ACCOUNTS_QUERY_KEY = [...BANKING_QUERY_KEY, "accounts"] as const;

export async function fetchBankAccounts(): Promise<BankAccount[]> {
  const { data } = await api.GET("/api/finance/bank-accounts");
  if (!data) throw new Error("Bank accounts unavailable.");
  return data.bank_accounts as BankAccount[];
}

/** The ERPNext bank ledgers an account can be booked to, read live from ERPNext. */
export async function fetchBankLedgers(): Promise<BankLedgerOptions> {
  const { data } = await api.GET("/api/finance/bank-accounts/ledgers");
  if (!data) throw new Error("Bank ledgers unavailable.");
  return data as BankLedgerOptions;
}

export const PAYMENT_MODES_QUERY_KEY = [...BANKING_QUERY_KEY, "payment-modes"] as const;

/** Where each bank mode of payment (transfer, cheque, card) deposits fee payments, read live. */
export async function fetchPaymentModes(): Promise<PaymentModeAccounts> {
  const { data } = await api.GET("/api/finance/bank-accounts/payment-modes");
  if (!data) throw new Error("Payment modes unavailable.");
  return data as PaymentModeAccounts;
}

export async function setPaymentModeAccount(
  body: SetPaymentModeAccountBody,
): Promise<PaymentModeAccounts> {
  const { data } = await api.PUT("/api/finance/bank-accounts/payment-modes", { body });
  if (!data) throw new Error("Changing the payment mode's account returned no data.");
  return data as PaymentModeAccounts;
}

export async function createBankAccount(body: CreateBankAccountBody): Promise<BankAccount> {
  const { data } = await api.POST("/api/finance/bank-accounts", { body });
  if (!data) throw new Error("Bank account creation returned no data.");
  return data as BankAccount;
}

/** Edit the account's details, or disable (archive) or enable it; never deleted. */
export async function updateBankAccount(
  bankAccountId: string,
  body: UpdateBankAccountBody,
): Promise<BankAccount> {
  const { data } = await api.PATCH("/api/finance/bank-accounts/{bankAccountId}", {
    params: { path: { bankAccountId } },
    body,
  });
  if (!data) throw new Error("Saving the bank account returned no data.");
  return data as BankAccount;
}

export async function saveStatementMapping(
  bankAccountId: string,
  mapping: StatementMapping,
): Promise<BankAccount> {
  const { data } = await api.PUT("/api/finance/bank-accounts/{bankAccountId}/statement-mapping", {
    params: { path: { bankAccountId } },
    body: mapping,
  });
  if (!data) throw new Error("Saving the column mapping returned no data.");
  return data as BankAccount;
}

export interface StatementUpload {
  file_name: string;
  rows: string[][];
  mapping: StatementMapping;
}

export async function previewStatement(
  bankAccountId: string,
  body: StatementUpload,
): Promise<StatementPreview> {
  const { data } = await api.POST(
    "/api/finance/bank-accounts/{bankAccountId}/statement-imports/preview",
    { params: { path: { bankAccountId } }, body },
  );
  if (!data) throw new Error("Statement preview returned no data.");
  return data as StatementPreview;
}

export async function importStatement(
  bankAccountId: string,
  body: StatementUpload,
): Promise<StatementImportResult> {
  const { data } = await api.POST("/api/finance/bank-accounts/{bankAccountId}/statement-imports", {
    params: { path: { bankAccountId } },
    body,
  });
  if (!data) throw new Error("Statement import returned no data.");
  return data as StatementImportResult;
}

export function reconciliationQueryKey(bankAccountId: string, fromDate: string, toDate: string) {
  return [...BANKING_QUERY_KEY, "reconciliation", bankAccountId, fromDate, toDate] as const;
}

export async function fetchReconciliation(
  bankAccountId: string,
  fromDate: string,
  toDate: string,
): Promise<Reconciliation> {
  const { data } = await api.GET("/api/finance/bank-accounts/{bankAccountId}/reconciliation", {
    params: {
      path: { bankAccountId },
      query: { from_date: fromDate || undefined, to_date: toDate || undefined },
    },
  });
  if (!data) throw new Error("Reconciliation unavailable.");
  return data as Reconciliation;
}

export async function confirmMatches(
  bankAccountId: string,
  matches: ConfirmMatch[],
): Promise<MatchResult[]> {
  const { data } = await api.POST(
    "/api/finance/bank-accounts/{bankAccountId}/reconciliation/matches",
    { params: { path: { bankAccountId } }, body: { matches } },
  );
  if (!data) throw new Error("Confirming matches returned no data.");
  return data.results as MatchResult[];
}

export async function undoMatch(
  bankAccountId: string,
  bankTransaction: string,
): Promise<UndoMatchResult> {
  const { data } = await api.POST(
    "/api/finance/bank-accounts/{bankAccountId}/reconciliation/unmatch",
    { params: { path: { bankAccountId } }, body: { bank_transaction: bankTransaction } },
  );
  if (!data) throw new Error("Undoing the match returned no data.");
  return data as UndoMatchResult;
}

export async function createQuickEntry(
  bankAccountId: string,
  body: QuickEntryBody,
): Promise<MatchResult & { journal_entry: string | null }> {
  const { data } = await api.POST(
    "/api/finance/bank-accounts/{bankAccountId}/reconciliation/quick-entries",
    { params: { path: { bankAccountId } }, body },
  );
  if (!data) throw new Error("The quick entry returned no data.");
  return data as MatchResult & { journal_entry: string | null };
}

export const QUICK_ENTRY_ACCOUNTS_QUERY_KEY = [
  ...BANKING_QUERY_KEY,
  "quick-entry-accounts",
] as const;

export async function fetchQuickEntryAccounts(): Promise<QuickEntryAccounts> {
  const { data } = await api.GET("/api/finance/bank-accounts/quick-entry-accounts");
  if (!data) throw new Error("Quick entry accounts unavailable.");
  return data as QuickEntryAccounts;
}
