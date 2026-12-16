import { Link } from "react-router-dom";

import { DashboardTile } from "../../../components/DashboardTile";
import { useFormatters, useLocale, useTranslation } from "../../../lib/i18n";

import {
  collectionsWindow,
  summarizeCollections,
  useCollectionsYear,
  useMinorMoney,
} from "./home-data";

/** "2026-03" as a local date in that month. */
function monthDate(key: string): Date {
  const [year, month] = key.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, 15);
}

/**
 * Money received each month over the last twelve months, as columns (plain CSS, like the aging
 * chart). The columns are decoration for sighted readers; the same figures sit in a table that only
 * a screen reader reads, and this month's and the year's totals are written out above the chart.
 * Opens the collections-by-method report behind it.
 */
export function CollectionsByMonthTile() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { locale } = useLocale();
  // Under a narrow column: "Jan" in English; the month's number in Arabic, whose short names are
  // the full names and whose one-letter forms repeat (يناير، يونيو، يوليو).
  const columnMonth: Intl.DateTimeFormatOptions = {
    month: locale === "ar" ? "numeric" : "short",
  };
  const money = useMinorMoney();
  const query = useCollectionsYear();
  const { months } = collectionsWindow();
  const summary = query.data ? summarizeCollections(query.data, months) : null;
  const peak = Math.max(1, ...(summary?.months.map((month) => month.minor) ?? []));
  const thisMonth = summary?.months.at(-1)?.minor ?? 0;

  return (
    <DashboardTile
      title={t("finance.tiles.collectedByMonth.title")}
      status={query.isPending ? "pending" : query.isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.collectedByMonth.error")}
    >
      {!summary ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.collectedByMonth.empty")}</p>
      ) : (
        <>
          <dl className="dashboard-tile__stat-list finance-tile-figures">
            <div className="dashboard-tile__stat">
              <dt>{t("finance.tiles.collectedByMonth.thisMonth")}</dt>
              <dd>{money(thisMonth, summary.unit, summary.currency)}</dd>
            </div>
            <div className="dashboard-tile__stat">
              <dt>{t("finance.tiles.collectedByMonth.year")}</dt>
              <dd>{money(summary.totalMinor, summary.unit, summary.currency)}</dd>
            </div>
          </dl>

          <div className="finance-columns" aria-hidden="true">
            {summary.months.map((month) => (
              <div
                key={month.key}
                className="finance-columns__column"
                title={`${formatDate(monthDate(month.key), { month: "long", year: "numeric" })}: ${money(month.minor, summary.unit, summary.currency)}`}
              >
                <span className="finance-columns__track">
                  <span
                    className="finance-columns__bar"
                    style={{
                      blockSize:
                        month.minor > 0 ? `${Math.max(3, (month.minor / peak) * 100)}%` : 0,
                    }}
                  />
                </span>
                <span className="finance-columns__label">
                  {formatDate(monthDate(month.key), columnMonth)}
                </span>
              </div>
            ))}
          </div>

          <table className="sf-visually-hidden">
            <caption>
              {t("finance.tiles.collectedByMonth.tableCaption", { currency: summary.currency })}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t("finance.tiles.collectedByMonth.month")}</th>
                <th scope="col">{t("finance.tiles.collectedByMonth.collected")}</th>
              </tr>
            </thead>
            <tbody>
              {summary.months.map((month) => (
                <tr key={month.key}>
                  <th scope="row">
                    {formatDate(monthDate(month.key), { month: "long", year: "numeric" })}
                  </th>
                  <td>{money(month.minor, summary.unit, summary.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {summary.otherCurrencies.length > 0 ? (
            <p className="dashboard-tile__caption">
              {t("finance.tiles.otherCurrencies", {
                currencies: summary.otherCurrencies.join(", "),
              })}
            </p>
          ) : null}
        </>
      )}

      <Link className="dashboard-tile__link" to="/portal/finance/reports?tab=collections_by_method">
        {t("finance.tiles.collectedByMonth.open")}
      </Link>
    </DashboardTile>
  );
}
