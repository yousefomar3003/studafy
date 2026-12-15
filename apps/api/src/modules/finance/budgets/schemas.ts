import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { fiscalYearSchema } from "../statements/schemas";

const minorSchema = z.number().int();
const rootTypeSchema = z.enum(["Expense", "Income"]).openapi("FinanceBudgetRootType");

export const budgetIdParamSchema = z.object({
  budgetId: uuidSchema.openapi({ param: { name: "budgetId", in: "path" } }),
});

export const budgetListQuerySchema = z
  .object({
    fiscal_year: z.string().min(1).max(140).optional().openapi({
      description: "ERPNext fiscal year name; default the one the school's today is in.",
    }),
  })
  .openapi("FinanceBudgetListQuery");

export const budgetSchema = z
  .object({
    id: uuidSchema,
    fiscal_year: z.string(),
    account: z.string().openapi({ description: "ERPNext Account docname." }),
    root_type: rootTypeSchema,
    currency: z.string().length(3),
    annual_amount_minor: minorSchema,
    monthly_split: z.enum(["equal", "custom"]).openapi("FinanceBudgetSplit"),
    monthly_amounts_minor: z.array(minorSchema).length(12).openapi({
      description: "Twelve months from the fiscal year's first, for either split.",
    }),
    erpnext_budget_name: z.string().nullable(),
    updated_by: uuidSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("FinanceBudget");

export const budgetListSchema = z
  .object({
    fiscal_year: fiscalYearSchema,
    months: z.array(dateSchema).openapi({ description: "Each fiscal month's first day." }),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    budgets: z.array(budgetSchema),
  })
  .openapi("FinanceBudgetList");

const budgetAccountSchema = z
  .object({
    name: z.string(),
    account_name: z.string(),
    root_type: rootTypeSchema,
    parent_account: z.string().nullable(),
  })
  .openapi("FinanceBudgetAccount");

export const budgetOptionsSchema = z
  .object({
    fiscal_years: z.array(fiscalYearSchema),
    current: z.string().nullable(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    accounts: z.array(budgetAccountSchema).openapi({
      description: "The company's leaf expense and income accounts, in chart order.",
    }),
  })
  .openapi("FinanceBudgetOptions");

const amountsShape = {
  annual_amount_minor: minorSchema
    .min(0)
    .openapi({ description: "The year's budget, minor units." }),
  monthly_amounts_minor: z
    .array(minorSchema.min(0))
    .length(12)
    .nullable()
    .default(null)
    .openapi({
      description:
        "A custom split: twelve amounts from the fiscal year's first month adding up to the year's. " +
        "Null spreads the year evenly.",
    }),
};

export const createBudgetBodySchema = z
  .object({
    fiscal_year: z.string().min(1).max(140),
    account: z.string().min(1).max(140),
    ...amountsShape,
  })
  .openapi("FinanceCreateBudget");

export const updateBudgetBodySchema = z.object(amountsShape).openapi("FinanceUpdateBudget");

export const varianceQuerySchema = z
  .object({
    fiscal_year: z.string().min(1).max(140).optional(),
    through_month: z.coerce
      .number()
      .int()
      .min(0)
      .max(11)
      .optional()
      .openapi({
        description:
          "The fiscal month (0 = the first) the month and year-to-date figures run to; default " +
          "the current one.",
      }),
  })
  .openapi("FinanceBudgetVarianceQuery");

const figuresSchema = z
  .object({
    budget_minor: minorSchema,
    actual_minor: minorSchema,
    variance_minor: minorSchema.openapi({
      description: "Budget less actual for an expense, actual less budget for income.",
    }),
    percent_used: z.number().nullable(),
    over_budget: z.boolean(),
  })
  .openapi("FinanceBudgetFigures");

const varianceRowSchema = z
  .object({
    budget_id: uuidSchema,
    account: z.string(),
    account_name: z.string(),
    root_type: rootTypeSchema,
    month: figuresSchema,
    year_to_date: figuresSchema,
    annual: figuresSchema,
  })
  .openapi("FinanceBudgetVarianceRow");

const varianceTotalsSchema = z
  .object({
    root_type: rootTypeSchema,
    month: figuresSchema,
    year_to_date: figuresSchema,
    annual: figuresSchema,
  })
  .openapi("FinanceBudgetVarianceTotals");

export const varianceReportSchema = z
  .object({
    fiscal_year: z.string(),
    year_start_date: dateSchema,
    year_end_date: dateSchema,
    months: z.array(dateSchema),
    through_month: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    rows: z.array(varianceRowSchema),
    totals: z.array(varianceTotalsSchema),
  })
  .openapi("FinanceBudgetVarianceReport");

export const budgetCheckQuerySchema = z
  .object({
    account: z.string().min(1).max(140),
    amount: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,6})?$/)
      .openapi({ description: "The expense's amount, a decimal string." }),
    date: dateSchema.optional().openapi({ description: "Posting date; default today." }),
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/)
      .optional(),
  })
  .openapi("FinanceBudgetCheckQuery");

export const budgetCheckSchema = z
  .object({
    budgeted: z.boolean(),
    fiscal_year: z.string().nullable(),
    account: z.string(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    amount_minor: minorSchema,
    annual_budget_minor: minorSchema,
    actual_minor: minorSchema,
    remaining_minor: minorSchema,
    remaining: z.string(),
    would_exceed: z.boolean(),
    budget_to_month_minor: minorSchema,
    actual_to_month_minor: minorSchema,
    would_exceed_to_month: z.boolean(),
  })
  .openapi("FinanceBudgetCheck");
