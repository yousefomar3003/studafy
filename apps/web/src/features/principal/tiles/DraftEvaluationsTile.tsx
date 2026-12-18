import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink } from "../../../components/ViewOnly";
import { useTranslation } from "../../../lib/i18n";
import { EVALUATION_TYPE_LABEL_KEYS } from "../evaluations/labels";
import { useDraftEvaluationsQuery } from "../queries";

/** The newest draft evaluations. Their count is the principal home's summary strip. */
export function DraftEvaluationsTile() {
  const { t } = useTranslation();
  const { data, isPending, isError } = useDraftEvaluationsQuery();

  const evaluations = data?.evaluations ?? [];
  const total = data?.total ?? 0;

  return (
    <DashboardTile
      title={t("principal.tiles.draftEvaluations.title")}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("principal.tiles.draftEvaluations.error")}
    >
      {total === 0 ? (
        <p className="dashboard-tile__caption">{t("principal.tiles.draftEvaluations.empty")}</p>
      ) : null}

      {evaluations.length > 0 ? (
        <ul className="principal-incident-list">
          {evaluations.map((evaluation) => (
            <li key={evaluation.id} className="principal-incident-list__item">
              <span className="principal-incident-list__title">
                {t(EVALUATION_TYPE_LABEL_KEYS[evaluation.evaluation_type])}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <TileFooterLink to="/portal/principal/evaluations" more={total > evaluations.length}>
        {t("principal.tiles.draftEvaluations.link")}
      </TileFooterLink>
    </DashboardTile>
  );
}
