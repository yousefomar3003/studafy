// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  addMonths,
  currentLateFeePeriod,
  lateFeeAmountMinor,
  planLateFees,
  type LateFeeInputs,
  type LateFeeRule,
  type LateItem,
} from "../late-fees";

const JOD = "11111111-1111-1111-1111-111111111111";
const USD = "22222222-2222-2222-2222-222222222222";

const RULE: LateFeeRule = {
  is_enabled: true,
  method: "fixed",
  fixed_amount_minor: 5_000n, // 5.000 JOD
  percentage: null,
  currency_id: JOD,
  currency_code: "JOD",
  minor_unit: 3,
  grace_days: 7,
  recurrence: "once",
  max_per_invoice_minor: null,
};

function item(overrides: Partial<LateItem> = {}): LateItem {
  return {
    student_id: "s1",
    source_invoice: "INV-1",
    source_item: "INV-1",
    due_date: "2026-11-01",
    overdue_minor: 300_000n,
    currency_id: JOD,
    ...overrides,
  };
}

function inputs(overrides: Partial<LateFeeInputs> = {}): LateFeeInputs {
  return {
    rule: RULE,
    today: "2026-12-15",
    items: [item()],
    existing: [],
    excludedStudentIds: new Set(),
    ...overrides,
  };
}

describe("late fee periods", () => {
  test("nothing during the grace days; the first charge the day after", () => {
    expect(currentLateFeePeriod("2026-11-01", 7, "once", "2026-11-08")).toBeNull();
    expect(currentLateFeePeriod("2026-11-01", 7, "once", "2026-11-09")).toBe("once");
  });

  test("monthly: one more period on each monthly anniversary of the first charge day", () => {
    expect(currentLateFeePeriod("2026-11-01", 7, "monthly", "2026-11-09")).toBe("month-1");
    expect(currentLateFeePeriod("2026-11-01", 7, "monthly", "2026-12-08")).toBe("month-1");
    expect(currentLateFeePeriod("2026-11-01", 7, "monthly", "2026-12-09")).toBe("month-2");
    expect(currentLateFeePeriod("2026-11-01", 7, "monthly", "2027-02-09")).toBe("month-4");
  });

  test("month arithmetic clamps to the month's last day", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });
});

describe("late fee amounts", () => {
  test("percentage of the overdue amount, rounded half up in minor units", () => {
    const rule = { ...RULE, method: "percentage" as const, percentage: 2.5 };
    // 2.5% of 300.010 JOD = 7.50025 -> 7.500
    expect(lateFeeAmountMinor(rule, 300_010n)).toBe(7_500n);
    // 2.5% of 300.020 JOD = 7.5005 -> 7.501
    expect(lateFeeAmountMinor(rule, 300_020n)).toBe(7_501n);
  });
});

describe("planLateFees", () => {
  test("off: nothing", () => {
    expect(planLateFees(inputs({ rule: { ...RULE, is_enabled: false } })).charges).toEqual([]);
    expect(planLateFees(inputs({ rule: null })).charges).toEqual([]);
  });

  test("charges a late item once, and never twice for the same period", () => {
    const first = planLateFees(inputs());
    expect(first.charges).toHaveLength(1);
    expect(first.charges[0]).toMatchObject({ period: "once", amount_minor: 5_000n });

    const again = planLateFees(
      inputs({
        existing: [
          {
            source_invoice: "INV-1",
            source_item: "INV-1",
            period: "once",
            amount_minor: 5_000n,
            status: "charged",
          },
        ],
      }),
    );
    expect(again.charges).toEqual([]);
  });

  test("a waived charge is not charged again", () => {
    const plan = planLateFees(
      inputs({
        existing: [
          {
            source_invoice: "INV-1",
            source_item: "INV-1",
            period: "once",
            amount_minor: 5_000n,
            status: "waived",
          },
        ],
      }),
    );
    expect(plan.charges).toEqual([]);
  });

  test("monthly charges only the current period, not the months before", () => {
    const plan = planLateFees(
      inputs({ rule: { ...RULE, recurrence: "monthly" }, today: "2027-02-10" }),
    );
    expect(plan.charges.map((charge) => charge.period)).toEqual(["month-4"]);
  });

  test("the cap per invoice spans instalments and earlier charges; waived ones do not count", () => {
    const plan = planLateFees(
      inputs({
        rule: { ...RULE, max_per_invoice_minor: 12_000n },
        items: [
          item({ source_item: "INV-1#1", due_date: "2026-10-01" }),
          item({ source_item: "INV-1#2", due_date: "2026-11-01" }),
          item({ source_item: "INV-1#3", due_date: "2026-11-05" }),
        ],
        existing: [
          {
            source_invoice: "INV-1",
            source_item: "INV-0",
            period: "once",
            amount_minor: 4_000n,
            status: "charged",
          },
          {
            source_invoice: "INV-1",
            source_item: "INV-9",
            period: "once",
            amount_minor: 9_000n,
            status: "waived",
          },
        ],
      }),
    );
    expect(
      plan.charges.map((charge) => [charge.source_item, charge.amount_minor, charge.capped]),
    ).toEqual([
      ["INV-1#1", 5_000n, false],
      ["INV-1#2", 3_000n, true],
    ]);
    expect(plan.skipped.map((skip) => [skip.source_item, skip.reason])).toEqual([
      ["INV-1#3", "capped"],
    ]);
  });

  test("excluded students and other currencies are skipped with a reason", () => {
    const plan = planLateFees(
      inputs({
        items: [
          item({ student_id: "s2", source_item: "A", source_invoice: "A" }),
          item({ currency_id: USD }),
        ],
        excludedStudentIds: new Set(["s2"]),
      }),
    );
    expect(plan.charges).toEqual([]);
    expect(plan.skipped.map((skip) => skip.reason).sort()).toEqual(["currency", "excluded"]);
  });

  test("not yet past the grace days: nothing", () => {
    expect(planLateFees(inputs({ today: "2026-11-08" })).charges).toEqual([]);
  });
});
