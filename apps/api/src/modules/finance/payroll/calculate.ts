/**
 * Payroll arithmetic: one person's month, and the journal a run posts. Pure, so it is tested on its
 * own (calculate.test.ts) and the service only loads inputs and stores results.
 *
 * Every amount is an integer of the currency's minor units (fils for JOD, halalas for SAR), and every
 * percentage or proration is rounded half away from zero to a whole minor unit at the step that
 * produces it, so a payslip adds up exactly to the minor unit and the journal balances.
 *
 * Rates are percentages with up to four decimals ("7.5", "14.25"), kept as integers scaled by 10^4
 * so that 7.5% of 1,000.000 JOD is exactly 75.000 and never 74.999 from a binary fraction.
 */

export const ALLOWANCE_CODES = ["housing", "transport", "other"] as const;
export type AllowanceCode = (typeof ALLOWANCE_CODES)[number];

export const ADDITION_KINDS = ["overtime", "bonus", "other_addition"] as const;
export const DEDUCTION_KINDS = ["absence", "advance_recovery", "other_deduction"] as const;
export const ADJUSTMENT_KINDS = [...ADDITION_KINDS, ...DEDUCTION_KINDS] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

/** What a deduction is credited to in the accrual journal; `absence` reduces salary expense instead. */
export type DeductionLedger = "absence" | "statutory" | "tax" | "advance" | "other";

export interface SalaryComponentInput {
  kind: "allowance" | "deduction";
  code: string;
  label: string | null;
  /** A fixed monthly amount, or null when the component is a percent of basic. */
  amountMinor: bigint | null;
  /** A percent of basic ("10", "12.5"), or null for a fixed amount. */
  percent: string | null;
}

export interface SalaryInput {
  basicMinor: bigint;
  components: readonly SalaryComponentInput[];
  incomeTaxMinor: bigint;
}

export interface StatutoryRuleInput {
  id: string;
  name: string;
  /** The Arabic name, for Arabic and bilingual payslips; absent or null when not given. */
  nameAr?: string | null;
  employeeRate: string;
  employerRate: string;
  baseIncludes: Readonly<Record<AllowanceCode, boolean>>;
  capMinor: bigint | null;
  appliesTo: "all" | "nationals" | "non_nationals";
  countryCode: string | null;
}

export interface AdjustmentInput {
  kind: AdjustmentKind;
  label: string | null;
  amount_minor: number;
}

export interface LineInput {
  salary: SalaryInput;
  rules: readonly StatutoryRuleInput[];
  nationality: string | null;
  daysInPeriod: number;
  daysPaid: number;
  adjustments: readonly AdjustmentInput[];
}

/** One row of a payslip. `label` null means the reader's language names it by `code`. */
export interface PayItem {
  code: string;
  label: string | null;
  /** Statutory rows only: the rule's Arabic name, when the school gave one (000302). */
  label_ar?: string | null;
  amount_minor: number;
  /** Deductions only: what the journal credits. */
  ledger?: DeductionLedger;
  /** Statutory rows only: the rule, and the insurable salary it was worked out on. */
  rule_id?: string;
  base_minor?: number;
}

export interface LineResult {
  earnings: PayItem[];
  deductions: PayItem[];
  employer_contributions: PayItem[];
  insurable_minor: number;
  gross_minor: number;
  deductions_minor: number;
  net_minor: number;
  employer_minor: number;
}

const RATE_SCALE = 10_000n;

/** n / d rounded half away from zero. `d` must be positive. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d <= 0n) throw new RangeError("divisor must be positive");
  const negative = n < 0n;
  const magnitude = negative ? -n : n;
  const quotient = (magnitude * 2n + d) / (d * 2n);
  return negative ? -quotient : quotient;
}

/** "7.5" -> 75000n (the percentage scaled by 10^4). Refuses more than four decimals. */
export function parseRate(rate: string | number): bigint {
  const text = typeof rate === "number" ? String(rate) : rate.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new RangeError(`Not a percentage: ${rate}`);
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > 4) throw new RangeError(`At most four decimals: ${rate}`);
  return BigInt(match[1]!) * RATE_SCALE + BigInt(fraction.padEnd(4, "0") || "0");
}

/** `rate` percent of `base`, rounded to a whole minor unit. */
export function percentOf(base: bigint, rate: string | number): bigint {
  return divRound(base * parseRate(rate), 100n * RATE_SCALE);
}

/** A monthly amount for `daysPaid` of `daysInPeriod` days. */
export function prorate(amount: bigint, daysPaid: number, daysInPeriod: number): bigint {
  if (daysPaid >= daysInPeriod) return amount;
  return divRound(amount * BigInt(daysPaid), BigInt(daysInPeriod));
}

