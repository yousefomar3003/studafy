import { z } from "@hono/zod-openapi";
import { dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { ADJUSTMENT_KINDS, ALLOWANCE_CODES } from "./calculate";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date as YYYY-MM-DD");
const minorAmount = z.number().int().min(0).max(1_000_000_000_000);
const rate = z
  .union([z.number(), z.string()])
  .transform((value) => String(value).trim())
  .refine((value) => /^\d{1,3}(\.\d{1,4})?$/.test(value) && Number(value) <= 100, {
    message: "A percentage from 0 to 100 with at most four decimals",
  })
  .openapi({ type: "string", example: "7.5" });
const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/, "An ISO 3166-1 alpha-2 country code, e.g. JO")
  .openapi({ example: "JO" });

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const payrollStatutoryPresetSchema = z
  .enum(["none", "jo_ssc", "sa_gosi", "custom"])
  .openapi("FinancePayrollStatutoryPreset");

const appliesToSchema = z
  .enum(["all", "nationals", "non_nationals"])
  .openapi("FinancePayrollRuleAppliesTo");

const ruleFields = {
  name: z.string().trim().min(1).max(80).openapi({ description: "The English name." }),
  name_ar: z.string().trim().max(80).nullable().optional().openapi({
    description:
      "The Arabic name, printed on Arabic and bilingual payslips; empty or absent for none.",
  }),
  employee_rate: rate.openapi({ description: "Percent deducted from the employee, e.g. 7.5." }),
  employer_rate: rate.openapi({ description: "Percent the school pays on top, e.g. 14.25." }),
  base_includes_housing: z.boolean(),
  base_includes_transport: z.boolean(),
  base_includes_other: z.boolean(),
  cap_minor: minorAmount.nullable().openapi({
    description:
      "Monthly ceiling on the insurable salary, in minor units of the payroll currency; null for none.",
  }),
  applies_to: appliesToSchema,
  country_code: countryCode.nullable().openapi({
    description: "The country a nationality-dependent rule compares staff nationality with.",
  }),
};

export const payrollStatutoryRuleSchema = z
  .object({
    id: uuidSchema.nullable(),
    ...ruleFields,
    name_ar: z.string().nullable(),
    employee_rate: z.string(),
    employer_rate: z.string(),
    cap_minor: z.number().int().nullable(),
  })
  .openapi("FinancePayrollStatutoryRule");

const payrollPresetSchema = z
  .object({
    key: z.enum(["none", "jo_ssc", "sa_gosi"]),
    nationality_dependent: z.boolean().openapi({
      description: "True when the rates depend on each person's nationality (Saudi GOSI).",
    }),
    rules: z.array(payrollStatutoryRuleSchema),
  })
  .openapi("FinancePayrollPreset");

export const payrollSettingsSchema = z
  .object({
    configured: z.boolean().openapi({ description: "False until finance first saves them." }),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    statutory_preset: payrollStatutoryPresetSchema,
    default_payment_account: z.string().nullable(),
    rules: z.array(payrollStatutoryRuleSchema),
    presets: z.array(payrollPresetSchema).openapi({
      description:
        "Starting points the officer picks and then edits. Rates change: the school checks them.",
    }),
    updated_at: dateTimeSchema.nullable(),
  })
  .openapi("FinancePayrollSettings");

export const savePayrollSettingsBodySchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    statutory_preset: payrollStatutoryPresetSchema,
    default_payment_account: z.string().trim().min(1).max(140).nullable().optional(),
    rules: z.array(z.object(ruleFields).openapi("FinancePayrollStatutoryRuleInput")).max(10),
  })
  .openapi("FinancePayrollSettingsBody");

// ---------------------------------------------------------------------------
// Payslip settings (000302)
// ---------------------------------------------------------------------------

export const payslipVisibilitySchema = z
  .enum(["paid", "approved", "hidden"])
  .openapi("FinancePayslipVisibility", {
    description:
      "When a member of staff sees their own payslip: once the month is paid (the default), once " +
      "it is approved, or never in Studafy (finance still prints them).",
  });

