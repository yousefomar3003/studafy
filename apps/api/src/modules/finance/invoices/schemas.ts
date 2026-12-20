import { z } from "@hono/zod-openapi";
import {
  dateSchema,
  dateTimeSchema,
  paginationQuerySchema,
  uuidSchema,
} from "@studafy/shared-schemas";

import { classFilterQueryShape } from "../class-scope";

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** The only three values `erpNextStatusFromDocstatus` (payments/projection.ts) ever produces for a
 * Sales Invoice, mirroring `KNOWN_STATUS_LABELS` in the frontend's fee-structure `labels.ts`. */
export const invoiceStatusValues = ["draft", "submitted", "cancelled"] as const;
export const invoiceStatusSchema = z.enum(invoiceStatusValues);
export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>;

/** Where an issued invoice stands with the family; drafts and cancelled invoices are in none. */
export const invoicePaymentStateValues = ["unpaid", "partly_paid", "paid", "overdue"] as const;
export const invoicePaymentStateSchema = z.enum(invoicePaymentStateValues).openapi({
  description:
    "`unpaid` — nothing paid yet. `partly_paid` — some paid, some still owed. `paid` — nothing " +
    "owed. `overdue` — something still owed past the due date. Drafts and cancelled invoices match " +
    "none of them.",
});
export type InvoicePaymentState = z.infer<typeof invoicePaymentStateSchema>;

export const invoiceBatchStatusValues = ["pending", "processing", "completed", "failed"] as const;
export const invoiceBatchStatusSchema = z.enum(invoiceBatchStatusValues);
export type InvoiceBatchStatus = z.infer<typeof invoiceBatchStatusSchema>;

export const invoiceBatchItemStatusValues = [
  "pending",
  "succeeded",
  "already_existed",
  "failed",
] as const;
export const invoiceBatchItemStatusSchema = z.enum(invoiceBatchItemStatusValues);
export type InvoiceBatchItemStatus = z.infer<typeof invoiceBatchItemStatusSchema>;

// ---------------------------------------------------------------------------
// Path params
// ---------------------------------------------------------------------------

export const invoiceIdParamSchema = z
  .object({
    invoiceId: uuidSchema.openapi({
      param: { name: "invoiceId", in: "path" },
      description: "app.invoice_cache row id.",
    }),
  })
  .openapi("InvoiceIdParam");

export const invoiceBatchIdParamSchema = z
  .object({
    batchId: uuidSchema.openapi({
      param: { name: "batchId", in: "path" },
      description: "app.invoice_batches row id.",
    }),
  })
  .openapi("InvoiceBatchIdParam");

// ---------------------------------------------------------------------------
// Invoice list / detail
// ---------------------------------------------------------------------------

export const invoiceQuerySchema = paginationQuerySchema
  .extend({
    status: invoiceStatusSchema.optional(),
    payment_state: invoicePaymentStateSchema.optional(),
    student_id: uuidSchema.optional().openapi({ description: "Filter to one student." }),
    ...classFilterQueryShape,
    search: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .openapi({
        description:
          "Exact invoice-number match first; falls back to the student's name or admission number, " +
          "the family's name, or a guardian's phone (digits only are compared).",
      }),
    issued_from: dateSchema.optional().openapi({ description: "Issued on or after (YYYY-MM-DD)." }),
    issued_to: dateSchema.optional().openapi({ description: "Issued on or before (YYYY-MM-DD)." }),
    due_from: dateSchema.optional().openapi({ description: "Due on or after (YYYY-MM-DD)." }),
    due_to: dateSchema.optional().openapi({ description: "Due on or before (YYYY-MM-DD)." }),
  })
  .refine((q) => !q.issued_from || !q.issued_to || q.issued_from <= q.issued_to, {
    message: "issued_from must be on or before issued_to",
    path: ["issued_to"],
  })
  .refine((q) => !q.due_from || !q.due_to || q.due_from <= q.due_to, {
    message: "due_from must be on or before due_to",
    path: ["due_to"],
  })
  .openapi("InvoiceQuery");

export const invoiceSchema = z
  .object({
    id: uuidSchema,
    school_id: uuidSchema,
    student_id: uuidSchema,
    student_name: z.string(),
    admission_number: z.string(),
    family_id: uuidSchema.nullable().openapi({
      description: "The student's family, for finance's family view; null when none is linked.",
    }),
    family_name: z.string().nullable(),
    family_child_count: z.number().int().nullable().openapi({
      description: "How many children the family has at the school; null when no family is linked.",
    }),
    erpnext_docname: z.string().openapi({ description: "The invoice number." }),
    erpnext_status: z.string(),
    // Strings, not numbers: minor units at the currency's own precision — see
    // `formatMinorUnits`'s doc comment in `../currency.ts` for why JOD's 3 decimals rules out a
    // float here, same reasoning `feeStructureSchema.total_amount` already documents.
    total_amount: z.string(),
    total_amount_minor: z.number().int(),
    outstanding_amount: z.string(),
    outstanding_amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    issued_date: dateSchema,
    due_date: dateSchema.nullable(),
    last_synced_at: dateTimeSchema,
    is_opening_balance: z.boolean().openapi({
      description:
        "What the family owed before the school moved to Studafy (an ERPNext opening invoice): " +
        'shown as "Previous balance".',
    }),
    is_previous_year: z.boolean().openapi({
      description:
        "Carried over from an earlier academic year (opening balances included): part of the " +
        '"Previous years\' balance".',
    }),
  })
  .openapi("Invoice");

