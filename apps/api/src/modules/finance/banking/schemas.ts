import { z } from "@hono/zod-openapi";
import { uuidSchema } from "@studafy/shared-schemas";

import { BANK_PAYMENT_MODES } from "./erpnext";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const money = z.string().openapi({ description: "Decimal string at the currency's precision." });

export const bankAccountIdParamSchema = z
  .object({
    bankAccountId: uuidSchema.openapi({ param: { name: "bankAccountId", in: "path" } }),
  })
  .openapi("FinanceBankAccountIdParam");

export const statementMappingSchema = z
  .object({
    header_row: z.number().int().min(1).max(100).openapi({
      description: "1-based row of the uploaded sheet holding the column headers.",
    }),
    date: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(200).nullable().optional(),
    reference: z.string().trim().min(1).max(200).nullable().optional(),
    debit: z.string().trim().min(1).max(200).nullable().optional().openapi({
      description: "Header of the money-out (withdrawal) column.",
    }),
    credit: z.string().trim().min(1).max(200).nullable().optional().openapi({
      description: "Header of the money-in (deposit) column.",
    }),
    amount: z.string().trim().min(1).max(200).nullable().optional().openapi({
      description:
        "Header of a single signed amount column (negative is money out), instead of debit/credit.",
    }),
    balance: z.string().trim().min(1).max(200).nullable().optional(),
    date_order: z.enum(["DMY", "MDY", "YMD"]).default("DMY"),
    decimal_separator: z.enum([".", ","]).default("."),
  })
  .openapi("FinanceStatementMapping");

export const bankAccountSchema = z
  .object({
    id: uuidSchema,
    bank_name: z.string(),
    account_name: z.string(),
    iban: z.string().nullable(),
    account_number: z.string().nullable(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    gl_account: z.string().openapi({ description: "ERPNext ledger (Account docname)." }),
    erpnext_bank_account: z.string().openapi({ description: "ERPNext Bank Account docname." }),
    disabled: z.boolean().openapi({
      description:
        "Archived: its statements and reconciliation stay, but it takes no new statement import " +
        "and no mode of payment.",
    }),
    // A union, not `.nullable()`: that would make the shared component itself nullable, and with it
    // the statement-mapping request body.
    statement_mapping: z.union([statementMappingSchema, z.null()]),
    last_import: z
      .object({
        imported_at: z.string(),
        last_date: z.string().nullable(),
        closing_balance: money.nullable(),
      })
      .nullable()
      .openapi("FinanceBankAccountLastImport"),
    created_at: z.string(),
  })
  .openapi("FinanceBankAccount");

export const bankAccountListSchema = z
  .object({ bank_accounts: z.array(bankAccountSchema) })
  .openapi("FinanceBankAccountList");

export const createBankAccountBodySchema = z
  .object({
    bank_name: z.string().trim().min(1).max(140),
    account_name: z.string().trim().min(1).max(140),
    iban: z.string().trim().max(42).optional(),
    account_number: z.string().trim().max(64).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/u)
      .optional()
      .openapi({ description: "Defaults to the company's currency." }),
    gl_account: z.string().trim().min(1).max(200).optional().openapi({
      description:
        "An existing bank ledger to book the account to (see the ledgers endpoint); omitted, a new ledger is created under the bank group.",
    }),
  })
  .openapi("FinanceCreateBankAccountBody");

