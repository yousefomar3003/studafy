import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, DataGrid, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";

import { einvoiceStatusTone } from "./InvoiceEInvoiceStatus";
import {
  EINVOICE_PAGE_SIZE,
  EINVOICE_STATUSES,
  EINVOICING_KEY,
  fetchEInvoiceDocuments,
  useRetryEInvoice,
} from "./queries";

import "./einvoicing.css";

import type { EInvoiceDocument, EInvoiceStatus } from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";

/**
 * Government e-invoices (`/portal/finance/einvoices`), gated by `billing:read`: every invoice and
 * credit note the school sent (or will send) to the tax authority, failed ones first. A failed one
 * shows why; finance (`billing:update`) sends it again once the cause is fixed, with the same
 * number and identity, and sends a dry-run one for real once the school is in production.
 */
export default function EInvoicesPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { show } = useToast();
  const canRetry = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [status, setStatus] = useState<EInvoiceStatus | "">("failed");
  const [offset, setOffset] = useState(0);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const retry = useRetryEInvoice();

  const query = useQuery({
    queryKey: [...EINVOICING_KEY, "documents", status, offset],
    queryFn: () => fetchEInvoiceDocuments({ status: status || undefined, offset }),
  });
  const rows = query.data?.data ?? [];
  const total = query.data?.total ?? 0;

  function sendAgain(document: EInvoiceDocument) {
    setRetryingId(document.id);
    retry.mutate(document.id, {
      onSuccess: () =>
        show({
          variant: "success",
          title: t("finance.einvoicing.documents.retried", { number: document.invoice_number }),
        }),
      onError: (error) =>
        show({
          variant: "error",
          title: t("finance.einvoicing.documents.retryError"),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        }),
      onSettled: () => setRetryingId(null),
    });
  }

  const statusOptions: SelectOption<EInvoiceStatus | "">[] = [
    { value: "", label: t("finance.common.allStatuses") },
    ...EINVOICE_STATUSES.map((value) => ({
      value,
      label: t(`finance.einvoicing.status.${value}`),
    })),
  ];

  const columns: DataGridColumn<EInvoiceDocument>[] = [
    {
      id: "number",
      header: t("finance.einvoicing.documents.columns.document"),
      renderCell: (row) => (
        <bdi dir="ltr">
          {row.erpnext_docname}
          {row.document_kind === "credit_note"
            ? ` (${t("finance.einvoicing.documents.creditNoteOf", { invoice: row.original_docname })})`
            : ""}
        </bdi>
      ),
    },
    {
      id: "student",
      header: t("finance.common.student"),
      renderCell: (row) =>
        row.student_id && row.student_name ? (
          <Link to={`/portal/finance/students/${row.student_id}`}>{row.student_name}</Link>
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span className="einvoice-status__pill" data-tone={einvoiceStatusTone(row.status)}>
          {t(`finance.einvoicing.status.${row.status}`)}
        </span>
      ),
    },
    {
      id: "attempts",
      header: t("finance.einvoicing.documents.columns.attempts"),
      align: "end",
      renderCell: (row) => row.attempts,
    },
    {
      id: "last",
      header: t("finance.einvoicing.documents.columns.lastAttempt"),
      renderCell: (row) =>
        row.last_attempt_at
          ? formatDate(new Date(row.last_attempt_at), { dateStyle: "medium", timeStyle: "short" })
          : "—",
    },
    {
      id: "error",
      header: t("finance.einvoicing.documents.columns.error"),
      renderCell: (row) =>
        row.last_error ? (
          <span className="einvoices-error" title={row.last_error}>
            {row.last_error}
          </span>
        ) : (
          "—"
        ),
    },
    ...(canRetry
      ? [
          {
            id: "actions",
            header: t("finance.einvoicing.documents.columns.actions"),
            renderCell: (row: EInvoiceDocument) =>
              row.status === "failed" || row.status === "validated" ? (
                <Button
                  type="button"
                  variant="tertiary"
                  loading={retryingId === row.id}
                  disabled={retryingId !== null && retryingId !== row.id}
                  aria-label={t("finance.einvoicing.documents.retryFor", {
                    number: row.invoice_number,
                  })}
                  onClick={() => sendAgain(row)}
                >
                  {t("finance.einvoicing.documents.retry")}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  const from = total === 0 ? 0 : offset + 1;
  const to = offset + rows.length;

  return (
    <>
      <div className="einvoices-header">
        <div>
          <h1>{t("finance.einvoicing.documents.title")}</h1>
          <p>{t("finance.einvoicing.documents.intro")}</p>
        </div>
        <Link to="/portal/finance/settings/einvoicing">
          <Button type="button" variant="secondary">
            {t("finance.einvoicing.documents.settings")}
          </Button>
        </Link>
      </div>

      {query.data && query.data.counts.length > 0 ? (
        <ul className="einvoices-counts" aria-label={t("finance.einvoicing.documents.counts")}>
          {query.data.counts.map((count) => (
            <li key={count.status}>
              <span className="einvoice-status__pill" data-tone={einvoiceStatusTone(count.status)}>
                {t(`finance.einvoicing.status.${count.status}`)}: {count.count}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="einvoices-toolbar">
        <Select
          label={t("finance.common.status")}
          options={statusOptions}
          value={status}
          onChange={(next) => {
            setStatus(next);
            setOffset(0);
          }}
        />
      </div>

      <DataGrid
        caption={t("finance.einvoicing.documents.title")}
        hideCaption
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        loading={query.isPending}
        empty={
          query.isError
            ? t("finance.einvoicing.documents.loadError")
            : status === "failed"
              ? t("finance.einvoicing.documents.noneFailed")
              : t("finance.einvoicing.documents.empty")
        }
      />

      <div className="einvoices-pagination">
        <p className="einvoices-pagination__range" aria-live="polite">
          {total > 0 ? t("finance.einvoicing.documents.range", { from, to, total }) : null}
        </p>
        <Button
          variant="secondary"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - EINVOICE_PAGE_SIZE))}
        >
          {t("finance.common.previous")}
        </Button>
        <Button
          variant="secondary"
          disabled={to >= total}
          onClick={() => setOffset(offset + EINVOICE_PAGE_SIZE)}
        >
          {t("finance.common.next")}
        </Button>
      </div>
    </>
  );
}
