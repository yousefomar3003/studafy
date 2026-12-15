import { z } from "@hono/zod-openapi";
import { dateSchema, uuidSchema } from "@studafy/shared-schemas";

export const carryOverBucketSchema = z
  .object({
    key: z.string().openapi({
      description: "The academic year's id, `opening` (balances from before Studafy) or `unknown`.",
    }),
    kind: z.enum(["opening", "year", "unknown"]).openapi("FinanceCarryOverBucketKind"),
    academic_year_id: uuidSchema.nullable(),
    name: z.string().nullable(),
    starts_on: dateSchema.nullable(),
  })
  .openapi("FinanceCarryOverBucket");

const carryOverAmountSchema = z
  .object({ key: z.string(), amount: z.string(), amount_minor: z.number().int() })
  .openapi("FinanceCarryOverAmount");

export const studentsCarryOverSchema = z
  .object({
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    current_year_outstanding: z.string(),
    current_year_outstanding_minor: z.number().int(),
    previous_years_outstanding: z.string(),
    previous_years_outstanding_minor: z.number().int(),
    previous_years: z.array(
      carryOverBucketSchema
        .extend({ amount: z.string(), amount_minor: z.number().int() })
        .openapi("FinanceCarryOverYearAmount"),
    ),
  })
  .openapi("FinanceStudentsCarryOver", {
    description:
      "Unpaid amounts split into this academic year's charges and the previous years' balance " +
      "(opening balances included), with what each earlier year carries.",
  });

export const carryOverReportSchema = z
  .object({
    active_year: z
      .object({ id: uuidSchema, name: z.string(), starts_on: dateSchema })
      .nullable()
      .openapi("FinanceCarryOverActiveYear"),
    buckets: z.array(carryOverBucketSchema),
    rows: z.array(
      z
        .object({
          family_id: uuidSchema.nullable().openapi({
            description: "Null for a student linked to no family (the row is the student's).",
          }),
          family_name: z.string(),
          students: z.array(
            z
              .object({ id: uuidSchema, name: z.string(), admission_number: z.string() })
              .openapi("FinanceCarryOverStudent"),
          ),
          currency: z.string(),
          currency_minor_unit: z.number().int(),
          amounts: z.array(carryOverAmountSchema),
          total: z.string(),
          total_minor: z.number().int(),
        })
        .openapi("FinanceCarryOverRow"),
    ),
    totals: z.array(
      z
        .object({
          currency: z.string(),
          currency_minor_unit: z.number().int(),
          amounts: z.array(carryOverAmountSchema),
          total: z.string(),
          total_minor: z.number().int(),
        })
        .openapi("FinanceCarryOverTotal"),
    ),
  })
  .openapi("FinanceCarryOverReport");
