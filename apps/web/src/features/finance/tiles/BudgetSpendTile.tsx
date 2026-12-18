import { useQuery } from "@tanstack/react-query";

import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink } from "../../../components/ViewOnly";
import { useLocale, useTranslation } from "../../../lib/i18n";
import { fetchVariance, varianceQueryKey } from "../budgets/queries";
import { formatMinor } from "../reports/statements";

import "../budgets/budgets.css";

/**
 * The fiscal year's spending against its expense budgets: what ERPNext's ledger shows was posted
 * to the budgeted expense accounts so far this year, of their budgets for the whole year
 * (`GET /api/finance/budgets/variance`, the report center's budget vs actual).
 */
export function BudgetSpendTile() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { data, isPending, isError } = useQuery({
    queryKey: varianceQueryKey("", undefined),
    queryFn: () => fetchVariance("", undefined),
    staleTime: 5 * 60_000,
  });
  const expense = data?.totals.find((total) => total.root_type === "Expense");
  const money = (minor: number) =>
    data ? `${formatMinor(minor, data.currency_minor_unit, locale)} ${data.currency}` : "";
  const share = expense?.annual.percent_used ?? null;

  return (
    <DashboardTile
      title={t("financeReports.budgets.tile.title")}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("financeReports.budgets.tile.error")}
    >
      {!expense || !data ? (
        <p className="dashboard-tile__caption">{t("financeReports.budgets.tile.empty")}</p>
      ) : (
        <>
          <p>
            {t("financeReports.budgets.tile.spent", {
              spent: money(expense.annual.actual_minor),
              budget: money(expense.annual.budget_minor),
            })}
          </p>
          <div
            className="fin-budget-meter"
            role="meter"
            aria-label={t("financeReports.budgets.tile.meter")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, share ?? 0)}
            aria-valuetext={share === null ? "—" : `${share}%`}
            data-over={expense.annual.over_budget || undefined}
          >
            <span style={{ inlineSize: `${Math.min(100, share ?? 0)}%` }} />
          </div>
          <p className="dashboard-tile__caption">
            {expense.annual.over_budget
              ? t("financeReports.budgets.tile.over", { year: data.fiscal_year })
              : t("financeReports.budgets.tile.caption", {
                  year: data.fiscal_year,
                  percent: share ?? 0,
                })}
          </p>
        </>
      )}
      {/* The meter sums every budget line; the page shows them one by one. */}
      <TileFooterLink to="/portal/finance/budgets" more={Boolean(expense)}>
        {t("financeReports.budgets.tile.manage")}
      </TileFooterLink>
    </DashboardTile>
  );
}
