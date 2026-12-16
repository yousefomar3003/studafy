import { Link } from "react-router-dom";

import { DashboardTile } from "../../../components/DashboardTile";
import { useTranslation } from "../../../lib/i18n";

import { BarList } from "./BarList";
import { owingByGrade, useMinorMoney, useOutstandingByClass } from "./home-data";

/** Grades shown on the home; the report lists every grade and section. */
const GRADES_SHOWN = 6;

/**
 * What is still unpaid per grade, the grades owing most first, from Studafy's own invoice records
 * (the report center's "Outstanding by class"). Opens that report, which splits each grade into its
 * sections and shows the overdue part.
 */
export function OutstandingByClassTile() {
  const { t, i18n } = useTranslation();
  const money = useMinorMoney();
  const query = useOutstandingByClass();
  const owing = query.data ? owingByGrade(query.data, i18n.language.startsWith("ar")) : null;
  const shown = owing?.grades.slice(0, GRADES_SHOWN) ?? [];
  const largest = shown[0]?.outstandingMinor ?? 1;

  return (
    <DashboardTile
      title={t("finance.tiles.byClass.title")}
      status={query.isPending ? "pending" : query.isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.byClass.error")}
    >
      {!owing || shown.length === 0 ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.byClass.empty")}</p>
      ) : (
        <>
          <p className="finance-tile-total">
            {t("finance.tiles.byClass.total", {
              amount: money(owing.totalMinor, owing.unit, owing.currency),
            })}
          </p>
          <BarList
            label={t("finance.tiles.byClass.title")}
            rows={shown.map((grade) => ({
              key: grade.key,
              label: grade.name ?? t("finance.tiles.byClass.unplaced"),
              value: money(grade.outstandingMinor, owing.unit, owing.currency),
              share: grade.outstandingMinor / largest,
            }))}
          />
          {owing.grades.length > shown.length ? (
            <p className="dashboard-tile__caption">
              {t("finance.tiles.byClass.more", { count: owing.grades.length - shown.length })}
            </p>
          ) : null}
        </>
      )}

      <Link className="dashboard-tile__link" to="/portal/finance/reports?tab=outstanding_by_class">
        {t("finance.tiles.byClass.open")}
      </Link>
    </DashboardTile>
  );
}
