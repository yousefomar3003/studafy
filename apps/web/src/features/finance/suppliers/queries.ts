import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type Supplier = components["schemas"]["FinanceSupplier"];
export type CreateSupplierBody = components["schemas"]["FinanceCreateSupplierBody"];
export type UpdateSupplierBody = components["schemas"]["FinanceUpdateSupplierBody"];

export const supplierKeys = {
  all: ["finance", "suppliers"] as const,
  list: (includeDisabled: boolean) => ["finance", "suppliers", includeDisabled] as const,
};

/** `GET /api/finance/suppliers`: the school's ERPNext suppliers, each with a Studafy id. */
export async function fetchSuppliers(includeDisabled: boolean): Promise<Supplier[]> {
  const { data } = await api.GET("/api/finance/suppliers", {
    params: { query: { include_disabled: includeDisabled ? "true" : "false" } },
  });
  return (data?.suppliers ?? []) as Supplier[];
}
