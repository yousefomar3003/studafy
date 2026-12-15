import { z } from "@hono/zod-openapi";
import { dateSchema } from "@studafy/shared-schemas";

export const statementKindSchema = z
  .enum(["trial_balance", "income_statement", "balance_sheet", "cash_flow"])
  .openapi("FinanceStatementKind");

export const periodicitySchema = z
  .enum(["monthly", "quarterly", "half_yearly", "yearly"])
  .openapi("FinanceStatementPeriodicity");

export const statementParamSchema = z.object({
  statement: statementKindSchema.openapi({ param: { name: "statement", in: "path" } }),
});

export const statementQuerySchema = z
  .object({
    from_date: dateSchema.openapi({ description: "First day, inclusive (YYYY-MM-DD)." }),
    to_date: dateSchema.openapi({ description: "Last day, inclusive (YYYY-MM-DD)." }),
    periodicity: periodicitySchema.optional().openapi({
      description:
        "One column per month, quarter, half or year (default yearly). Not used by the trial " +
        "balance, which has opening, period and closing columns.",
    }),
  })
  .refine((q) => q.from_date <= q.to_date, {
    message: "from_date must be on or before to_date",
    path: ["to_date"],
  })
  .openapi("FinanceStatementQuery");

export const fiscalYearSchema = z
  .object({ name: z.string(), year_start_date: dateSchema, year_end_date: dateSchema })
  .openapi("FinanceFiscalYear");

export const fiscalYearsResponseSchema = z
  .object({
    fiscal_years: z.array(fiscalYearSchema).openapi({ description: "Latest first." }),
    current: z.string().nullable().openapi({
      description: "The fiscal year the school's today falls in, if ERPNext has one.",
    }),
    today: dateSchema,
  })
  .openapi("FinanceFiscalYears");

const statementColumnSchema = z
  .object({ key: z.string(), label: z.string() })
  .openapi("FinanceStatementColumn");

const statementRowSchema = z
  .object({
    id: z.string(),
    label: z.string().openapi({
      description: "The account's name as ERPNext has it, or the section or total line's label.",
    }),
    account: z
      .string()
      .nullable()
      .openapi({ description: "ERPNext's Account docname, for an account line." }),
    parent_id: z.string().nullable().openapi({ description: "The row this one sits under." }),
    indent: z.number().int(),
    is_group: z.boolean(),
    kind: z.enum(["account", "section", "total"]).openapi("FinanceStatementRowKind"),
    values: z
      .record(z.string(), z.number().int())
      .openapi({ description: "Minor units per column key; a missing key is a blank cell." }),
  })
  .openapi("FinanceStatementRow");

const statementCheckItemSchema = z
  .object({ key: z.string(), amount_minor: z.number().int() })
  .openapi("FinanceStatementCheckItem");

const statementChecksSchema = z
  .object({
    balanced: z.boolean(),
    difference_minor: z.number().int(),
    items: z.array(statementCheckItemSchema),
  })
  .openapi("FinanceStatementChecks", {
    description:
      "The tie-out. Trial balance: debits equal credits (opening, period, closing). Balance " +
      "sheet: assets equal liabilities + equity + the profit not yet closed, that profit read " +
      "from the general ledger. Income statement: income less expenses equals the ledger's. Cash " +
      "flow: the net change in cash equals the change in cash and bank accounts in the ledger.",
  });

export const statementResponseSchema = z
  .object({
    statement: statementKindSchema,
    report_name: z.string(),
    company: z.string(),
    school_name: z.string(),
    from_date: dateSchema,
    to_date: dateSchema,
    fiscal_year: z.string().nullable(),
    periodicity: periodicitySchema.nullable(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    columns: z.array(statementColumnSchema),
    rows: z.array(statementRowSchema),
    checks: statementChecksSchema,
    messages: z.array(z.string()),
  })
  .openapi("FinanceStatement");
