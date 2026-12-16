import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Input, Modal, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { collectOffsetPages, decimalCell, excelRows } from "../export/excel";
import {
  ExportExcelButton,
  FinanceDataGrid,
  FinancePageHeader,
  FinancePager,
  FinanceToolbar,
  useMoney,
} from "../shared";

import {
  fetchLateFeeCharges,
  LATE_FEE_EXPORT_PAGE_SIZE,
  LATE_FEE_PAGE_SIZE,
  LATE_FEES_KEY,
  useLateFeePreview,
  useWaiveLateFee,
} from "./queries";

import "./late-fees.css";

import type {
  LateFeeCharge,
  LateFeeChargeFilters,
  LateFeeChargeStatus,
  LateFeePreviewItem,
} from "./queries";
import type { ExcelColumn } from "../export/excel";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";
import type { FormEvent } from "react";

function periodLabel(t: TFunction, period: string): string {
  if (period === "once") return t("finance.lateFees.periods.once");
  const month = /^month-(\d+)$/.exec(period)?.[1];
  return month ? t("finance.lateFees.periods.month", { month }) : period;
}

function chargeExcelColumns(t: TFunction): ExcelColumn<LateFeeCharge>[] {
  return [
    { header: t("finance.lateFees.columns.chargedOn"), cell: (row) => row.charged_on },
    { header: t("finance.common.student"), cell: (row) => row.student_name },
    { header: t("finance.common.admissionNumber"), cell: (row) => row.admission_number },
    { header: t("finance.lateFees.columns.lateItem"), cell: (row) => row.source_item },
    { header: t("finance.lateFees.columns.dueDate"), cell: (row) => row.due_date },
    { header: t("finance.lateFees.columns.period"), cell: (row) => periodLabel(t, row.period) },
    { header: t("finance.common.currency"), cell: (row) => row.currency },
    {
      header: t("finance.lateFees.columns.overdue"),
      cell: (row) => decimalCell(row.overdue_amount),
    },
    { header: t("finance.lateFees.columns.lateFee"), cell: (row) => decimalCell(row.amount) },
    { header: t("finance.lateFees.columns.invoice"), cell: (row) => row.erpnext_invoice },
    { header: t("finance.common.outstanding"), cell: (row) => decimalCell(row.outstanding_amount) },
    {
      header: t("finance.common.status"),
      cell: (row) => t(`finance.lateFees.status.${row.status}`),
    },
    { header: t("finance.lateFees.columns.waiveReason"), cell: (row) => row.waive_reason },
    { header: t("finance.lateFees.columns.creditNote"), cell: (row) => row.waiver_credit_note },
  ];
}

/**
 * Late fees (`/portal/finance/late-fees`), gated by `billing:read`: what tonight's run will charge
 * (the job's own decision, from the school's rule), and the report of late fees charged, with their
 * totals and an Excel download. Finance (`billing:update`) waives one with a reason: an ERPNext
 * credit note cancels what it still owes, and the waiver is audited.
 */
