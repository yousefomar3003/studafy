/**
 * The home statistics' charts. Plain CSS, no chart library, as the finance aging chart and the
 * attendance heat map already do. Every mark carries its value as text (visible or visually
 * hidden), so a screen reader gets the same figures as the drawing.
 */

export type ChartTone = "accent" | "success" | "warning" | "danger" | "neutral";

export interface ColumnDatum {
  key: string;
  /** Short axis label; long runs show only some of them. */
  label: string;
  /** The full reading for this column, e.g. "1 Dec: 94%". */
  description: string;
  /** 0-100. Null draws an empty slot: nothing was recorded in that bucket. */
  value: number | null;
  tone?: ChartTone;
}

/** Vertical columns on a 0-100 scale, for a rate over time. */
export function ColumnChart({ data, label }: { data: readonly ColumnDatum[]; label: string }) {
  // Keep the axis legible: at most ~8 labels, always the first and last.
  const step = Math.max(1, Math.ceil(data.length / 8));
  return (
    <ul
      className="school-stats-columns"
      aria-label={label}
      // Many buckets (a year of days) leave no room for gaps between columns.
      data-density={data.length > 120 ? "packed" : data.length > 40 ? "dense" : undefined}
    >
      {data.map((datum, index) => {
        const last = data.length - 1;
        // A regular label too close to the last one would run into it, so it gives way.
        const showLabel =
          index === last || (index % step === 0 && last - index >= Math.ceil(step / 2));
        return (
          <li key={datum.key} className="school-stats-columns__item" title={datum.description}>
            <span className="school-stats-columns__track" aria-hidden="true">
              {datum.value === null ? null : (
                <span
                  className="school-stats-columns__fill"
                  data-tone={datum.tone ?? "accent"}
                  style={{ blockSize: `${Math.max(2, datum.value)}%` }}
                />
              )}
            </span>
            <span className="school-stats-columns__label" aria-hidden="true">
              {showLabel ? datum.label : ""}
            </span>
            <span className="sf-visually-hidden">{datum.description}</span>
          </li>
        );
      })}
    </ul>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  /** Raw value; bar length is relative to `max`. */
  value: number;
  /** Already formatted for display. */
  display: string;
  tone?: ChartTone;
  /** Makes the row a button, e.g. to filter by it. */
  onSelect?: () => void;
  selected?: boolean;
}

/** Horizontal bars with a label and value per row. */
export function BarList({
  data,
  max,
  label,
}: {
  data: readonly BarDatum[];
  /** The full-length value; defaults to the largest datum. */
  max?: number;
  label: string;
}) {
  const scale = Math.max(1, max ?? Math.max(0, ...data.map((datum) => datum.value)));
  return (
    <ul className="school-stats-bars" aria-label={label}>
      {data.map((datum) => {
        const body = (
          <>
            <span className="school-stats-bars__label">{datum.label}</span>
            <span className="school-stats-bars__track" aria-hidden="true">
              <span
                className="school-stats-bars__fill"
                data-tone={datum.tone ?? "accent"}
                style={{
                  inlineSize: `${datum.value > 0 ? Math.max(2, (datum.value / scale) * 100) : 0}%`,
                }}
              />
            </span>
            <span className="school-stats-bars__value">{datum.display}</span>
          </>
        );
        return (
          <li key={datum.key}>
            {datum.onSelect ? (
              <button
                type="button"
                className="school-stats-bars__row school-stats-bars__row--button"
                aria-pressed={datum.selected ?? false}
                onClick={datum.onSelect}
              >
                {body}
              </button>
            ) : (
              <div className="school-stats-bars__row">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface SegmentDatum {
  key: string;
  label: string;
  value: number;
  /** Already formatted, e.g. "412 (86%)". */
  display: string;
  tone: ChartTone;
}

/** One bar split into parts of a whole, with a legend that carries the figures. */
export function StackedBar({ data, label }: { data: readonly SegmentDatum[]; label: string }) {
  const total = data.reduce((sum, datum) => sum + datum.value, 0);
  return (
    <div className="school-stats-stack">
      <div className="school-stats-stack__bar" aria-hidden="true">
        {total > 0
          ? data.map((datum) =>
              datum.value > 0 ? (
                <span
                  key={datum.key}
                  className="school-stats-stack__segment"
                  data-tone={datum.tone}
                  style={{ inlineSize: `${(datum.value / total) * 100}%` }}
                />
              ) : null,
            )
          : null}
      </div>
      <ul className="school-stats-legend" aria-label={label}>
        {data.map((datum) => (
          <li key={datum.key} className="school-stats-legend__item">
            <span
              className="school-stats-legend__swatch"
              data-tone={datum.tone}
              aria-hidden="true"
            />
            <span className="school-stats-legend__label">{datum.label}</span>
            <span className="school-stats-legend__value">{datum.display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A ring split into parts of a whole, with the total in the middle and a legend with the figures. */
export function DonutChart({
  data,
  label,
  centerValue,
  centerLabel,
}: {
  data: readonly SegmentDatum[];
  label: string;
  centerValue: string;
  centerLabel: string;
}) {
  const total = data.reduce((sum, datum) => sum + datum.value, 0);
  let start = 0;
  const stops = data
    .filter((datum) => datum.value > 0)
    .map((datum) => {
      const end = start + (datum.value / total) * 100;
      const stop = `var(--school-stats-${datum.tone}) ${start}% ${end}%`;
      start = end;
      return stop;
    });
  return (
    <div className="school-stats-donut">
      <div
        className="school-stats-donut__ring"
        aria-hidden="true"
        style={stops.length > 0 ? { background: `conic-gradient(${stops.join(", ")})` } : undefined}
      >
        <div className="school-stats-donut__hole">
          <span className="school-stats-donut__value">{centerValue}</span>
          <span className="school-stats-donut__caption">{centerLabel}</span>
        </div>
      </div>
      <ul className="school-stats-legend" aria-label={label}>
        {data.map((datum) => (
          <li key={datum.key} className="school-stats-legend__item">
            <span
              className="school-stats-legend__swatch"
              data-tone={datum.tone}
              aria-hidden="true"
            />
            <span className="school-stats-legend__label">{datum.label}</span>
            <span className="school-stats-legend__value">{datum.display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
