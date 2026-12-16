import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import { payrollKeys } from "./queries";

import type {
  PayrollAdjustment,
  PayrollCreateProfileBody,
  PayrollRunDetail,
  PayrollSalaryBody,
  PayrollSettings,
  PayrollSettingsBody,
  PayrollStaffProfileDetail,
  PayrollUpdateProfileBody,
  PayslipSettings,
  PayslipSettingsBody,
} from "./queries";

/** Every payroll query refreshes after a write: totals, runs and profiles feed one another. */
function useInvalidatePayroll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: payrollKeys.all });
}

export function useSavePayrollSettings() {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: PayrollSettingsBody) => {
      const { data } = await api.PUT("/api/finance/payroll/settings", { body });
      if (!data) throw new Error("Saving payroll settings returned no data.");
      return data as PayrollSettings;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useSavePayslipSettings() {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: PayslipSettingsBody) => {
      const { data } = await api.PUT("/api/finance/payroll/payslip-settings", { body });
      if (!data) throw new Error("Saving payslip settings returned no data.");
      return data as PayslipSettings;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useCreateStaffProfile() {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: PayrollCreateProfileBody) => {
      const { data } = await api.POST("/api/finance/payroll/staff", { body });
      if (!data) throw new Error("Creating the payroll profile returned no data.");
      return data as PayrollStaffProfileDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useUpdateStaffProfile(profileId: string) {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: PayrollUpdateProfileBody) => {
      const { data } = await api.PATCH("/api/finance/payroll/staff/{profileId}", {
        params: { path: { profileId } },
        body,
      });
      if (!data) throw new Error("Updating the payroll profile returned no data.");
      return data as PayrollStaffProfileDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useAddSalaryVersion(profileId: string) {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: PayrollSalaryBody) => {
      const { data } = await api.POST("/api/finance/payroll/staff/{profileId}/salary", {
        params: { path: { profileId } },
        body,
      });
      if (!data) throw new Error("Saving the salary returned no data.");
      return data as PayrollStaffProfileDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useCreatePayrollRun() {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: { period: string; notes?: string | null }) => {
      const { data } = await api.POST("/api/finance/payroll/runs", { body });
      if (!data) throw new Error("Starting the payroll run returned no data.");
      return data as PayrollRunDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useUpdatePayrollLine(runId: string) {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (input: {
      lineId: string;
      adjustments?: PayrollAdjustment[];
      days_paid?: number | null;
    }) => {
      const { lineId, ...body } = input;
      const { data } = await api.PATCH("/api/finance/payroll/runs/{runId}/lines/{lineId}", {
        params: { path: { runId, lineId } },
        body,
      });
      if (!data) throw new Error("Updating the payroll line returned no data.");
      return data as PayrollRunDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export type RunAction = "recalculate" | "approve" | "unapprove" | "cancel";

export function usePayrollRunAction(runId: string) {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (action: RunAction) => {
      const options = { params: { path: { runId } } };
      const { data } =
        action === "recalculate"
          ? await api.POST("/api/finance/payroll/runs/{runId}/recalculate", options)
          : action === "approve"
            ? await api.POST("/api/finance/payroll/runs/{runId}/approve", options)
            : action === "unapprove"
              ? await api.POST("/api/finance/payroll/runs/{runId}/unapprove", options)
              : await api.POST("/api/finance/payroll/runs/{runId}/cancel", options);
      if (!data) throw new Error("The payroll action returned no data.");
      return data as PayrollRunDetail;
    },
    onSuccess: () => void invalidate(),
  });
}

export function useMarkPayrollPaid(runId: string) {
  const invalidate = useInvalidatePayroll();
  return useMutation({
    mutationFn: async (body: { paid_on: string; payment_account?: string; reference?: string }) => {
      const { data } = await api.POST("/api/finance/payroll/runs/{runId}/pay", {
        params: { path: { runId } },
        body,
      });
      if (!data) throw new Error("Marking the run paid returned no data.");
      return data as PayrollRunDetail;
    },
    onSuccess: () => void invalidate(),
  });
}
