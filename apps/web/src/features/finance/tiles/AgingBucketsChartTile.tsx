import { useQuery } from "@tanstack/react-query";

import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink, TileLink } from "../../../components/ViewOnly";
import { useTranslation } from "../../../lib/i18n";
import { AR_AGING_QUERY_KEY, agingBucketRange, agingBuckets, fetchArAgingReport } from "../queries";
import { useMoney } from "../shared/money";

import type { TFunction } from "i18next";

type BucketTone = "accent" | "warning" | "danger";

/** The first bucket (`range1`, 0-30 days) is barely late; the last is the worst regardless of how
 * many buckets ERPNext returns. Middle buckets share "warning" — there are only three severity
 * tones in the design system (accent/warning/danger), and a 4-5 bucket report has more buckets than
 * that. */
function toneForBucket(index: number, count: number): BucketTone {
  if (index === count - 1) return "danger";
  if (index === 0) return "accent";
  return "warning";
}

/** "31–60 days" / "Over 120 days" in the reader's language; ERPNext's own label if unreadable. */
function bucketLabel(label: string, t: TFunction): string {
  const range = agingBucketRange(label);
  if (!range) return label;
  return "over" in range
    ? t("finance.tiles.aging.over", { days: range.over })
    : t("finance.tiles.aging.range", { from: range.from, to: range.to });
}

/**
 * Aging buckets chart (ST-200): ERPNext's own `range1..rangeN` columns from the `ar-aging` report
 * ("Accounts Receivable Summary"), summed across every party row and drawn as bars — no chart
 * library, matching the plain CSS treatment `AttendanceHeatMapTile` already uses for its heat map.
 * Each bar drills through to `/portal/finance/families/overdue?bucket=<fieldname>`, which lists the families
 * with an invoice overdue by the same day range.
 */
export function AgingBucketsChartTile() {
  const { t } = useTranslation();
  const { money } = useMoney();
  const { data, isPending, isError } = useQuery({
    queryKey: AR_AGING_QUERY_KEY,
    queryFn: fetchArAgingReport,
  });

  const report = data;
  const buckets = report ? agingBuckets(report) : [];
  const maxTotal = Math.max(1, ...buckets.map((bucket) => bucket.total));

  return (
    <DashboardTile
      title={t("finance.tiles.aging.title")}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.aging.error")}
    >
      {!report || buckets.length === 0 ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.aging.empty")}</p>
      ) : (
        <ul className="finance-aging-chart" role="list">
          {buckets.map((bucket, index) => (
            <li key={bucket.fieldname}>
              <TileLink
                className="finance-aging-chart__row"
                to={`/portal/finance/families/overdue?bucket=${bucket.fieldname}`}
              >
                <span className="finance-aging-chart__label">{bucketLabel(bucket.label, t)}</span>
                <span className="finance-aging-chart__track">
                  <span
                    className="finance-aging-chart__fill"
                    data-tone={toneForBucket(index, buckets.length)}
                    style={{ width: `${Math.max(2, (bucket.total / maxTotal) * 100)}%` }}
                  />
                </span>
                <span className="finance-aging-chart__value">
                  {money(
                    bucket.total,
                    report.presentation.currency,
                    report.presentation.currency_precision,
                  )}
                </span>
              </TileLink>
            </li>
          ))}
        </ul>
      )}

      <TileFooterLink to="/portal/finance/families/overdue">
        {t("finance.tiles.aging.viewOverdue")}
      </TileFooterLink>
    </DashboardTile>
  );
}
