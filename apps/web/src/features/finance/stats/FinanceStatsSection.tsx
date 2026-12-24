import { Button, Select } from "@studafy/ui";
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DashboardTile } from "../../../components/DashboardTile";
import { TileFooterLink } from "../../../components/ViewOnly";
import { localizedName, useFormatters, useLocale, useTranslation } from "../../../lib/i18n";
import { BarList, ColumnChart, DonutChart, StackedBar } from "../../school-stats/charts";
import {
  STATS_INTERVALS,
  STATS_PERIODS,
  bucketStarts,
  localDate,
} from "../../school-stats/queries";

import { toMajor, useFinanceGradesQuery, useFinanceOverviewQuery } from "./queries";

import type { DashboardTileStatus } from "../../../components/DashboardTile";
import type { BarDatum, ChartTone, ColumnDatum, SegmentDatum } from "../../school-stats/charts";
import type { StatsInterval, StatsPeriod } from "../../school-stats/queries";
import type { SelectOption } from "@studafy/ui";

import "../../../components/dashboard-tile.css";
import "../../school-stats/school-stats.css";

const DEFAULT_PERIOD: StatsPeriod = "30";
const DEFAULT_INTERVAL: StatsInterval = "day";
const ALL_GRADES = "all";
const LONGEST_PERIOD: StatsPeriod = "365";
const GRADE_CHART_LIMIT = 8;

// Search-param names, prefixed so they never collide with anything else on the page.
const PARAM = { period: "fin_period", interval: "fin_interval", grade: "fin_grade" };

const METHOD_KEYS = ["cash", "bank_transfer", "card_external", "cheque"] as const;
const METHOD_TONES = new Map<string, ChartTone>([
  ["cash", "success"],
  ["bank_transfer", "accent"],
  ["card_external", "warning"],
  ["cheque", "neutral"],
]);

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** The filters live in the URL, so a refresh or a shared link keeps the same view. */
function useFinanceFilters() {
  const [params, setParams] = useSearchParams();
  const period = oneOf(STATS_PERIODS, params.get(PARAM.period), DEFAULT_PERIOD);
  const interval = oneOf(STATS_INTERVALS, params.get(PARAM.interval), DEFAULT_INTERVAL);
  const gradeId = params.get(PARAM.grade) ?? undefined;

  const update = useCallback(
    (patch: { period?: StatsPeriod; interval?: StatsInterval; gradeId?: string | null }) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          const set = (name: string, value: string | null | undefined, fallback?: string) => {
            if (value === undefined) return;
            if (value === null || value === fallback) next.delete(name);
            else next.set(name, value);
          };
          set(PARAM.period, patch.period, DEFAULT_PERIOD);
          set(PARAM.interval, patch.interval, DEFAULT_INTERVAL);
          set(PARAM.grade, patch.gradeId);
          return next;
        },
        { replace: true, preventScrollReset: true },
      );
    },
    [setParams],
  );

  return { period, interval, gradeId, update };
}

/**
 * The finance statistics on the finance dashboard: one period / grade / interval filter on top
 * scopes the money cards (invoiced and collected in the period, owed and overdue today) and the
 * charts under them — collections over time, invoice status, how money came in, how late what is
 * owed is, and which grades owe it. Everything comes from one report read from Studafy's own
 * invoice and payment records (`GET /api/finance/reports/overview`), so it shows while ERPNext is
 * unavailable. Money is never added across currencies: a school billing in more than one gets a
 * currency picker.
 */
