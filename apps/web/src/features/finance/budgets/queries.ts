import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type Budget = components["schemas"]["FinanceBudget"];
export type BudgetList = components["schemas"]["FinanceBudgetList"];
export type BudgetOptions = components["schemas"]["FinanceBudgetOptions"];
export type BudgetAccount = BudgetOptions["accounts"][number];
export type VarianceReport = components["schemas"]["FinanceBudgetVarianceReport"];
export type VarianceRow = VarianceReport["rows"][number];
export type VarianceFigures = VarianceRow["month"];
export type BudgetCheck = components["schemas"]["FinanceBudgetCheck"];

export const BUDGETS_QUERY_KEY = ["finance", "budgets"] as const;

export function budgetListQueryKey(fiscalYear: string) {
  return [...BUDGETS_QUERY_KEY, "list", fiscalYear] as const;
}
export const BUDGET_OPTIONS_QUERY_KEY = [...BUDGETS_QUERY_KEY, "options"] as const;

export function varianceQueryKey(fiscalYear: string, throughMonth: number | undefined) {
  return [...BUDGETS_QUERY_KEY, "variance", fiscalYear, throughMonth ?? "current"] as const;
}

export async function fetchBudgetOptions(): Promise<BudgetOptions> {
  const { data } = await api.GET("/api/finance/budgets/options");
  if (!data) throw new Error("No budget options returned.");
  return data as unknown as BudgetOptions;
}

export async function fetchBudgets(fiscalYear: string): Promise<BudgetList> {
  const { data } = await api.GET("/api/finance/budgets", {
    params: { query: { fiscal_year: fiscalYear || undefined } },
  });
  if (!data) throw new Error("No budgets returned.");
  return data as unknown as BudgetList;
}

export async function fetchVariance(
  fiscalYear: string,
  throughMonth: number | undefined,
): Promise<VarianceReport> {
  const { data } = await api.GET("/api/finance/budgets/variance", {
    params: { query: { fiscal_year: fiscalYear || undefined, through_month: throughMonth } },
  });
  if (!data) throw new Error("No budget report returned.");
  return data as unknown as VarianceReport;
}

export async function fetchBudgetCheck(query: {
  account: string;
  amount: string;
  date?: string;
  currency?: string;
}): Promise<BudgetCheck> {
  const { data } = await api.GET("/api/finance/budgets/check", { params: { query } });
  if (!data) throw new Error("No budget check returned.");
  return data as BudgetCheck;
}

export interface BudgetAmounts {
  annual_amount_minor: number;
  monthly_amounts_minor: number[] | null;
}

/** A change to an existing budget (by id), or a new one for an account and fiscal year. */
export type SaveBudgetInput =
  ({ id: string } & BudgetAmounts) | ({ fiscal_year: string; account: string } & BudgetAmounts);

export function useSaveBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveBudgetInput): Promise<Budget> => {
      const amounts = {
        annual_amount_minor: input.annual_amount_minor,
        monthly_amounts_minor: input.monthly_amounts_minor,
      };
      if ("id" in input) {
        const { data } = await api.PUT("/api/finance/budgets/{budgetId}", {
          params: { path: { budgetId: input.id } },
          body: amounts,
        });
        return data as Budget;
      }
      const { data } = await api.POST("/api/finance/budgets", {
        body: { fiscal_year: input.fiscal_year, account: input.account, ...amounts },
      });
      return data as Budget;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY }),
  });
}

export function useDeleteBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.DELETE("/api/finance/budgets/{budgetId}", {
        params: { path: { budgetId: id } },
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY }),
  });
}

/** "12.5" at 3 decimals → 12500; null for text that is not a non-negative amount. */
export function parseMinor(text: string, unit: number): number | null {
  const trimmed = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > unit) return null;
  return Number(whole) * 10 ** unit + Number(fraction.padEnd(unit, "0") || "0");
}

/** 12500 at 3 decimals → "12.500": what an amount field shows. */
export function minorToInput(minor: number, unit: number): string {
  return (minor / 10 ** unit).toFixed(unit);
}

/** The year over twelve months, the first months taking the remainder (as the API does). */
export function equalSplit(annualMinor: number): number[] {
  const base = Math.floor(annualMinor / 12);
  const remainder = annualMinor - base * 12;
  return Array.from({ length: 12 }, (_, index) => base + (index < remainder ? 1 : 0));
}
