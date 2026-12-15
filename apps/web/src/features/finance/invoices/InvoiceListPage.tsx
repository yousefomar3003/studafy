import { Button, DataGrid, DateFilterInput, Input, Select, useCursorPagination } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useTranslation } from "../../../lib/i18n";
import { collectCursorPages, decimalCell, excelRows } from "../export/excel";
import { ExcelExportButton } from "../export/ExcelExportButton";
import { CarryOverTag } from "../financial-hold/CarryOverTag";
import { todayIsoDate } from "../queries";

import {
  invoicePaymentState,
  invoiceStatusLabel,
  invoiceStatusTone,
  PAYMENT_STATE_LABEL_KEYS,
  paymentStateTone,
} from "./labels";
import {
  CLASS_OPTIONS_KEY,
  fetchClassOptions,
  fetchInvoicesPage,
  INVOICE_EXPORT_PAGE_SIZE,
} from "./queries";

import "./invoices.css";

import type { Invoice, InvoiceFilters, InvoicePaymentState } from "./queries";
import type { ExcelColumn } from "../export/excel";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";

const SEARCH_DEBOUNCE_MS = 300;

const STATUS_OPTION_KEYS: { value: string; labelKey: string }[] = [
  { value: "", labelKey: "finance.common.allStatuses" },
  { value: "draft", labelKey: "finance.docStatus.draft" },
  { value: "submitted", labelKey: "finance.docStatus.submitted" },
  { value: "cancelled", labelKey: "finance.docStatus.cancelled" },
];

const PAYMENT_STATES: readonly InvoicePaymentState[] = ["unpaid", "partly_paid", "paid", "overdue"];

function invoiceExcelColumns(t: TFunction, today: string): ExcelColumn<Invoice>[] {
  return [
    { header: t("finance.invoices.list.invoiceNumber"), cell: (row) => row.erpnext_docname },
    { header: t("finance.common.student"), cell: (row) => row.student_name },
    { header: t("finance.common.admissionNumber"), cell: (row) => row.admission_number },
    { header: t("finance.common.family"), cell: (row) => row.family_name },
    {
      header: t("finance.common.status"),
      cell: (row) => invoiceStatusLabel(row.erpnext_status, t),
    },
    {
      header: t("finance.invoices.list.payment"),
      cell: (row) => {
        const state = invoicePaymentState(row, today);
        // eslint-disable-next-line security/detect-object-injection -- a closed union key
        return state ? t(PAYMENT_STATE_LABEL_KEYS[state]) : null;
      },
    },
    { header: t("finance.common.currency"), cell: (row) => row.currency },
    { header: t("finance.common.total"), cell: (row) => decimalCell(row.total_amount) },
    { header: t("finance.common.outstanding"), cell: (row) => decimalCell(row.outstanding_amount) },
    { header: t("finance.common.issued"), cell: (row) => row.issued_date },
    { header: t("finance.common.due"), cell: (row) => row.due_date },
  ];
}

/**
 * Invoice list (`/portal/finance/invoices`), gated by `billing:read`. Status, payment state
 * (unpaid, partly paid, paid, overdue), grade and section, and issue/due date filters, and one
 * search field for an invoice number, a student, a family or a guardian's phone — the number half
 * of that search is server-side exact-match-first (see `listInvoices`'s doc comment in the API's
 * `service.ts`), so this page does not need to guess which kind of value the caller typed. The
 * filtered list downloads as an Excel file.
 *
 * Paginated with `@studafy/ui`'s `useCursorPagination` rather than TanStack Query: unlike
 * `StudentsListPage`, nothing on this page mutates the list, so there is no cache to patch
 * optimistically and the purpose-built hook is the simpler fit.
 */
