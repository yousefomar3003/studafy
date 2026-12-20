import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";
import type { CursorPage } from "@studafy/ui";

export type Invoice = components["schemas"]["Invoice"];
export type InvoiceDetail = components["schemas"]["InvoiceDetail"];
export type InvoiceLine = components["schemas"]["InvoiceLine"];
export type InvoiceBatch = components["schemas"]["InvoiceBatch"];
export type InvoiceBatchStatus = InvoiceBatch["status"];
export type InvoiceBatchItem = components["schemas"]["InvoiceBatchItem"];
export type InvoiceBatchItemStatus = InvoiceBatchItem["status"];
export type CreateInvoiceBatchBody = components["schemas"]["CreateInvoiceBatchBody"];
export type InvoiceBatchPreflightBody = components["schemas"]["InvoiceBatchPreflightBody"];
export type InvoiceBatchUnlinkedStudent = components["schemas"]["InvoiceBatchUnlinkedStudent"];
/** The list's `payment_state` filter; drafts and cancelled invoices are in none of them. */
export type InvoicePaymentState = "unpaid" | "partly_paid" | "paid" | "overdue";

/** This school year's grades, each with its sections, restated with plain arrays. */
export interface ClassOptionGrade {
  id: string;
  name: string;
  name_ar: string | null;
  sections: { id: string; name: string; name_ar: string | null }[];
}
/** Restated with a plain array; see `../families/queries.ts` on the generated `readonly` arrays. */
export interface InvoiceBatchPreflight {
  total_count: number;
  unlinked_count: number;
  unlinked_students: InvoiceBatchUnlinkedStudent[];
  /** Awards for these students still waiting for the school admin's approval (not discounted). */
  pending_scholarship_award_count: number;
  pending_scholarship_student_count: number;
}

const PAGE_SIZE = 20;
/** The largest page the API serves; used when every page is fetched for a download. */
export const INVOICE_EXPORT_PAGE_SIZE = 100;

export interface InvoiceFilters {
  /** `""` means "every status" — left off the request rather than sent empty. */
  status: string;
  /** Matched server-side against the invoice number first (exact, indexed), then the student's
   * name/admission number — see `listInvoices`'s doc comment in the API's `service.ts`. */
  search: string;
  /** Inclusive YYYY-MM-DD bounds; absent or `""` leaves a bound off. */
  issuedFrom?: string;
  issuedTo?: string;
  dueFrom?: string;
  dueTo?: string;
  /** `""` or absent means every payment state (drafts and cancelled included). */
  paymentState?: InvoicePaymentState | "";
  gradeLevelId?: string;
  sectionId?: string;
}

/**
 * One page of `GET /api/finance/invoices`, shaped for `@studafy/ui`'s `useCursorPagination` — this
 * list carries no page-local mutation to patch optimistically (unlike `StudentsListPage`, which
 * documents why it uses TanStack Query instead), so the purpose-built hook is the simpler fit.
 */
export async function fetchInvoicesPage(
  filters: InvoiceFilters,
  cursor: string | undefined,
  limit = PAGE_SIZE,
): Promise<CursorPage<Invoice>> {
  const { data } = await api.GET("/api/finance/invoices", {
    params: {
      query: {
        limit,
        cursor,
        status: (filters.status || undefined) as "draft" | "submitted" | "cancelled" | undefined,
        search: filters.search || undefined,
        issued_from: filters.issuedFrom || undefined,
        issued_to: filters.issuedTo || undefined,
        due_from: filters.dueFrom || undefined,
        due_to: filters.dueTo || undefined,
        payment_state: filters.paymentState || undefined,
        grade_level_id: filters.gradeLevelId || undefined,
        section_id: filters.sectionId || undefined,
      },
    },
  });
  // `readonly Invoice[]` loses its array prototype through the generated response type here — the
  // same pre-existing `@studafy/api-client` typing gap `NotificationBell.tsx` documents for
  // `notifications`.
  return {
    items: (data?.invoices ?? []) as Invoice[],
    nextCursor: data?.next_cursor ?? undefined,
  };
}

export const CLASS_OPTIONS_KEY = ["finance", "class-options"] as const;

/**
 * This school year's grades and sections, for the list's grade and section filters and the
 * grades and sections an invoice batch bills.
 */
export async function fetchClassOptions(): Promise<ClassOptionGrade[]> {
  const { data } = await api.GET("/api/finance/class-options");
  return (data?.grades ?? []) as ClassOptionGrade[];
}

/**
 * Who a batch with this target would bill (the batch's own preflight), read as a query so the
 * grade and section picker can say how many students its choice bills before the batch starts.
 */
export async function previewInvoiceBatch(
  target: InvoiceBatchPreflightBody,
): Promise<InvoiceBatchPreflight> {
  const { data } = await api.POST("/api/finance/invoices/batches/preflight", { body: target });
  if (!data) throw new Error("Invoice batch preview returned no data.");
  return data as InvoiceBatchPreflight;
}

export function invoiceQueryKey(invoiceId: string) {
  return ["finance", "invoices", invoiceId] as const;
}

export async function fetchInvoice(invoiceId: string): Promise<InvoiceDetail> {
  const { data } = await api.GET("/api/finance/invoices/{invoiceId}", {
    params: { path: { invoiceId } },
  });
  if (!data) throw new Error("Invoice not found.");
  return data as InvoiceDetail;
}

// ---------------------------------------------------------------------------
// Batch generation — polled from `InvoiceBatchPage`'s progress panel while the batch is
// pending/processing.
// ---------------------------------------------------------------------------

/** One page of past batch runs, newest first, for `InvoiceBatchHistoryPage`. */
export async function fetchInvoiceBatchesPage(
  cursor: string | undefined,
): Promise<CursorPage<InvoiceBatch>> {
  const { data } = await api.GET("/api/finance/invoices/batches", {
    params: { query: { limit: PAGE_SIZE, cursor } },
  });
  return {
    items: (data?.invoice_batches ?? []) as InvoiceBatch[],
    nextCursor: data?.next_cursor ?? undefined,
  };
}

export function invoiceBatchQueryKey(batchId: string) {
  return ["finance", "invoices", "batches", batchId] as const;
}

export async function fetchInvoiceBatch(batchId: string): Promise<InvoiceBatch> {
  const { data } = await api.GET("/api/finance/invoices/batches/{batchId}", {
    params: { path: { batchId } },
  });
  if (!data) throw new Error("Invoice batch not found.");
  return data as InvoiceBatch;
}

const BATCH_ITEMS_PAGE_SIZE = 20;

export async function fetchInvoiceBatchItemsPage(
  batchId: string,
  cursor: string | undefined,
  status: InvoiceBatchItemStatus | "",
): Promise<{ items: InvoiceBatchItem[]; next_cursor: string | null }> {
  const { data } = await api.GET("/api/finance/invoices/batches/{batchId}/items", {
    params: {
      path: { batchId },
      query: {
        limit: BATCH_ITEMS_PAGE_SIZE,
        cursor,
        status: (status || undefined) as InvoiceBatchItemStatus | undefined,
      },
    },
  });
  return {
    items: (data?.items ?? []) as InvoiceBatchItem[],
    next_cursor: data?.next_cursor ?? null,
  };
}