const payslipSettingsFields = {
  staff_visibility: payslipVisibilitySchema,
  show_employer_contributions: z.boolean().openapi({
    description: "Print the employer's statutory contributions (paid by the school, not deducted).",
  }),
  show_bank_details: z.boolean().openapi({
    description: "Print the bank name and the last four characters of the IBAN.",
  }),
  show_year_to_date: z.boolean().openapi({
    description: "Print gross, deductions and net pay since January of the same year.",
  }),
  language: z.enum(["reader", "en", "ar", "bilingual"]).openapi({
    description:
      "The language payslips print in: reader (whoever opens it, the default), en, ar, or " +
      "bilingual (English and Arabic on one page).",
  }),
  footer_note: z.string().trim().max(300).nullable().openapi({
    description: "A short note printed at the foot of every payslip; null or empty for none.",
  }),
};

export const payslipSettingsSchema = z
  .object({
    configured: z.boolean().openapi({ description: "False until finance first saves them." }),
    ...payslipSettingsFields,
    updated_at: dateTimeSchema.nullable(),
  })
  .openapi("FinancePayslipSettings");

export const savePayslipSettingsBodySchema = z
  .object(payslipSettingsFields)
  .openapi("FinancePayslipSettingsBody");

const ledgerAccountSchema = z
  .object({
    name: z.string(),
    account_name: z.string(),
    account_type: z.string().nullable(),
  })
  .openapi("FinancePayrollPaymentAccount");

export const payrollLedgerStatusSchema = z
  .object({
    company: z.string(),
    currency: z.string().nullable(),
    payroll_accounts: z.array(
      z
        .object({
          key: z.enum([
            "salaries",
            "employerContributions",
            "payrollPayable",
            "statutoryPayable",
            "deductionsPayable",
            "advances",
          ]),
          account_name: z.string(),
          account: z.string().nullable().openapi({
            description: "The ERPNext account's docname, or null when the ledger lacks it.",
          }),
        })
        .openapi("FinancePayrollLedgerAccount"),
    ),
    payment_accounts: z.array(ledgerAccountSchema),
    default_payment_account: z.string().nullable(),
  })
  .openapi("FinancePayrollLedgerStatus");

// ---------------------------------------------------------------------------
// Staff and salaries
// ---------------------------------------------------------------------------

const componentSchema = z
  .object({
    code: z.string(),
    label: z.string().nullable(),
    amount_minor: z.number().int().nullable(),
    percent: z.string().nullable(),
  })
  .openapi("FinancePayrollSalaryComponent");

export const salaryVersionSchema = z
  .object({
    id: uuidSchema,
    profile_id: uuidSchema,
    effective_from: isoDate,
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    basic_minor: z.number().int(),
    income_tax_minor: z.number().int(),
    allowances: z.array(componentSchema),
    deductions: z.array(componentSchema),
    created_at: dateTimeSchema,
  })
  .openapi("FinancePayrollSalaryVersion");

const profileFields = {
  id: uuidSchema,
  user_id: uuidSchema.nullable().openapi({
    description:
      "The staff user paid; null for someone with no Studafy account (a driver, cleaner).",
  }),
  has_account: z.boolean().openapi({
    description:
      "Whether the person has a Studafy account. Without one their payslip is never shown in the " +
      "app: finance prints it or saves it as a PDF.",
  }),
  staff_name: z.string(),
  email: z.string().nullable().openapi({
    description: "The account's email, or the contact email of someone with no account.",
  }),
  full_name: z.string().nullable().openapi({
    description: "Name of someone with no account (English); null for an account holder.",
  }),
  full_name_ar: z.string().nullable().openapi({
    description: "Arabic name of someone with no account; null for an account holder.",
  }),
  national_id: z.string().nullable(),
  job_title: z.string().nullable(),
  phone: z.string().nullable(),
  employee_number: z.string(),
  nationality: z.string().nullable(),
  bank_name: z.string().nullable(),
  iban: z.string().nullable(),
  start_date: isoDate,
  end_date: isoDate.nullable(),
  is_active: z.boolean(),
  current_salary: salaryVersionSchema.nullable(),
};

