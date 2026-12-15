import { z } from "@hono/zod-openapi";
import { uuidSchema } from "@studafy/shared-schemas";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const money = z.string().openapi({ description: "Decimal string at the currency's precision." });

export const boxIdParamSchema = z
  .object({ boxId: uuidSchema.openapi({ param: { name: "boxId", in: "path" } }) })
  .openapi("FinancePettyCashBoxIdParam");

const personRefSchema = z
  .object({ id: uuidSchema, display_name: z.string().nullable() })
  .openapi("FinancePettyCashPersonRef");

export const pettyCashBoxSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    gl_account: z.string().openapi({ description: "The box's ERPNext Cash ledger." }),
    custodian: personRefSchema.nullable(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    float_limit: money.nullable(),
    is_active: z.boolean(),
    balance: money.nullable().openapi({
      description: "ERPNext's balance of the box today; null when ERPNext could not be read.",
    }),
    last_count: z
      .object({ count_date: z.string(), counted: money, difference: money })
      .nullable()
      .openapi("FinancePettyCashLastCount"),
    created_at: z.string(),
  })
  .openapi("FinancePettyCashBox");

export const pettyCashBoxListSchema = z
  .object({ boxes: z.array(pettyCashBoxSchema) })
  .openapi("FinancePettyCashBoxList");

export const createPettyCashBoxBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    custodian_user_id: uuidSchema.nullable().optional(),
    float_limit: z.number().positive().nullable().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/u)
      .optional(),
  })
  .openapi("FinanceCreatePettyCashBoxBody");

export const updatePettyCashBoxBodySchema = z
  .object({
    custodian_user_id: uuidSchema.nullable().optional(),
    float_limit: z.number().positive().nullable().optional(),
    is_active: z.boolean().optional(),
  })
  .openapi("FinanceUpdatePettyCashBoxBody");

export const custodianOptionsSchema = z
  .object({
    custodians: z.array(
      z.object({ id: uuidSchema, display_name: z.string() }).openapi("FinancePettyCashCustodian"),
    ),
  })
  .openapi("FinancePettyCashCustodianOptions");

export const topUpBodySchema = z
  .object({
    bank_account_id: uuidSchema,
    amount: z.number().positive(),
    posting_date: isoDate.optional(),
    reference: z.string().trim().max(140).optional(),
    remarks: z.string().trim().max(500).optional(),
  })
  .openapi("FinancePettyCashTopUpBody");

export const journalResultSchema = z
  .object({ journal_entry: z.string(), box: pettyCashBoxSchema })
  .openapi("FinancePettyCashJournalResult");

export const countBodySchema = z
  .object({
    counted_amount: z.number().min(0),
    count_date: isoDate.optional(),
    reason: z.string().trim().max(500).optional().openapi({
      description: "Required when the count differs from the books.",
    }),
  })
  .openapi("FinancePettyCashCountBody");

export const countSchema = z
  .object({
    id: uuidSchema,
    count_date: z.string(),
    counted: money,
    book: money,
    difference: money.openapi({ description: "counted - book: negative is a shortage." }),
    reason: z.string().nullable(),
    journal_entry: z.string().nullable(),
    counted_by: personRefSchema.nullable(),
    created_at: z.string(),
  })
  .openapi("FinancePettyCashCount");

export const countListSchema = z
  .object({ counts: z.array(countSchema) })
  .openapi("FinancePettyCashCountList");

export const statementQuerySchema = z
  .object({
    from_date: isoDate
      .optional()
      .openapi({ description: "Defaults to the first of to_date's month." }),
    to_date: isoDate.optional().openapi({ description: "Defaults to the school's today." }),
  })
  .openapi("FinancePettyCashStatementQuery");

export const boxStatementSchema = z
  .object({
    box_id: uuidSchema,
    name: z.string(),
    gl_account: z.string(),
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    from_date: z.string(),
    to_date: z.string(),
    opening_balance: money,
    total_in: money,
    total_out: money,
    closing_balance: money,
    rows: z.array(
      z
        .object({
          posting_date: z.string(),
          voucher_type: z.string(),
          voucher_no: z.string(),
          description: z.string(),
          money_in: money,
          money_out: money,
          balance: money,
        })
        .openapi("FinancePettyCashStatementRow"),
    ),
  })
  .openapi("FinancePettyCashStatement");
