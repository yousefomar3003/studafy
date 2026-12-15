import { z } from "@hono/zod-openapi";
import { dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { familyStudentAiLineSchema } from "../student-ai/schemas";

import type { SupportedLocale } from "../../../middleware/locale";

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .openapi({ example: "2026-07-30" });

export const familyFinancialViewParamSchema = z
  .object({
    familyId: z
      .string()
      .uuid()
      .openapi({ param: { name: "familyId", in: "path" }, description: "Local family UUID." }),
  })
  .openapi("FamilyFinancialViewParam");

/** A decimal string at the currency's own precision (JOD has three places: "1250.500"). */
const decimalAmountSchema = z
  .string()
  .openapi({ description: "Decimal string at the currency's precision." });

/** The current academic year the tuition figures below are for. */
const familyAcademicYearSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    name_ar: z.string().nullable(),
    starts_on: dateSchema,
    ends_on: dateSchema,
  })
  .openapi("FinanceFamilyAcademicYear");

const currencyTotalSchema = z
  .object({
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    total_amount: z
      .string()
      .openapi({ description: "Decimal string at the currency's precision." }),
    total_amount_minor: z.number().int(),
    paid_amount: z.string().openapi({ description: "Decimal string at the currency's precision." }),
    paid_amount_minor: z.number().int(),
    outstanding_amount: z
      .string()
      .openapi({ description: "Decimal string at the currency's precision." }),
    outstanding_amount_minor: z.number().int(),
    previous_years_outstanding: z.string().openapi({
      description:
        "Of the outstanding amount, what is carried over from earlier academic years (opening " +
        "balances included): the \"Previous years' balance\". The rest is this year's.",
    }),
    previous_years_outstanding_minor: z.number().int(),
  })
  .openapi("CurrencyTotal");

const installmentSummarySchema = z
  .object({
    erpnext_fee_schedule_id: z.string().openapi({
      description:
        "The instalment's key: `<Sales Invoice name>#<schedule row>` for a payment plan carried by " +
        "an invoice, or an ERPNext Fee Schedule name for older rows.",
    }),
    fee_structure_id: uuidSchema.nullable(),
    due_date: dateSchema,
    total_amount: z.string(),
    total_amount_minor: z.number().int(),
    paid_amount: z.string(),
    paid_amount_minor: z.number().int(),
    outstanding_amount: z.string(),
    outstanding_amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    status: z.enum(["pending", "partially_paid", "paid", "overdue"]).openapi({
      description:
        "`overdue` whenever money is still owed after the due date (the school's today), even " +
        "before the daily reconciliation has marked the row.",
    }),
    invoice_docname: z.string().nullable().openapi({
      description: "The Sales Invoice this instalment belongs to; null for a Fee Schedule row.",
    }),
    sequence: z.number().int().nullable().openapi({
      description:
        "1-based position in its invoice's plan, by due date; null for a Fee Schedule row.",
    }),
    synced_at: dateTimeSchema,
  })
  .openapi("FamilyInstallmentSummary");

const invoiceLineSchema = z
  .object({
    item_code: z.string().openapi({ description: "ERPNext Item code: the fee category." }),
    item_name: z.string(),
    category: z.string().openapi({
      description: "The fee category the line is grouped under (tuition, transport, books, …).",
    }),
    description: z.string().nullable(),
    qty: z.number(),
    amount: decimalAmountSchema.openapi({ description: "Line amount before invoice discounts." }),
    amount_minor: z.number().int(),
  })
  .openapi("FinanceFamilyInvoiceLine");

const invoicePaymentStatusSchema = z
  .enum(["paid", "partly_paid", "overdue", "upcoming"])
  .openapi("FinanceFamilyInvoicePaymentStatus", {
    description:
      "What the family sees: `paid` (nothing owed), `overdue` (some of it is past due), " +
      "`partly_paid` (some paid, the rest not yet due), `upcoming` (nothing paid, not yet due).",
  });

