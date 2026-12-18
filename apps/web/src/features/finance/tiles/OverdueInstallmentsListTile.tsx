import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink, TileLink } from "../../../components/ViewOnly";
import { useTranslation } from "../../../lib/i18n";
import { useOverdueFamiliesPreview } from "../overdue/queries";
import { useMoney } from "../shared/money";

/**
 * Overdue families (ST-200): the families owing the most past due, from the same Studafy balances
 * the overdue page lists (`GET /api/finance/families?balance=overdue&sort=overdue`). The finance
 * home's summary count reads the same query (`useOverdueFamiliesPreview`), so the tile, the count
 * and the page behind "View all" always agree.
 */
export function OverdueInstallmentsListTile() {
  const { t } = useTranslation();
  const { money } = useMoney();
  const { data, isPending, isError } = useOverdueFamiliesPreview();
  const families = data?.items ?? [];

  return (
    <DashboardTile
      title={t("finance.tiles.overdue.title")}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.overdue.error")}
    >
      {families.length === 0 ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.overdue.empty")}</p>
      ) : (
        <ul className="finance-overdue-list" role="list">
          {families.map((family) => (
            <li key={family.id} className="finance-overdue-list__item">
              <div>
                <p className="finance-overdue-list__party">
                  <TileLink to={`/portal/finance/families/${family.id}`}>
                    {family.display_name}
                  </TileLink>
                </p>
                {family.oldest_overdue_due_date ? (
                  <p className="dashboard-tile__caption">
                    {t("finance.tiles.overdue.dueLine", {
                      date: family.oldest_overdue_due_date,
                      count: family.days_overdue ?? 0,
                    })}
                  </p>
                ) : null}
              </div>
              <span className="finance-overdue-list__amount">
                {family.balances
                  .filter((balance) => balance.overdue_minor > 0)
                  .map((balance) => money(balance.overdue, balance.currency))
                  .join(" + ") || "—"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <TileFooterLink
        to="/portal/finance/families/overdue"
        more={(data?.total ?? 0) > families.length}
      >
        {t("finance.tiles.overdue.viewAll")}
      </TileFooterLink>
    </DashboardTile>
  );
}
