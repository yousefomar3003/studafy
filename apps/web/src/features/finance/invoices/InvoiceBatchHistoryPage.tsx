import { useCursorPagination } from "@studafy/ui";
import { useCallback } from "react";
import { Link } from "react-router-dom";

import { useFormatters, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinanceDataGrid, FinancePageHeader, FinancePager } from "../shared";

import {
  invoiceBatchStatusLabel,
  invoiceBatchStatusTone,
  invoiceBatchTargetSummary,
} from "./labels";
import { fetchInvoiceBatchesPage } from "./queries";

import "./invoices.css";

import type { InvoiceBatch } from "./queries";
import type { DataGridColumn } from "@studafy/ui";

/**
 * Past invoice batch runs (`/portal/finance/invoices/batches`), gated by `billing:read`, newest
 * first. Each opens its own page with the per-student results, so a run started yesterday, or one
 * where some students failed, can be found again after leaving the batch page.
 */
export default function InvoiceBatchHistoryPage() {
  const { t, i18n } = useTranslation();
  const { formatDate } = useFormatters();
  const arabic = i18n.language.startsWith("ar");
  const fetchPage = useCallback(
    (cursor: string | undefined) => fetchInvoiceBatchesPage(cursor),
    [],
  );
  const { items, loading, error, hasNextPage, hasPreviousPage, goToNextPage, goToPreviousPage } =
    useCursorPagination(fetchPage);

  const columns: DataGridColumn<InvoiceBatch>[] = [
    {
      id: "created_at",
      header: t("finance.invoices.history.started"),
      renderCell: (row) => (
        <Link to={`/portal/finance/invoices/batches/${row.id}`}>
          {formatDate(new Date(row.created_at), { dateStyle: "medium", timeStyle: "short" })}
        </Link>
      ),
    },
    {
      id: "period",
      header: t("finance.invoices.history.period"),
      // Isolated: a period such as "2026-2027 Term 1" keeps its order in Arabic.
      renderCell: (row) => <bdi>{row.period_title}</bdi>,
    },
    {
      id: "structure",
      header: t("finance.invoices.history.feeStructure"),
      // The name the school gave the structure; ERPNext's document name only when it is not cached.
      renderCell: (row) => row.fee_structure_title ?? row.fee_structure_erpnext_name,
    },
    {
      id: "target",
      header: t("finance.invoices.history.target"),
      // Grades and sections by name; a batch that billed everyone or picked students stores none.
      renderCell: (row) =>
        invoiceBatchTargetSummary(row, t, arabic) ?? t("finance.invoices.batch.targetSummary.none"),
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span className="invoices-status-pill" data-tone={invoiceBatchStatusTone(row.status)}>
          {invoiceBatchStatusLabel(row.status, t)}
        </span>
      ),
    },
    {
      id: "counts",
      header: t("finance.invoices.history.results"),
      renderCell: (row) =>
        t("finance.invoices.history.counts", {
          succeeded: row.succeeded_count,
          total: row.total_count,
          failed: row.failed_count,
        }),
    },
  ];

  return (
    <>
      <FinancePageHeader
        title={t("finance.invoices.history.title")}
        description={t("finance.invoices.history.intro")}
        helpTo={helpPath("create-invoice-batch")}
        primaryAction={{
          label: t("finance.invoices.list.generate"),
          to: "/portal/finance/invoices/batches/new",
        }}
      />

      <FinanceDataGrid
        caption={t("finance.invoices.history.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.period_title}
        loading={loading}
        empty={
          error ? t("finance.invoices.history.loadError") : t("finance.invoices.history.empty")
        }
      />

      <FinancePager
        hasPrevious={hasPreviousPage}
        hasNext={hasNextPage}
        onPrevious={goToPreviousPage}
        onNext={goToNextPage}
      />
    </>
  );
}
