import { Link } from "react-router-dom";

export interface BarListRow {
  key: string;
  label: string;
  /** Already formatted for display. */
  value: string;
  /** A short addition after the value ("62%"), kept apart so the amount stays one run in RTL. */
  detail?: string;
  /** The bar's length against the longest row, 0 to 1. */
  share: number;
  /** Where the row drills into, when it has a page of its own. */
  to?: string;
}

/**
 * Horizontal bars with the label and the amount written beside each, so the figures are read as
 * text (by a screen reader too) and the bar only shows the proportion: the same plain-CSS treatment
 * as the aging chart (`AgingBucketsChartTile`), with no chart library. One colour, because every
 * bar is the same measure; logical sizes, so the bars grow from the right in Arabic.
 */
export function BarList({ rows, label }: { rows: readonly BarListRow[]; label: string }) {
  return (
    <ul className="finance-bars" aria-label={label}>
      {rows.map((row) => {
        const body = (
          <>
            <span className="finance-bars__label">{row.label}</span>
            <span className="finance-bars__track" aria-hidden="true">
              <span
                className="finance-bars__fill"
                style={{ inlineSize: `${Math.max(2, Math.min(1, row.share) * 100)}%` }}
              />
            </span>
            <span className="finance-bars__value">
              <bdi>{row.value}</bdi>
              {row.detail ? <span className="finance-bars__detail"> · {row.detail}</span> : null}
            </span>
          </>
        );
        return (
          <li key={row.key}>
            {row.to ? (
              <Link className="finance-bars__row finance-bars__row--link" to={row.to}>
                {body}
              </Link>
            ) : (
              <div className="finance-bars__row">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
