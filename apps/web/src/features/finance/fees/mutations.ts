import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import { FEE_CATEGORIES_KEY } from "./queries";

import type { CreateFeeStructureBody, FeeStructure, UpdateFeeStructureBody } from "./queries";

/** Invalidates every cached academic-year filter of the list, not just one — a structure without an
 * `academic_year_id` shows up under the "all years" key, and one with an id shows up under both that
 * key and its own, so a single-key invalidation would leave a stale list somewhere. */
function invalidateFeeStructureLists(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["finance", "fee-structures"] });
  // Saving a structure creates the fee categories it names that did not exist yet.
  void queryClient.invalidateQueries({ queryKey: FEE_CATEGORIES_KEY });
}

export function useCreateFeeStructure() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (body: CreateFeeStructureBody) => {
      const { data } = await api.POST("/api/finance/fee-structures", { body });
      if (!data) throw new Error("Fee structure creation returned no data.");
      return data as FeeStructure;
    },
    onSuccess: () => invalidateFeeStructureLists(queryClient),
  });
}

export interface UpdateFeeStructureVariables {
  feeStructureId: string;
  body: UpdateFeeStructureBody;
}

export function useUpdateFeeStructure() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ feeStructureId, body }: UpdateFeeStructureVariables) => {
      const { data } = await api.PATCH("/api/finance/fee-structures/{feeStructureId}", {
        params: { path: { feeStructureId } },
        body,
      });
      if (!data) throw new Error("Fee structure update returned no data.");
      return data as FeeStructure;
    },
    onSuccess: () => invalidateFeeStructureLists(queryClient),
  });
}

/** Replaces the students a structure is for (Studafy's own list, editable even once submitted). */
export function useSaveFeeStructureStudents() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      feeStructureId,
      studentIds,
    }: {
      feeStructureId: string;
      studentIds: string[];
    }) => {
      const { data } = await api.PUT("/api/finance/fee-structures/{feeStructureId}/students", {
        params: { path: { feeStructureId } },
        body: { student_ids: studentIds },
      });
      if (!data) throw new Error("Saving the structure's students returned no data.");
      return data.students;
    },
    onSuccess: (_students, { feeStructureId }) =>
      queryClient.invalidateQueries({
        queryKey: ["finance", "fee-structures", feeStructureId, "students"],
      }),
  });
}

/** Publishes a draft structure (submits it in ERPNext): billable from then on, no longer editable. */
export function usePublishFeeStructure() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (feeStructureId: string) => {
      const { data } = await api.POST("/api/finance/fee-structures/{feeStructureId}/publish", {
        params: { path: { feeStructureId } },
      });
      if (!data) throw new Error("Publishing the fee structure returned no data.");
      return data as FeeStructure;
    },
    onSuccess: () => invalidateFeeStructureLists(queryClient),
  });
}

/** Deletes a draft structure: ERPNext removes it and it leaves the list. */
export function useDeleteFeeStructure() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (feeStructureId: string) => {
      await api.DELETE("/api/finance/fee-structures/{feeStructureId}", {
        params: { path: { feeStructureId } },
      });
    },
    onSuccess: () => invalidateFeeStructureLists(queryClient),
  });
}

/** Cancels a published structure: it can no longer be billed; invoices made from it stay. */
export function useCancelFeeStructure() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (feeStructureId: string) => {
      const { data } = await api.POST("/api/finance/fee-structures/{feeStructureId}/cancel", {
        params: { path: { feeStructureId } },
      });
      if (!data) throw new Error("Cancelling the fee structure returned no data.");
      return data as FeeStructure;
    },
    onSuccess: () => invalidateFeeStructureLists(queryClient),
  });
}
