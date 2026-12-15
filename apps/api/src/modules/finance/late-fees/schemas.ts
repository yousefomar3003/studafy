import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

const currencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/)
  .transform((code) => code.toUpperCase())
  .openapi({ description: "ISO 4217 code, e.g. JOD." });

export const lateFeeExclusionSchema = z
  .object({
    id: uuidSchema,
    kind: z.enum(["student", "family"]),
    student_id: uuidSchema.nullable(),
    family_id: uuidSchema.nullable(),
    name: z.string().openapi({ description: "The student's or the family's name." }),
    reason: z.string().nullable(),
    created_at: dateTimeSchema,
  })
  .openapi("FinanceLateFeeExclusion");

export const lateFeeSettingsSchema = z
  .object({
    configured: z.boolean().openapi({ description: "False until a school admin first saves." }),
    is_enabled: z.boolean().openapi({ description: "Off by default." }),
    method: z.enum(["fixed", "percentage"]).openapi({
      description: "`fixed`: `fixed_amount` per late item. `percentage`: of what the item owes.",
    }),
    fixed_amount: z.string().nullable().openapi({ description: "Decimal, in `currency`." }),
    percentage: z.number().nullable(),
    currency: z.string().length(3).nullable(),
    currency_minor_unit: z.number().int().nullable(),
    grace_days: z.number().int(),
    recurrence: z.enum(["once", "monthly"]).openapi({
      description: "`once` per late item, or again every month while it is still owed.",
    }),
    max_per_invoice: z.string().nullable().openapi({
      description: "The most one invoice is charged in late fees in total; null for no cap.",
    }),
    exclusions: z.array(lateFeeExclusionSchema),
    updated_by: uuidSchema.nullable(),
    updated_at: dateTimeSchema.nullable(),
  })
  .openapi("FinanceLateFeeSettings");

export const updateLateFeeSettingsBodySchema = z
  .object({
    is_enabled: z.boolean(),
    method: z.enum(["fixed", "percentage"]),
    fixed_amount: z.number().positive().max(1_000_000).nullable().default(null),
    percentage: z.number().positive().max(100).multipleOf(0.01).nullable().default(null),
    currency: currencyCodeSchema,
    grace_days: z.number().int().min(0).max(365).default(0),
    recurrence: z.enum(["once", "monthly"]).default("once"),
    max_per_invoice: z.number().positive().max(10_000_000).nullable().default(null),
  })
  .refine((body) => body.method !== "fixed" || body.fixed_amount !== null, {
    message: "A fixed late fee needs its amount",
    path: ["fixed_amount"],
  })
  .refine((body) => body.method !== "percentage" || body.percentage !== null, {
    message: "A percentage late fee needs its percentage",
    path: ["percentage"],
  })
  .openapi("FinanceUpdateLateFeeSettingsBody");

export const addLateFeeExclusionBodySchema = z
  .object({
    student_id: uuidSchema.optional(),
    family_id: uuidSchema.optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .refine((body) => (body.student_id === undefined) !== (body.family_id === undefined), {
    message: "Give either a student or a family",
    path: ["student_id"],
  })
  .openapi("FinanceAddLateFeeExclusionBody");

export const exclusionIdParamSchema = z.object({
  exclusionId: uuidSchema.openapi({ param: { name: "exclusionId", in: "path" } }),
});

export const lateFeePreviewItemSchema = z
  .object({
    student_id: uuidSchema,
    student_name: z.string(),
    admission_number: z.string().nullable(),
    source_invoice: z.string(),
    source_item: z.string().openapi({
      description: "The invoice, or `<invoice>#<n>` for the n-th instalment of a plan.",
    }),
    due_date: dateSchema,
    period: z.string().openapi({ description: "`once`, or `month-<n>`." }),
    overdue_amount: z.string(),
    amount: z.string().openapi({ description: "The late fee; 0 for a skipped item." }),
    capped: z.boolean(),
    skip_reason: z.enum(["excluded", "currency", "capped"]).nullable(),
  })
  .openapi("FinanceLateFeePreviewItem");

export const lateFeePreviewSchema = z
  .object({
    today: dateSchema.openapi({ description: "The school's date the preview is for." }),
    is_enabled: z.boolean(),
    currency: z.string().length(3).nullable(),
    currency_minor_unit: z.number().int().nullable(),
    total_amount: z.string(),
    charges: z.array(lateFeePreviewItemSchema),
    skipped: z.array(lateFeePreviewItemSchema),
  })
  .openapi("FinanceLateFeePreview");

export const lateFeeChargeStatusSchema = z.enum(["charged", "waived"]);

export const lateFeeChargeSchema = z
  .object({
    id: uuidSchema,
    student_id: uuidSchema,
    student_name: z.string(),
    admission_number: z.string().nullable(),
    source_invoice: z.string(),
    source_item: z.string(),
    period: z.string(),
    due_date: dateSchema,
    charged_on: dateSchema,
    overdue_amount: z.string(),
    amount: z.string(),
    amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    erpnext_invoice: z.string().nullable().openapi({ description: "The late fee's own invoice." }),
    outstanding_amount: z.string().nullable().openapi({
      description: "What the late fee invoice still owes, from the finance cache.",
    }),
    status: lateFeeChargeStatusSchema,
    waived_at: dateTimeSchema.nullable(),
    waived_by: uuidSchema.nullable(),
    waive_reason: z.string().nullable(),
    waiver_credit_note: z.string().nullable(),
  })
  .openapi("FinanceLateFeeCharge");

export const lateFeeChargeQuerySchema = z.object({
  status: lateFeeChargeStatusSchema.optional(),
  from: dateSchema.optional().openapi({ description: "Charged on or after." }),
  to: dateSchema.optional().openapi({ description: "Charged on or before." }),
  student_id: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const lateFeeChargeTotalsSchema = z
  .object({
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    charged_count: z.number().int(),
    charged_amount: z.string(),
    waived_count: z.number().int(),
    waived_amount: z.string(),
    outstanding_amount: z.string(),
  })
  .openapi("FinanceLateFeeChargeTotals");

export const lateFeeChargeListSchema = z
  .object({
    data: z.array(lateFeeChargeSchema),
    total: z.number().int(),
    totals: z.array(lateFeeChargeTotalsSchema).openapi({
      description: "Per currency, over every charge the filters match (not just this page).",
    }),
  })
  .openapi("FinanceLateFeeChargeList");

export const chargeIdParamSchema = z.object({
  chargeId: uuidSchema.openapi({ param: { name: "chargeId", in: "path" } }),
});

export const waiveLateFeeBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi("FinanceWaiveLateFeeBody");

export type LateFeeSettings = z.infer<typeof lateFeeSettingsSchema>;
export type UpdateLateFeeSettingsBody = z.infer<typeof updateLateFeeSettingsBodySchema>;
export type AddLateFeeExclusionBody = z.infer<typeof addLateFeeExclusionBodySchema>;
export type LateFeePreview = z.infer<typeof lateFeePreviewSchema>;
export type LateFeeCharge = z.infer<typeof lateFeeChargeSchema>;
export type LateFeeChargeQuery = z.infer<typeof lateFeeChargeQuerySchema>;
export type LateFeeChargeList = z.infer<typeof lateFeeChargeListSchema>;
