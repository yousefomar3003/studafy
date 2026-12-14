import { api } from "../../../lib/api";

import type { components } from "@studafy/api-client";

export type Refund = components["schemas"]["Refund"];
/** A refund as the list shows it: with its student, family, requester and approver by name. */
export type RefundListItem = components["schemas"]["RefundListItem"];
export type RefundStatus = Refund["status"];
export type ReasonCode = Refund["reason_code"];
export type RefundKind = Refund["kind"];
export type PayoutMode = Refund["payout_mode"];
export type RefundSettlement = Refund["settlement"];
export type InitiateRefundBody = components["schemas"]["InitiateRefundBody"];

/** A decimal amount at `minorUnit` precision, formatted the same way `RecordPaymentPage`'s
 * `formatMinorAmount` formats a payment's remaining balance. */
export function formatMinorAmount(minor: number, minorUnit: number): string {
  return (minor / 10 ** minorUnit).toFixed(minorUnit);
}

const PAGE_SIZE = 20;

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

export interface RefundFilters {
  status: RefundStatus | "";
  /** `""` means every kind. */
  kind?: RefundKind | "";
  studentId?: string;
  /** Invoice or credit note number, student, family or guardian phone; `""` for none. */
  search?: string;
}

export interface RefundsPage {
  items: RefundListItem[];
  total: number;
}

export async function fetchRefundsPage(
  filters: RefundFilters,
  offset: number,
): Promise<RefundsPage> {
  const { data } = await api.GET("/api/finance/refunds", {
    params: {
      query: {
        limit: PAGE_SIZE,
        offset,
        status: (filters.status || undefined) as RefundStatus | undefined,
        kind: (filters.kind || undefined) as RefundKind | undefined,
        student_id: filters.studentId,
        search: filters.search?.trim() || undefined,
      },
    },
  });
  return { items: (data?.refunds ?? []) as unknown as RefundListItem[], total: data?.total ?? 0 };
}

export const REFUNDS_PAGE_SIZE = PAGE_SIZE;

export function refundQueryKey(refundId: string) {
  return ["finance", "refunds", refundId] as const;
}

export async function fetchRefund(refundId: string): Promise<Refund> {
  const { data } = await api.GET("/api/finance/refunds/{refundId}", {
    params: { path: { refundId } },
  });
  if (!data) throw new Error("Refund request not found.");
  return data as Refund;
}

/** Every request for one student, newest first (one page of 100: a student's history is short). */
export async function fetchStudentRefunds(studentId: string): Promise<RefundListItem[]> {
  const { data } = await api.GET("/api/finance/refunds", {
    params: { query: { student_id: studentId, limit: 100, offset: 0 } },
  });
  return (data?.refunds ?? []) as unknown as RefundListItem[];
}

/** The invoice's net paid amount, in minor units: what a refund's amount is capped against. There
 * is no direct `paid_amount` field on `Invoice` (see `refunds/schemas.ts`'s own description of the
 * cap ERPNext enforces) — total minus outstanding is the same number ERPNext itself derives, so this
 * mirrors it rather than approximating. */
export function invoicePaidAmountMinor(invoice: {
  total_amount_minor: number;
  outstanding_amount_minor: number;
}): number {
  return invoice.total_amount_minor - invoice.outstanding_amount_minor;
}