export const staffProfileSchema = z.object(profileFields).openapi("FinancePayrollStaffProfile");

export const staffProfileDetailSchema = z
  .object({ ...profileFields, salary_history: z.array(salaryVersionSchema) })
  .openapi("FinancePayrollStaffProfileDetail");

export const staffProfileListSchema = z
  .object({ profiles: z.array(staffProfileSchema) })
  .openapi("FinancePayrollStaffProfileList");

export const staffCandidateListSchema = z
  .object({
    candidates: z.array(
      z
        .object({
          user_id: uuidSchema,
          staff_name: z.string(),
          email: z.string().nullable(),
          roles: z.array(z.string()),
        })
        .openapi("FinancePayrollStaffCandidate"),
    ),
  })
  .openapi("FinancePayrollStaffCandidateList");

const componentInput = {
  label: z.string().trim().max(80).nullable().optional(),
  amount_minor: minorAmount.nullable().optional().openapi({
    description: "A fixed monthly amount in minor units. Give this or percent, not both.",
  }),
  percent: rate.nullable().optional().openapi({ description: "A percent of basic salary." }),
};

export const salaryBodySchema = z
  .object({
    effective_from: isoDate.optional().openapi({
      description: "The date the salary applies from. Defaults to the start date (or today).",
    }),
    basic_minor: minorAmount.openapi({ description: "Monthly basic salary in minor units." }),
    income_tax_minor: minorAmount.optional().openapi({
      description:
        "Monthly income tax withheld, entered by the school. Studafy does not calculate tax brackets.",
    }),
    allowances: z
      .array(
        z
          .object({ code: z.enum(ALLOWANCE_CODES), ...componentInput })
          .openapi("FinancePayrollAllowanceInput"),
      )
      .max(10)
      .optional(),
    deductions: z
      .array(z.object(componentInput).openapi("FinancePayrollDeductionInput"))
      .max(10)
      .optional(),
  })
  .openapi("FinancePayrollSalaryBody");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value ? value : value === undefined ? undefined : null));

const personInput = {
  full_name: optionalText(200).openapi({
    description:
      "Only for someone with no Studafy account (no `user_id`): their name in English. Give this, " +
      "`full_name_ar`, or both.",
  }),
  full_name_ar: optionalText(200).openapi({
    description: "Only for someone with no Studafy account: their name in Arabic.",
  }),
  national_id: optionalText(40).openapi({
    description: "National ID or residence (iqama) number; unique within the school.",
  }),
  job_title: optionalText(120).openapi({ description: "For example: bus driver, cleaner, guard." }),
  phone: optionalText(30).openapi({
    description: "A contact phone number: digits, spaces, brackets and dashes, an optional +.",
  }),
  contact_email: optionalText(254).openapi({
    description: "A contact email for someone with no account (an account's email is its own).",
  }),
};

const profileInput = {
  employee_number: z.string().trim().min(1).max(40),
  nationality: countryCode.nullable().optional(),
  bank_name: z.string().trim().max(140).nullable().optional(),
  iban: z.string().max(50).nullable().optional().openapi({
    description: "Spaces are ignored; checked with the IBAN check digits.",
  }),
  start_date: isoDate,
  end_date: isoDate.nullable().optional(),
};

export const createStaffProfileBodySchema = z
  .object({
    user_id: uuidSchema.optional().openapi({
      description:
        "A user holding a staff role. Leave it out to put someone with no Studafy account on " +
        "payroll (a bus driver, cleaner, guard or nanny), named by `full_name` / `full_name_ar`.",
    }),
    ...personInput,
    ...profileInput,
    salary: salaryBodySchema,
  })
  .refine((body) => body.user_id !== undefined || Boolean(body.full_name || body.full_name_ar), {
    message: "Choose a staff account, or give the name of someone with no account",
    path: ["full_name"],
  })
  .refine((body) => body.user_id === undefined || !(body.full_name || body.full_name_ar), {
    message: "The name of someone with a Studafy account comes from their account",
    path: ["full_name"],
  })
  .openapi("FinancePayrollCreateStaffProfileBody");

