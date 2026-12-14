import { z } from "@hono/zod-openapi";
import { uuidSchema, dateTimeSchema } from "@studafy/shared-schemas";

export const reasonCodeSchema = z
  .enum([
    "overpayment",
    "withdrawal",
    "discount_adjustment",
    "error_correction",
    "write_off",
    "bounced_cheque",
  ])
  .openapi("ReasonCode", {
    description:
      "Classification for the refund reason. ERPNext receives this as a custom field but does not " +
      "enforce it — the classification is for local reporting and audit. `write_off` clears a " +
      "balance that will not be collected and may not exceed the invoice's outstanding amount. " +
      "`bounced_cheque` is only for reversing a cheque payment the bank returned unpaid.",
  });

export const refundKindSchema = z
  .enum(["credit_note", "invoice_cancellation", "payment_reversal"])
  .openapi("RefundKind", {
    description:
      "What approval does in ERPNext. `credit_note` — a Credit Note journal entry for the amount " +
      "(refund, fee correction, write-off), with any payout to the family in the same entry. `invoice_cancellation` — cancel an invoice nothing was paid " +
      "against. `payment_reversal` — cancel a payment recorded by mistake; its invoice is owed " +
      "again. The last two complete on approval.",
  });

export const payoutModeSchema = z
  .enum(["cash", "bank_transfer", "card_external", "cheque", "credit"])
  .openapi("RefundPayoutMode", {
    description:
      "How the part of a refund not taken off what the invoice still owes goes back to the family. " +
      "`cash`, `bank_transfer`, `card_external` or `cheque`: handed back on approval, from the school's " +
      "default account for that mode of payment in ERPNext. `credit`: kept on the family's account " +
      "for a later invoice.",
  });

export const refundSettlementSchema = z
  .enum(["pending", "invoice", "paid_out", "family_credit"])
  .openapi("RefundSettlement", {
    description:
      "What the approval did. `pending` — not approved yet. `invoice` — all of it taken off what " +
      "the invoice owed. `paid_out` — what the invoice owed was credited and the rest " +
      "(`paid_out_amount`) handed back by `payout_mode`. `family_credit` — the rest kept on the " +
      "family's account.",
  });

export const refundStatusSchema = z
  .enum(["pending_approval", "approved", "rejected", "submitted_to_erpnext", "completed", "failed"])
  .openapi("RefundStatus", {
    description:
      "`pending_approval` — maker created, awaiting checker. " +
      "`approved` — checker approved but not yet forwarded. " +
      "`rejected` — checker declined. " +
      "`submitted_to_erpnext` — forwarded to ERPNext, awaiting its submission webhook (no longer " +
      "used for credit notes, which complete on approval). " +
      "`completed` — ERPNext has the credit note (and any payout). " +
      "`failed` — ERPNext rejected or processing failed.",
  });

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

export const refundIdParamSchema = z
  .object({
    refundId: uuidSchema.openapi({
      param: { name: "refundId", in: "path" },
      description: "Refund request UUID.",
    }),
  })
  .openapi("RefundIdParam");

export const correctionInvoiceParamSchema = z
  .object({
    invoiceId: uuidSchema.openapi({
      param: { name: "invoiceId", in: "path" },
      description: "app.invoice_cache row id.",
    }),
  })
  .openapi("CorrectionInvoiceParam");

export const correctionPaymentParamSchema = z
  .object({
    paymentId: uuidSchema.openapi({
      param: { name: "paymentId", in: "path" },
      description: "Studafy payment UUID (app.payment_cache row id).",
    }),
  })
  .openapi("CorrectionPaymentParam");

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

export const initiateRefundBodySchema = z
  .object({
    student_id: uuidSchema.openapi({
      description: "Local student this refund is for.",
    }),
    erpnext_invoice_id: z
      .string()
      .trim()
      .min(1)
      .max(140)
      .openapi({
        description:
          "ERPNext Sales Invoice document name to refund against (e.g. 'ACC-SINV-2026-00042'). " +
          "Not a UUID — ERPNext names its own documents.",
      }),
    amount: z
      .number()
      .positive()
      .openapi({
        description:
          "Decimal amount in `currency` to refund. Must not exceed the paid amount on the " +
          "target invoice; ERPNext rejects an over-refund and that refusal is passed through unchanged.",
      }),
    currency: z
      .string()
      .length(3)
      .regex(/^[A-Z]{3}$/)
      .default("JOD")
      .openapi({ description: "ISO 4217 code. Must exist and be active in app.currencies." }),
    reason_code: reasonCodeSchema,
    reason_notes: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .openapi({ description: "Free-text explanation for the refund reason." }),
    // Optional with the default applied by the service (cash), not .default(): a default on a shared
    // enum breaks the generated mobile client.
    payout_mode: payoutModeSchema.optional(),
  })
  .openapi("InitiateRefundBody");