export const invoiceListSchema = z
  .object({
    invoices: z.array(invoiceSchema),
    next_cursor: z.string().nullable(),
  })
  .openapi("InvoiceList");

const invoiceLineSchema = z
  .object({
    fee_category: z.string(),
    description: z.string().nullable(),
    quantity: z.number(),
    // A plain decimal number, not a minor-units string: ERPNext's own Sales Invoice Item payload
    // (`erpnext_payload.items[].rate`) already carries a decimal, so re-encoding it through
    // `formatMinorUnits` would add a conversion this data was never put through in the first
    // place. `getInvoiceDetail` (service.ts) parses it defensively — a malformed item is dropped,
    // not guessed at.
    amount: z.number(),
  })
  .openapi("InvoiceLine");

const invoiceTaxSchema = z
  .object({
    description: z.string().openapi({ description: "The tax line's label, e.g. 'VAT 5%'." }),
    rate: z.number().nullable().openapi({ description: "Percent; null for a fixed charge." }),
    amount: z.number().openapi({ description: "Decimal, as ERPNext computed it." }),
  })
  .openapi("InvoiceTax");

export const invoiceDetailSchema = invoiceSchema
  .extend({
    lines: z.array(invoiceLineSchema),
    net_total: z.number().nullable().openapi({
      description: "Total before tax, from ERPNext; null on an invoice cached without it.",
    }),
    taxes: z.array(invoiceTaxSchema).openapi({
      description: "ERPNext's tax rows on this invoice; empty when it carries no tax.",
    }),
    tax_registration_number: z.string().nullable().openapi({
      description: "The school's tax registration number (VAT settings), for the printed invoice.",
    }),
  })
  .openapi("InvoiceDetail");

// ---------------------------------------------------------------------------
// Batch generation
// ---------------------------------------------------------------------------

const targetClassIdsSchema = z
  .array(uuidSchema)
  .min(1)
  .max(500)
  .optional()
  .openapi({
    description:
      "Deprecated: bill the students actively enrolled in these teaching classes. Kept for older " +
      "clients; bill by `target_grade_level_ids` / `target_section_ids` instead.",
  });

const targetGradeLevelIdsSchema = z
  .array(uuidSchema)
  .min(1)
  .max(100)
  .optional()
  .openapi({
    description:
      "Bill the enrolled students placed in any section of these grades this school year. " +
      "Combinable with `target_section_ids` (the union is billed). Capped at 5,000 students.",
  });

const targetSectionIdsSchema = z
  .array(uuidSchema)
  .min(1)
  .max(500)
  .optional()
  .openapi({
    description:
      "Bill the enrolled students placed in these sections this school year. Combinable with " +
      "`target_grade_level_ids`.",
  });

const targetStudentIdsSchema = z
  .array(uuidSchema)
  .min(1)
  .max(500)
  .optional()
  .openapi({
    description:
      "Bill exactly these students instead (each must be enrolled); not combinable with " +
      "the class, grade or section targets.",
  });

interface BatchTargetFields {
  target_class_ids?: string[];
  target_grade_level_ids?: string[];
  target_section_ids?: string[];
  target_student_ids?: string[];
}

/** Every enrolled student (no target), classes, grades and/or sections, or chosen students. */
const oneTargetKind = {
  check: (body: BatchTargetFields) =>
    [
      body.target_class_ids,
      body.target_grade_level_ids || body.target_section_ids,
      body.target_student_ids,
    ].filter(Boolean).length <= 1,
  params: {
    message: "Target classes, grades and sections, or students: only one of them",
    path: ["target_student_ids"],
  },
};

export const createInvoiceBatchBodySchema = z
  .object({
    fee_structure_erpnext_name: z
      .string()
      .trim()
      .min(1)
      .openapi({ description: "ERPNext Fee Structure document name to invoice against." }),
    period_title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable billing period, e.g. 'Spring 2026 Term 1'." }),
    due_date: dateSchema.optional(),
    installment_due_dates: z
      .array(dateSchema)
      .min(1)
      .max(12)
      .refine((dates) => new Set(dates).size === dates.length, {
        message: "Each instalment due date can be used once",
      })
      .optional()
      .openapi({
        description:
          "A payment plan: each student's invoice carries one ERPNext payment schedule row per " +
          "date (up to 12), the total split evenly, and shows as that many instalments. The plan " +
          "applies when the invoice is raised: a student already billed for this structure and " +
          "period keeps their invoice as it is. Dates must not be before today. Not with `due_date`; " +
          "the invoice is due on the last instalment.",
      }),
    target_class_ids: targetClassIdsSchema,
    target_grade_level_ids: targetGradeLevelIdsSchema,
    target_section_ids: targetSectionIdsSchema,
    target_student_ids: targetStudentIdsSchema,
  })
  .refine(oneTargetKind.check, oneTargetKind.params)
  .refine((body) => !(body.due_date && body.installment_due_dates), {
    message: "Give a due date or instalment due dates, not both",
    path: ["installment_due_dates"],
  })
  .openapi("CreateInvoiceBatchBody");