export function FinanceStatsSection() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { formatNumber, formatDate, formatCurrency } = useFormatters();
  const { period, interval, gradeId, update } = useFinanceFilters();
  const [currencyChoice, setCurrencyChoice] = useState<string>();

  const grades = useFinanceGradesQuery();
  // A grade from a stale link that is no longer this year's is dropped rather than left filtering
  // everything to nothing.
  const activeGradeId = grades.isSuccess
    ? grades.data.find((grade) => grade.id === gradeId)?.id
    : gradeId;
  const activeGrade = grades.data?.find((grade) => grade.id === activeGradeId);
  const overview = useFinanceOverviewQuery(period, interval, activeGradeId);
  const status: DashboardTileStatus = overview.isPending
    ? "pending"
    : overview.isError
      ? "error"
      : "ready";

  const currencies = overview.data?.currencies ?? [];
  const data = currencies.find((entry) => entry.currency === currencyChoice) ?? currencies[0];
  const minorUnit = data?.currency_minor_unit ?? 2;
  const money = (minor: number) =>
    data ? formatCurrency(toMajor(minor, minorUnit), data.currency) : "—";
  const percent = (value: number) => formatNumber(value, { style: "percent" });
  const gradeName = (grade: { name: string | null; name_ar: string | null }) =>
    grade.name === null && grade.name_ar === null
      ? t("finance.stats.byGrade.unplaced")
      : localizedName(locale, grade.name, grade.name_ar);

  // --- Filters --------------------------------------------------------------------------------
  const periodOptions: SelectOption<StatsPeriod>[] = STATS_PERIODS.map((value) => ({
    value,
    label: t(`schoolStats.filters.periods.${value}`),
  }));
  const intervalOptions: SelectOption<StatsInterval>[] = STATS_INTERVALS.map((value) => ({
    value,
    label: t(`schoolStats.filters.intervals.${value}`),
  }));
  const gradeOptions: SelectOption[] = [
    { value: ALL_GRADES, label: t("finance.stats.filters.allGrades") },
    ...(grades.data ?? []).map((grade) => ({ value: grade.id, label: gradeName(grade) })),
  ];
  const filtered =
    period !== DEFAULT_PERIOD || interval !== DEFAULT_INTERVAL || activeGradeId !== undefined;
  const scopeLabel = activeGrade ? gradeName(activeGrade) : t("schoolStats.filters.wholeSchool");

  // --- Cards ----------------------------------------------------------------------------------
  const collectionRate =
    data && data.invoiced.amount_minor > 0
      ? data.collected.amount_minor / data.invoiced.amount_minor
      : null;
  const cards = [
    {
      key: "invoiced",
      tone: "accent",
      value: data?.invoiced.amount_minor ?? 0,
      hint: t("finance.stats.cards.invoicedHint", {
        count: data?.invoiced.count ?? 0,
        invoices: formatNumber(data?.invoiced.count ?? 0),
      }),
    },
    {
      key: "collected",
      tone: "success",
      value: data?.collected.amount_minor ?? 0,
      hint:
        collectionRate === null
          ? t("finance.stats.cards.collectedHint", {
              count: data?.collected.count ?? 0,
              payments: formatNumber(data?.collected.count ?? 0),
            })
          : t("finance.stats.cards.collectedRate", { rate: percent(collectionRate) }),
    },
    {
      key: "outstanding",
      tone: "warning",
      value: data?.outstanding.amount_minor ?? 0,
      hint: t("finance.stats.cards.studentsOwing", {
        count: data?.outstanding.students ?? 0,
        students: formatNumber(data?.outstanding.students ?? 0),
      }),
    },
    {
      key: "overdue",
      tone: "danger",
      value: data?.overdue.amount_minor ?? 0,
      hint: t("finance.stats.cards.studentsLate", {
        count: data?.overdue.students ?? 0,
        students: formatNumber(data?.overdue.students ?? 0),
      }),
    },
  ] as const;

  // --- Collections trend ----------------------------------------------------------------------
  const bucketLabel = (start: string) =>
    formatDate(
      localDate(start),
      interval === "month"
        ? { month: "short", year: "numeric" }
        : { day: "numeric", month: "short" },
    );
  const byBucket = new Map((data?.trend ?? []).map((point) => [point.bucket_start, point]));
  // The chart draws on a 0-100 scale: the busiest bucket fills it.
  const busiest = Math.max(1, ...(data?.trend ?? []).map((point) => point.collected_minor));
  // The response's own range and interval: while a new filter loads, the previous data is shown.
  const trendColumns: ColumnDatum[] = (
    overview.data
      ? bucketStarts(overview.data.from_date, overview.data.to_date, overview.data.interval)
      : []
  ).map((start) => {
    const label = bucketLabel(start);
    const collected = byBucket.get(start)?.collected_minor ?? 0;
    return {
      key: start,
      label,
      description: collected
        ? t("finance.stats.trend.point", { date: label, amount: money(collected) })
        : t("finance.stats.trend.none", { date: label }),
      value: collected > 0 ? (collected / busiest) * 100 : null,
      tone: "success",
    };
  });
  const hasCollections = (data?.trend.length ?? 0) > 0;

  // --- Invoice status -------------------------------------------------------------------------
  const states = data?.invoice_states;
  const stateTotal = states ? states.paid + states.partly_paid + states.unpaid + states.overdue : 0;
  const stateSegments: SegmentDatum[] = (
    [
      ["paid", states?.paid ?? 0, "success"],
      ["partly_paid", states?.partly_paid ?? 0, "accent"],
      ["unpaid", states?.unpaid ?? 0, "warning"],
      ["overdue", states?.overdue ?? 0, "danger"],
    ] as const
  ).map(([key, value, tone]) => ({
    key,
    value,
    tone,
    label: t(`finance.stats.states.${key}`),
    display: t("schoolStats.breakdown.value", {
      records: formatNumber(value),
      percent: percent(stateTotal > 0 ? value / stateTotal : 0),
    }),
  }));

  // --- Payment methods ------------------------------------------------------------------------
  const methodBars: BarDatum[] = (data?.by_method ?? []).map((row) => {
    const key = (METHOD_KEYS as readonly string[]).includes(row.payment_mode ?? "")
      ? (row.payment_mode as string)
      : "other";
    return {
      key: row.payment_mode ?? "other",
      label: t(`finance.stats.methods.${key}`),
      value: row.amount_minor,
      display: money(row.amount_minor),
      tone: METHOD_TONES.get(key) ?? "neutral",
    };
  });

  // --- Aging ----------------------------------------------------------------------------------
  const aging = data?.aging;
  const agingTotal = aging
    ? aging.not_due + aging.days_1_30 + aging.days_31_60 + aging.days_61_90 + aging.days_90_plus
    : 0;
  const agingSegments: SegmentDatum[] = (
    [
      ["not_due", aging?.not_due ?? 0, "success"],
      // The later the debt, the stronger the colour: red is the oldest.
      ["days_1_30", aging?.days_1_30 ?? 0, "neutral"],
      ["days_31_60", aging?.days_31_60 ?? 0, "accent"],
      ["days_61_90", aging?.days_61_90 ?? 0, "warning"],
      ["days_90_plus", aging?.days_90_plus ?? 0, "danger"],
    ] as const
  ).map(([key, value, tone]) => ({
    key,
    value,
    tone,
    label: t(`finance.stats.aging.${key}`),
    display: t("finance.stats.aging.value", {
      amount: money(value),
      percent: percent(agingTotal > 0 ? value / agingTotal : 0),
    }),
  }));

  // --- By grade -------------------------------------------------------------------------------
  const gradeBars: BarDatum[] = (data?.by_grade ?? []).slice(0, GRADE_CHART_LIMIT).map((row) => ({
    key: row.id ?? "unplaced",
    label: gradeName(row),
    value: row.outstanding_minor,
    display: money(row.outstanding_minor),
    tone: row.overdue_minor > 0 ? "danger" : "warning",
    // School-wide, a grade's bar narrows the whole dashboard to it; within a grade (sections) or
    // for unplaced students there is nothing narrower to pick.
    ...(activeGradeId === undefined && row.id
      ? { onSelect: () => update({ gradeId: row.id }) }
      : {}),
  }));

  return (
    <section className="home-section school-stats" aria-labelledby="finance-stats-heading">
      <h2 id="finance-stats-heading" className="home-section-heading">
        {t("finance.stats.heading")}
      </h2>

      <div
        className="school-stats-filters"
        role="group"
        aria-label={t("schoolStats.filters.label")}
      >
        <Select
          label={t("schoolStats.filters.period")}
          options={periodOptions}
          value={period}
          onChange={(value) => update({ period: value })}
        />
        <Select
          label={t("finance.stats.filters.grade")}
          options={gradeOptions}
          value={activeGradeId ?? ALL_GRADES}
          disabled={!grades.data || grades.data.length === 0}
          onChange={(value) => update({ gradeId: value === ALL_GRADES ? null : value })}
        />
        <Select
          label={t("schoolStats.filters.interval")}
          options={intervalOptions}
          value={interval}
          onChange={(value) => update({ interval: value })}
        />
        {currencies.length > 1 && data ? (
          <Select
            label={t("finance.stats.filters.currency")}
            options={currencies.map((entry) => ({ value: entry.currency, label: entry.currency }))}
            value={data.currency}
            onChange={setCurrencyChoice}
          />
        ) : null}
        {filtered ? (
          <Button
            variant="secondary"
            onClick={() =>
              update({ period: DEFAULT_PERIOD, interval: DEFAULT_INTERVAL, gradeId: null })
            }
          >
            {t("schoolStats.filters.reset")}
          </Button>
        ) : null}
      </div>

      <ul className="school-stats-people" aria-label={t("finance.stats.cards.label")}>
        {cards.map((card) => (
          <li key={card.key} className="school-stats-people__card" data-accent={card.tone}>
            <div className="school-stats-people__cell">
              <span className="school-stats-people__label">
                {t(`finance.stats.cards.${card.key}`)}
              </span>
              <span
                className="school-stats-people__value"
                data-muted={status === "ready" ? undefined : true}
              >
                {status === "ready" && data ? money(card.value) : "—"}
              </span>
              <span
                className="school-stats-people__hint"
                data-error={status === "error" || undefined}
              >
                {status === "error"
                  ? t("finance.stats.error")
                  : status === "pending"
                    ? t("site.common.loading")
                    : data
                      ? card.hint
                      : t("finance.stats.noActivity")}
              </span>
            </div>
          </li>
        ))}
      </ul>

      <div className="school-stats-grid">
        <div className="school-stats-grid__span-2">
          <DashboardTile
            title={t("finance.stats.trend.title", { scope: scopeLabel })}
            status={status}
            errorMessage={t("finance.stats.error")}
          >
            {hasCollections && data ? (
              <p className="school-stats-headline">
                <span className="school-stats-headline__value">
                  {money(data.collected.amount_minor)}
                </span>
                <span className="school-stats-headline__caption">
                  {t("finance.stats.cards.collectedHint", {
                    count: data.collected.count,
                    payments: formatNumber(data.collected.count),
                  })}
                </span>
              </p>
            ) : null}
            {hasCollections ? (
              <ColumnChart data={trendColumns} label={t("finance.stats.trend.chartLabel")} />
            ) : (
              <div className="school-stats-empty">
                <ColumnChart data={trendColumns} label={t("finance.stats.trend.chartLabel")} />
                <div className="school-stats-empty__overlay">
                  <p>{t("finance.stats.trend.empty")}</p>
                  {period !== LONGEST_PERIOD ? (
                    <Button variant="secondary" onClick={() => update({ period: LONGEST_PERIOD })}>
                      {t("schoolStats.trend.showLongest")}
                    </Button>
                  ) : null}
                </div>
              </div>
            )}
          </DashboardTile>
        </div>

        <DashboardTile
          title={t("finance.stats.states.title")}
          status={status}
          errorMessage={t("finance.stats.error")}
        >
          <DonutChart
            data={stateSegments}
            label={t("finance.stats.states.title")}
            centerValue={formatNumber(stateTotal)}
            centerLabel={t("finance.stats.states.total", { count: stateTotal })}
          />
        </DashboardTile>

        <DashboardTile
          title={t("finance.stats.aging.title")}
          status={status}
          errorMessage={t("finance.stats.error")}
        >
          {agingTotal === 0 ? (
            <p className="dashboard-tile__caption">{t("finance.stats.aging.empty")}</p>
          ) : (
            <StackedBar data={agingSegments} label={t("finance.stats.aging.title")} />
          )}
        </DashboardTile>

        <DashboardTile
          title={t("finance.stats.byGrade.title", { scope: scopeLabel })}
          status={status}
          errorMessage={t("finance.stats.error")}
        >
          {gradeBars.length === 0 ? (
            <p className="dashboard-tile__caption">{t("finance.stats.byGrade.empty")}</p>
          ) : (
            <>
              <BarList
                data={gradeBars}
                label={t("finance.stats.byGrade.title", { scope: scopeLabel })}
              />
              {activeGradeId === undefined ? (
                <p className="dashboard-tile__caption">{t("finance.stats.byGrade.hint")}</p>
              ) : null}
              {/* The chart shows the grades owing most; the reports centre's "Outstanding by
                  class" lists every one. */}
              {(data?.by_grade.length ?? 0) > GRADE_CHART_LIMIT ? (
                <TileFooterLink to="/portal/finance/reports" more>
                  {t("finance.stats.byGrade.viewAll")}
                </TileFooterLink>
              ) : null}
            </>
          )}
        </DashboardTile>

        <DashboardTile
          title={t("finance.stats.methods.title")}
          status={status}
          errorMessage={t("finance.stats.error")}
        >
          {methodBars.length === 0 ? (
            <p className="dashboard-tile__caption">{t("finance.stats.methods.empty")}</p>
          ) : (
            <BarList data={methodBars} label={t("finance.stats.methods.title")} />
          )}
        </DashboardTile>
      </div>
    </section>
  );
}