export default function InvoiceListPage() {
  const { t, i18n } = useTranslation();
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [paymentState, setPaymentState] = useState<InvoicePaymentState | "">("");
  const [gradeLevelId, setGradeLevelId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [issuedFrom, setIssuedFrom] = useState("");
  const [issuedTo, setIssuedTo] = useState("");
  const [dueFrom, setDueFrom] = useState("");
  const [dueTo, setDueTo] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(searchInput), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const filters: InvoiceFilters = {
    status,
    search: debouncedSearch,
    issuedFrom,
    issuedTo,
    dueFrom,
    dueTo,
    paymentState,
    gradeLevelId,
    sectionId,
  };
  const today = todayIsoDate();

  const classOptions = useQuery({ queryKey: CLASS_OPTIONS_KEY, queryFn: fetchClassOptions });
  const grades = classOptions.data ?? [];
  const sectionsOfGrade = grades.find((grade) => grade.id === gradeLevelId)?.sections ?? [];

  // `filters` is a fresh object every render; its primitive fields are the real dependency,
  // matching useCursorPagination's own "memoize over whatever filters it captures" contract.
  const fetchPage = useCallback(
    (cursor: string | undefined) => fetchInvoicesPage(filters, cursor),
    [
      filters.status,
      filters.search,
      issuedFrom,
      issuedTo,
      dueFrom,
      dueTo,
      paymentState,
      gradeLevelId,
      sectionId,
    ],
  );

  const { items, loading, error, hasNextPage, hasPreviousPage, goToNextPage, goToPreviousPage } =
    useCursorPagination(fetchPage);

  const statusOptions: SelectOption<string>[] = STATUS_OPTION_KEYS.map(({ value, labelKey }) => ({
    value,
    label: t(labelKey),
  }));
  const paymentStateOptions: SelectOption<InvoicePaymentState | "">[] = [
    { value: "", label: t("finance.invoices.list.allPaymentStates") },
    // eslint-disable-next-line security/detect-object-injection -- a closed union key
    ...PAYMENT_STATES.map((value) => ({ value, label: t(PAYMENT_STATE_LABEL_KEYS[value]) })),
  ];
  const arabic = i18n.language.startsWith("ar");
  const gradeOptions: SelectOption<string>[] = [
    { value: "", label: t("finance.invoices.list.allGrades") },
    ...grades.map((grade) => ({
      value: grade.id,
      label: (arabic && grade.name_ar) || grade.name,
    })),
  ];
  const sectionOptions: SelectOption<string>[] = [
    { value: "", label: t("finance.invoices.list.allSections") },
    ...sectionsOfGrade.map((section) => ({
      value: section.id,
      label: (arabic && section.name_ar) || section.name,
    })),
  ];

  async function buildExcel() {
    const { items: invoices, truncated } = await collectCursorPages((cursor) =>
      fetchInvoicesPage(filters, cursor, INVOICE_EXPORT_PAGE_SIZE),
    );
    return { rows: excelRows(invoiceExcelColumns(t, today), invoices), truncated };
  }

  const columns: DataGridColumn<Invoice>[] = [
    {
      id: "erpnext_docname",
      header: t("finance.invoices.list.invoiceNumber"),
      renderCell: (row) => (
        <>
          <Link to={`/portal/finance/invoices/${row.id}`}>{row.erpnext_docname}</Link>
          <CarryOverTag invoice={row} />
        </>
      ),
    },
    {
      id: "student_name",
      header: t("finance.common.student"),
      renderCell: (row) => row.student_name,
    },
    {
      id: "admission_number",
      header: t("finance.common.admissionNumber"),
      renderCell: (row) => row.admission_number,
    },
    {
      id: "family",
      header: t("finance.common.family"),
      renderCell: (row) =>
        row.family_id ? (
          <>
            <Link to={`/portal/finance/families/${row.family_id}`}>{row.family_name}</Link>
            {row.family_child_count ? (
              <span className="invoices-family-children">
                {t("finance.invoices.detail.familyChildren", { count: row.family_child_count })}
              </span>
            ) : null}
          </>
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span className="invoices-status-pill" data-tone={invoiceStatusTone(row.erpnext_status)}>
          {invoiceStatusLabel(row.erpnext_status, t)}
        </span>
      ),
    },
    {
      id: "payment",
      header: t("finance.invoices.list.payment"),
      renderCell: (row) => {
        const state = invoicePaymentState(row, today);
        return state ? (
          <span className="invoices-status-pill" data-tone={paymentStateTone(state)}>
            {/* eslint-disable-next-line security/detect-object-injection -- a closed union key */}
            {t(PAYMENT_STATE_LABEL_KEYS[state])}
          </span>
        ) : (
          "—"
        );
      },
    },
    {
      id: "total",
      header: t("finance.common.total"),
      align: "end",
      renderCell: (row) => `${row.total_amount} ${row.currency}`,
    },
    {
      id: "outstanding",
      header: t("finance.common.outstanding"),
      align: "end",
      renderCell: (row) => `${row.outstanding_amount} ${row.currency}`,
    },
    { id: "issued_date", header: t("finance.common.issued"), renderCell: (row) => row.issued_date },
    { id: "due_date", header: t("finance.common.due"), renderCell: (row) => row.due_date ?? "—" },
  ];

  return (
    <>
      <div className="invoices-list__header">
        <div>
          <h1>{t("finance.invoices.list.title")}</h1>
          <p>{t("finance.invoices.list.intro")}</p>
        </div>
        <div className="invoices-list__actions">
          <ExcelExportButton
            filenameBase="invoices"
            sheetName={t("finance.invoices.list.title")}
            build={buildExcel}
            disabled={loading || items.length === 0}
          />
          <Link to="/portal/finance/invoices/batches">
            <Button variant="secondary">{t("finance.invoices.list.batchHistory")}</Button>
          </Link>
          <Link to="/portal/finance/invoices/batches/new">
            <Button variant="secondary">{t("finance.invoices.list.generate")}</Button>
          </Link>
        </div>
      </div>

      <div className="invoices-list__toolbar">
        <Input
          id="invoices-search"
          type="search"
          label={t("finance.invoices.list.searchLabel")}
          placeholder={t("finance.invoices.list.searchPlaceholder")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <Select
          label={t("finance.common.status")}
          options={statusOptions}
          value={status}
          onChange={setStatus}
        />
        <Select
          label={t("finance.invoices.list.paymentState")}
          options={paymentStateOptions}
          value={paymentState}
          onChange={setPaymentState}
        />
        <Select
          label={t("finance.invoices.list.grade")}
          options={gradeOptions}
          value={gradeLevelId}
          onChange={(next) => {
            setGradeLevelId(next);
            setSectionId("");
          }}
          disabled={grades.length === 0}
        />
        <Select
          label={t("finance.invoices.list.section")}
          options={sectionOptions}
          value={sectionId}
          onChange={setSectionId}
          disabled={sectionsOfGrade.length === 0}
        />
      </div>
      <div className="invoices-list__toolbar invoices-list__dates">
        <DateFilterInput
          label={t("finance.invoices.list.issuedFrom")}
          value={issuedFrom}
          max={issuedTo || undefined}
          onCommit={setIssuedFrom}
        />
        <DateFilterInput
          label={t("finance.invoices.list.issuedTo")}
          value={issuedTo}
          min={issuedFrom || undefined}
          onCommit={setIssuedTo}
        />
        <DateFilterInput
          label={t("finance.invoices.list.dueFrom")}
          value={dueFrom}
          max={dueTo || undefined}
          onCommit={setDueFrom}
        />
        <DateFilterInput
          label={t("finance.invoices.list.dueTo")}
          value={dueTo}
          min={dueFrom || undefined}
          onCommit={setDueTo}
        />
      </div>

      <DataGrid
        caption={t("finance.invoices.list.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.erpnext_docname}
        loading={loading}
        empty={error ? t("finance.invoices.list.loadError") : t("finance.invoices.list.empty")}
      />

      <div className="invoices-list__pagination">
        <Button variant="secondary" disabled={!hasPreviousPage} onClick={goToPreviousPage}>
          {t("finance.common.previous")}
        </Button>
        <Button variant="secondary" disabled={!hasNextPage} onClick={goToNextPage}>
          {t("finance.common.next")}
        </Button>
      </div>
    </>
  );
}
