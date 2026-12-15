import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, DataGrid, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { isXlsxFile, xlsxToCsv } from "../../../lib/xlsx";
import { buildXlsx, downloadXlsx } from "../../../lib/xlsx-write";

import {
  fetchOpeningImport,
  fetchOpeningImports,
  fetchTemplateStudents,
  isImportRunning,
  OPENING_IMPORTS_KEY,
  useConfirmOpeningBalances,
  useRetryOpeningBalances,
  useUploadOpeningBalances,
} from "./queries";

import type { OpeningBalanceImport, OpeningBalanceRow } from "./queries";
import type { DataGridColumn } from "@studafy/ui";
import type { ChangeEvent } from "react";

/** The template's columns, in the order the sheet lists them; the API reads en or ar headers. */
const TEMPLATE_HEADERS = [
  "admissionNumber",
  "studentName",
  "amount",
  "description",
  "dueDate",
] as const;

function apiErrorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

/**
 * Student opening balances: download the template (every student, amounts blank), upload it back,
 * check the preview row by row, confirm. The billing worker then posts each row to ERPNext as an
 * opening invoice; this polls the import until every row has its outcome. Uploading the same sheet
 * again finds each balance already there and adds nothing.
 */
export function StudentBalancesPanel() {
  const { t, i18n } = useTranslation();
  const { formatDate } = useFormatters();
  const { show } = useToast();
  const canEdit = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const fileInput = useRef<HTMLInputElement>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const history = useQuery({ queryKey: OPENING_IMPORTS_KEY, queryFn: fetchOpeningImports });
  const current = useQuery({
    queryKey: [...OPENING_IMPORTS_KEY, currentId],
    queryFn: () => fetchOpeningImport(currentId!),
    enabled: currentId !== null,
    refetchInterval: (query) =>
      query.state.data && isImportRunning(query.state.data.status) ? 2000 : false,
  });
  const upload = useUploadOpeningBalances();
  const confirm = useConfirmOpeningBalances();
  const retry = useRetryOpeningBalances();

  async function downloadTemplate() {
    setDownloading(true);
    try {
      const template = await fetchTemplateStudents();
      const header = TEMPLATE_HEADERS.map((key) => t(`finance.openingBalances.template.${key}`));
      downloadXlsx(
        buildXlsx({
          name: t("finance.openingBalances.template.sheet"),
          rows: [
            header,
            ...template.students.map((student) => [student.admission_number, student.name]),
          ],
          rightToLeft: i18n.dir() === "rtl",
          textColumns: true,
        }),
        "opening-balances.xlsx",
      );
    } catch (error) {
      show({
        variant: "error",
        title: t("finance.openingBalances.templateError"),
        description: apiErrorDescription(error),
      });
    } finally {
      setDownloading(false);
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let csv: string;
    try {
      csv = isXlsxFile(file)
        ? xlsxToCsv(new Uint8Array(await file.arrayBuffer()))
        : await file.text();
    } catch {
      show({ variant: "error", title: t("finance.openingBalances.unreadable") });
      return;
    }
    upload.mutate(
      { file_name: file.name, csv },
      {
        onSuccess: (detail) => setCurrentId(detail.id),
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.openingBalances.uploadError"),
            description: apiErrorDescription(error),
          }),
      },
    );
  }

  const detail = current.data;
  const rowColumns: DataGridColumn<OpeningBalanceRow>[] = [
    {
      id: "line",
      header: t("finance.openingBalances.columns.line"),
      renderCell: (r) => r.line_number,
    },
    {
      id: "admission",
      header: t("finance.common.admissionNumber"),
      renderCell: (row) => row.admission_number ?? "—",
    },
    {
      id: "name",
      header: t("finance.common.student"),
      renderCell: (row) => row.student_name ?? "—",
    },
    {
      id: "amount",
      header: t("finance.common.amount"),
      align: "end",
      renderCell: (row) =>
        row.amount ? `${row.amount} ${detail?.currency ?? ""}` : (row.amount_text ?? "—"),
    },
    {
      id: "description",
      header: t("finance.common.description"),
      renderCell: (row) => row.description || "—",
    },
    {
      id: "due",
      header: t("finance.openingBalances.columns.originalDue"),
      renderCell: (row) => row.original_due_date ?? row.due_date_text ?? "—",
    },
    {
      id: "result",
      header: t("finance.common.status"),
      renderCell: (row) => {
        if (row.action === "error") {
          return (
            <span className="opening-balances__issue">
              {t(`finance.openingBalances.issues.${row.issue ?? "unknown"}`)}
            </span>
          );
        }
        if (row.action === "exists") return t("finance.openingBalances.action.exists");
        if (row.outcome === "failed") {
          return (
            <span className="opening-balances__issue">
              {t("finance.openingBalances.outcome.failed")}
            </span>
          );
        }
        if (row.outcome) return t(`finance.openingBalances.outcome.${row.outcome}`);
        return t("finance.openingBalances.action.create");
      },
    },
  ];

  const historyColumns: DataGridColumn<OpeningBalanceImport>[] = [
    {
      id: "date",
      header: t("finance.common.date"),
      renderCell: (row) => (
        <Button type="button" variant="tertiary" onClick={() => setCurrentId(row.id)}>
          {formatDate(new Date(row.created_at))}
        </Button>
      ),
    },
    {
      id: "file",
      header: t("finance.openingBalances.columns.file"),
      renderCell: (row) =>
        row.source === "manual"
          ? t("finance.openingBalances.manualSource")
          : (row.file_name ?? "—"),
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => t(`finance.openingBalances.status.${row.status}`),
    },
    {
      id: "counts",
      header: t("finance.openingBalances.columns.counts"),
      renderCell: (row) =>
        t("finance.openingBalances.countsShort", {
          created: row.created_count,
          existed: row.already_existed_count + row.exists_rows,
          failed: row.failed_count,
        }),
    },
    {
      id: "total",
      header: t("finance.common.total"),
      align: "end",
      renderCell: (row) => `${row.total_amount} ${row.currency}`,
    },
  ];

  return (
    <div className="opening-balances__panel">
      <Card as="section" aria-labelledby="opening-balances-upload">
        <Card.Body>
          <h2 id="opening-balances-upload">{t("finance.openingBalances.uploadHeading")}</h2>
          <ol className="opening-balances__steps">
            <li>{t("finance.openingBalances.step1")}</li>
            <li>{t("finance.openingBalances.step2")}</li>
            <li>{t("finance.openingBalances.step3")}</li>
          </ol>
          <div className="opening-balances__actions">
            <Button
              type="button"
              variant="secondary"
              loading={downloading}
              onClick={() => void downloadTemplate()}
            >
              {t("finance.openingBalances.downloadTemplate")}
            </Button>
            {canEdit ? (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  hidden
                  aria-label={t("finance.openingBalances.upload")}
                  onChange={(event) => void handleFile(event)}
                />
                <Button
                  type="button"
                  loading={upload.isPending}
                  onClick={() => fileInput.current?.click()}
                >
                  {t("finance.openingBalances.upload")}
                </Button>
              </>
            ) : null}
          </div>
        </Card.Body>
      </Card>

      {detail ? (
        <section className="opening-balances__preview" aria-labelledby="opening-balances-preview">
          <h2 id="opening-balances-preview">
            {detail.status === "validated"
              ? t("finance.openingBalances.previewHeading")
              : t("finance.openingBalances.resultHeading")}
          </h2>
          <p aria-live="polite">
            {detail.status === "validated"
              ? t("finance.openingBalances.previewSummary", {
                  create: detail.create_rows,
                  exists: detail.exists_rows,
                  errors: detail.error_rows,
                  total: `${detail.total_amount} ${detail.currency}`,
                })
              : t(`finance.openingBalances.statusLine.${detail.status}`, {
                  created: detail.created_count,
                  existed: detail.already_existed_count + detail.exists_rows,
                  failed: detail.failed_count,
                  pending: detail.pending_count,
                })}
          </p>
          {detail.status === "validated" && detail.error_rows > 0 ? (
            <p className="opening-balances__issue">{t("finance.openingBalances.errorRowsNote")}</p>
          ) : null}
          <div className="opening-balances__actions">
            {canEdit && detail.status === "validated" ? (
              <Button
                type="button"
                disabled={detail.create_rows === 0}
                loading={confirm.isPending}
                onClick={() =>
                  confirm.mutate(detail.id, {
                    onSuccess: () =>
                      show({
                        variant: "success",
                        title: t("finance.openingBalances.confirmedToast"),
                      }),
                    onError: (error) =>
                      show({
                        variant: "error",
                        title: t("finance.openingBalances.confirmError"),
                        description: apiErrorDescription(error),
                      }),
                  })
                }
              >
                {t("finance.openingBalances.confirm", { count: detail.create_rows })}
              </Button>
            ) : null}
            {canEdit && (detail.status === "failed" || detail.failed_count > 0) ? (
              <Button
                type="button"
                variant="secondary"
                loading={retry.isPending}
                onClick={() =>
                  retry.mutate(detail.id, {
                    onError: (error) =>
                      show({
                        variant: "error",
                        title: t("finance.openingBalances.retryError"),
                        description: apiErrorDescription(error),
                      }),
                  })
                }
              >
                {t("finance.openingBalances.retry")}
              </Button>
            ) : null}
          </div>
          <DataGrid
            caption={t("finance.openingBalances.previewHeading")}
            columns={rowColumns}
            rows={detail.rows}
            getRowId={(row) => row.id}
            getRowLabel={(row) => row.admission_number ?? String(row.line_number)}
            empty={t("finance.openingBalances.noRows")}
          />
        </section>
      ) : null}

      <section aria-labelledby="opening-balances-history">
        <h2 id="opening-balances-history">{t("finance.openingBalances.historyHeading")}</h2>
        <DataGrid
          caption={t("finance.openingBalances.historyHeading")}
          columns={historyColumns}
          rows={history.data ?? []}
          getRowId={(row) => row.id}
          getRowLabel={(row) => row.file_name ?? row.id}
          loading={history.isPending}
          empty={
            history.isError
              ? t("finance.openingBalances.loadError")
              : t("finance.openingBalances.noHistory")
          }
        />
      </section>
    </div>
  );
}
