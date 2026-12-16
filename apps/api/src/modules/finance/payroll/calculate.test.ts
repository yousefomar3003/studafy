// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  accountsNeeded,
  accrualJournalLines,
  calculateLine,
  daysInMonth,
  defaultDaysPaid,
  divRound,
  ledgerTotals,
  parseRate,
  percentOf,
  prorate,
} from "./calculate";

import type { LineInput, StatutoryRuleInput } from "./calculate";

const JORDAN_SSC: StatutoryRuleInput = {
  id: "ssc",
  name: "Social Security",
  nameAr: "الضمان الاجتماعي",
  employeeRate: "7.5",
  employerRate: "14.25",
  baseIncludes: { housing: true, transport: true, other: true },
  capMinor: null,
  appliesTo: "all",
  countryCode: null,
};

const GOSI_SAUDI: StatutoryRuleInput = {
  id: "gosi-sa",
  name: "GOSI (Saudi)",
  employeeRate: "9.75",
  employerRate: "11.75",
  baseIncludes: { housing: true, transport: false, other: false },
  capMinor: 4_500_000n,
  appliesTo: "nationals",
  countryCode: "SA",
};

const GOSI_OTHERS: StatutoryRuleInput = {
  ...GOSI_SAUDI,
  id: "gosi-other",
  name: "GOSI (non-Saudi)",
  employeeRate: "0",
  employerRate: "2",
  appliesTo: "non_nationals",
};

function line(overrides: Partial<LineInput> = {}): LineInput {
  return {
    salary: { basicMinor: 1_000_000n, components: [], incomeTaxMinor: 0n },
    rules: [],
    nationality: null,
    daysInPeriod: 30,
    daysPaid: 30,
    adjustments: [],
    ...overrides,
  };
}

describe("rounding helpers", () => {
  test("divRound rounds half away from zero", () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(4n, 3n)).toBe(1n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(10n, 4n)).toBe(3n);
    expect(() => divRound(1n, 0n)).toThrow();
  });

  test("parseRate keeps up to four decimals exactly", () => {
    expect(parseRate("7.5")).toBe(75_000n);
    expect(parseRate("14.2500")).toBe(142_500n);
    expect(parseRate(9.75)).toBe(97_500n);
    expect(parseRate("0")).toBe(0n);
    expect(() => parseRate("1.23456")).toThrow();
    expect(() => parseRate("-1")).toThrow();
  });

  test("percentOf rounds to a whole minor unit at the currency's precision", () => {
    // 7.5% of 1,000.000 JOD is exactly 75.000.
    expect(percentOf(1_000_000n, "7.5")).toBe(75_000n);
    // 14.25% of 333.333 JOD = 47.4999525 -> 47.500 (half away from zero on the fourth decimal).
    expect(percentOf(333_333n, "14.25")).toBe(47_500n);
    // 7.5% of 0.021 JOD = 0.001575 -> 0.002.
    expect(percentOf(21n, "7.5")).toBe(2n);
    // SAR has two decimals: 9.75% of 4,999.99 = 487.499025 -> 487.50.
    expect(percentOf(499_999n, "9.75")).toBe(48_750n);
  });

  test("prorate by days, rounding each amount on its own", () => {
    expect(prorate(1_000_000n, 30, 30)).toBe(1_000_000n);
    expect(prorate(1_000_000n, 16, 31)).toBe(516_129n);
    expect(prorate(1_000_000n, 0, 31)).toBe(0n);
  });

  test("days in a month and days paid for joiners and leavers", () => {
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02-01")).toBe(29);
    expect(daysInMonth("2026-12")).toBe(31);
    expect(defaultDaysPaid("2026-11-01", "2020-01-01", null)).toBe(30);
    // Joined on the 16th of November: the 16th to the 30th.
    expect(defaultDaysPaid("2026-11-01", "2026-11-16", null)).toBe(15);
    // Left on the 10th.
    expect(defaultDaysPaid("2026-11-01", "2020-01-01", "2026-11-10")).toBe(10);
    // Joined and left within the month.
    expect(defaultDaysPaid("2026-11-01", "2026-11-05", "2026-11-06")).toBe(2);
    // Not employed that month.
    expect(defaultDaysPaid("2026-11-01", "2026-12-01", null)).toBe(0);
    expect(defaultDaysPaid("2026-11-01", "2020-01-01", "2026-10-31")).toBe(0);
  });
});

