import { Button, Card, Radio, RadioGroup, Select } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useLocale, useTranslation } from "../../../lib/i18n";
import { formatDate } from "../../../lib/i18n/format";
import { fetchVariance, varianceQueryKey } from "../budgets/queries";
import { excelRows, majorAmount } from "../export/excel";
import { ExportExcelButton, isolateText } from "../shared";

import { FISCAL_YEARS_QUERY_KEY, fetchFiscalYears, formatMinor } from "./statements";

import type { VarianceFigures, VarianceReport, VarianceRow } from "../budgets/queries";
import type { ExcelColumn } from "../export/excel";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

import "./statements.css";

type View = "month" | "year_to_date";

interface Line {
  key: string;
  label: string;
  account: string | null;
  rootType: "Expense" | "Income";
  figures: VarianceFigures;
  isTotal: boolean;
}

/** Each budgeted account, expenses first, each group followed by its total. */
export function varianceLines(
  report: VarianceReport,
  view: View,
  totalLabel: (rootType: "Expense" | "Income") => string,
): Line[] {
  const lines: Line[] = [];
  for (const rootType of ["Expense", "Income"] as const) {
    const rows = report.rows.filter((row: VarianceRow) => row.root_type === rootType);
    if (rows.length === 0) continue;
    lines.push(
      ...rows.map((row) => ({
        key: row.budget_id,
        label: row.account_name,
        account: row.account,
        rootType,
        figures: row[view],
        isTotal: false,
      })),
    );
    const total = report.totals.find((candidate) => candidate.root_type === rootType);
    if (total) {
      lines.push({
        key: `total-${rootType}`,
        label: totalLabel(rootType),
        account: null,
        rootType,
        figures: total[view],
        isTotal: true,
      });
    }
  }
  return lines;
}

/**
 * Budget vs actual (`GET /api/finance/budgets/variance`): per budgeted account, the budget, what
 * ERPNext's ledger shows was actually posted, the variance and the share used, for one month or the
 * year to that month. An expense over its budget is red. Budgets are set on the budgets page.
 */
