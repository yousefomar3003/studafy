import { useQuery } from "@tanstack/react-query";

import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink } from "../../../components/ViewOnly";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { fetchPayrollRuns, payrollKeys } from "../payroll/queries";

import { HOME_STALE_MS, monthKey, useMinorMoney } from "./home-data";

import type { PayrollRunStatus } from "../payroll/queries";

/** A draft is still being prepared, approved is owed to staff, paid is done. */
const STATUS_TONE: Record<PayrollRunStatus, "warning" | "success" | "danger" | undefined> = {
  draft: undefined,
  approved: "warning",
  paid: "success",
  cancelled: "danger",
};

/**
 * This month's payroll: what it costs the school (salaries plus the employer's contributions), the
 * staff paid and the net pay, from the month's run (`GET /api/finance/payroll/runs`, the payroll
 * page's own query). Only rendered for a caller with `payroll:manage`; salaries are not for other
 * billing readers. A cancelled run does not count. Opens the run, or the payroll page when this
 * month has none yet.
 */
export function PayrollCostTile() {
  const { t } = useTranslation();
  const { formatDate, formatNumber } = useFormatters();
  const money = useMinorMoney();
  const { data, isPending, isError } = useQuery({
    queryKey: payrollKeys.runs,
    queryFn: fetchPayrollRuns,
    staleTime: HOME_STALE_MS,
  });
  const today = new Date();
  const period = monthKey(today);
  const run = data?.find(
    (candidate) => candidate.period === period && candidate.status !== "cancelled",
  );
  const monthName = formatDate(today, { month: "long", year: "numeric" });

  return (
    <DashboardTile
      title={t("finance.tiles.payroll.title", { month: monthName })}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.payroll.error")}
    >
      {!run ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.payroll.empty")}</p>
      ) : (
        <>
          <p className="dashboard-tile__value">
            {money(run.gross_minor + run.employer_minor, run.currency_minor_unit, run.currency)}
          </p>
          <p className="dashboard-tile__caption">{t("finance.tiles.payroll.costHint")}</p>
          <dl className="dashboard-tile__stat-list finance-tile-figures">
            <div className="dashboard-tile__stat">
              <dt>{t("finance.tiles.payroll.staff")}</dt>
              <dd>{formatNumber(run.employee_count)}</dd>
            </div>
            <div className="dashboard-tile__stat">
              <dt>{t("finance.tiles.payroll.net")}</dt>
              <dd>{money(run.net_minor, run.currency_minor_unit, run.currency)}</dd>
            </div>
          </dl>
          <p>
            <span className="dashboard-tile__status-pill" data-tone={STATUS_TONE[run.status]}>
              {t(`finance.tiles.payroll.status.${run.status}`)}
            </span>
          </p>
        </>
      )}

      <TileFooterLink
        to={run ? `/portal/finance/payroll/runs/${run.id}` : "/portal/finance/payroll"}
      >
        {run ? t("finance.tiles.payroll.openRun") : t("finance.tiles.payroll.open")}
      </TileFooterLink>
    </DashboardTile>
  );
}
