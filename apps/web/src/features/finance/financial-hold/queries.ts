import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

/**
 * The financial hold (000289): a school setting, off by default, that stops promotion to the next
 * year and the parent app's report cards for a student owing past its threshold, unless finance
 * overrides it for that student with a reason.
 */

export type FinancialHoldSettings = components["schemas"]["FinanceFinancialHoldSettings"];
export type StudentHold = components["schemas"]["FinanceStudentFinancialHold"];
export type UpdateFinancialHoldSettings =
  components["schemas"]["FinanceUpdateFinancialHoldSettingsBody"];

export const FINANCIAL_HOLD_KEY = ["finance", "financial-hold"] as const;
export const FINANCIAL_HOLD_SETTINGS_KEY = [...FINANCIAL_HOLD_KEY, "settings"] as const;

export async function fetchFinancialHoldSettings(): Promise<FinancialHoldSettings> {
  const { data } = await api.GET("/api/finance/financial-hold/settings");
  if (!data) throw new Error("Financial hold settings returned no data.");
  return data as FinancialHoldSettings;
}

/** Holds for up to 1,000 students; empty when the setting is off. */
export async function fetchStudentHolds(
  studentIds: readonly string[],
): Promise<{ enabled: boolean; holds: Map<string, StudentHold> }> {
  if (studentIds.length === 0) return { enabled: false, holds: new Map() };
  const { data } = await api.GET("/api/finance/financial-hold/students", {
    params: { query: { student_ids: studentIds.join(",") } },
  });
  return {
    enabled: data?.enabled ?? false,
    holds: new Map(
      ((data?.holds ?? []) as unknown as StudentHold[]).map((hold) => [hold.student_id, hold]),
    ),
  };
}

/** The holds of the given students; never errors the page around it (no hold shows nothing). */
export function useStudentHolds(studentIds: readonly string[], enabled = true) {
  return useQuery({
    queryKey: [...FINANCIAL_HOLD_KEY, "students", [...studentIds].sort().join(",")],
    queryFn: () => fetchStudentHolds(studentIds),
    enabled: enabled && studentIds.length > 0,
    retry: false,
  });
}

export function useSaveFinancialHoldSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateFinancialHoldSettings) => {
      const { data } = await api.PUT("/api/finance/financial-hold/settings", { body });
      if (!data) throw new Error("Saving the financial hold returned no data.");
      return data as FinancialHoldSettings;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(FINANCIAL_HOLD_SETTINGS_KEY, saved);
      void queryClient.invalidateQueries({ queryKey: FINANCIAL_HOLD_KEY });
    },
  });
}

export function useOverrideFinancialHold(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reason: string | null) => {
      if (reason === null) {
        await api.DELETE("/api/finance/financial-hold/students/{studentId}/override", {
          params: { path: { studentId } },
        });
        return;
      }
      await api.POST("/api/finance/financial-hold/students/{studentId}/override", {
        params: { path: { studentId } },
        body: { reason },
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FINANCIAL_HOLD_KEY }),
  });
}
