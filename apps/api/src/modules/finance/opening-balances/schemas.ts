import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

const MAX_CSV_LENGTH = 2_000_000;

export const openingBalanceImportIdParamSchema = z
  .object({
    importId: uuidSchema.openapi({ param: { name: "importId", in: "path" } }),
  })
  .openapi("FinanceOpeningBalanceImportIdParam");

export const openingBalanceStudentIdParamSchema = z
  .object({
    studentId: uuidSchema.openapi({ param: { name: "studentId", in: "path" } }),
  })
  .openapi("FinanceOpeningBalanceStudentIdParam");

export const ledgerOpeningEntryIdParamSchema = z
  .object({
    entryId: uuidSchema.openapi({ param: { name: "entryId", in: "path" } }),
  })
  .openapi("FinanceLedgerOpeningEntryIdParam");

export const uploadOpeningBalancesBodySchema = z
  .object({
    file_name: z.string().trim().min(1).max(255).openapi({ example: "opening-balances.xlsx" }),
    csv: z
      .string()
      .min(1)
      .max(MAX_CSV_LENGTH)
      .openapi({
        description:
          "The template's sheet as CSV text (the browser converts the workbook). The first row is " +
          "the header: admission number, student name, amount, description, original due date, in " +
          "English or Arabic, in any order.",
      }),
  })
  .openapi("FinanceUploadOpeningBalancesBody");

export const manualOpeningBalanceBodySchema = z
  .object({
    amount: z.number().positive().max(1_000_000_000).openapi({
      description:
        "What the student owed before the school moved to Studafy, in the school's currency.",
    }),
    description: z.string().trim().max(140).nullable().optional(),
    original_due_date: dateSchema.nullable().optional(),
  })
  .openapi("FinanceManualOpeningBalanceBody");

export const openingBalanceListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .openapi("FinanceOpeningBalanceListQuery");

const importStatusSchema = z
  .enum(["validated", "queued", "processing", "completed", "failed"])
  .openapi("FinanceOpeningBalanceImportStatus", {
    description:
      "validated: a preview, nothing posted. queued/processing: the worker is posting the rows. " +
      "completed: every row has its outcome. failed: the run itself failed; retry it.",
  });

export const openingBalanceImportSummarySchema = z
  .object({
    id: uuidSchema,
    source: z.enum(["upload", "manual"]).openapi("FinanceOpeningBalanceImportSource"),
    file_name: z.string().nullable(),
    status: importStatusSchema,
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    row_count: z.number().int(),
    create_rows: z.number().int(),
    exists_rows: z.number().int(),
    error_rows: z.number().int(),
    created_count: z.number().int(),
    already_existed_count: z.number().int(),
    failed_count: z.number().int(),
    pending_count: z.number().int(),
    total_amount: z.string().openapi({ description: "Sum of the rows to post." }),
    total_amount_minor: z.number().int(),
    uploaded_by: uuidSchema,
    created_at: dateTimeSchema,
    confirmed_at: dateTimeSchema.nullable(),
    completed_at: dateTimeSchema.nullable(),
  })
  .openapi("FinanceOpeningBalanceImportSummary");

export const openingBalanceImportRowSchema = z
  .object({
    id: uuidSchema,
    line_number: z.number().int(),
    admission_number: z.string().nullable(),
    student_name: z.string().nullable(),
    student_id: uuidSchema.nullable(),
    amount_text: z.string().nullable(),
    amount: z.string().nullable(),
    amount_minor: z.number().int().nullable(),
    description: z.string().nullable(),
    due_date_text: z.string().nullable(),
    original_due_date: dateSchema.nullable(),
    action: z.enum(["create", "exists", "error"]).openapi("FinanceOpeningBalanceRowAction"),
    issue: z
      .string()
      .nullable()
      .openapi({
        description:
          "Why an error row cannot be posted: missing_admission_number, unknown_student, " +
          "name_mismatch, missing_amount, bad_amount, amount_precision, bad_due_date, " +
          "description_too_long, duplicate_row.",
      }),
    outcome: z
      .enum(["pending", "created", "already_existed", "failed"])
      .nullable()
      .openapi("FinanceOpeningBalanceRowOutcome"),
    erpnext_docname: z.string().nullable(),
    error_message: z.string().nullable(),
  })
  .openapi("FinanceOpeningBalanceImportRow");

