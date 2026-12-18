import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Input, Modal, Radio, RadioGroup, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ViewOnlyNote, useViewOnly } from "../../../components/ViewOnly";
import { usePermissions } from "../../../lib/auth";
import { useLocale, useTranslation } from "../../../lib/i18n";
import { formatDate } from "../../../lib/i18n/format";
import { helpPath } from "../../help/content";
import { excelRows, majorAmount } from "../export/excel";
import { formatMinor } from "../reports/statements";
import { ExportExcelButton, FinancePageHeader, FinanceToolbar, isolateText } from "../shared";

import {
  BUDGET_OPTIONS_QUERY_KEY,
  budgetListQueryKey,
  equalSplit,
  fetchBudgetOptions,
  fetchBudgets,
  minorToInput,
  parseMinor,
  useDeleteBudget,
  useSaveBudget,
} from "./queries";

import type { Budget, BudgetAccount, BudgetList } from "./queries";
import type { ExcelColumn } from "../export/excel";
import type { SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

import "../reports/statements.css";
import "./budgets.css";

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.title) : fallback;
}

interface EditorProps {
  list: BudgetList;
  accounts: readonly BudgetAccount[];
  editing: Budget | null;
  onClose: () => void;
}

/** Add or change one account's budget: the year's amount, spread evenly or month by month. */
function BudgetEditor({ list, accounts, editing, onClose }: EditorProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const save = useSaveBudget();
  const unit = list.currency_minor_unit;
  const [account, setAccount] = useState(editing?.account ?? "");
  const [annual, setAnnual] = useState(
    editing ? minorToInput(editing.annual_amount_minor, unit) : "",
  );
  const [split, setSplit] = useState<"equal" | "custom">(editing?.monthly_split ?? "equal");
  const [months, setMonths] = useState<string[]>(
    (editing?.monthly_amounts_minor ?? Array.from({ length: 12 }, () => 0)).map((value) =>
      minorToInput(value, unit),
    ),
  );

  const annualMinor = parseMinor(annual, unit);
  const monthMinors = months.map((value) => parseMinor(value, unit));
  const monthsValid = monthMinors.every((value) => value !== null);
  const monthsTotal = monthMinors.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const splitMatches = split === "equal" || (monthsValid && monthsTotal === annualMinor);
  const canSave = account !== "" && annualMinor !== null && splitMatches;
  const used = new Set(list.budgets.map((budget) => budget.account));

  const accountOptions: SelectOption<string>[] = [
    { value: "", label: t("financeReports.budgets.form.selectAccount") },
    ...accounts
      .filter((candidate) => candidate.name === editing?.account || !used.has(candidate.name))
      .map((candidate) => ({
        value: candidate.name,
        label: t(`financeReports.budgets.accountOption.${candidate.root_type}`, {
          name: candidate.account_name,
        }),
      })),
  ];

  function spreadEvenly() {
    if (annualMinor === null) return;
    setMonths(equalSplit(annualMinor).map((value) => minorToInput(value, unit)));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSave || annualMinor === null) return;
    const amounts = {
      annual_amount_minor: annualMinor,
      monthly_amounts_minor: split === "custom" ? (monthMinors as number[]) : null,
    };
    save.mutate(
      editing
        ? { id: editing.id, ...amounts }
        : { fiscal_year: list.fiscal_year.name, account, ...amounts },
      {
        onSuccess: () => {
          show({ variant: "success", title: t("financeReports.budgets.form.saved") });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("financeReports.budgets.form.saveError"),
            description: errorText(error, t("financeReports.budgets.form.tryAgain")),
          }),
      },
    );
  }

  return (
    <Modal
      open
      size="wide"
      onClose={onClose}
      title={
        editing
          ? t("financeReports.budgets.form.editTitle")
          : t("financeReports.budgets.form.addTitle")
      }
      description={t("financeReports.budgets.form.description", {
        year: list.fiscal_year.name,
        currency: list.currency,
      })}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="fin-budgets__form">
            <Select
              label={t("financeReports.budgets.form.account")}
              options={accountOptions}
              value={account}
              onChange={setAccount}
              disabled={Boolean(editing)}
              required
            />
            <Input
              label={t("financeReports.budgets.form.annual")}
              inputMode="decimal"
              value={annual}
              onChange={(event) => setAnnual(event.target.value)}
              suffix={list.currency}
              error={
                annual !== "" && annualMinor === null
                  ? t("financeReports.budgets.form.amountInvalid", { decimals: unit })
                  : undefined
              }
              required
            />
            <RadioGroup
              label={t("financeReports.budgets.form.split")}
              name="budget-split"
              value={split}
              onChange={(value) => {
                setSplit(value as "equal" | "custom");
                if (value === "custom" && monthsTotal === 0) spreadEvenly();
              }}
            >
              <Radio value="equal" label={t("financeReports.budgets.form.splitEqual")} />
              <Radio value="custom" label={t("financeReports.budgets.form.splitCustom")} />
            </RadioGroup>
            {split === "custom" ? (
              <fieldset className="fin-budgets__months">
                <legend className="sf-field__label">
                  {t("financeReports.budgets.form.months")}
                </legend>
                {list.months.map((start, index) => (
                  <Input
                    key={start}
                    label={formatDate(new Date(`${start}T00:00:00`), locale, {
                      month: "long",
                      year: "numeric",
                    })}
                    inputMode="decimal"
                    value={months[index] ?? ""}
                    onChange={(event) =>
                      setMonths((current) =>
                        current.map((value, i) => (i === index ? event.target.value : value)),
                      )
                    }
                    error={
                      monthMinors[index] === null
                        ? t("financeReports.budgets.form.amountInvalid", { decimals: unit })
                        : undefined
                    }
                  />
                ))}
                <p
                  className="fin-budgets__months-total"
                  role="status"
                  data-tone={splitMatches ? "success" : "danger"}
                >
                  {splitMatches
                    ? t("financeReports.budgets.form.monthsMatch")
                    : t("financeReports.budgets.form.monthsMismatch", {
                        total: formatMinor(monthsTotal, unit, locale),
                        annual: annualMinor === null ? "—" : formatMinor(annualMinor, unit, locale),
                      })}
                </p>
                <Button type="button" variant="tertiary" onClick={spreadEvenly}>
                  {t("financeReports.budgets.form.spreadEvenly")}
                </Button>
              </fieldset>
            ) : null}
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeReports.budgets.form.cancel")}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!canSave}>
            {t("financeReports.budgets.form.save")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

/**
 * Budgets (`/portal/finance/budgets`): the finance officer sets a year's budget per expense account,
 * and optionally per income account, spread evenly over the fiscal year's months or month by month.
 * Saved in Studafy and mirrored to ERPNext as a Budget (see apps/api/src/modules/finance/budgets).
 * Reading needs `billing:read`; adding, changing and removing `billing:update`.
 */
export default function BudgetsPage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { show } = useToast();
  const permissions = usePermissions();
  // On the admin's view-only finance pages budgets are followed, not set.
  const viewOnly = useViewOnly();
  const canEdit = permissions.has(PERMISSIONS.BILLING_UPDATE) && !viewOnly;
  const [fiscalYear, setFiscalYear] = useState("");
  const [editing, setEditing] = useState<Budget | "new" | null>(null);
  const [removing, setRemoving] = useState<Budget | null>(null);
  const remove = useDeleteBudget();

  const options = useQuery({
    queryKey: BUDGET_OPTIONS_QUERY_KEY,
    queryFn: fetchBudgetOptions,
    staleTime: 5 * 60_000,
  });
  const chosen = fiscalYear || options.data?.current || options.data?.fiscal_years[0]?.name || "";
  const list = useQuery({
    queryKey: budgetListQueryKey(chosen),
    queryFn: () => fetchBudgets(chosen),
    enabled: chosen !== "",
  });

  const accounts = options.data?.accounts ?? [];
  const names = new Map(accounts.map((account) => [account.name, account.account_name]));
  const data = list.data;
  const unit = data?.currency_minor_unit ?? 3;
  const money = (minor: number) => formatMinor(minor, unit, locale);

  const excelColumns: ExcelColumn<Budget>[] = [
    {
      header: t("financeReports.budgets.table.account"),
      cell: (b) => names.get(b.account) ?? b.account,
    },
    { header: t("financeReports.budgets.table.erpnextAccount"), cell: (b) => b.account },
    {
      header: t("financeReports.budgets.table.type"),
      cell: (b) => t(`financeReports.budgets.rootType.${b.root_type}`),
    },
    {
      header: t("financeReports.budgets.table.annual"),
      cell: (b) => majorAmount(b.annual_amount_minor, unit),
    },
    ...(data?.months ?? []).map((start, index) => ({
      header: formatDate(new Date(`${start}T00:00:00`), locale, {
        month: "short",
        year: "numeric",
      }),
      cell: (b: Budget) => majorAmount(b.monthly_amounts_minor[index] ?? 0, unit),
    })),
  ];

  function confirmRemove() {
    if (!removing) return;
    remove.mutate(removing.id, {
      onSuccess: () => {
        show({ variant: "success", title: t("financeReports.budgets.remove.done") });
        setRemoving(null);
      },
      onError: (error) =>
        show({
          variant: "error",
          title: t("financeReports.budgets.remove.error"),
          description: errorText(error, t("financeReports.budgets.form.tryAgain")),
        }),
    });
  }

  return (
    <>
      <FinancePageHeader
        helpTo={helpPath("budgets")}
        title={t("financeReports.budgets.title")}
        description={t("financeReports.budgets.description")}
        links={[{ label: t("financeReports.budgets.seeReport"), to: "/portal/finance/reports" }]}
        primaryAction={
          canEdit
            ? {
                label: t("financeReports.budgets.add"),
                onClick: () => setEditing("new"),
                disabled: !data,
              }
            : undefined
        }
      />
      <ViewOnlyNote>{t("finance.dashboard.viewOnly")}</ViewOnlyNote>

      <Card as="section" aria-label={t("financeReports.budgets.title")}>
        <Card.Body>
          <FinanceToolbar
            actions={
              data && data.budgets.length > 0 ? (
                <ExportExcelButton
                  filenameBase={`budgets-${data.fiscal_year.name}`}
                  sheetName={t("financeReports.budgets.title").slice(0, 31)}
                  build={() => ({ rows: excelRows(excelColumns, data.budgets), truncated: false })}
                />
              ) : null
            }
          >
            <Select
              label={t("financeReports.budgets.fiscalYear")}
              options={(options.data?.fiscal_years ?? []).map((year) => ({
                value: year.name,
                label: t("financeReports.statements.period.fiscalYear", {
                  name: isolateText(year.name, locale),
                }),
              }))}
              value={chosen || undefined}
              onChange={setFiscalYear}
              disabled={options.isPending}
            />
          </FinanceToolbar>

          {options.isError || list.isError ? (
            <p role="alert" className="reports-panel__error">
              {t("financeReports.budgets.loadError")}
            </p>
          ) : !data ? (
            <p role="status">{t("financeReports.budgets.loading")}</p>
          ) : data.budgets.length === 0 ? (
            <p role="status">
              {t("financeReports.budgets.empty", {
                year: isolateText(data.fiscal_year.name, locale),
              })}
            </p>
          ) : (
            <div className="fin-statement__scroll">
              <table className="fin-statement__table">
                <caption className="sf-visually-hidden">
                  {t("financeReports.budgets.table.caption", {
                    year: isolateText(data.fiscal_year.name, locale),
                  })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("financeReports.budgets.table.account")}</th>
                    <th scope="col">{t("financeReports.budgets.table.type")}</th>
                    <th scope="col" className="fin-statement__amount">
                      {t("financeReports.budgets.table.annual")} ({data.currency})
                    </th>
                    <th scope="col">{t("financeReports.budgets.table.split")}</th>
                    {canEdit ? (
                      <th scope="col">
                        <span className="sf-visually-hidden">
                          {t("financeReports.budgets.table.actions")}
                        </span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {data.budgets.map((budget) => (
                    <tr key={budget.id}>
                      <th scope="row" className="fin-statement__label">
                        <span title={budget.account}>
                          {names.get(budget.account) ?? budget.account}
                        </span>
                      </th>
                      <td>{t(`financeReports.budgets.rootType.${budget.root_type}`)}</td>
                      <td className="fin-statement__amount">{money(budget.annual_amount_minor)}</td>
                      <td>{t(`financeReports.budgets.splitLabel.${budget.monthly_split}`)}</td>
                      {canEdit ? (
                        <td className="fin-budgets__actions">
                          <Button
                            type="button"
                            variant="tertiary"
                            onClick={() => setEditing(budget)}
                            aria-label={t("financeReports.budgets.editFor", {
                              account: names.get(budget.account) ?? budget.account,
                            })}
                          >
                            {t("financeReports.budgets.edit")}
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            onClick={() => setRemoving(budget)}
                            aria-label={t("financeReports.budgets.removeFor", {
                              account: names.get(budget.account) ?? budget.account,
                            })}
                          >
                            {t("financeReports.budgets.remove.action")}
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card.Body>
      </Card>

      {editing && data ? (
        <BudgetEditor
          list={data}
          accounts={accounts}
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {removing ? (
        <Modal
          open
          onClose={() => setRemoving(null)}
          title={t("financeReports.budgets.remove.title")}
          description={t("financeReports.budgets.remove.description", {
            account: names.get(removing.account) ?? removing.account,
            year: removing.fiscal_year,
          })}
        >
          <Modal.Footer>
            <Button type="button" variant="tertiary" onClick={() => setRemoving(null)}>
              {t("financeReports.budgets.form.cancel")}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={confirmRemove}
              loading={remove.isPending}
            >
              {t("financeReports.budgets.remove.confirm")}
            </Button>
          </Modal.Footer>
        </Modal>
      ) : null}
    </>
  );
}