export const updateBankAccountBodySchema = z
  .object({
    bank_name: z.string().trim().min(1).max(140).optional(),
    account_name: z.string().trim().min(1).max(140).optional(),
    iban: z.string().trim().max(42).optional().openapi({ description: "Empty clears it." }),
    account_number: z
      .string()
      .trim()
      .max(64)
      .optional()
      .openapi({ description: "Empty clears it." }),
    disabled: z
      .boolean()
      .optional()
      .openapi({
        description:
          "Disable (archive) or enable the account. A disabled account keeps its history; one a " +
          "bank mode of payment deposits into cannot be disabled (409).",
      }),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No fields to update" })
  .openapi("FinanceUpdateBankAccountBody");

export const bankLedgerOptionsSchema = z
  .object({
    company: z.string(),
    currency: z.string(),
    payment_mode_ledger: z
      .string()
      .nullable()
      .openapi({
        description:
          "The ledger fee payments by transfer, cheque and card are deposited into (the bank modes " +
          "of payment's default account), or null when none has one.",
      }),
    ledgers: z.array(
      z
        .object({
          name: z.string(),
          account_name: z.string(),
          account_currency: z.string().nullable(),
          erpnext_bank_account: z.string().nullable(),
          in_use: z.boolean(),
        })
        .openapi("FinanceBankLedgerOption"),
    ),
  })
  .openapi("FinanceBankLedgerOptions");

const bankPaymentModeSchema = z.enum(BANK_PAYMENT_MODES).openapi("FinanceBankPaymentMode");

export const paymentModeAccountsSchema = z
  .object({
    company: z.string(),
    modes: z.array(
      z
        .object({
          mode_of_payment: bankPaymentModeSchema,
          default_account: z.string().nullable().openapi({
            description: "ERPNext ledger payments in this mode are deposited into.",
          }),
          bank_account_id: uuidSchema.nullable().openapi({
            description: "The school's bank account on that ledger, if it has one.",
          }),
        })
        .openapi("FinancePaymentModeAccount"),
    ),
  })
  .openapi("FinancePaymentModeAccounts");

export const setPaymentModeAccountBodySchema = z
  .object({
    mode_of_payment: bankPaymentModeSchema,
    bank_account_id: uuidSchema,
  })
  .openapi("FinanceSetPaymentModeAccountBody");

export const statementUploadBodySchema = z
  .object({
    file_name: z.string().trim().min(1).max(255),
    rows: z
      .array(z.array(z.string().max(1000)).max(60))
      .min(1)
      .max(5100)
      .openapi({
        description:
          "Every row of the uploaded sheet as cell text, header and title rows included.",
      }),
    mapping: statementMappingSchema,
  })
  .openapi("FinanceStatementUploadBody");

export const statementErrorSchema = z
  .object({
    row: z.number().int().nullable(),
    column: z.string().nullable(),
    code: z.enum([
      "missing_column",
      "invalid_date",
      "invalid_amount",
      "too_precise",
      "both_sides",
      "header_row",
    ]),
    message: z.string(),
  })
  .openapi("FinanceStatementError");

export const statementPreviewSchema = z
  .object({
    header_row: z.number().int(),
    lines: z.array(
      z
        .object({
          row: z.number().int(),
          date: z.string(),
          description: z.string(),
          reference: z.string().nullable(),
          deposit: money,
          withdrawal: money,
          balance: money.nullable(),
          duplicate: z.boolean(),
        })
        .openapi("FinanceStatementPreviewLine"),
    ),
    errors: z.array(statementErrorSchema),
    line_count: z.number().int(),
    new_count: z.number().int(),
    duplicate_count: z.number().int(),
    skipped_rows: z.number().int(),
    first_date: z.string().nullable(),
    last_date: z.string().nullable(),
    closing_balance: money.nullable(),
    total_deposits: money,
    total_withdrawals: money,
  })
  .openapi("FinanceStatementPreview");

export const statementImportResultSchema = z
  .object({
    import_id: uuidSchema.nullable(),
    line_count: z.number().int(),
    created_count: z.number().int(),
    duplicate_count: z.number().int(),
    first_date: z.string().nullable(),
    last_date: z.string().nullable(),
    closing_balance: money.nullable(),
  })
  .openapi("FinanceStatementImportResult");

export const reconciliationQuerySchema = z
  .object({
    from_date: isoDate.optional(),
    to_date: isoDate.optional().openapi({ description: "Defaults to the school's today." }),
  })
  .openapi("FinanceReconciliationQuery");

const matchReasonSchema = z
  .enum(["amount", "date", "reference", "bounced_cheque"])
  .openapi("FinanceMatchReason");

export const reconciliationSchema = z
  .object({
    bank_account_id: uuidSchema,
    gl_account: z.string(),
    currency: z.string(),
    currency_minor_unit: z.number().int(),
    from_date: z.string().nullable(),
    to_date: z.string(),
    statement_lines: z.array(
      z
        .object({
          bank_transaction: z.string(),
          date: z.string(),
          description: z.string(),
          reference: z.string().nullable(),
          deposit: money,
          withdrawal: money,
          unallocated: money,
        })
        .openapi("FinanceReconciliationStatementLine"),
    ),
    book_entries: z.array(
      z
        .object({
          doctype: z.enum(["Payment Entry", "Journal Entry"]),
          name: z.string(),
          posting_date: z.string(),
          reference_no: z.string().nullable(),
          reference_date: z.string().nullable(),
          party: z.string().nullable(),
          deposit: money,
          withdrawal: money,
        })
        .openapi("FinanceReconciliationBookEntry"),
    ),
    suggestions: z.array(
      z
        .object({
          bank_transaction: z.string(),
          kind: z.enum(["single", "group", "bounced_cheque"]),
          score: z.number().int(),
          reasons: z.array(matchReasonSchema),
          vouchers: z.array(
            z
              .object({
                payment_doctype: z.string(),
                payment_name: z.string(),
                amount: money,
              })
              .openapi("FinanceReconciliationSuggestionVoucher"),
          ),
        })
        .openapi("FinanceReconciliationSuggestion"),
    ),
    matched_lines: z.array(
      z
        .object({
          bank_transaction: z.string(),
          date: z.string(),
          description: z.string(),
          reference: z.string().nullable(),
          deposit: money,
          withdrawal: money,
          allocated: money,
          unallocated: money,
          vouchers: z.array(
            z
              .object({
                payment_doctype: z.string(),
                payment_name: z.string(),
                allocated: money,
              })
              .openapi("FinanceReconciliationMatchedVoucher"),
          ),
        })
        .openapi("FinanceReconciliationMatchedLine"),
    ),
    summary: z
      .object({
        book_balance: money,
        uncleared_deposits: money,
        uncleared_withdrawals: money,
        expected_statement_balance: money,
        statement_balance: money.nullable(),
        statement_balance_date: z.string().nullable(),
        difference: money.nullable(),
        unmatched_line_count: z.number().int(),
      })
      .openapi("FinanceReconciliationSummary"),
  })
  .openapi("FinanceReconciliation");

export const confirmMatchesBodySchema = z
  .object({
    matches: z
      .array(
        z
          .object({
            bank_transaction: z.string().trim().min(1).max(140),
            vouchers: z
              .array(
                z
                  .object({
                    payment_doctype: z.enum(["Payment Entry", "Journal Entry", "Bank Transaction"]),
                    payment_name: z.string().trim().min(1).max(140),
                  })
                  .openapi("FinanceConfirmMatchVoucher"),
              )
              .min(1)
              .max(50),
          })
          .openapi("FinanceConfirmMatch"),
      )
      .min(1)
      .max(200),
  })
  .openapi("FinanceConfirmMatchesBody");

const matchResultSchema = z
  .object({
    bank_transaction: z.string(),
    status: z.string(),
    allocated: money,
    unallocated: money,
    cleared: z.array(
      z
        .object({
          payment_doctype: z.string(),
          payment_name: z.string(),
          clearance_date: z.string().nullable(),
        })
        .openapi("FinanceClearedVoucher"),
    ),
  })
  .openapi("FinanceMatchResult");

export const confirmMatchesResultSchema = z
  .object({ results: z.array(matchResultSchema) })
  .openapi("FinanceConfirmMatchesResult");

export const undoMatchBodySchema = z
  .object({ bank_transaction: z.string().trim().min(1).max(140) })
  .openapi("FinanceUndoMatchBody");

export const undoMatchResultSchema = z
  .object({
    bank_transaction: z.string(),
    status: z.string(),
    allocated: money,
    unallocated: money,
    released: z.array(
      z
        .object({
          payment_doctype: z.string(),
          payment_name: z.string(),
          clearance_date: z.string().nullable(),
        })
        .openapi("FinanceReleasedVoucher"),
    ),
  })
  .openapi("FinanceUndoMatchResult");

export const quickEntryBodySchema = z
  .object({
    bank_transaction: z.string().trim().min(1).max(140),
    kind: z.enum(["bank_charges", "interest", "other"]),
    account: z.string().trim().min(1).max(200).optional().openapi({
      description:
        "Expense (money out) or income (money in) ledger; defaults to Bank Charges or Interest Income.",
    }),
  })
  .openapi("FinanceQuickEntryBody");

export const quickEntryResultSchema = matchResultSchema
  .extend({ journal_entry: z.string().nullable() })
  .openapi("FinanceQuickEntryResult");

const ledgerRefSchema = z
  .object({ name: z.string(), account_name: z.string() })
  .openapi("FinanceBankingLedgerRef");

export const quickEntryAccountsSchema = z
  .object({
    expense_accounts: z.array(ledgerRefSchema),
    income_accounts: z.array(ledgerRefSchema),
    default_bank_charges: z.string().nullable(),
    default_interest: z.string().nullable(),
  })
  .openapi("FinanceQuickEntryAccounts");