export default function LateFeesPage() {
  const { t } = useTranslation();
  const { money, amount } = useMoney();
  const canWaive = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const preview = useLateFeePreview();

  const [filters, setFilters] = useState<LateFeeChargeFilters>({ status: "", from: "", to: "" });
  const [offset, setOffset] = useState(0);
  const [waiving, setWaiving] = useState<LateFeeCharge | null>(null);

  const charges = useQuery({
    queryKey: [...LATE_FEES_KEY, "charges", filters, offset],
    queryFn: () => fetchLateFeeCharges(filters, offset),
  });
  const rows = charges.data?.data ?? [];
  const total = charges.data?.total ?? 0;

  function setFilter(next: Partial<LateFeeChargeFilters>) {
    setFilters({ ...filters, ...next });
    setOffset(0);
  }

  async function buildExcel() {
    const { items, truncated } = await collectOffsetPages(async (from) => {
      const page = await fetchLateFeeCharges(filters, from, LATE_FEE_EXPORT_PAGE_SIZE);
      return { items: page.data, total: page.total };
    });
    return { rows: excelRows(chargeExcelColumns(t), items), truncated };
  }

  // The preview is in one currency, the school's (the report below carries one per charge).
  const previewCurrency = preview.data?.currency ?? "";
  const previewColumns: DataGridColumn<LateFeePreviewItem>[] = [
    {
      id: "student",
      header: t("finance.common.student"),
      renderCell: (row) => (
        <Link to={`/portal/finance/students/${row.student_id}`}>{row.student_name}</Link>
      ),
    },
    {
      id: "item",
      header: t("finance.lateFees.columns.lateItem"),
      renderCell: (row) => <bdi dir="ltr">{row.source_item}</bdi>,
    },
    { id: "due", header: t("finance.lateFees.columns.dueDate"), renderCell: (row) => row.due_date },
    {
      id: "period",
      header: t("finance.lateFees.columns.period"),
      renderCell: (row) => periodLabel(t, row.period),
    },
    {
      id: "overdue",
      header: t("finance.lateFees.columns.overdue"),
      align: "end",
      renderCell: (row) => money(row.overdue_amount, previewCurrency),
    },
    {
      id: "fee",
      header: t("finance.lateFees.columns.lateFee"),
      align: "end",
      renderCell: (row) =>
        row.capped
          ? `${money(row.amount, previewCurrency)} (${t("finance.lateFees.preview.capped")})`
          : money(row.amount, previewCurrency),
    },
  ];

  const chargeColumns: DataGridColumn<LateFeeCharge>[] = [
    {
      id: "on",
      header: t("finance.lateFees.columns.chargedOn"),
      renderCell: (row) => row.charged_on,
    },
    {
      id: "student",
      header: t("finance.common.student"),
      renderCell: (row) => (
        <Link to={`/portal/finance/students/${row.student_id}`}>{row.student_name}</Link>
      ),
    },
    {
      id: "item",
      header: t("finance.lateFees.columns.lateItem"),
      renderCell: (row) => <bdi dir="ltr">{row.source_item}</bdi>,
    },
    {
      id: "period",
      header: t("finance.lateFees.columns.period"),
      renderCell: (row) => periodLabel(t, row.period),
    },
    {
      id: "fee",
      header: t("finance.lateFees.columns.lateFee"),
      align: "end",
      renderCell: (row) => money(row.amount, row.currency),
    },
    {
      id: "invoice",
      header: t("finance.lateFees.columns.invoice"),
      renderCell: (row) => <bdi dir="ltr">{row.erpnext_invoice ?? "—"}</bdi>,
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span
          className="late-fees__pill"
          data-status={row.status}
          title={row.waive_reason ?? undefined}
        >
          {t(`finance.lateFees.status.${row.status}`)}
        </span>
      ),
    },
    ...(canWaive
      ? [
          {
            id: "actions",
            header: t("finance.lateFees.columns.actions"),
            renderCell: (row: LateFeeCharge) =>
              row.status === "charged" &&
              row.outstanding_amount !== null &&
              Number(row.outstanding_amount) > 0 ? (
                <Button
                  type="button"
                  variant="danger"
                  aria-label={t("finance.lateFees.waive.buttonFor", { name: row.student_name })}
                  onClick={() => setWaiving(row)}
                >
                  {t("finance.lateFees.waive.button")}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  const statusOptions: SelectOption<LateFeeChargeStatus | "">[] = [
    { value: "", label: t("finance.common.allStatuses") },
    { value: "charged", label: t("finance.lateFees.status.charged") },
    { value: "waived", label: t("finance.lateFees.status.waived") },
  ];
  const from = total === 0 ? 0 : offset + 1;
  const to = offset + rows.length;

  return (
    <div className="late-fees">
      <FinancePageHeader
        helpTo={helpPath("late-fees")}
        title={t("finance.lateFees.title")}
        description={t("finance.lateFees.intro")}
        links={[
          { label: t("finance.lateFees.settingsLink"), to: "/portal/finance/settings/late-fees" },
        ]}
      />

      <section className="late-fees__section" aria-labelledby="late-fees-preview">
        <h2 id="late-fees-preview">{t("finance.lateFees.preview.title")}</h2>
        {preview.data && !preview.data.is_enabled ? (
          <p role="note">{t("finance.lateFees.preview.off")}</p>
        ) : null}
        {preview.data ? (
          <p className="late-fees__summary">
            {t("finance.lateFees.preview.summary", {
              count: preview.data.charges.length,
              total: money(preview.data.total_amount, previewCurrency),
              date: preview.data.today,
            })}
          </p>
        ) : null}
        <FinanceDataGrid
          caption={t("finance.lateFees.preview.title")}
          hideCaption
          columns={previewColumns}
          rows={preview.data?.charges ?? []}
          getRowId={(row) => `${row.source_item}:${row.period}`}
          loading={preview.isPending}
          height={320}
          empty={
            preview.isError
              ? t("finance.lateFees.preview.loadError")
              : t("finance.lateFees.preview.empty")
          }
        />
        {preview.data && preview.data.skipped.length > 0 ? (
          <details className="late-fees__skipped">
            <summary>
              {t("finance.lateFees.preview.skipped", { count: preview.data.skipped.length })}
            </summary>
            <ul>
              {preview.data.skipped.map((item) => (
                <li key={`${item.source_item}:${item.period}`}>
                  {item.student_name} · <bdi dir="ltr">{item.source_item}</bdi> ·{" "}
                  {t(`finance.lateFees.skipReasons.${item.skip_reason ?? "excluded"}`)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="late-fees__section" aria-labelledby="late-fees-report">
        <h2 id="late-fees-report">{t("finance.lateFees.report.title")}</h2>
        <FinanceToolbar
          actions={
            <ExportExcelButton
              filenameBase="late-fees"
              sheetName={t("finance.lateFees.report.title")}
              build={buildExcel}
              disabled={total === 0}
            />
          }
        >
          <Select
            label={t("finance.common.status")}
            options={statusOptions}
            value={filters.status}
            onChange={(status) => setFilter({ status })}
          />
          <Input
            type="date"
            label={t("finance.lateFees.report.from")}
            value={filters.from}
            onChange={(event) => setFilter({ from: event.target.value })}
          />
          <Input
            type="date"
            label={t("finance.lateFees.report.to")}
            value={filters.to}
            onChange={(event) => setFilter({ to: event.target.value })}
          />
        </FinanceToolbar>
        {charges.data && charges.data.totals.length > 0 ? (
          <ul className="late-fees__totals" aria-label={t("finance.lateFees.report.totals")}>
            {charges.data.totals.map((line) => (
              <li key={line.currency}>
                {t("finance.lateFees.report.totalLine", {
                  currency: line.currency,
                  charged: amount(line.charged_amount, line.currency),
                  chargedCount: line.charged_count,
                  waived: amount(line.waived_amount, line.currency),
                  waivedCount: line.waived_count,
                  outstanding: amount(line.outstanding_amount, line.currency),
                })}
              </li>
            ))}
          </ul>
        ) : null}
        <FinanceDataGrid
          caption={t("finance.lateFees.report.title")}
          hideCaption
          columns={chargeColumns}
          rows={rows}
          getRowId={(row) => row.id}
          loading={charges.isPending}
          empty={
            charges.isError
              ? t("finance.lateFees.report.loadError")
              : t("finance.lateFees.report.empty")
          }
        />
        <FinancePager
          range={total > 0 ? t("finance.lateFees.report.range", { from, to, total }) : null}
          hasPrevious={offset > 0}
          hasNext={to < total}
          onPrevious={() => setOffset(Math.max(0, offset - LATE_FEE_PAGE_SIZE))}
          onNext={() => setOffset(offset + LATE_FEE_PAGE_SIZE)}
        />
      </section>

      <WaiveLateFeeModal
        key={waiving?.id ?? "closed"}
        charge={waiving}
        onClose={() => setWaiving(null)}
      />
    </div>
  );
}

function WaiveLateFeeModal({
  charge,
  onClose,
}: {
  charge: LateFeeCharge | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const { money } = useMoney();
  const waive = useWaiveLateFee();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const reasonId = useId();
  const errorId = `${reasonId}-error`;
  const invalid = touched && reason.trim().length < 3;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!charge || reason.trim().length < 3) return;
    waive.mutate(
      { chargeId: charge.id, reason: reason.trim() },
      {
        onSuccess: (waived) => {
          show({
            variant: "success",
            title: t("finance.lateFees.waive.done", {
              creditNote: waived.waiver_credit_note ?? "",
            }),
          });
          onClose();
        },
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.lateFees.waive.error"),
            description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
          }),
      },
    );
  }

  return (
    <Modal
      open={charge !== null}
      onClose={onClose}
      title={t("finance.lateFees.waive.title")}
      description={
        charge
          ? t("finance.lateFees.waive.description", {
              amount: money(charge.outstanding_amount ?? charge.amount, charge.currency),
              name: charge.student_name,
              invoice: charge.erpnext_invoice ?? "",
            })
          : undefined
      }
    >
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="sf-field">
            <label className="sf-field__label" htmlFor={reasonId}>
              {t("finance.lateFees.waive.reason")}
              <span className="sf-field__required" aria-hidden="true">
                *
              </span>
            </label>
            <div className="sf-input">
              <textarea
                id={reasonId}
                className="sf-input__control"
                rows={3}
                required
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={invalid ? errorId : undefined}
              />
            </div>
            {invalid ? (
              <p className="sf-field__error" id={errorId} role="alert">
                {t("finance.lateFees.waive.reasonRequired")}
              </p>
            ) : null}
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("finance.lateFees.waive.cancel")}
          </Button>
          <Button type="submit" variant="danger" loading={waive.isPending}>
            {t("finance.lateFees.waive.confirm")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