const invoiceSummarySchema = z
  .object({
    id: uuidSchema.openapi({ description: "The invoice's Studafy id (app.invoice_cache)." }),
    erpnext_docname: z.string().openapi({ description: "ERPNext Sales Invoice document name." }),
    erpnext_status: z.string().openapi({ description: "ERPNext's own docstatus, as a word." }),
    issued_date: dateSchema,
    due_date: dateSchema.nullable(),
    total_amount: z.string(),
    total_amount_minor: z.number().int(),
    outstanding_amount: z.string(),
    outstanding_amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    is_opening_balance: z.boolean().openapi({
      description:
        "What the family owed before the school moved to Studafy (an ERPNext opening invoice). " +
        'Shown as "Previous balance".',
    }),
    is_previous_year: z.boolean().openapi({
      description:
        "Carried over from an earlier academic year (or an opening balance): part of the " +
        "\"Previous years' balance\", not this year's charges.",
    }),
    academic_year_name: z.string().nullable().openapi({
      description: "The academic year the invoice bills for, when known.",
    }),
    pay_online_url: z
      .string()
      .nullable()
      .openapi({
        description:
          "Entry point for the pay-online redirect, present only when the invoice still owes " +
          "money and PAYMENT_REDIRECT_BASE_URL is configured.",
      }),
    synced_at: dateTimeSchema,
    payment_status: invoicePaymentStatusSchema,
    period_title: z.string().nullable().openapi({
      description: "The billing run's title (e.g. '2026-2027 Term 1'), when raised by a batch.",
    }),
    academic_year_id: uuidSchema.nullable(),
    is_opening: z.boolean().openapi({
      description:
        "An opening-balance invoice (ERPNext `is_opening`), carried from before Studafy.",
    }),
    is_previous_balance: z.boolean().openapi({
      description:
        "Counts toward the previous years' balance rather than the current year's tuition: an " +
        "opening-balance invoice, or one for an earlier academic year.",
    }),
    gross_amount: decimalAmountSchema.openapi({
      description: "Billed before discounts and scholarships (total_amount + discount_amount).",
    }),
    gross_amount_minor: z.number().int(),
    discount_amount: decimalAmountSchema.openapi({
      description: "Sibling discount and scholarships taken off this invoice.",
    }),
    discount_amount_minor: z.number().int(),
    paid_amount: decimalAmountSchema.openapi({
      description: "Settled so far: total_amount - outstanding_amount.",
    }),
    paid_amount_minor: z.number().int(),
    overdue_amount: decimalAmountSchema.openapi({
      description: "Owed and past due (by instalment when the invoice is on a plan).",
    }),
    overdue_amount_minor: z.number().int(),
    lines: z.array(invoiceLineSchema),
    installments: z.array(installmentSummarySchema).openapi({
      description: "This invoice's payment plan, earliest due first; empty when it is not on one.",
    }),
    pdf_url: z.string().openapi({
      description:
        "Path of the printable invoice PDF on this API, relative to the API origin and fetched " +
        "with the caller's bearer token.",
    }),
  })
  .openapi("FamilyInvoiceSummary");