export const openingBalanceImportDetailSchema = openingBalanceImportSummarySchema
  .extend({ rows: z.array(openingBalanceImportRowSchema) })
  .openapi("FinanceOpeningBalanceImportDetail");

export const openingBalanceImportListSchema = z
  .object({ imports: z.array(openingBalanceImportSummarySchema), total: z.number().int() })
  .openapi("FinanceOpeningBalanceImportList");

export const openingBalanceTemplateStudentsSchema = z
  .object({
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    students: z.array(
      z
        .object({
          id: uuidSchema,
          admission_number: z.string(),
          name: z.string(),
          status: z.string(),
        })
        .openapi("FinanceOpeningBalanceTemplateStudent"),
    ),
  })
  .openapi("FinanceOpeningBalanceTemplateStudents");

// ---------------------------------------------------------------------------
// Ledger opening entry
// ---------------------------------------------------------------------------

export const ledgerAccountOptionSchema = z
  .object({
    name: z.string().openapi({ description: "ERPNext Account docname, e.g. 'Cash - STUD'." }),
    account_name: z.string(),
    account_type: z.string().nullable(),
    root_type: z.string().nullable().openapi({ description: "Asset, Liability or Equity." }),
  })
  .openapi("FinanceLedgerAccountOption");

export const ledgerOpeningLineSchema = z
  .object({
    account: z.string(),
    debit: z.string(),
    debit_minor: z.number().int(),
    credit: z.string(),
    credit_minor: z.number().int(),
  })
  .openapi("FinanceLedgerOpeningLine");

export const ledgerOpeningEntrySchema = z
  .object({
    id: uuidSchema,
    status: z
      .enum(["posting", "posted", "failed", "cancelled"])
      .openapi("FinanceLedgerOpeningStatus"),
    posting_date: dateSchema,
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    total: z.string(),
    total_minor: z.number().int(),
    lines: z.array(ledgerOpeningLineSchema),
    remark: z.string().nullable(),
    erpnext_docname: z.string().nullable(),
    created_by: uuidSchema,
    created_at: dateTimeSchema,
    posted_at: dateTimeSchema.nullable(),
    cancelled_at: dateTimeSchema.nullable(),
    cancel_reason: z.string().nullable(),
  })
  .openapi("FinanceLedgerOpeningEntry");

export const ledgerOpeningStateSchema = z
  .object({
    company: z.string(),
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    accounts: z.array(ledgerAccountOptionSchema),
    entry: ledgerOpeningEntrySchema.nullable().openapi({
      description: "The posted (or being posted) entry; null when there is none.",
    }),
    history: z.array(ledgerOpeningEntrySchema),
  })
  .openapi("FinanceLedgerOpeningState");

export const postLedgerOpeningBodySchema = z
  .object({
    posting_date: dateSchema
      .optional()
      .openapi({ description: "The go-live date. Today if omitted." }),
    remark: z.string().trim().max(500).nullable().optional(),
    lines: z
      .array(
        z
          .object({
            account: z.string().trim().min(1).max(140),
            debit: z.number().min(0).max(1_000_000_000_000).optional(),
            credit: z.number().min(0).max(1_000_000_000_000).optional(),
          })
          .openapi("FinancePostLedgerOpeningLine"),
      )
      .min(2)
      .max(500),
  })
  .openapi("FinancePostLedgerOpeningBody");

export const reverseLedgerOpeningBodySchema = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .openapi("FinanceReverseLedgerOpeningBody");