/** Days in a "YYYY-MM" or "YYYY-MM-01" month. */
export function daysInMonth(period: string): number {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year!, month!, 0)).getUTCDate();
}

/**
 * How many days of the month someone is paid for: from their start date if they joined during it,
 * to their end date if they left during it. 0 when they were not employed at all that month.
 */
export function defaultDaysPaid(period: string, startDate: string, endDate: string | null): number {
  const monthStart = `${period.slice(0, 7)}-01`;
  const days = daysInMonth(period);
  const monthEnd = `${period.slice(0, 7)}-${String(days).padStart(2, "0")}`;
  if (startDate > monthEnd) return 0;
  if (endDate !== null && endDate < monthStart) return 0;
  const first = startDate > monthStart ? Number(startDate.slice(8, 10)) : 1;
  const last = endDate !== null && endDate < monthEnd ? Number(endDate.slice(8, 10)) : days;
  return Math.max(0, last - first + 1);
}

function appliesTo(rule: StatutoryRuleInput, nationality: string | null): boolean {
  if (rule.appliesTo === "all") return true;
  const national = nationality !== null && nationality === rule.countryCode;
  return rule.appliesTo === "nationals" ? national : !national;
}

const ADDITION_SET: ReadonlySet<string> = new Set(ADDITION_KINDS);

const DEDUCTION_LEDGER: Record<(typeof DEDUCTION_KINDS)[number], DeductionLedger> = {
  absence: "absence",
  advance_recovery: "advance",
  other_deduction: "other",
};

function sum(items: readonly PayItem[]): number {
  return items.reduce((total, item) => total + item.amount_minor, 0);
}

/**
 * One person's month.
 *
 *  1. Basic and each recurring allowance (a fixed amount, or a percent of the full basic) are
 *     prorated by days paid, each rounded on its own.
 *  2. One-off additions (overtime, bonus) are added as entered, not prorated.
 *  3. Each statutory rule that applies to the person's nationality is worked out on the prorated
 *     basic plus the allowances it includes, capped at its ceiling: the employee share is deducted,
 *     the employer share is the school's cost on top. A rate of 0 adds no row.
 *  4. Recurring deductions (a fixed amount, or a percent of the prorated basic), the manual income
 *     tax and one-off deductions (absence, salary advance recovery) are taken off.
 *
 * Net may come out negative (deductions larger than pay); the run refuses to approve it.
 */
export function calculateLine(input: LineInput): LineResult {
  const { salary, daysInPeriod } = input;
  const daysPaid = Math.min(Math.max(input.daysPaid, 0), daysInPeriod);

  const basic = prorate(salary.basicMinor, daysPaid, daysInPeriod);
  const earnings: PayItem[] = [{ code: "basic", label: null, amount_minor: Number(basic) }];
  const allowanceTotals: Record<AllowanceCode, bigint> = { housing: 0n, transport: 0n, other: 0n };

  for (const component of salary.components) {
    if (component.kind !== "allowance") continue;
    const full =
      component.percent !== null
        ? percentOf(salary.basicMinor, component.percent)
        : (component.amountMinor ?? 0n);
    const amount = prorate(full, daysPaid, daysInPeriod);
    const code = component.code as AllowanceCode;
    allowanceTotals[code] += amount;
    earnings.push({ code, label: component.label, amount_minor: Number(amount) });
  }

  for (const adjustment of input.adjustments) {
    if (!ADDITION_SET.has(adjustment.kind)) continue;
    earnings.push({
      code: adjustment.kind,
      label: adjustment.label,
      amount_minor: adjustment.amount_minor,
    });
  }

  const deductions: PayItem[] = [];
  const employer: PayItem[] = [];
  let insurable = 0n;

  for (const rule of input.rules) {
    if (!appliesTo(rule, input.nationality)) continue;
    let base = basic;
    for (const code of ALLOWANCE_CODES) {
      if (rule.baseIncludes[code]) base += allowanceTotals[code];
    }
    if (rule.capMinor !== null && base > rule.capMinor) base = rule.capMinor;
    if (base > insurable) insurable = base;

    const employeeShare = percentOf(base, rule.employeeRate);
    if (parseRate(rule.employeeRate) > 0n) {
      deductions.push({
        code: "statutory",
        label: rule.name,
        label_ar: rule.nameAr ?? null,
        amount_minor: Number(employeeShare),
        ledger: "statutory",
        rule_id: rule.id,
        base_minor: Number(base),
      });
    }
    const employerShare = percentOf(base, rule.employerRate);
    if (parseRate(rule.employerRate) > 0n) {
      employer.push({
        code: "statutory",
        label: rule.name,
        label_ar: rule.nameAr ?? null,
        amount_minor: Number(employerShare),
        rule_id: rule.id,
        base_minor: Number(base),
      });
    }
  }

  for (const component of salary.components) {
    if (component.kind !== "deduction") continue;
    const amount =
      component.percent !== null
        ? percentOf(basic, component.percent)
        : (component.amountMinor ?? 0n);
    deductions.push({
      code: "recurring",
      label: component.label,
      amount_minor: Number(amount),
      ledger: "other",
    });
  }

  if (salary.incomeTaxMinor > 0n) {
    deductions.push({
      code: "income_tax",
      label: null,
      amount_minor: Number(salary.incomeTaxMinor),
      ledger: "tax",
    });
  }

  for (const adjustment of input.adjustments) {
    if (ADDITION_SET.has(adjustment.kind)) continue;
    const kind = adjustment.kind as (typeof DEDUCTION_KINDS)[number];
    deductions.push({
      code: kind,
      label: adjustment.label,
      amount_minor: adjustment.amount_minor,
      ledger: DEDUCTION_LEDGER[kind],
    });
  }

  const gross = sum(earnings);
  const totalDeductions = sum(deductions);
  return {
    earnings,
    deductions,
    employer_contributions: employer,
    insurable_minor: Number(insurable),
    gross_minor: gross,
    deductions_minor: totalDeductions,
    net_minor: gross - totalDeductions,
    employer_minor: sum(employer),
  };
}

