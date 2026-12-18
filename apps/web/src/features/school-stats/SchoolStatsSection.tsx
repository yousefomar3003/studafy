import { Button, Select } from "@studafy/ui";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { DashboardTile } from "../../components/DashboardTile";
import { useFormatters, useTranslation } from "../../lib/i18n";

import { BarList, ColumnChart, DonutChart, StackedBar } from "./charts";
import {
  STATS_INTERVALS,
  STATS_PERIODS,
  attendanceRate,
  bucketStarts,
  localDate,
  useAttendanceByClassQuery,
  useActiveClassesQuery,
  useAttendanceTrendQuery,
  usePeopleStatsQuery,
} from "./queries";

import type { BarDatum, ChartTone, ColumnDatum, SegmentDatum } from "./charts";
import type { AttendanceMetrics, StatsInterval, StatsPeriod } from "./queries";
import type { DashboardTileStatus } from "../../components/DashboardTile";
import type { SelectOption } from "@studafy/ui";
import type { UseQueryResult } from "@tanstack/react-query";

import "../../components/dashboard-tile.css";
import "./school-stats.css";

/** Where each people card drills into; a card with no link is shown without one. */
export interface SchoolStatsLinks {
  users?: string;
  students?: string;
  teachers?: string;
  parents?: string;
}

const DEFAULT_PERIOD: StatsPeriod = "30";
const DEFAULT_INTERVAL: StatsInterval = "day";
const ALL_CLASSES = "all";
const LONGEST_PERIOD: StatsPeriod = "365";
/** The by-class chart shows the classes that most need attention, lowest rate first. */
const CLASS_CHART_LIMIT = 8;

// Search-param names, prefixed so they never collide with anything else on a home page.
const PARAM = { period: "stats_period", interval: "stats_interval", classId: "stats_class" };

const statusOf = (query: UseQueryResult): DashboardTileStatus =>
  query.isPending ? "pending" : query.isError ? "error" : "ready";

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** The filters live in the URL, so a refresh or a shared link keeps the same view. */
function useStatsFilters() {
  const [params, setParams] = useSearchParams();
  const period = oneOf(STATS_PERIODS, params.get(PARAM.period), DEFAULT_PERIOD);
  const interval = oneOf(STATS_INTERVALS, params.get(PARAM.interval), DEFAULT_INTERVAL);
  const classId = params.get(PARAM.classId) ?? undefined;

  const update = useCallback(
    (patch: { period?: StatsPeriod; interval?: StatsInterval; classId?: string | null }) => {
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
          set(PARAM.classId, patch.classId);
          return next;
        },
        { replace: true, preventScrollReset: true },
      );
    },
    [setParams],
  );

  return { period, interval, classId, update };
}

/**
 * The statistics block on the admin and principal home pages. One period / class / interval filter
 * sits on top and scopes everything under it: the people cards (headcount, plus how many joined in
 * the period), the attendance charts and the people and account charts. Each card and chart loads
 * on its own, so one failing endpoint leaves the rest in place.
 */