const paymentSummarySchema = z
  .object({
    id: uuidSchema,
    erpnext_payment_entry_id: z.string().nullable(),
    erpnext_invoice_id: z.string().nullable(),
    amount: z.string(),
    amount_minor: z.number().int(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    payment_mode: z.enum(["cash", "bank_transfer", "card_external", "cheque"]).nullable(),
    status: z.enum(["pending", "confirmed", "failed", "reversed"]).openapi({
      description: "`reversed`: the payment was cancelled after it was confirmed.",
    }),
    erpnext_status: z.string(),
    receipt_url: z
      .string()
      .nullable()
      .openapi({
        description:
          "Path of the PDF receipt on this API, present once confirmed. Relative to the API origin " +
          "and fetched with the caller's bearer token.",
      }),
    payment_date: dateSchema,
    confirmed_at: dateTimeSchema.nullable(),
    last_synced_at: dateTimeSchema,
  })
  .openapi("FamilyPaymentSummary");

const tuitionSummarySchema = z
  .object({
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    gross_amount: decimalAmountSchema.openapi({
      description: "This academic year's fees before discounts and scholarships.",
    }),
    gross_amount_minor: z.number().int(),
    discount_amount: decimalAmountSchema.openapi({
      description: "This year's sibling discounts and scholarships.",
    }),
    discount_amount_minor: z.number().int(),
    net_amount: decimalAmountSchema.openapi({
      description: "This year's fees to pay: gross_amount - discount_amount.",
    }),
    net_amount_minor: z.number().int(),
    paid_amount: decimalAmountSchema.openapi({ description: "Paid so far toward this year." }),
    paid_amount_minor: z.number().int(),
    outstanding_amount: decimalAmountSchema.openapi({ description: "Still owed for this year." }),
    outstanding_amount_minor: z.number().int(),
    previous_balance_amount: decimalAmountSchema.openapi({
      description:
        "Still owed from earlier years: opening-balance invoices and invoices for an earlier " +
        "academic year. Not part of this year's figures above.",
    }),
    previous_balance_amount_minor: z.number().int(),
    total_outstanding_amount: decimalAmountSchema.openapi({
      description: "Everything still owed: outstanding_amount + previous_balance_amount.",
    }),
    total_outstanding_amount_minor: z.number().int(),
    overdue_amount: decimalAmountSchema.openapi({
      description: "Of total_outstanding_amount, what is past due.",
    }),
    overdue_amount_minor: z.number().int(),
    next_due_date: dateSchema.nullable().openapi({
      description: "The next instalment or invoice due date from today; null when none is ahead.",
    }),
    next_due_amount: decimalAmountSchema.nullable(),
    next_due_amount_minor: z.number().int().nullable(),
  })
  .openapi("FinanceFamilyTuitionSummary");

const feeCategoryTotalSchema = z
  .object({
    category: z.string().openapi({ description: "Fee category (the invoice lines' item code)." }),
    label: z.string().openapi({ description: "The category's display name." }),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    amount: decimalAmountSchema.openapi({ description: "Billed this year, before discounts." }),
    amount_minor: z.number().int(),
  })
  .openapi("FinanceFamilyFeeCategoryTotal");

const discountSourceSchema = z
  .object({
    kind: z.enum(["scholarship", "sibling"]),
    name: z.string().openapi({
      description: "The scholarship's name; empty for the sibling discount (the app names it).",
    }),
    percentage: z
      .string()
      .nullable()
      .openapi({ description: "A percentage discount, e.g. '10.00'; null for a fixed amount." }),
    amount: decimalAmountSchema.nullable().openapi({ description: "A fixed discount's amount." }),
    currency: z.string().length(3).nullable(),
    fee_category: z.string().nullable().openapi({
      description: "The fee category it applies to; null when it applies to all fees.",
    }),
  })
  .openapi("FinanceFamilyDiscountSource");

const familyStudentSectionSchema = z
  .object({
    student_id: uuidSchema,
    student_name: z.string().openapi({ description: "The child's name, as the school shows it." }),
    customer_ids: z
      .array(z.string())
      .openapi({ description: "ERPNext Customer names (admission numbers) for this child." }),
    invoices: z.array(invoiceSummarySchema),
    installments: z.array(installmentSummarySchema),
    payments: z.array(paymentSummarySchema),
    totals: z.array(currencyTotalSchema),
    tuition_summary: z.array(tuitionSummarySchema).openapi({
      description:
        "The full tuition picture per currency: this academic year's fees, discounts, payments " +
        "and what is still owed, plus earlier years' balance, the overdue amount and the next " +
        "payment due.",
    }),
    fee_breakdown: z.array(feeCategoryTotalSchema).openapi({
      description: "This academic year's invoice lines grouped by fee category, largest first.",
    }),
    discount_sources: z.array(discountSourceSchema).openapi({
      description: "The scholarships and sibling discount the school applies to this child.",
    }),
    student_ai_lines: z.array(familyStudentAiLineSchema).openapi({
      description:
        "The child's Student AI line per academic year (newest first): the months it runs and its " +
        "status, part of the school fees. No amount: the school tells parents the price. Empty " +
        "when the child has not opted in.",
    }),
  })
  .openapi("FamilyStudentSection");

const familyFinancialViewPresentationSchema = z
  .object({
    locale: z.enum(["en", "ar"]),
    direction: z.enum(["ltr", "rtl"]),
    currency: z.literal("JOD"),
    currency_precision: z.literal(3),
  })
  .openapi("FamilyFinancialViewPresentation");

export const familyFinancialViewResponseSchema = z
  .object({
    family_id: uuidSchema,
    students: z.array(familyStudentSectionSchema),
    household_totals: z.array(currencyTotalSchema),
    household_tuition_summary: z.array(tuitionSummarySchema).openapi({
      description: "tuition_summary summed over every child, per currency.",
    }),
    current_academic_year: familyAcademicYearSchema.nullable().openapi({
      description: "The academic year the tuition figures are for; null when the school has none.",
    }),
    data_as_of: dateTimeSchema.nullable().openapi({
      description:
        "Most recent cache sync among the rows returned; null when no finance data exists yet.",
    }),
    reconciled_at: dateTimeSchema.nullable().openapi({
      description:
        "Most recent ERPNext reconciliation run for this school; null before the first run.",
    }),
    presentation: familyFinancialViewPresentationSchema,
  })
  .openapi("FamilyFinancialView");

export type FamilyFinancialViewResponse = z.infer<typeof familyFinancialViewResponseSchema>;
export type FamilyStudentSection = z.infer<typeof familyStudentSectionSchema>;
export type FamilyInvoiceSummary = z.infer<typeof invoiceSummarySchema>;
export type FamilyInstallmentSummary = z.infer<typeof installmentSummarySchema>;
export type FamilyTuitionSummary = z.infer<typeof tuitionSummarySchema>;
export type FamilyFeeCategoryTotal = z.infer<typeof feeCategoryTotalSchema>;
export type FamilyDiscountSource = z.infer<typeof discountSourceSchema>;
export type FamilyAcademicYear = z.infer<typeof familyAcademicYearSchema>;
export interface FamilyPresentation {
  locale: SupportedLocale;
  direction: "ltr" | "rtl";
  currency: "JOD";
  currency_precision: 3;
}
