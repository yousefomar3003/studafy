import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useLocale, useTranslation } from "../../../lib/i18n";
import { formatMinor } from "../reports/statements";

import { BUDGETS_QUERY_KEY, fetchBudgetCheck } from "./queries";

import "./budgets.css";

export interface BudgetWarningProps {
  /** ERPNext expense account the expense is booked to. */
  account: string;
  /** The amount as typed. */
  amount: string;
  /** Posting date (YYYY-MM-DD); empty means today. */
  date: string;
  currency: string;
}

const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;

/** The value, once it has stopped changing for `ms`: one check per pause in typing, not per key. */
function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * A warning under the expense form's amount when posting it would take the account over its budget
 * for the year, or over what was budgeted up to the expense's month
 * (`GET /api/finance/budgets/check`). Only a warning: the expense can still be recorded. Says
 * nothing when the account has no budget, the amount is not a number yet or the check fails.
 */
export function BudgetWarning({ account, amount, date, currency }: BudgetWarningProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const settled = useSettled({ account, amount: amount.trim(), date, currency });
  const ready = settled.account !== "" && AMOUNT.test(settled.amount) && Number(settled.amount) > 0;

  const check = useQuery({
    queryKey: [...BUDGETS_QUERY_KEY, "check", settled],
    queryFn: () =>
      fetchBudgetCheck({
        account: settled.account,
        amount: settled.amount,
        date: settled.date || undefined,
        currency: settled.currency || undefined,
      }),
    enabled: ready,
    staleTime: 30_000,
    retry: false,
  });

  const result = check.data;
  if (!ready || !result?.budgeted) return null;
  if (!result.would_exceed && !result.would_exceed_to_month) return null;

  const money = (minor: number) =>
    `${formatMinor(minor, result.currency_minor_unit, locale)} ${result.currency}`;
  return (
    <p className="fin-budget-warning" role="status">
      {result.would_exceed
        ? t("financeReports.budgets.warning.annual", {
            remaining: money(Math.max(0, result.remaining_minor)),
            budget: money(result.annual_budget_minor),
            year: result.fiscal_year,
            over: money(result.actual_minor + result.amount_minor - result.annual_budget_minor),
          })
        : t("financeReports.budgets.warning.toMonth", {
            budget: money(result.budget_to_month_minor),
            spent: money(result.actual_to_month_minor),
          })}{" "}
      {t("financeReports.budgets.warning.canStillSave")}
    </p>
  );
}