export function SchoolStatsSection({ links = {} }: { links?: SchoolStatsLinks }) {
  const { t } = useTranslation();
  const { formatNumber, formatDate } = useFormatters();
  const { period, interval, classId, update } = useStatsFilters();

  const classes = useActiveClassesQuery();
  const byClass = useAttendanceByClassQuery(period);

  // A class from a stale link that is no longer active is dropped rather than left filtering
  // everything to nothing.
  const activeClassId = classes.isSuccess
    ? classes.data.find((klass) => klass.id === classId)?.id
    : classId;
  const activeClass = classes.data?.find((klass) => klass.id === activeClassId);
  const people = usePeopleStatsQuery(period, activeClassId);
  const trend = useAttendanceTrendQuery(period, interval, activeClassId);

  const classItems = (byClass.data?.items ?? []).flatMap((item) =>
    item.group_by === "class" ? [item] : [],
  );
  const selectedClass = classItems.find((item) => item.class_id === activeClassId);

  const threshold = byClass.data?.attendance_alert_threshold ?? null;
  const percent = (value: number) => formatNumber(value / 100, { style: "percent" });
  // With no alert threshold there is no "good" or "bad" to show, so rates stay neutral.
  const rateTone = (rate: number): ChartTone =>
    threshold === null ? "accent" : rate < threshold ? "danger" : "success";

  // --- People cards ---------------------------------------------------------------------------
  const stats = people.data;
  const cards = (
    [
      ["users", stats?.users],
      ["students", stats?.students],
      ["parents", stats?.parents],
      ["teachers", stats?.teachers],
    ] as const
  ).map(([key, count]) => ({
    key,
    value: count?.total ?? 0,
    hint:
      count && count.joined > 0
        ? t("schoolStats.people.joined", {
            count: count.joined,
            joined: formatNumber(count.joined),
          })
        : t("schoolStats.people.noneJoined"),
  }));
  const peopleStatus = statusOf(people);

  // --- Filters --------------------------------------------------------------------------------
  const periodOptions: SelectOption<StatsPeriod>[] = STATS_PERIODS.map((value) => ({
    value,
    label: t(`schoolStats.filters.periods.${value}`),
  }));
  const intervalOptions: SelectOption<StatsInterval>[] = STATS_INTERVALS.map((value) => ({
    value,
    label: t(`schoolStats.filters.intervals.${value}`),
  }));
  const classOptions: SelectOption[] = [
    { value: ALL_CLASSES, label: t("schoolStats.filters.allClasses") },
    ...[...(classes.data ?? [])]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((klass) => ({ value: klass.id, label: klass.code })),
  ];
  const filtered =
    period !== DEFAULT_PERIOD || interval !== DEFAULT_INTERVAL || activeClassId !== undefined;

  // --- Attendance trend -----------------------------------------------------------------------
  const bucketLabel = (start: string) =>
    formatDate(
      localDate(start),
      interval === "month"
        ? { month: "short", year: "numeric" }
        : { day: "numeric", month: "short" },
    );
  const pointsByStart = new Map(
    (trend.data?.points ?? []).map((point) => [point.bucket_start, point]),
  );
  const trendColumns: ColumnDatum[] =
    // The response's own range and interval: while a new filter loads, the previous data is shown.
    (
      trend.data
        ? bucketStarts(
            trend.data.period.start_date,
            trend.data.period.end_date,
            trend.data.interval,
          )
        : []
    ).map((start) => {
      const label = bucketLabel(start);
      const point = pointsByStart.get(start);
      if (!point || point.total_records === 0) {
        return {
          key: start,
          label,
          description: t("schoolStats.trend.noRecords", { date: label }),
          value: null,
        };
      }
      const rate = attendanceRate(point);
      return {
        key: start,
        label,
        description: t("schoolStats.trend.point", { date: label, rate: percent(rate) }),
        value: rate,
        tone: rateTone(rate) === "danger" ? "danger" : "accent",
      };
    });
  const recorded = (trend.data?.points ?? []).filter((point) => point.total_records > 0);
  const trendTotals = recorded.reduce(
    (sum, point) => ({
      records: sum.records + point.total_records,
      attended: sum.attended + point.present_count + point.late_count,
    }),
    { records: 0, attended: 0 },
  );

  // --- Attendance by class --------------------------------------------------------------------
  const classBars: BarDatum[] = classItems
    .filter((item) => item.total_records > 0)
    .map((item) => ({ item, rate: attendanceRate(item) }))
    .sort((a, b) => a.rate - b.rate)
    .slice(0, CLASS_CHART_LIMIT)
    .map(({ item, rate }) => ({
      key: item.class_id,
      label: item.class_code,
      value: rate,
      display: percent(rate),
      tone: rateTone(rate),
      selected: item.class_id === activeClassId,
      onSelect: () => update({ classId: item.class_id === activeClassId ? null : item.class_id }),
    }));

  // --- Attendance breakdown -------------------------------------------------------------------
  // A selected class with no attendance in the period reads as zeros, not as the whole school's.
  const breakdownSource: AttendanceMetrics | undefined = activeClassId
    ? selectedClass
    : byClass.data?.totals;
  const breakdown: SegmentDatum[] = (
    [
      ["present", breakdownSource?.present_count, breakdownSource?.present_percent, "success"],
      ["late", breakdownSource?.late_count, breakdownSource?.late_percent, "warning"],
      ["excused", breakdownSource?.excused_count, breakdownSource?.excused_percent, "neutral"],
      ["absent", breakdownSource?.absent_count, breakdownSource?.absent_percent, "danger"],
    ] as const
  ).map(([key, count = 0, share = 0, tone]) => ({
    key,
    label: t(`schoolStats.breakdown.${key}`),
    value: count,
    display: t("schoolStats.breakdown.value", {
      records: formatNumber(count),
      percent: percent(share),
    }),
    tone,
  }));

  // --- People by role -------------------------------------------------------------------------
  const roles = [
    ["students", stats?.students.total ?? 0, "success"],
    ["parents", stats?.parents.total ?? 0, "warning"],
    ["teachers", stats?.teachers.total ?? 0, "accent"],
    // Attendance officers serve the whole school, not one class.
    ...(activeClassId
      ? []
      : [["officers", stats?.attendance_officers.total ?? 0, "neutral"] as const]),
  ] as const;
  const roleTotal = roles.reduce((sum, [, value]) => sum + value, 0);
  const roleSegments: SegmentDatum[] = roles.map(([key, value, tone]) => ({
    key,
    value,
    tone,
    label: t(`schoolStats.roles.${key}`),
    display: t("schoolStats.breakdown.value", {
      records: formatNumber(value),
      percent: percent(roleTotal > 0 ? (value / roleTotal) * 100 : 0),
    }),
  }));

  // --- Accounts by status ---------------------------------------------------------------------
  const counts = stats?.users.by_status;
  const accountBars: BarDatum[] = counts
    ? (
        [
          ["active", counts.active, "success"],
          ["invited", counts.invited, "accent"],
          ["suspended", counts.suspended, "warning"],
          ["archived", counts.archived, "neutral"],
        ] as const
      ).map(([key, value, tone]) => ({
        key,
        label: t(`schoolStats.accounts.${key}`),
        value,
        display: formatNumber(value),
        tone,
      }))
    : [];

  const scopeLabel = activeClass ? activeClass.code : t("schoolStats.filters.wholeSchool");

  return (
    <section className="home-section school-stats" aria-labelledby="school-stats-heading">
      <h2 id="school-stats-heading" className="home-section-heading">
        {t("schoolStats.heading")}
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
          label={t("schoolStats.filters.class")}
          options={classOptions}
          value={activeClassId ?? ALL_CLASSES}
          disabled={!classes.data || classes.data.length === 0}
          onChange={(value) => update({ classId: value === ALL_CLASSES ? null : value })}
        />
        <Select
          label={t("schoolStats.filters.interval")}
          options={intervalOptions}
          value={interval}
          onChange={(value) => update({ interval: value })}
        />
        {filtered ? (
          <Button
            variant="secondary"
            onClick={() =>
              update({ period: DEFAULT_PERIOD, interval: DEFAULT_INTERVAL, classId: null })
            }
          >
            {t("schoolStats.filters.reset")}
          </Button>
        ) : null}
      </div>

      <ul className="school-stats-people" aria-label={t("schoolStats.people.label")}>
        {cards.map((card) => {
          const status = peopleStatus;
          const to = links[card.key];
          const body = (
            <>
              <span className="school-stats-people__label">
                {t(`schoolStats.people.${card.key}`)}
              </span>
              <span
                className="school-stats-people__value"
                data-muted={status === "ready" ? undefined : true}
              >
                {status === "ready" ? formatNumber(card.value) : "—"}
              </span>
              <span
                className="school-stats-people__hint"
                data-error={status === "error" || undefined}
              >
                {status === "error"
                  ? t("schoolStats.people.error")
                  : status === "pending"
                    ? t("site.common.loading")
                    : card.hint}
              </span>
            </>
          );
          return (
            <li key={card.key} className="school-stats-people__card" data-kind={card.key}>
              {to ? (
                <Link to={to} className="school-stats-people__cell school-stats-people__cell--link">
                  {body}
                </Link>
              ) : (
                <div className="school-stats-people__cell">{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="school-stats-grid">
        <div className="school-stats-grid__span-2">
          <DashboardTile
            title={t("schoolStats.trend.title", { scope: scopeLabel })}
            status={statusOf(trend)}
            errorMessage={t("schoolStats.trend.error")}
          >
            {recorded.length > 0 ? (
              <p className="school-stats-headline">
                <span className="school-stats-headline__value">
                  {percent((trendTotals.attended / trendTotals.records) * 100)}
                </span>
                <span className="school-stats-headline__caption">
                  {t("schoolStats.trend.caption", {
                    count: trendTotals.records,
                    records: formatNumber(trendTotals.records),
                  })}
                </span>
              </p>
            ) : null}
            {recorded.length > 0 ? (
              <ColumnChart data={trendColumns} label={t("schoolStats.trend.chartLabel")} />
            ) : (
              // The empty axis still shows the period; the reason sits on top of it.
              <div className="school-stats-empty">
                <ColumnChart data={trendColumns} label={t("schoolStats.trend.chartLabel")} />
                <div className="school-stats-empty__overlay">
                  <p>{t("schoolStats.trend.empty")}</p>
                  {period !== LONGEST_PERIOD ? (
                    <Button variant="secondary" onClick={() => update({ period: LONGEST_PERIOD })}>
                      {t("schoolStats.trend.showLongest")}
                    </Button>
                  ) : null}
                </div>
              </div>
            )}
            {threshold !== null && recorded.length > 0 ? (
              <p className="dashboard-tile__caption">
                {t("schoolStats.trend.threshold", { threshold: percent(threshold) })}
              </p>
            ) : null}
          </DashboardTile>
        </div>

        <DashboardTile
          title={t("schoolStats.roles.title")}
          status={peopleStatus}
          errorMessage={t("schoolStats.people.error")}
        >
          <DonutChart
            data={roleSegments}
            label={t("schoolStats.roles.title")}
            centerValue={formatNumber(roleTotal)}
            centerLabel={t("schoolStats.roles.total")}
          />
        </DashboardTile>

        <DashboardTile
          title={t("schoolStats.byClass.title")}
          status={statusOf(byClass)}
          errorMessage={t("schoolStats.byClass.error")}
        >
          {classBars.length === 0 ? (
            <p className="dashboard-tile__caption">{t("schoolStats.byClass.empty")}</p>
          ) : (
            <>
              <BarList data={classBars} max={100} label={t("schoolStats.byClass.title")} />
              <p className="dashboard-tile__caption">{t("schoolStats.byClass.hint")}</p>
            </>
          )}
        </DashboardTile>

        <DashboardTile
          title={t("schoolStats.breakdown.title", { scope: scopeLabel })}
          status={statusOf(byClass)}
          errorMessage={t("schoolStats.byClass.error")}
        >
          <StackedBar data={breakdown} label={t("schoolStats.breakdown.label")} />
        </DashboardTile>

        <DashboardTile
          title={t("schoolStats.accounts.title")}
          status={peopleStatus}
          errorMessage={t("schoolStats.people.error")}
        >
          <BarList data={accountBars} label={t("schoolStats.accounts.title")} />
        </DashboardTile>
      </div>
    </section>
  );
}
