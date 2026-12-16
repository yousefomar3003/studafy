import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { FAMILIES_KEY } from "../families/queries";

import type { BulkReminderResult, FinanceFamily } from "../families/queries";

/**
 * The overdue list reads Studafy's own family balances (`GET /api/finance/families` with
 * `balance=overdue`): one row per family, from the invoices the school issued, rather than ERPNext's
 * receivables report. Its queries sit under `FAMILIES_KEY`, so a reminder or payment sent from any
 * family screen refreshes it.
 */

/** A family on the overdue list; `oldest_overdue_due_date` and `days_overdue` are always set. */
export type OverdueFamily = FinanceFamily;

export type OverdueSort = "overdue" | "oldest_due";
export type OverdueBucket = "range1" | "range2" | "range3" | "range4";

export const OVERDUE_BUCKETS: readonly OverdueBucket[] = ["range1", "range2", "range3", "range4"];

export function isOverdueBucket(value: string | null | undefined): value is OverdueBucket {
  return OVERDUE_BUCKETS.includes(value as OverdueBucket);
}

/** Only what earlier years carried over (opening balances included), or only this year's (000290). */
export type OverdueYearScope = "previous_years" | "current_year";

export function isOverdueYearScope(value: string | null | undefined): value is OverdueYearScope {
  return value === "previous_years" || value === "current_year";
}

export interface OverdueFilters {
  search: string;
  sort: OverdueSort;
  bucket: OverdueBucket | "";
  yearScope?: OverdueYearScope | "";
}

export const OVERDUE_PAGE_SIZE = 20;
/** The largest page the API serves; used when every page is fetched for a download. */
export const OVERDUE_EXPORT_PAGE_SIZE = 100;

export const OVERDUE_KEY = [...FAMILIES_KEY, "overdue"] as const;

export async function fetchOverdueFamiliesPage(
  filters: OverdueFilters,
  offset: number,
  limit = OVERDUE_PAGE_SIZE,
): Promise<{ items: OverdueFamily[]; total: number }> {
  const { data } = await api.GET("/api/finance/families", {
    params: {
      query: {
        balance: "overdue",
        search: filters.search.trim() || undefined,
        sort: filters.sort,
        overdue_bucket: filters.bucket || undefined,
        year_scope: filters.yearScope || undefined,
        limit,
        offset,
      },
    },
  });
  return { items: (data?.families ?? []) as OverdueFamily[], total: data?.total ?? 0 };
}

/** How many families the finance home previews: the largest overdue balances first. */
export const OVERDUE_PREVIEW_LIMIT = 5;

/**
 * The finance home's overdue tile and its summary count: the families owing the most past due, and
 * how many families owe anything past due. One query, shared by both and by the count on the
 * Families & students area's Overdue tab.
 */
export function useOverdueFamiliesPreview({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    enabled,
    queryKey: [...OVERDUE_KEY, "preview"],
    queryFn: () =>
      fetchOverdueFamiliesPage(
        { search: "", sort: "overdue", bucket: "" },
        0,
        OVERDUE_PREVIEW_LIMIT,
      ),
  });
}

/**
 * Remind the given families, or every family with an overdue balance when `familyIds` is omitted.
 * The API skips families reminded in the last 24 hours and reports how many it reached.
 */
export function useRemindFamilies() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (familyIds?: readonly string[]) => {
      const { data } = await api.POST("/api/finance/reminders", {
        body: familyIds ? { family_ids: [...familyIds] } : {},
      });
      if (!data) throw new Error("Reminders returned no data.");
      return data as BulkReminderResult;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FAMILIES_KEY }),
  });
}

/** Whether a reminder sent at `lastReminderAt` still blocks another (the API's 24-hour rule). */
export function recentlyReminded(lastReminderAt: string | null, now = Date.now()): boolean {
  if (!lastReminderAt) return false;
  return now - Date.parse(lastReminderAt) < 24 * 60 * 60 * 1000;
}