export const updateStaffProfileBodySchema = z
  .object({ ...personInput, ...profileInput, is_active: z.boolean() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "No fields to update" })
  .openapi("FinancePayrollUpdateStaffProfileBody");

export const profileIdParamSchema = z
  .object({
    profileId: uuidSchema.openapi({ param: { name: "profileId", in: "path" } }),
  })
  .openapi("FinancePayrollProfileIdParam");

export const staffListQuerySchema = z
  .object({
    include_inactive: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
  })
  .openapi("FinancePayrollStaffListQuery");

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export const payrollRunStatusSchema = z
  .enum(["draft", "approved", "paid", "cancelled"])
  .openapi("FinancePayrollRunStatus");

const runFields = {
  id: uuidSchema,
  period: z.string().openapi({ example: "2026-11" }),
  status: payrollRunStatusSchema,
  currency: z.string().length(3),
  currency_minor_unit: z.number().int(),
  posting_date: isoDate,
  employee_count: z.number().int(),
  gross_minor: z.number().int(),
  deductions_minor: z.number().int(),
  net_minor: z.number().int(),
  employer_minor: z.number().int(),
  erpnext_accrual_entry: z.string().nullable(),
  erpnext_payment_entry: z.string().nullable(),
  payment_account: z.string().nullable(),
  payment_reference: z.string().nullable(),
  paid_on: isoDate.nullable(),
  notes: z.string().nullable(),
  created_at: dateTimeSchema,
  approved_at: dateTimeSchema.nullable(),
  approved_by_name: z.string().nullable(),
  paid_at: dateTimeSchema.nullable(),
  paid_by_name: z.string().nullable(),
  cancelled_at: dateTimeSchema.nullable(),
};

export const payrollRunSchema = z.object(runFields).openapi("FinancePayrollRun");

export const payrollRunListSchema = z
  .object({ runs: z.array(payrollRunSchema), total: z.number().int() })
  .openapi("FinancePayrollRunList");

export const payrollAdjustmentSchema = z
  .object({
    kind: z.enum(ADJUSTMENT_KINDS).openapi({
      description:
        "overtime, bonus and other_addition are added to pay; absence, advance_recovery and " +
        "other_deduction are taken off it.",
    }),
    label: z.string().trim().max(80).nullable(),
    amount_minor: minorAmount.refine((value) => value > 0, { message: "Must be more than 0" }),
  })
  .openapi("FinancePayrollAdjustment");

const payItemSchema = z
  .object({
    code: z.string(),
    label: z.string().nullable().openapi({
      description: "Null means the reader's language names the item by its code.",
    }),
    label_ar: z
      .string()
      .nullable()
      .optional()
      .openapi({
        description:
          "Statutory rows: the contribution's Arabic name, when the school gave one. Absent on " +
          "payslips computed before 000302.",
      }),
    amount_minor: z.number().int(),
    ledger: z.enum(["absence", "statutory", "tax", "advance", "other"]).optional(),
    rule_id: z.string().optional(),
    base_minor: z.number().int().optional(),
  })
  .openapi("FinancePayrollPayItem");

const lineFields = {
  id: uuidSchema,
  run_id: uuidSchema,
  profile_id: uuidSchema,
  user_id: uuidSchema.nullable().openapi({
    description: "Null for someone with no Studafy account: only finance sees their payslip.",
  }),
  employee_number: z.string(),
  staff_name: z.string(),
  staff_name_ar: z.string().nullable().openapi({
    description: "Arabic name of someone with no account, printed on an Arabic payslip.",
  }),
  nationality: z.string().nullable(),
  bank_name: z.string().nullable(),
  iban: z.string().nullable(),
  days_in_period: z.number().int(),
  days_paid: z.number().int(),
  days_paid_overridden: z.boolean(),
  adjustments: z.array(payrollAdjustmentSchema),
  earnings: z.array(payItemSchema),
  deductions: z.array(payItemSchema),
  employer_contributions: z.array(payItemSchema),
  insurable_minor: z.number().int(),
  gross_minor: z.number().int(),
  deductions_minor: z.number().int(),
  net_minor: z.number().int(),
  employer_minor: z.number().int(),
};

