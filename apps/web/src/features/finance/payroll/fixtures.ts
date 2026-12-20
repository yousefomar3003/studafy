import type { PayrollLine, PayrollRunDetail } from "./queries";

/** A test run: Jordan SSC at 7.5% / 14.25%, JOD, two people, a bonus and an absence. */
export const RUN_ID = "0b0c1d2e-0000-4000-8000-000000000001";

const line = (overrides: Partial<PayrollLine>): PayrollLine => ({
  id: "0b0c1d2e-0000-4000-8000-0000000000a1",
  run_id: RUN_ID,
  profile_id: "0b0c1d2e-0000-4000-8000-0000000000b1",
  user_id: "0b0c1d2e-0000-4000-8000-0000000000c1",
  employee_number: "E-001",
  staff_name: "Rania Haddad",
  staff_name_ar: null,
  nationality: "JO",
  bank_name: "Arab Bank",
  iban: "JO94CBJO0010000000000131000302",
  days_in_period: 30,
  days_paid: 30,
  days_paid_overridden: false,
  adjustments: [],
  earnings: [],
  deductions: [],
  employer_contributions: [],
  insurable_minor: 0,
  gross_minor: 0,
  deductions_minor: 0,
  net_minor: 0,
  employer_minor: 0,
  ...overrides,
});

export const RANIA = line({
  adjustments: [{ kind: "bonus", label: null, amount_minor: 150_000 }],
  earnings: [
    { code: "basic", label: null, amount_minor: 750_000 },
    { code: "housing", label: null, amount_minor: 225_000 },
    { code: "bonus", label: null, amount_minor: 150_000 },
  ],
  deductions: [
    {
      code: "statutory",
      label: "Social Security",
      amount_minor: 73_125,
      ledger: "statutory",
      rule_id: "rule-1",
      base_minor: 975_000,
    },
  ],
  employer_contributions: [
    {
      code: "statutory",
      label: "Social Security",
      amount_minor: 138_938,
      rule_id: "rule-1",
      base_minor: 975_000,
    },
  ],
  insurable_minor: 975_000,
  gross_minor: 1_125_000,
  deductions_minor: 73_125,
  net_minor: 1_051_875,
  employer_minor: 138_938,
});

export const OMAR = line({
  id: "0b0c1d2e-0000-4000-8000-0000000000a2",
  profile_id: "0b0c1d2e-0000-4000-8000-0000000000b2",
  user_id: "0b0c1d2e-0000-4000-8000-0000000000c2",
  employee_number: "E-002",
  staff_name: "Omar Saleh",
  bank_name: null,
  iban: null,
  days_paid: 15,
  earnings: [{ code: "basic", label: null, amount_minor: 400_000 }],
  deductions: [
    {
      code: "statutory",
      label: "Social Security",
      amount_minor: 30_000,
      ledger: "statutory",
      rule_id: "rule-1",
      base_minor: 400_000,
    },
    { code: "income_tax", label: null, amount_minor: 2_500, ledger: "tax" },
    { code: "absence", label: "Unpaid leave", amount_minor: 10_000, ledger: "absence" },
  ],
  employer_contributions: [
    {
      code: "statutory",
      label: "Social Security",
      amount_minor: 57_000,
      rule_id: "rule-1",
      base_minor: 400_000,
    },
  ],
  insurable_minor: 400_000,
  gross_minor: 400_000,
  deductions_minor: 42_500,
  net_minor: 357_500,
  employer_minor: 57_000,
});

export function makeRun(overrides: Partial<PayrollRunDetail> = {}): PayrollRunDetail {
  return {
    id: RUN_ID,
    period: "2026-11",
    status: "draft",
    currency: "JOD",
    currency_minor_unit: 3,
    posting_date: "2026-11-30",
    employee_count: 2,
    gross_minor: 1_525_000,
    deductions_minor: 115_625,
    net_minor: 1_409_375,
    employer_minor: 195_938,
    erpnext_accrual_entry: null,
    erpnext_payment_entry: null,
    payment_account: null,
    payment_reference: null,
    paid_on: null,
    notes: null,
    created_at: "2026-11-28T09:00:00.000Z",
    approved_at: null,
    approved_by_name: null,
    paid_at: null,
    paid_by_name: null,
    cancelled_at: null,
    lines: [RANIA, OMAR],
    journal: [
      {
        key: "salaries",
        account_name: "Salaries and Wages",
        debit_minor: 1_515_000,
        credit_minor: 0,
      },
      {
        key: "employerContributions",
        account_name: "Employer Social Security",
        debit_minor: 195_938,
        credit_minor: 0,
      },
      {
        key: "payrollPayable",
        account_name: "Payroll Payable",
        debit_minor: 0,
        credit_minor: 1_409_375,
      },
      {
        key: "statutoryPayable",
        account_name: "Social Security Payable",
        debit_minor: 0,
        credit_minor: 299_063,
      },
      {
        key: "deductionsPayable",
        account_name: "Payroll Deductions Payable",
        debit_minor: 0,
        credit_minor: 2_500,
      },
    ],
    ...overrides,
  };
}
