import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

/**
 * Government e-invoicing (Jordan's JoFotara): the school's settings, the documents sent (or to
 * send) to the tax authority, and the one an invoice has. The worker builds and submits them; these
 * screens configure it and let the officer retry what failed.
 */

export type EInvoicingSettings = components["schemas"]["FinanceEInvoicingSettings"];
export type UpdateEInvoicingSettingsBody =
  components["schemas"]["FinanceUpdateEInvoicingSettingsBody"];
export type EInvoiceDocument = components["schemas"]["FinanceEInvoiceDocument"];
export type EInvoiceDocumentList = components["schemas"]["FinanceEInvoiceDocumentList"];
export type EInvoiceStatus = EInvoiceDocument["status"];
export type ConnectionCheck = components["schemas"]["FinanceEInvoicingConnectionCheck"];

export const EINVOICE_STATUSES: readonly EInvoiceStatus[] = [
  "failed",
  "pending",
  "submitted",
  "accepted",
  "validated",
];

export const EINVOICING_KEY = ["finance", "einvoicing"] as const;
export const EINVOICING_SETTINGS_KEY = [...EINVOICING_KEY, "settings"] as const;
export const EINVOICE_PAGE_SIZE = 50;

export function useEInvoicingSettings() {
  return useQuery({
    queryKey: EINVOICING_SETTINGS_KEY,
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/einvoicing/settings");
      if (!data) throw new Error("E-invoicing settings returned no data.");
      return data as EInvoicingSettings;
    },
  });
}

export function useSaveEInvoicingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateEInvoicingSettingsBody) => {
      const { data } = await api.PUT("/api/finance/einvoicing/settings", { body });
      if (!data) throw new Error("Saving e-invoicing settings returned no data.");
      return data as EInvoicingSettings;
    },
    onSuccess: (saved) => queryClient.setQueryData(EINVOICING_SETTINGS_KEY, saved),
  });
}

export function useTestEInvoicingConnection() {
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.POST("/api/finance/einvoicing/settings/test-connection", {});
      if (!data) throw new Error("The connection test returned no data.");
      return data as ConnectionCheck;
    },
  });
}

export async function fetchEInvoiceDocuments(query: {
  status?: EInvoiceStatus;
  erpnext_docname?: string;
  offset?: number;
  limit?: number;
}): Promise<EInvoiceDocumentList> {
  const { data } = await api.GET("/api/finance/einvoicing/documents", {
    params: {
      query: {
        status: query.status,
        erpnext_docname: query.erpnext_docname,
        limit: query.limit ?? EINVOICE_PAGE_SIZE,
        offset: query.offset ?? 0,
      },
    },
  });
  if (!data) throw new Error("E-invoices returned no data.");
  return data as EInvoiceDocumentList;
}

/** The e-invoice of one ERPNext invoice, or null when it has none (e-invoicing off, or older). */
export function useInvoiceEInvoice(erpnextDocname: string | undefined) {
  return useQuery({
    queryKey: [...EINVOICING_KEY, "documents", "invoice", erpnextDocname],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/einvoicing/documents", {
        params: { query: { erpnext_docname: erpnextDocname, limit: 1, offset: 0 } },
      });
      return ((data as EInvoiceDocumentList | undefined)?.data[0] ??
        null) as EInvoiceDocument | null;
    },
    enabled: Boolean(erpnextDocname),
  });
}

export function useRetryEInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (documentId: string) => {
      const { data } = await api.POST("/api/finance/einvoicing/documents/{documentId}/retry", {
        params: { path: { documentId } },
      });
      if (!data) throw new Error("Retrying the e-invoice returned no data.");
      return data as EInvoiceDocument;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...EINVOICING_KEY, "documents"] }),
  });
}
