import { ApiError } from "@studafy/api-client";
import { Button, Card, Table, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader } from "../shared";

import { RUN_STATUS_TONE, useMoney, useMonthLabel } from "./labels";
import { useCreatePayrollRun } from "./mutations";
import { NextStep } from "./NextStep";
import {
  defaultPayrollPeriod,
  fetchPayrollRuns,
  fetchPayrollSettings,
  fetchStaffProfiles,
  payrollKeys,
} from "./queries";

import "./payroll.css";

import type { FormEvent } from "react";

/**
 * Payroll (`/portal/finance/payroll`), gated by `payroll:manage` (finance and the school admin).
 * Each month is one run: prepared as a draft from the salary profiles, adjusted, approved (which
 * posts one journal to the ledger) and then marked paid.
 */
export default function PayrollRunsPage() {
  const { t } = useTranslation();
  const { show } = useToast();
  const navigate = useNavigate();
  const money = useMoney();
  const monthLabel = useMonthLabel();
  const monthId = useId();
  const [period, setPeriod] = useState(defaultPayrollPeriod);
  const create = useCreatePayrollRun();

  const runs = useQuery({ queryKey: payrollKeys.runs, queryFn: fetchPayrollRuns });
  const settings = useQuery({ queryKey: payrollKeys.settings, queryFn: fetchPayrollSettings });
  const staff = useQuery({
    queryKey: payrollKeys.staff(false),
    queryFn: () => fetchStaffProfiles(false),
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(period)) return;
    create.mutate(
      { period },
      {
        onSuccess: (run) => void navigate(`/portal/finance/payroll/runs/${run.id}`),
        onError: (error) =>
          show({
            variant: "error",
            title: t("payroll.runs.createError"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  const notConfigured = settings.data && !settings.data.configured;
  const noStaff = staff.data && staff.data.length === 0;
  // One main button per page: the first setup step still open, else Prepare payroll.
  const setupOpen = Boolean(notConfigured || noStaff);

  return (
    <div className="payroll">
      <FinancePageHeader
        helpTo={helpPath("run-payroll")}
        title={t("payroll.runs.title")}
        description={t("payroll.runs.intro")}
        links={[
          { label: t("payroll.nav.staff"), to: "/portal/finance/payroll/staff" },
          { label: t("payroll.nav.settings"), to: "/portal/finance/payroll/settings" },
        ]}
      />

      {notConfigured ? (
        <NextStep
          title={t("payroll.runs.setup.settingsTitle")}
          action={{
            label: t("payroll.runs.setup.settingsAction"),
            href: "/portal/finance/payroll/settings",
          }}
        >
          {t("payroll.runs.setup.settingsBody")}
        </NextStep>
      ) : null}
      {noStaff ? (
        <NextStep
          title={t("payroll.runs.setup.staffTitle")}
          emphasis={notConfigured ? "secondary" : "primary"}
          action={{
            label: t("payroll.runs.setup.staffAction"),
            href: "/portal/finance/payroll/staff?add=1",
          }}
        >
          {t("payroll.runs.setup.staffBody")}
        </NextStep>
      ) : null}

      <Card as="section" aria-label={t("payroll.runs.startTitle")}>
        <Card.Body>
          <form className="payroll__actions" onSubmit={handleSubmit}>
            <label htmlFor={monthId}>{t("payroll.runs.month")}</label>
            <input
              id={monthId}
              className="payroll__month"
              type="month"
              required
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
            />
            <Button
              type="submit"
              variant={setupOpen ? "secondary" : "primary"}
              loading={create.isPending}
              disabled={Boolean(noStaff)}
            >
              {t("payroll.runs.start")}
            </Button>
          </form>
          <p className="payroll__note">{t("payroll.runs.startHint")}</p>
        </Card.Body>
      </Card>

      <div className="finance-table">
        <Table caption={t("payroll.runs.listTitle")}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t("payroll.columns.month")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.status")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.staff")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.gross")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.net")}</Table.HeaderCell>
              <Table.HeaderCell>{t("payroll.columns.employer")}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body
            columnCount={6}
            loading={runs.isPending}
            empty={
              runs.isError
                ? t("payroll.runs.loadError")
                : noStaff
                  ? t("payroll.runs.empty")
                  : t("payroll.runs.emptyNext")
            }
          >
            {(runs.data ?? []).map((run) => (
              <Table.Row key={run.id}>
                <Table.Cell>
                  <Link to={`/portal/finance/payroll/runs/${run.id}`}>
                    {monthLabel(run.period)}
                  </Link>
                </Table.Cell>
                <Table.Cell>
                  <span className="payroll-status" data-tone={RUN_STATUS_TONE[run.status]}>
                    {t(`payroll.status.${run.status}`)}
                  </span>
                </Table.Cell>
                <Table.Cell>{run.employee_count}</Table.Cell>
                <Table.Cell>
                  <span className="payroll__amount">
                    {money(run.gross_minor, run.currency, run.currency_minor_unit)}
                  </span>
                </Table.Cell>
                <Table.Cell>
                  <span className="payroll__amount">
                    {money(run.net_minor, run.currency, run.currency_minor_unit)}
                  </span>
                </Table.Cell>
                <Table.Cell>
                  <span className="payroll__amount">
                    {money(run.employer_minor, run.currency, run.currency_minor_unit)}
                  </span>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </div>
    </div>
  );
}
