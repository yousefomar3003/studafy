import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

export const financialHoldSettingsSchema = z
  .object({
    configured: z.boolean().openapi({ description: "False until the school first saves them." }),
    is_enabled: z.boolean(),
    min_outstanding: z.string().nullable().openapi({
      description: "Hold when the student owes at least this much (counted invoices only).",
    }),
    min_outstanding_minor: z.number().int().nullable(),
    currency: z.string().nullable(),
    currency_minor_unit: z.number().int().nullable(),
    min_days_overdue: z.number().int().nullable().openapi({
      description:
        "Only invoices at least this many days past due count. Null: everything still owed counts.",
    }),
    blocks_promotion: z.boolean().openapi({
      description: "A held student is not placed in the next academic year.",
    }),
    blocks_report_cards: z.boolean().openapi({
      description: "A held student's report cards and results are not shown in the parent app.",
    }),
    updated_by: uuidSchema.nullable(),
    updated_at: dateTimeSchema.nullable(),
  })
  .openapi("FinanceFinancialHoldSettings");

export const updateFinancialHoldSettingsBodySchema = z
  .object({
    is_enabled: z.boolean(),
    min_outstanding: z.number().positive().max(1_000_000_000).nullable().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional()
      .openapi({ description: "The amount's currency; the school's own when omitted." }),
    min_days_overdue: z.number().int().min(0).max(3650).nullable().optional(),
    blocks_promotion: z.boolean(),
    blocks_report_cards: z.boolean(),
  })
  .openapi("FinanceUpdateFinancialHoldSettingsBody");

export const studentHoldSchema = z
  .object({
    student_id: uuidSchema,
    over_threshold: z.boolean(),
    overridden: z.boolean(),
    on_hold: z.boolean().openapi({
      description: "Over the threshold and not overridden: the blocked actions refuse.",
    }),
    blocks_promotion: z.boolean(),
    blocks_report_cards: z.boolean(),
    amount: z.string().nullable().openapi({ description: "What counts toward the threshold." }),
    amount_minor: z.number().int(),
    currency: z.string().nullable(),
    oldest_due_date: dateSchema.nullable(),
    days_overdue: z.number().int().nullable(),
    override: z
      .object({
        id: uuidSchema,
        reason: z.string(),
        created_by: uuidSchema,
        created_at: dateTimeSchema,
      })
      .nullable()
      .openapi("FinanceFinancialHoldOverride"),
  })
  .openapi("FinanceStudentFinancialHold");

export const studentHoldsQuerySchema = z
  .object({
    student_ids: z.string().min(1).max(40_000).openapi({
      description: "Comma-separated student UUIDs, at most 1,000.",
    }),
  })
  .openapi("FinanceStudentFinancialHoldsQuery");

export const studentHoldsSchema = z
  .object({
    enabled: z.boolean(),
    holds: z.array(studentHoldSchema),
  })
  .openapi("FinanceStudentFinancialHolds");

export const holdStudentIdParamSchema = z
  .object({
    studentId: uuidSchema.openapi({ param: { name: "studentId", in: "path" } }),
  })
  .openapi("FinanceFinancialHoldStudentIdParam");

export const overrideFinancialHoldBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi("FinanceOverrideFinancialHoldBody");