// ---------------------------------------------------------------------------
// The journals a run posts
// ---------------------------------------------------------------------------

/** The ERPNext accounts the accrual journal uses, by their docnames ("Payroll Payable - STUD"). */
export interface PayrollAccounts {
  salaries: string;
  employerContributions: string;
  payrollPayable: string;
  statutoryPayable: string;
  deductionsPayable: string;
  advances: string;
}

export type PayrollAccountKey = keyof PayrollAccounts;

export interface JournalLine {
  account: string;
  debit_minor: number;
  credit_minor: number;
}

/** What a run's lines add up to, by the account each amount lands in. */
export interface RunLedgerTotals {
  salaries: number;
  employerContributions: number;
  payrollPayable: number;
  statutoryPayable: number;
  deductionsPayable: number;
  advances: number;
}

export function ledgerTotals(lines: readonly LineResult[]): RunLedgerTotals {
  const totals: RunLedgerTotals = {
    salaries: 0,
    employerContributions: 0,
    payrollPayable: 0,
    statutoryPayable: 0,
    deductionsPayable: 0,
    advances: 0,
  };
  for (const line of lines) {
    totals.salaries += line.gross_minor;
    totals.employerContributions += line.employer_minor;
    totals.statutoryPayable += line.employer_minor;
    totals.payrollPayable += line.net_minor;
    for (const deduction of line.deductions) {
      switch (deduction.ledger) {
        case "absence":
          // Unpaid absence is pay not earned: it lowers the salary expense, not a payable.
          totals.salaries -= deduction.amount_minor;
          break;
        case "statutory":
          totals.statutoryPayable += deduction.amount_minor;
          break;
        case "advance":
          totals.advances += deduction.amount_minor;
          break;
        default:
          totals.deductionsPayable += deduction.amount_minor;
      }
    }
  }
  return totals;
}

/**
 * The accrual journal's lines: salary expense (net of unpaid absence) and employer contribution
 * expense on the debit side; what is owed to staff, to social security, and on other deductions, and
 * advances recovered, on the credit side. Zero lines are left out. It balances by construction:
 * gross - absence + employer = net + statutory (both shares) + other deductions + advances.
 */
export function accrualJournalLines(
  totals: RunLedgerTotals,
  accounts: PayrollAccounts,
): JournalLine[] {
  const lines: JournalLine[] = [
    { account: accounts.salaries, debit_minor: totals.salaries, credit_minor: 0 },
    {
      account: accounts.employerContributions,
      debit_minor: totals.employerContributions,
      credit_minor: 0,
    },
    { account: accounts.payrollPayable, debit_minor: 0, credit_minor: totals.payrollPayable },
    { account: accounts.statutoryPayable, debit_minor: 0, credit_minor: totals.statutoryPayable },
    { account: accounts.deductionsPayable, debit_minor: 0, credit_minor: totals.deductionsPayable },
    { account: accounts.advances, debit_minor: 0, credit_minor: totals.advances },
  ];
  return lines.filter((line) => line.debit_minor !== 0 || line.credit_minor !== 0);
}

/** Which accounts a run's journal needs: only those with an amount (an advance account only when an advance is recovered). */
export function accountsNeeded(totals: RunLedgerTotals): PayrollAccountKey[] {
  return (Object.keys(totals) as PayrollAccountKey[]).filter((key) => totals[key] !== 0);
}