describe("calculateLine", () => {
  test("Jordan social security on basic plus allowances, with a bonus and an absence", () => {
    const result = calculateLine(
      line({
        salary: {
          basicMinor: 800_000n,
          components: [
            { kind: "allowance", code: "housing", label: null, amountMinor: null, percent: "10" },
            {
              kind: "allowance",
              code: "transport",
              label: null,
              amountMinor: 50_000n,
              percent: null,
            },
          ],
          incomeTaxMinor: 12_345n,
        },
        rules: [JORDAN_SSC],
        adjustments: [
          { kind: "bonus", label: "Eid bonus", amount_minor: 100_000 },
          { kind: "absence", label: "2 days", amount_minor: 53_333 },
        ],
      }),
    );

    // 800 + 80 housing + 50 transport + 100 bonus.
    expect(result.gross_minor).toBe(1_030_000);
    // Insurable: 800 + 80 + 50 = 930 (one-off bonus not insurable).
    expect(result.insurable_minor).toBe(930_000);
    const ssc = result.deductions.find((item) => item.code === "statutory");
    expect(ssc).toMatchObject({ amount_minor: 69_750, ledger: "statutory", base_minor: 930_000 });
    expect(result.employer_contributions).toEqual([
      {
        code: "statutory",
        label: "Social Security",
        label_ar: "الضمان الاجتماعي",
        amount_minor: 132_525,
        rule_id: "ssc",
        base_minor: 930_000,
      },
    ]);
    expect(result.deductions_minor).toBe(69_750 + 12_345 + 53_333);
    expect(result.net_minor).toBe(1_030_000 - 69_750 - 12_345 - 53_333);
    expect(result.employer_minor).toBe(132_525);
  });

  test("a ceiling caps the insurable salary", () => {
    const capped = { ...JORDAN_SSC, capMinor: 500_000n };
    const result = calculateLine(line({ rules: [capped] }));
    expect(result.insurable_minor).toBe(500_000);
    expect(result.deductions[0]!.amount_minor).toBe(37_500);
    expect(result.employer_minor).toBe(71_250);
  });

  test("a joiner is prorated: basic and allowances by days, one-off amounts in full", () => {
    const result = calculateLine(
      line({
        salary: {
          basicMinor: 1_000_000n,
          components: [
            {
              kind: "allowance",
              code: "housing",
              label: null,
              amountMinor: 100_000n,
              percent: null,
            },
          ],
          incomeTaxMinor: 0n,
        },
        rules: [JORDAN_SSC],
        daysInPeriod: 31,
        daysPaid: 16,
        adjustments: [{ kind: "overtime", label: null, amount_minor: 25_000 }],
      }),
    );
    // 1000 * 16/31 = 516.129; 100 * 16/31 = 51.613.
    expect(result.earnings.map((item) => item.amount_minor)).toEqual([516_129, 51_613, 25_000]);
    expect(result.insurable_minor).toBe(567_742);
    // 7.5% of 567.742 = 42.58065 -> 42.581.
    expect(result.deductions[0]!.amount_minor).toBe(42_581);
  });

  test("nationality-dependent rules: Saudi and non-Saudi under GOSI", () => {
    const salary = {
      basicMinor: 1_000_000n,
      components: [
        {
          kind: "allowance" as const,
          code: "housing",
          label: null,
          amountMinor: 250_000n,
          percent: null,
        },
        {
          kind: "allowance" as const,
          code: "transport",
          label: null,
          amountMinor: 100_000n,
          percent: null,
        },
      ],
      incomeTaxMinor: 0n,
    };
    const saudi = calculateLine(
      line({ salary, rules: [GOSI_SAUDI, GOSI_OTHERS], nationality: "SA" }),
    );
    // Basic + housing only: 12,500.00 SAR.
    expect(saudi.insurable_minor).toBe(1_250_000);
    expect(saudi.deductions.map((item) => item.amount_minor)).toEqual([121_875]);
    expect(saudi.employer_minor).toBe(146_875);

    const expat = calculateLine(
      line({ salary, rules: [GOSI_SAUDI, GOSI_OTHERS], nationality: "EG" }),
    );
    // A 0% employee share adds no deduction row; the employer pays 2%.
    expect(expat.deductions).toEqual([]);
    expect(expat.employer_minor).toBe(25_000);

    // No nationality on file counts as a non-national.
    expect(calculateLine(line({ salary, rules: [GOSI_SAUDI, GOSI_OTHERS] })).employer_minor).toBe(
      25_000,
    );
  });

  test("recurring deductions: fixed, or a percent of the prorated basic", () => {
    const result = calculateLine(
      line({
        salary: {
          basicMinor: 600_000n,
          components: [
            {
              kind: "deduction",
              code: "other",
              label: "Loan",
              amountMinor: 50_000n,
              percent: null,
            },
            { kind: "deduction", code: "other", label: "Fund", amountMinor: null, percent: "2.5" },
          ],
          incomeTaxMinor: 0n,
        },
        daysPaid: 15,
      }),
    );
    expect(result.deductions.map((item) => [item.label, item.amount_minor])).toEqual([
      ["Loan", 50_000],
      ["Fund", 7_500],
    ]);
  });

  test("deductions larger than pay leave a negative net for the run to refuse", () => {
    const result = calculateLine(
      line({ adjustments: [{ kind: "advance_recovery", label: null, amount_minor: 1_200_000 }] }),
    );
    expect(result.net_minor).toBe(-200_000);
  });

  test("no rules, no contributions", () => {
    const result = calculateLine(line({ rules: [] }));
    expect(result.deductions).toEqual([]);
    expect(result.employer_contributions).toEqual([]);
    expect(result.net_minor).toBe(1_000_000);
    expect(result.insurable_minor).toBe(0);
  });
});

