import { useFormatters } from "../../../lib/i18n";
import { useMoney as useFinanceMoney } from "../shared";

import type { PayrollRunStatus } from "./queries";

export type StatusTone = "neutral" | "accent" | "success" | "danger";

/** How each run status is coloured: a draft is work in progress, approved is owed, paid is done. */
export const RUN_STATUS_TONE: Record<PayrollRunStatus, StatusTone> = {
  draft: "neutral",
  approved: "accent",
  paid: "success",
  cancelled: "danger",
};

/**
 * Formats minor units in a currency at its own precision (JOD has three decimals), in the finance
 * kit's one money format: "2,850.000 JOD", the same as every other finance page.
 */
export function useMoney() {
  const { minorMoney } = useFinanceMoney();
  return (minor: number, currency: string, minorUnit: number) =>
    minorMoney(minor, minorUnit, currency);
}

/** "2026-11" as the month's name in the reader's language ("November 2026", "تشرين الثاني ٢٠٢٦"). */
export function useMonthLabel() {
  const { formatDate } = useFormatters();
  return (period: string) => {
    const [year, month] = period.split("-").map(Number);
    if (!year || !month) return period;
    return formatDate(new Date(Date.UTC(year, month - 1, 15)), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  };
}