export const invoiceBatchPreflightBodySchema = z
  .object({
    target_class_ids: targetClassIdsSchema,
    target_grade_level_ids: targetGradeLevelIdsSchema,
    target_section_ids: targetSectionIdsSchema,
    target_student_ids: targetStudentIdsSchema,
  })
  .refine(oneTargetKind.check, oneTargetKind.params)
  .openapi("InvoiceBatchPreflightBody");

export const invoiceBatchUnlinkedStudentSchema = z
  .object({ id: uuidSchema, name: z.string(), admission_number: z.string() })
  .openapi("InvoiceBatchUnlinkedStudent");

export const invoiceBatchPreflightSchema = z
  .object({
    total_count: z.number().int().openapi({ description: "Students the batch would bill." }),
    unlinked_count: z
      .number()
      .int()
      .openapi({
        description:
          "Of those, students no guardian is linked to (no family): no sibling discount applies " +
          "to their invoice and no parent can see or pay it.",
      }),
    unlinked_students: z.array(invoiceBatchUnlinkedStudentSchema).openapi({
      description: "The first 100 unlinked students by name.",
    }),
    pending_scholarship_award_count: z
      .number()
      .int()
      .openapi({
        description:
          "Scholarship awards for these students still waiting for the school admin's approval " +
          "(on active scholarships). Billing discounts approved awards only, so these students " +
          "would be invoiced without the discount.",
      }),
    pending_scholarship_student_count: z
      .number()
      .int()
      .openapi({ description: "How many students those pending awards belong to." }),
  })
  .openapi("InvoiceBatchPreflight");

export const invoiceBatchTargetGradeSchema = z
  .object({ id: uuidSchema, name: z.string(), name_ar: z.string().nullable() })
  .openapi("InvoiceBatchTargetGrade");

export const invoiceBatchTargetSectionSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    name_ar: z.string().nullable(),
    grade_name: z.string(),
    grade_name_ar: z.string().nullable(),
  })
  .openapi("InvoiceBatchTargetSection");

export const invoiceBatchSchema = z
  .object({
    id: uuidSchema,
    school_id: uuidSchema,
    created_by: uuidSchema,
    status: invoiceBatchStatusSchema,
    fee_structure_erpnext_name: z.string(),
    fee_structure_title: z.string().nullable().openapi({
      description:
        "The fee structure's name as the school wrote it; null when it is not in the local cache.",
    }),
    period_title: z.string(),
    due_date: dateSchema.nullable(),
    target_class_ids: z.array(uuidSchema).nullable(),
    target_grades: z.array(invoiceBatchTargetGradeSchema).nullable().openapi({
      description: "The grades the batch billed, by name; null when it billed none by grade.",
    }),
    target_sections: z.array(invoiceBatchTargetSectionSchema).nullable().openapi({
      description:
        "The sections the batch billed, each with its grade; null when it billed none by section.",
    }),
    total_count: z.number().int(),
    succeeded_count: z.number().int(),
    already_existed_count: z.number().int(),
    failed_count: z.number().int(),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
    completed_at: dateTimeSchema.nullable(),
  })
  .openapi("InvoiceBatch");

export const invoiceBatchListQuerySchema = paginationQuerySchema.openapi("InvoiceBatchListQuery");

export const invoiceBatchListSchema = z
  .object({
    invoice_batches: z.array(invoiceBatchSchema),
    next_cursor: z.string().nullable(),
  })
  .openapi("InvoiceBatchList");

export const invoiceBatchItemQuerySchema = paginationQuerySchema
  .extend({ status: invoiceBatchItemStatusSchema.optional() })
  .openapi("InvoiceBatchItemQuery");

export const invoiceBatchItemSchema = z
  .object({
    id: uuidSchema,
    batch_id: uuidSchema,
    student_id: uuidSchema,
    student_name: z.string(),
    admission_number: z.string(),
    status: invoiceBatchItemStatusSchema,
    erpnext_docname: z.string().nullable(),
    error_message: z.string().nullable(),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("InvoiceBatchItem");

export const invoiceBatchItemListSchema = z
  .object({
    items: z.array(invoiceBatchItemSchema),
    next_cursor: z.string().nullable(),
  })
  .openapi("InvoiceBatchItemList");