export default function BudgetVsActualReportPanel() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const title = t("financeReports.budgets.report.title");
  const [fiscalYear, setFiscalYear] = useState("");
  const [month, setMonth] = useState<string>("");
  const [view, setView] = useState<View>("year_to_date");
  const [run, setRun] = useState<{ fiscalYear: string; month: number | undefined } | null>(null);

  const years = useQuery({
    queryKey: FISCAL_YEARS_QUERY_KEY,
    queryFn: fetchFiscalYears,
    staleTime: 10 * 60_000,
  });
  const chosenYear = fiscalYear || years.data?.current || years.data?.fiscal_years[0]?.name || "";
  const year = years.data?.fiscal_years.find((candidate) => candidate.name === chosenYear);

  const query = useQuery({
    queryKey: varianceQueryKey(run?.fiscalYear ?? "", run?.month),
    queryFn: () => fetchVariance(run!.fiscalYear, run!.month),
    enabled: run !== null,
  });
  const report = query.data;

  const monthLabel = (start: string) =>
    formatDate(new Date(`${start}T00:00:00`), locale, { month: "long", year: "numeric" });
  const months = year ? fiscalMonthStarts(year.year_start_date) : [];
  const monthOptions: SelectOption<string>[] = [
    { value: "", label: t("financeReports.budgets.report.currentMonth") },
    ...months.map((start, index) => ({ value: String(index), label: monthLabel(start) })),
  ];
  const yearOptions: SelectOption<string>[] = (years.data?.fiscal_years ?? []).map((candidate) => ({
    value: candidate.name,
    label: t("financeReports.statements.period.fiscalYear", {
      name: isolateText(candidate.name, locale),
    }),
  }));

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!chosenYear) return;
    setRun({ fiscalYear: chosenYear, month: month === "" ? undefined : Number(month) });
  }

  const lines = report
    ? varianceLines(report, view, (rootType) =>
        t(`financeReports.budgets.report.total.${rootType}`),
      )
    : [];
  const money = (minor: number) =>
    report ? formatMinor(minor, report.currency_minor_unit, locale) : "";
  const percent = (value: number | null) =>
    value === null ? "—" : `${value.toLocaleString(locale, { numberingSystem: "latn" })}%`;
  const throughLabel = report ? monthLabel(report.months[report.through_month]!) : "";
  const periodLine = report
    ? t(
        view === "month"
          ? "financeReports.budgets.report.periodMonth"
          : "financeReports.budgets.report.periodYearToDate",
        {
          month: throughLabel,
          year: isolateText(report.fiscal_year, locale),
          currency: report.currency,
        },
      )
    : "";

  const excelColumns: ExcelColumn<Line>[] = [
    { header: t("financeReports.statements.account"), cell: (line) => line.label },
    {
      header: t("financeReports.budgets.report.budget"),
      cell: (line) => amount(line.figures.budget_minor),
    },
    {
      header: t("financeReports.budgets.report.actual"),
      cell: (line) => amount(line.figures.actual_minor),
    },
    {
      header: t("financeReports.budgets.report.variance"),
      cell: (line) => amount(line.figures.variance_minor),
    },
    {
      header: t("financeReports.budgets.report.percentUsed"),
      cell: (line) => line.figures.percent_used,
    },
    {
      header: t("financeReports.budgets.report.status"),
      cell: (line) => (line.figures.over_budget ? t("financeReports.budgets.report.over") : ""),
    },
  ];
  function amount(minor: number) {
    return report ? majorAmount(minor, report.currency_minor_unit) : 0;
  }

  return (
    <Card as="section" aria-label={title}>
      <Card.Body>
        <p className="fin-statement__no-print">
          {t("financeReports.budgets.report.description")}{" "}
          <Link to="/portal/finance/budgets">{t("financeReports.budgets.report.manage")}</Link>
        </p>

        <form className="reports-panel__filters fin-statement__no-print" onSubmit={handleSubmit}>
          <Select
            label={t("financeReports.budgets.fiscalYear")}
            options={yearOptions}
            value={chosenYear || undefined}
            onChange={(value) => {
              setFiscalYear(value);
              setMonth("");
            }}
            disabled={years.isPending}
          />
          <Select
            label={t("financeReports.budgets.report.month")}
            options={monthOptions}
            value={month}
            onChange={setMonth}
            disabled={!year}
          />
          <Button type="submit" loading={query.isFetching} disabled={!chosenYear}>
            {t("financeReports.reports.filters.runReport")}
          </Button>
        </form>

        {run === null ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.budgets.report.idle")}
          </p>
        ) : query.isFetching ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.reports.table.running")}
          </p>
        ) : query.isError || !report ? (
          <p role="alert" className="reports-panel__error">
            {t("financeReports.reports.table.error")}
          </p>
        ) : (
          <div className="fin-statement">
            <header className="fin-statement__letterhead">
              <h2 className="fin-statement__title">{title}</h2>
              <p className="fin-statement__period">{periodLine}</p>
            </header>

            <div className="fin-statement__toolbar fin-statement__no-print">
              <RadioGroup
                label={t("financeReports.budgets.report.view")}
                name="budget-view"
                value={view}
                onChange={(value) => setView(value as View)}
              >
                <Radio value="month" label={t("financeReports.budgets.report.viewMonth")} />
                <Radio
                  value="year_to_date"
                  label={t("financeReports.budgets.report.viewYearToDate")}
                />
              </RadioGroup>
              <Button type="button" variant="secondary" onClick={() => window.print()}>
                {t("financeReports.statements.print")}
              </Button>
              <ExportExcelButton
                filenameBase={`budget-vs-actual-${report.fiscal_year}-${view}`}
                sheetName={title.slice(0, 31)}
                build={() => ({
                  rows: [[title], [periodLine], [], ...excelRows(excelColumns, lines)],
                  truncated: false,
                })}
              />
            </div>

            {lines.length === 0 ? (
              <p role="status">
                {t("financeReports.budgets.report.empty")}{" "}
                <Link to="/portal/finance/budgets">
                  {t("financeReports.budgets.report.manage")}
                </Link>
              </p>
            ) : (
              <div className="fin-statement__scroll">
                <table className="fin-statement__table">
                  <caption className="sf-visually-hidden">{`${title} — ${periodLine}`}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("financeReports.statements.account")}</th>
                      <th scope="col" className="fin-statement__amount">
                        {t("financeReports.budgets.report.budget")}
                      </th>
                      <th scope="col" className="fin-statement__amount">
                        {t("financeReports.budgets.report.actual")}
                      </th>
                      <th scope="col" className="fin-statement__amount">
                        {t("financeReports.budgets.report.variance")}
                      </th>
                      <th scope="col" className="fin-statement__amount">
                        {t("financeReports.budgets.report.percentUsed")}
                      </th>
                      <th scope="col">{t("financeReports.budgets.report.status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr
                        key={line.key}
                        data-kind={line.isTotal ? "total" : "account"}
                        className={line.figures.over_budget ? "fin-budget__over-row" : undefined}
                      >
                        <th scope="row" className="fin-statement__label">
                          <span title={line.account ?? undefined}>{line.label}</span>
                        </th>
                        <td className="fin-statement__amount">
                          {money(line.figures.budget_minor)}
                        </td>
                        <td className="fin-statement__amount">
                          {money(line.figures.actual_minor)}
                        </td>
                        <td
                          className="fin-statement__amount"
                          data-negative={line.figures.variance_minor < 0 ? "" : undefined}
                        >
                          {money(line.figures.variance_minor)}
                        </td>
                        <td
                          className={`fin-statement__amount${line.figures.over_budget ? " fin-budget__over" : ""}`}
                        >
                          {percent(line.figures.percent_used)}
                        </td>
                        <td className={line.figures.over_budget ? "fin-budget__over" : undefined}>
                          {line.figures.over_budget
                            ? t("financeReports.budgets.report.over")
                            : line.rootType === "Expense"
                              ? t("financeReports.budgets.report.within")
                              : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card.Body>
    </Card>
  );
}

/** The first day of each of a fiscal year's twelve months. */
function fiscalMonthStarts(yearStart: string): string[] {
  const [y, m] = yearStart.split("-").map(Number) as [number, number];
  return Array.from({ length: 12 }, (_, index) => {
    const month = m - 1 + index;
    return `${y + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}-01`;
  });
}