export const payrollLineSchema = z.object(lineFields).openapi("FinancePayrollLine");

export const payrollRunDetailSchema = z
  .object({
    ...runFields,
    lines: z.array(payrollLineSchema),
    journal: z
      .array(
        z
          .object({
            key: z.string(),
            account_name: z.string(),
            debit_minor: z.number().int(),
            credit_minor: z.number().int(),
          })
          .openapi("FinancePayrollJournalLine"),
      )
      .openapi({ description: "The accrual journal the run posts (or posted) on approval." }),
  })
  .openapi("FinancePayrollRunDetail");

export const runListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(24),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .openapi("FinancePayrollRunListQuery");

export const createRunBodySchema = z
  .object({
    period: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected a month as YYYY-MM")
      .openapi({ example: "2026-11" }),
    posting_date: isoDate.optional().openapi({
      description: "The date the journals post on. Defaults to the month's last day.",
    }),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .openapi("FinancePayrollCreateRunBody");

export const runIdParamSchema = z
  .object({ runId: uuidSchema.openapi({ param: { name: "runId", in: "path" } }) })
  .openapi("FinancePayrollRunIdParam");

export const lineIdParamSchema = z
  .object({
    runId: uuidSchema.openapi({ param: { name: "runId", in: "path" } }),
    lineId: uuidSchema.openapi({ param: { name: "lineId", in: "path" } }),
  })
  .openapi("FinancePayrollLineIdParam");

export const updateLineBodySchema = z
  .object({
    adjustments: z.array(payrollAdjustmentSchema).max(20).optional(),
    days_paid: z
      .number()
      .int()
      .min(0)
      .max(31)
      .nullable()
      .optional()
      .openapi({
        description:
          "Days of the month paid; basic and allowances are prorated by them. Null goes back to the " +
          "days from the start and end dates.",
      }),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No fields to update" })
  .openapi("FinancePayrollUpdateLineBody");

export const payRunBodySchema = z
  .object({
    paid_on: isoDate,
    payment_account: z
      .string()
      .trim()
      .min(1)
      .max(140)
      .optional()
      .openapi({
        description:
          "The ERPNext bank or cash account the salaries left from. Defaults to the payroll " +
          "settings' account, then the company's default bank, then cash account.",
      }),
    reference: z.string().trim().min(1).max(140).optional().openapi({
      description: "The transfer or cheque reference. Defaults to PAYROLL-YYYY-MM.",
    }),
  })
  .openapi("FinancePayrollPayRunBody");

export const payslipsQuerySchema = z
  .object({
    line_id: uuidSchema.optional().openapi({ description: "One person's payslip only." }),
  })
  .openapi("FinancePayrollPayslipsQuery");

// ---------------------------------------------------------------------------
// Self-service
// ---------------------------------------------------------------------------

export const ownPayslipSummarySchema = z
  .object({
    id: uuidSchema,
    run_id: uuidSchema,
    period: z.string(),
    status: payrollRunStatusSchema,
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    gross_minor: z.number().int(),
    deductions_minor: z.number().int(),
    net_minor: z.number().int(),
    paid_on: isoDate.nullable(),
  })
  .openapi("FinancePayrollOwnPayslipSummary");

export const ownPayslipListSchema = z
  .object({ payslips: z.array(ownPayslipSummarySchema), visibility: payslipVisibilitySchema })
  .openapi("FinancePayrollOwnPayslipList");

export const ownPayslipSchema = z
  .object({
    ...lineFields,
    period: z.string(),
    status: payrollRunStatusSchema,
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    paid_on: isoDate.nullable(),
  })
  .openapi("FinancePayrollOwnPayslip");

export const ownPayslipIdParamSchema = z
  .object({ payslipId: uuidSchema.openapi({ param: { name: "payslipId", in: "path" } }) })
  .openapi("FinancePayrollOwnPayslipIdParam");
