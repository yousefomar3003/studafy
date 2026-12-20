import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { EXPENSE_ACCOUNTS_QUERY_KEY } from "../expenses/queries";

import { supplierKeys } from "./queries";

import type { CreateSupplierBody, Supplier, UpdateSupplierBody } from "./queries";

/** The supplier lists, and the expense form's options (its supplier picker reads them). */
function useInvalidateSuppliers() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: supplierKeys.all }),
      queryClient.invalidateQueries({ queryKey: EXPENSE_ACCOUNTS_QUERY_KEY }),
    ]);
}

export function useCreateSupplier() {
  const invalidate = useInvalidateSuppliers();
  return useMutation({
    mutationFn: async (body: CreateSupplierBody) => {
      const { data } = await api.POST("/api/finance/suppliers", { body });
      if (!data) throw new Error("Adding the supplier returned no data.");
      return data as Supplier;
    },
    onSuccess: () => invalidate(),
  });
}

export function useUpdateSupplier() {
  const invalidate = useInvalidateSuppliers();
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: UpdateSupplierBody }) => {
      const { data } = await api.PATCH("/api/finance/suppliers/{supplierId}", {
        params: { path: { supplierId: id } },
        body,
      });
      if (!data) throw new Error("Updating the supplier returned no data.");
      return data as Supplier;
    },
    onSuccess: () => invalidate(),
  });
}
