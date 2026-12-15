import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

/**
 * Opening balances (000288): what students owed before the school moved to Studafy, imported from
 * the template and posted by the billing worker as ERPNext opening invoices, and the ledger's
 * opening Journal Entry. The generated array types are restated with plain arrays, as the
 * families queries do.
 */

type ImportSummaryRaw = components["schemas"]["FinanceOpeningBalanceImportSummary"];
export type OpeningBalanceRow = components["schemas"]["FinanceOpeningBalanceImportRow"];
export type OpeningBalanceImport = ImportSummaryRaw;
export interface OpeningBalanceImportDetail extends ImportSummaryRaw {
  rows: OpeningBalanceRow[];
}
export type TemplateStudent = components["schemas"]["FinanceOpeningBalanceTemplateStudent"];
export type LedgerAccount = components["schemas"]["FinanceLedgerAccountOption"];
export type LedgerLine = components["schemas"]["FinanceLedgerOpeningLine"];
export interface LedgerEntry {
  id: string;
  status: "posting" | "posted" | "failed" | "cancelled";
  posting_date: string;
  currency: string;
  currency_minor_unit: number;
  total: string;
  total_minor: number;
  lines: LedgerLine[];
  remark: string | null;
  erpnext_docname: string | null;
  created_by: string;
  created_at: string;
  posted_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}
export interface LedgerState {
  company: string;
  currency: string;
  currency_minor_unit: number;
  accounts: LedgerAccount[];
  entry: LedgerEntry | null;
  history: LedgerEntry[];
}

export const OPENING_BALANCES_KEY = ["finance", "opening-balances"] as const;
export const OPENING_IMPORTS_KEY = [...OPENING_BALANCES_KEY, "imports"] as const;
export const LEDGER_OPENING_KEY = [...OPENING_BALANCES_KEY, "ledger"] as const;

/** Whether the worker is still posting an import's rows: the page polls until it is not. */
export function isImportRunning(status: OpeningBalanceImport["status"]): boolean {
  return status === "queued" || status === "processing";
}

export async function fetchTemplateStudents(): Promise<{
  currency: string;
  students: TemplateStudent[];
}> {
  const { data } = await api.GET("/api/finance/opening-balances/template-students");
  if (!data) throw new Error("Template students returned no data.");
  return { currency: data.currency, students: data.students as unknown as TemplateStudent[] };
}

export async function fetchOpeningImports(): Promise<OpeningBalanceImport[]> {
  const { data } = await api.GET("/api/finance/opening-balances/imports", {
    params: { query: { limit: 20, offset: 0 } },
  });
  return (data?.imports ?? []) as unknown as OpeningBalanceImport[];
}

export async function fetchOpeningImport(importId: string): Promise<OpeningBalanceImportDetail> {
  const { data } = await api.GET("/api/finance/opening-balances/imports/{importId}", {
    params: { path: { importId } },
  });
  if (!data) throw new Error("Opening balance import returned no data.");
  return data as unknown as OpeningBalanceImportDetail;
}

export async function fetchLedgerOpening(): Promise<LedgerState> {
  const { data } = await api.GET("/api/finance/opening-balances/ledger");
  if (!data) throw new Error("Ledger opening returned no data.");
  return data as unknown as LedgerState;
}

function useOpeningMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OPENING_BALANCES_KEY }),
  });
}

export function useUploadOpeningBalances() {
  return useOpeningMutation(async (body: { file_name: string; csv: string }) => {
    const { data } = await api.POST("/api/finance/opening-balances/imports", { body });
    if (!data) throw new Error("Upload returned no data.");
    return data as unknown as OpeningBalanceImportDetail;
  });
}

export function useConfirmOpeningBalances() {
  return useOpeningMutation(async (importId: string) => {
    const { data } = await api.POST("/api/finance/opening-balances/imports/{importId}/confirm", {
      params: { path: { importId } },
    });
    if (!data) throw new Error("Confirm returned no data.");
    return data as unknown as OpeningBalanceImportDetail;
  });
}

export function useRetryOpeningBalances() {
  return useOpeningMutation(async (importId: string) => {
    const { data } = await api.POST("/api/finance/opening-balances/imports/{importId}/retry", {
      params: { path: { importId } },
    });
    if (!data) throw new Error("Retry returned no data.");
    return data as unknown as OpeningBalanceImportDetail;
  });
}

export function useAddOpeningBalance(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      amount: number;
      description: string | null;
      original_due_date: string | null;
    }) => {
      const { data } = await api.POST("/api/finance/opening-balances/students/{studentId}", {
        params: { path: { studentId } },
        body,
      });
      if (!data) throw new Error("Adding the opening balance returned no data.");
      return data as unknown as OpeningBalanceImportDetail;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: OPENING_BALANCES_KEY });
      void queryClient.invalidateQueries({ queryKey: ["finance", "students", studentId] });
    },
  });
}

export function usePostLedgerOpening() {
  return useOpeningMutation(
    async (body: {
      posting_date?: string;
      remark: string | null;
      lines: { account: string; debit?: number; credit?: number }[];
    }) => {
      const { data } = await api.POST("/api/finance/opening-balances/ledger", { body });
      if (!data) throw new Error("Posting returned no data.");
      return data as unknown as LedgerEntry;
    },
  );
}

export function useReverseLedgerOpening() {
  return useOpeningMutation(async ({ entryId, reason }: { entryId: string; reason: string }) => {
    const { data } = await api.POST("/api/finance/opening-balances/ledger/{entryId}/reverse", {
      params: { path: { entryId } },
      body: { reason },
    });
    if (!data) throw new Error("Reversing returned no data.");
    return data as unknown as LedgerEntry;
  });
}
