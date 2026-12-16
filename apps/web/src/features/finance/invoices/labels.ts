import type { Invoice, InvoiceBatch, InvoiceBatchItem, InvoicePaymentState } from "./queries";
import type { TFunction } from "i18next";

// ---------------------------------------------------------------------------
// Invoice status — the three ERPNext docstatus-derived values `fee-structures/labels.ts`
// documents for a fee structure (`erpNextStatusFromDocstatus`, shared by every synced finance
// entity). Not a closed enum on the wire: an unrecognized value falls back to itself.
// ---------------------------------------------------------------------------

// ERPNext calls a posted invoice "submitted"; a school office says it was issued, so that is the
// word shown (the API value stays "submitted"). Draft and cancelled use the invoice's own words,
// which agree with "invoice" in Arabic.
const KNOWN_INVOICE_STATUS_LABEL_KEYS: Record<string, string> = {
  draft: "finance.invoiceStatus.Draft",
  submitted: "finance.invoiceStatus.Issued",
  cancelled: "finance.invoiceStatus.Cancelled",
  // ERPNext Sales Invoice payment statuses, which synced invoices carry once submitted.
  Paid: "finance.invoiceStatus.Paid",
  Unpaid: "finance.invoiceStatus.Unpaid",
  "Partly Paid": "finance.invoiceStatus.PartlyPaid",
  Overdue: "finance.invoiceStatus.Overdue",
  Return: "finance.invoiceStatus.Return",
  "Credit Note Issued": "finance.invoiceStatus.CreditNoteIssued",
  Cancelled: "finance.invoiceStatus.Cancelled",
  Draft: "finance.invoiceStatus.Draft",
};

export function invoiceStatusLabel(status: Invoice["erpnext_status"], t: TFunction): string {
  // A lookup into a small fixed local object for display text, not a property/path access driven
  // by untrusted input — the same bounded-key shape `fee-structures/labels.ts` documents.
  // eslint-disable-next-line security/detect-object-injection
  const key = KNOWN_INVOICE_STATUS_LABEL_KEYS[status];
  return key ? t(key) : status;
}

export function invoiceStatusTone(
  status: Invoice["erpnext_status"],
): "success" | "warning" | "neutral" {
  if (status === "submitted") return "success";
  if (status === "draft") return "warning";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Payment state — where an issued invoice stands with the family, worked out the same way the
// list's `payment_state` filter is (apps/api/src/modules/finance/invoices/service.ts).
// ---------------------------------------------------------------------------

export const PAYMENT_STATE_LABEL_KEYS: Record<InvoicePaymentState, string> = {
  unpaid: "finance.invoiceStatus.Unpaid",
  partly_paid: "finance.invoiceStatus.PartlyPaid",
  paid: "finance.invoiceStatus.Paid",
  overdue: "finance.invoiceStatus.Overdue",
};

/** Null for a draft or cancelled invoice, which is no one's debt. `today` is YYYY-MM-DD. */
export function invoicePaymentState(
  invoice: Pick<
    Invoice,
    "erpnext_status" | "outstanding_amount_minor" | "total_amount_minor" | "due_date"
  >,
  today: string,
): InvoicePaymentState | null {
  const status = invoice.erpnext_status.toLowerCase();
  if (status === "draft" || status === "cancelled") return null;
  if (invoice.outstanding_amount_minor <= 0) return "paid";
  if (invoice.due_date && invoice.due_date < today) return "overdue";
  return invoice.outstanding_amount_minor < invoice.total_amount_minor ? "partly_paid" : "unpaid";
}

export function paymentStateTone(state: InvoicePaymentState): "success" | "warning" | "danger" {
  if (state === "paid") return "success";
  if (state === "overdue") return "danger";
  return "warning";
}

// ---------------------------------------------------------------------------
// Batch status
// ---------------------------------------------------------------------------

const BATCH_STATUS_LABEL_KEYS: Record<InvoiceBatch["status"], string> = {
  pending: "finance.invoices.batchStatus.pending",
  processing: "finance.invoices.batchStatus.processing",
  completed: "finance.invoices.batchStatus.completed",
  failed: "finance.invoices.batchStatus.failed",
};

export function invoiceBatchStatusLabel(status: InvoiceBatch["status"], t: TFunction): string {
  // A lookup into a small fixed local object keyed by a closed union type, not a property/path
  // access driven by untrusted input — same bounded-key shape `invoiceStatusLabel` documents above.
  // eslint-disable-next-line security/detect-object-injection
  return t(BATCH_STATUS_LABEL_KEYS[status]);
}

export function invoiceBatchStatusTone(
  status: InvoiceBatch["status"],
): "success" | "warning" | "danger" | "neutral" {
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  if (status === "processing") return "warning";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Batch item status
// ---------------------------------------------------------------------------

const BATCH_ITEM_STATUS_LABEL_KEYS: Record<InvoiceBatchItem["status"], string> = {
  pending: "finance.invoices.batchItemStatus.pending",
  succeeded: "finance.invoices.batchItemStatus.succeeded",
  already_existed: "finance.invoices.batchItemStatus.already_existed",
  failed: "finance.invoices.batchItemStatus.failed",
};

export function invoiceBatchItemStatusLabel(
  status: InvoiceBatchItem["status"],
  t: TFunction,
): string {
  // Same bounded-key shape as `invoiceStatusLabel` above.
  // eslint-disable-next-line security/detect-object-injection
  return t(BATCH_ITEM_STATUS_LABEL_KEYS[status]);
}

export function invoiceBatchItemStatusTone(
  status: InvoiceBatchItem["status"],
): "success" | "warning" | "danger" | "neutral" {
  if (status === "succeeded" || status === "already_existed") return "success";
  if (status === "failed") return "danger";
  if (status === "pending") return "neutral";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Batch target — who a batch billed, as stored on it: grades and sections by name, or (an older
// target) a count of teaching classes. A batch that billed every student or picked students
// stores no target, so it has no summary.
// ---------------------------------------------------------------------------

export function invoiceBatchTargetSummary(
  batch: Pick<InvoiceBatch, "target_grades" | "target_sections" | "target_class_ids">,
  t: TFunction,
  arabic: boolean,
): string | null {
  const name = (item: { name: string; name_ar: string | null }) =>
    (arabic && item.name_ar) || item.name;
  const parts: string[] = [];
  if (batch.target_grades && batch.target_grades.length > 0) {
    parts.push(
      t("finance.invoices.batch.targetSummary.grades", {
        names: batch.target_grades.map(name).join(arabic ? "، " : ", "),
      }),
    );
  }
  if (batch.target_sections && batch.target_sections.length > 0) {
    parts.push(
      t("finance.invoices.batch.targetSummary.sections", {
        names: batch.target_sections
          .map((section) =>
            t("finance.invoices.batch.targetSummary.sectionName", {
              grade: (arabic && section.grade_name_ar) || section.grade_name,
              section: name(section),
            }),
          )
          .join(arabic ? "، " : ", "),
      }),
    );
  }
  if (parts.length === 0 && batch.target_class_ids && batch.target_class_ids.length > 0) {
    parts.push(
      t("finance.invoices.batch.targetSummary.classes", { count: batch.target_class_ids.length }),
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
