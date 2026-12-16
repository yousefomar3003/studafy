import { ApiError } from "@studafy/api-client";
import { Button, Card, Select } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { useLocale, useTranslation } from "../../../lib/i18n";
import { ExportExcelButton } from "../shared";

import { PeriodFilter } from "./PeriodFilter";
import {
  fetchStatement,
  formatMinor,
  nestedGroupIds,
  statementExcelRows,
  visibleRows,
} from "./statements";

import type { PeriodValue } from "./PeriodFilter";
import type { Periodicity, Statement, StatementKind, StatementRow } from "./statements";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

import "./statements.css";

const PERIODICITIES: readonly Periodicity[] = ["monthly", "quarterly", "half_yearly", "yearly"];

/** Excel file names, not translated. */
const FILE_NAMES: Record<StatementKind, string> = {
  trial_balance: "trial-balance",
  income_statement: "income-statement",
  balance_sheet: "balance-sheet",
  cash_flow: "cash-flow",
};

/** Which check items a statement's tie-out line names, in order. */
function TieOut({ statement }: { statement: Statement }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const money = (minor: number) =>
    `${formatMinor(minor, statement.currency_minor_unit, locale)} ${statement.currency}`;
  const { checks } = statement;
  return (
    <div
      className="fin-statement__tieout"
      data-tone={checks.balanced ? "success" : "danger"}
      role={checks.balanced ? "status" : "alert"}
    >
      <strong>
        {checks.balanced
          ? t(`financeReports.statements.tieOut.balanced.${statement.statement}`)
          : t("financeReports.statements.tieOut.unbalanced", {
              difference: money(checks.difference_minor),
            })}
      </strong>
      <dl>
        {checks.items.map((item) => (
          <div key={item.key}>
            <dt>{t(`financeReports.statements.tieOut.items.${item.key}`)}</dt>
            <dd>{money(item.amount_minor)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function StatementTable({
  statement,
  caption,
  collapsed,
  onToggle,
}: {
  statement: Statement;
  caption: string;
  collapsed: ReadonlySet<string>;
  onToggle: (row: StatementRow) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const rows = visibleRows(statement.rows, collapsed);
  return (
    <div className="fin-statement__scroll">
      <table className="fin-statement__table">
        <caption className="sf-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t("financeReports.statements.account")}</th>
            {statement.columns.map((column) => (
              <th key={column.key} scope="col" className="fin-statement__amount">
                {/* A yearly column is named by its fiscal year ("2026-2027"): kept in order in Arabic. */}
                <bdi>{column.label}</bdi>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={statement.columns.length + 1}>{t("financeReports.statements.empty")}</td>
            </tr>
          ) : null}
          {rows.map((row) => {
            const expanded = !collapsed.has(row.id);
            return (
              <tr key={row.id} data-kind={row.kind} data-group={row.is_group || undefined}>
                <th
                  scope="row"
                  className="fin-statement__label"
                  style={{
                    paddingInlineStart: `calc(${row.indent} * var(--space-20) + var(--space-8))`,
                  }}
                >
                  {row.is_group ? (
                    <button
                      type="button"
                      className="fin-statement__toggle"
                      aria-expanded={expanded}
                      onClick={() => onToggle(row)}
                    >
                      <span aria-hidden="true" className="fin-statement__chevron">
                        {expanded ? "▾" : "▸"}
                      </span>
                      {row.label}
                    </button>
                  ) : (
                    <span title={row.account ?? undefined}>{row.label}</span>
                  )}
                </th>
                {statement.columns.map((column) => {
                  const value = row.values[column.key];
                  return (
                    <td
                      key={column.key}
                      className="fin-statement__amount"
                      data-negative={value !== undefined && value < 0 ? "" : undefined}
                    >
                      {value === undefined
                        ? ""
                        : formatMinor(value, statement.currency_minor_unit, locale)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export interface FinancialStatementPanelProps {
  kind: StatementKind;
}

/**
 * One financial statement in the report center: ERPNext's own Trial Balance, Profit and Loss
 * Statement, Balance Sheet or Cash Flow (`GET /api/finance/reports/statements/{statement}`), shown
 * as a tree of ERPNext's accounts that folds and unfolds, with the API's tie-out (debits equal
 * credits; assets equal liabilities plus equity plus the unclosed profit) above it. Exports to
 * Excel from what was run, and prints on its own under a school letterhead (`statements.css`).
 */
export default function FinancialStatementPanel({ kind }: FinancialStatementPanelProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const title = t(`financeReports.statements.titles.${kind}`);
  const [period, setPeriod] = useState<PeriodValue>({ preset: "", fromDate: "", toDate: "" });
  const [periodicity, setPeriodicity] = useState<Periodicity>("yearly");
  const [run, setRun] = useState<{
    fromDate: string;
    toDate: string;
    periodicity: Periodicity;
  } | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const query = useQuery({
    queryKey: ["finance", "reports", "statement", kind, run],
    queryFn: () => fetchStatement(kind, run!),
    enabled: run !== null,
    retry: false,
  });

  const canRun = period.fromDate !== "" && period.toDate !== "" && period.fromDate <= period.toDate;
  const statement = query.data;

  const onPeriod = useCallback((value: PeriodValue) => setPeriod(value), []);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canRun) return;
    setCollapsed(new Set());
    setRun({ fromDate: period.fromDate, toDate: period.toDate, periodicity });
  }

  function toggle(row: StatementRow) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  const periodLabel = statement
    ? t("financeReports.statements.periodLine", {
        from: statement.from_date,
        to: statement.to_date,
        currency: statement.currency,
      })
    : "";

  const periodicityOptions: SelectOption<Periodicity>[] = PERIODICITIES.map((value) => ({
    value,
    label: t(`financeReports.statements.periodicity.${value}`),
  }));

  const groupIds = useMemo(() => (statement ? nestedGroupIds(statement.rows) : []), [statement]);

  return (
    <Card as="section" aria-label={title}>
      <Card.Body>
        <p className="fin-statement__no-print">
          {t(`financeReports.statements.descriptions.${kind}`)}
        </p>

        <form className="reports-panel__filters fin-statement__no-print" onSubmit={handleSubmit}>
          <PeriodFilter idPrefix={`statement-${kind}`} value={period} onChange={onPeriod} />
          {kind === "trial_balance" ? null : (
            <Select
              label={t("financeReports.statements.periodicity.label")}
              options={periodicityOptions}
              value={periodicity}
              onChange={setPeriodicity}
            />
          )}
          <Button type="submit" loading={query.isFetching} disabled={!canRun}>
            {t("financeReports.reports.filters.runReport")}
          </Button>
        </form>

        {run === null ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.statements.idle")}
          </p>
        ) : query.isFetching ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.reports.table.running")}
          </p>
        ) : query.isError || !statement ? (
          <p role="alert" className="reports-panel__error">
            {query.error instanceof ApiError && query.error.detail
              ? query.error.detail
              : t("financeReports.reports.table.error")}
          </p>
        ) : (
          <div className="fin-statement" dir={locale === "ar" ? "rtl" : "ltr"}>
            <header className="fin-statement__letterhead">
              <p className="fin-statement__school">{statement.school_name}</p>
              <h2 className="fin-statement__title">{title}</h2>
              <p className="fin-statement__period">{periodLabel}</p>
            </header>

            <TieOut statement={statement} />
            {statement.messages.map((message) => (
              <p key={message} className="fin-statement__message" role="note">
                {message}
              </p>
            ))}

            <div className="fin-statement__toolbar fin-statement__no-print">
              <Button
                type="button"
                variant="tertiary"
                onClick={() => setCollapsed(new Set())}
                disabled={collapsed.size === 0}
              >
                {t("financeReports.statements.expandAll")}
              </Button>
              <Button
                type="button"
                variant="tertiary"
                onClick={() => setCollapsed(new Set(groupIds))}
                disabled={groupIds.length === 0}
              >
                {t("financeReports.statements.collapseAll")}
              </Button>
              <Button type="button" variant="secondary" onClick={() => window.print()}>
                {t("financeReports.statements.print")}
              </Button>
              <ExportExcelButton
                filenameBase={`${FILE_NAMES[kind]}-${statement.from_date}-${statement.to_date}`}
                undated
                sheetName={title.slice(0, 31)}
                build={() => ({
                  rows: statementExcelRows(statement, title, {
                    account: t("financeReports.statements.account"),
                    period: periodLabel,
                  }),
                  truncated: false,
                })}
              />
            </div>

            <StatementTable
              statement={statement}
              caption={`${title} — ${periodLabel}`}
              collapsed={collapsed}
              onToggle={toggle}
            />
          </div>
        )}
      </Card.Body>
    </Card>
  );
}