describe("the accrual journal", () => {
  const accounts = {
    salaries: "Salaries and Wages - STUD",
    employerContributions: "Employer Social Security - STUD",
    payrollPayable: "Payroll Payable - STUD",
    statutoryPayable: "Social Security Payable - STUD",
    deductionsPayable: "Payroll Deductions Payable - STUD",
    advances: "Staff Salary Advances - STUD",
  };

  test("balances, nets absence off salary expense, and leaves out zero lines", () => {
    const lines = [
      calculateLine(
        line({
          salary: { basicMinor: 900_000n, components: [], incomeTaxMinor: 10_000n },
          rules: [JORDAN_SSC],
          adjustments: [
            { kind: "bonus", label: null, amount_minor: 100_000 },
            { kind: "absence", label: null, amount_minor: 30_000 },
          ],
        }),
      ),
      calculateLine(line({ rules: [JORDAN_SSC] })),
      calculateLine(
        line({
          salary: { basicMinor: 333_333n, components: [], incomeTaxMinor: 0n },
          rules: [JORDAN_SSC],
        }),
      ),
    ];
    const totals = ledgerTotals(lines);
    const journal = accrualJournalLines(totals, accounts);
    const debit = journal.reduce((sum, entry) => sum + entry.debit_minor, 0);
    const credit = journal.reduce((sum, entry) => sum + entry.credit_minor, 0);
    expect(debit).toBe(credit);
    expect(totals.salaries).toBe(900_000 + 100_000 - 30_000 + 1_000_000 + 333_333);
    expect(journal.map((entry) => entry.account)).toEqual([
      accounts.salaries,
      accounts.employerContributions,
      accounts.payrollPayable,
      accounts.statutoryPayable,
      accounts.deductionsPayable,
    ]);
    expect(accountsNeeded(totals)).not.toContain("advances");
  });
});