export const approveRefundBodySchema = z.object({}).openapi("ApproveRefundBody", {
  description: "Empty body — approval is an administrative authorization, not a data submission.",
});

export const correctionRequestBodySchema = z
  .object({
    reason_code: reasonCodeSchema.default("error_correction"),
    reason_notes: z.string().trim().min(1).max(1000).openapi({
      description: "Why: shown to the approver and kept in the audit trail.",
    }),
  })
  .openapi("CorrectionRequestBody");

export const rejectRefundBodySchema = z
  .object({
    reason_notes: z.string().trim().min(1).max(1000).openapi({
      description: "Mandatory explanation for why the refund request was rejected.",
    }),
  })
  .openapi("RejectRefundBody");

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const refundQuerySchema = z
  .object({
    student_id: uuidSchema.optional().openapi({ description: "Filter by student." }),
    status: refundStatusSchema.optional(),
    kind: refundKindSchema.optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .openapi({
        description:
          "Matches the invoice or credit note number, or the student's name or admission number, " +
          "the family's name, or a guardian's phone (digits only are compared).",
      }),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .openapi("RefundQuery");

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export const refundSchema = z
  .object({
    id: uuidSchema,
    school_id: uuidSchema,
    kind: refundKindSchema,
    payment_entry_id: uuidSchema.nullable().openapi({
      description: "The payment a `payment_reversal` cancels; null for the other kinds.",
    }),
    erpnext_invoice_id: z.string(),
    erpnext_credit_note_id: z.string().nullable(),
    student_id: uuidSchema,
    amount: z.string().openapi({
      description: "Decimal string at the currency's precision, e.g. '125.500'.",
    }),
    amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    reason_code: reasonCodeSchema,
    reason_notes: z.string().nullable(),
    payout_mode: payoutModeSchema,
    settlement: refundSettlementSchema,
    paid_out_amount: z.string().openapi({
      description:
        "What was handed back to the family, as a decimal string; '0.000' unless paid_out.",
    }),
    paid_out_amount_minor: z.number().int(),
    receipt_url: z
      .string()
      .nullable()
      .openapi({
        description:
          "Path of the refund's PDF receipt on this API (`GET " +
          "/api/finance/refunds/{refundId}/receipt`), present once money was handed back " +
          "(`settlement: paid_out`). Relative to the API origin; fetched with the caller's token.",
      }),
    status: refundStatusSchema,
    maker_id: uuidSchema,
    checker_id: uuidSchema.nullable(),
    approved_at: dateTimeSchema.nullable(),
    completed_at: dateTimeSchema.nullable(),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Refund");

export const refundListItemSchema = refundSchema
  .extend({
    student_name: z.string().nullable(),
    admission_number: z.string().nullable(),
    family_id: uuidSchema.nullable().openapi({ description: "Null when no family is linked." }),
    family_name: z.string().nullable(),
    invoice_id: uuidSchema.nullable().openapi({
      description: "The invoice's Studafy id (app.invoice_cache), for linking; null if not cached.",
    }),
    maker_name: z.string().nullable().openapi({ description: "Who asked for it." }),
    checker_name: z.string().nullable().openapi({
      description: "Who approved or rejected it (see `status`); null while pending.",
    }),
  })
  .openapi("RefundListItem");

export const refundListSchema = z
  .object({
    refunds: z.array(refundListItemSchema),
    total: z.number().int(),
  })
  .openapi("RefundList");

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

export const refundProcessedWebhookSchema = z
  .object({
    event_id: z.string().min(1).openapi({
      description: "ERPNext's unique id for this delivery. Used to deduplicate redeliveries.",
    }),
    doctype: z
      .string()
      .min(1)
      .default("Sales Invoice")
      .openapi({ description: "ERPNext DocType." }),
    action: z
      .string()
      .min(1)
      .openapi({ description: "ERPNext document action, e.g. 'submit' or 'on_submit'." }),
    data: z.record(z.string(), z.unknown()).openapi({
      description:
        "The ERPNext Sales Invoice document. Must carry school_id (or custom_school_id). " +
        "The payload is untenanted without it.",
    }),
  })
  .openapi("RefundProcessedWebhook");

export const webhookAcceptedSchema = z.object({ ok: z.literal(true) }).openapi("WebhookAccepted");
