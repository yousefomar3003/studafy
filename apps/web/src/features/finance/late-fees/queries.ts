import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

/**
 * Late fees: the school's rule and exclusions, tonight's charges (the same decision the nightly
 * job makes), the charges made and their waivers.
 */

export type LateFeeSettings = components["schemas"]["FinanceLateFeeSettings"];
export type UpdateLateFeeSettingsBody = components["schemas"]["FinanceUpdateLateFeeSettingsBody"];
export type LateFeeExclusion = components["schemas"]["FinanceLateFeeExclusion"];
export type LateFeePreview = components["schemas"]["FinanceLateFeePreview"];
export type LateFeePreviewItem = components["schemas"]["FinanceLateFeePreviewItem"];
export type LateFeeCharge = components["schemas"]["FinanceLateFeeCharge"];
export type LateFeeChargeList = components["schemas"]["FinanceLateFeeChargeList"];
export type LateFeeChargeStatus = LateFeeCharge["status"];

export interface LateFeeChargeFilters {
  status: LateFeeChargeStatus | "";
  from: string;
  to: string;
}

export const LATE_FEES_KEY = ["finance", "late-fees"] as const;
export const LATE_FEE_SETTINGS_KEY = [...LATE_FEES_KEY, "settings"] as const;
export const LATE_FEE_PAGE_SIZE = 50;
/** The largest page the API serves; used when every page is fetched for a download. */
export const LATE_FEE_EXPORT_PAGE_SIZE = 500;

export function useLateFeeSettings() {
  return useQuery({
    queryKey: LATE_FEE_SETTINGS_KEY,
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/late-fees/settings");
      if (!data) throw new Error("Late fee settings returned no data.");
      return data as LateFeeSettings;
    },
  });
}

function useSettingsMutation<T>(run: (input: T) => Promise<LateFeeSettings>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => {
      queryClient.setQueryData(LATE_FEE_SETTINGS_KEY, saved);
      void queryClient.invalidateQueries({ queryKey: [...LATE_FEES_KEY, "preview"] });
    },
  });
}

export function useSaveLateFeeSettings() {
  return useSettingsMutation(async (body: UpdateLateFeeSettingsBody) => {
    const { data } = await api.PUT("/api/finance/late-fees/settings", { body });
    if (!data) throw new Error("Saving late fee settings returned no data.");
    return data as LateFeeSettings;
  });
}

export function useAddLateFeeExclusion() {
  return useSettingsMutation(
    async (body: { student_id?: string; family_id?: string; reason?: string }) => {
      const { data } = await api.POST("/api/finance/late-fees/exclusions", { body });
      if (!data) throw new Error("Adding the exclusion returned no data.");
      return data as LateFeeSettings;
    },
  );
}

export function useRemoveLateFeeExclusion() {
  return useSettingsMutation(async (exclusionId: string) => {
    const { data } = await api.DELETE("/api/finance/late-fees/exclusions/{exclusionId}", {
      params: { path: { exclusionId } },
    });
    if (!data) throw new Error("Removing the exclusion returned no data.");
    return data as LateFeeSettings;
  });
}

export function useLateFeePreview() {
  return useQuery({
    queryKey: [...LATE_FEES_KEY, "preview"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/late-fees/preview");
      if (!data) throw new Error("The late fee preview returned no data.");
      return data as LateFeePreview;
    },
  });
}

export async function fetchLateFeeCharges(
  filters: LateFeeChargeFilters,
  offset: number,
  limit = LATE_FEE_PAGE_SIZE,
): Promise<LateFeeChargeList> {
  const { data } = await api.GET("/api/finance/late-fees/charges", {
    params: {
      query: {
        status: filters.status || undefined,
        from: filters.from || undefined,
        to: filters.to || undefined,
        limit,
        offset,
      },
    },
  });
  if (!data) throw new Error("Late fees returned no data.");
  return data as LateFeeChargeList;
}

export function useWaiveLateFee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ chargeId, reason }: { chargeId: string; reason: string }) => {
      const { data } = await api.POST("/api/finance/late-fees/charges/{chargeId}/waive", {
        params: { path: { chargeId } },
        body: { reason },
      });
      if (!data) throw new Error("Waiving the late fee returned no data.");
      return data as LateFeeCharge;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...LATE_FEES_KEY, "charges"] });
      void queryClient.invalidateQueries({ queryKey: ["finance", "invoices"] });
    },
  });
}
