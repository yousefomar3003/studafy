import { Link } from "react-router-dom";

import { DashboardTile } from "../../../components/DashboardTile";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { PAYMENT_MODE_LABEL_KEYS } from "../labels";

import { BarList } from "./BarList";
import {
  collectionsWindow,
  summarizeCollections,
  useCollectionsYear,
  useMinorMoney,
} from "./home-data";

/**
 * How the last twelve months' money came in (cash, cheque, transfer, card), as bars with the amount
 * and share written beside each. Reads the same query as the collections chart, so it costs no
 * request of its own. Opens the collections-by-method report.
 */
export function PaymentMethodsTile() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const money = useMinorMoney();
  const query = useCollectionsYear();
  const summary = query.data ? summarizeCollections(query.data, collectionsWindow().months) : null;
  const largest = summary?.byMode[0]?.minor ?? 1;

  return (
    <DashboardTile
      title={t("finance.tiles.methods.title")}
      status={query.isPending ? "pending" : query.isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.methods.error")}
    >
      {!summary || summary.byMode.length === 0 ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.methods.empty")}</p>
      ) : (
        <>
          <BarList
            label={t("finance.tiles.methods.title")}
            rows={summary.byMode.map((entry) => ({
              key: entry.mode,
              label:
                entry.mode === "other"
                  ? t("finance.tiles.methods.other")
                  : t(PAYMENT_MODE_LABEL_KEYS[entry.mode]),
              value: money(entry.minor, summary.unit, summary.currency),
              detail: t("finance.tiles.methods.percent", {
                percent: formatNumber(Math.round((entry.minor / summary.totalMinor) * 100), {
                  numberingSystem: "latn",
                }),
              }),
              share: entry.minor / largest,
            }))}
          />
          <p className="dashboard-tile__caption">{t("finance.tiles.methods.caption")}</p>
        </>
      )}

      <Link className="dashboard-tile__link" to="/portal/finance/reports?tab=collections_by_method">
        {t("finance.tiles.methods.open")}
      </Link>
    </DashboardTile>
  );
}
