import { Card } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";
import { excelRows, majorAmount } from "../export/excel";
import { ExportExcelButton, FinanceDataGrid, useIsolate, useMoney } from "../shared";

import type { ExcelColumn } from "../export/excel";
import type { components } from "@studafy/api-client";
import type { DataGridColumn } from "@studafy/ui";
import type { TFunction } from "i18next";

type Report = components["schemas"]["FinanceCarryOverReport"];
type Bucket = Report["buckets"][number];
type Row = Report["rows"][number];

/** A bucket's column title: "Opening balance", the academic year's name, or "Earlier years". */
export function bucketLabel(bucket: Bucket, t: TFunction): string {
  if (bucket.kind === "opening") return t("finance.carryOver.openingBucket");
  if (bucket.kind === "unknown") return t("finance.carryOver.unknownBucket");
  return bucket.name ?? t("finance.carryOver.unknownBucket");
}

function amountIn(row: Pick<Row, "amounts">, key: string): { amount: string; minor: number } {
  const found = row.amounts.find((amount) => amount.key === key);
  return { amount: found?.amount ?? "", minor: found?.amount_minor ?? 0 };
}

/**
 * Year-end summary (`GET /api/finance/carry-over/summary`): per family (or a student in no family),
 * what is still unpaid from each earlier academic year and from the opening balances, apart from
 * this year's charges. Nothing moves in the ledger; this is where each debt comes from. Downloads as
 * Excel, one column per year.
 */
export default function CarryOverReportPanel() {
  const { t } = useTranslation();
  const isolate = useIsolate();
  const { money } = useMoney();
  const query = useQuery({
    queryKey: ["finance", "reports", "carry-over"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/carry-over/summary");
      if (!data) throw new Error("The report returned no data.");
      return data as Report;
    },
  });

  const report = query.data;
  const buckets = report?.buckets ?? [];
  const rows = report?.rows ?? [];

  const columns: DataGridColumn<Row>[] = [
    {
      id: "family",
      header: t("finance.carryOver.family"),
      renderCell: (row) => row.family_name,
    },
    {
      id: "students",
      header: t("finance.carryOver.students"),
      renderCell: (row) =>
        row.students.map((student) => `${student.name} (${student.admission_number})`).join(", "),
    },
    ...buckets.map((bucket): DataGridColumn<Row> => ({
      id: `bucket-${bucket.key}`,
      header: bucketLabel(bucket, t),
      align: "end",
      renderCell: (row) => {
        const { amount, minor } = amountIn(row, bucket.key);
        return minor > 0 ? money(amount, row.currency) : "—";
      },
    })),
    {
      id: "total",
      header: t("finance.carryOver.total"),
      align: "end",
      renderCell: (row) => <strong>{money(row.total, row.currency)}</strong>,
    },
  ];

  const excelColumns: ExcelColumn<Row>[] = [
    { header: t("finance.carryOver.family"), cell: (row) => row.family_name },
    {
      header: t("finance.carryOver.students"),
      cell: (row) => row.students.map((student) => student.name).join(", "),
    },
    {
      header: t("finance.common.admissionNumber"),
      cell: (row) => row.students.map((student) => student.admission_number).join(", "),
    },
    { header: t("finance.common.currency"), cell: (row) => row.currency },
    ...buckets.map((bucket): ExcelColumn<Row> => ({
      header: bucketLabel(bucket, t),
      cell: (row) => majorAmount(amountIn(row, bucket.key).minor, row.currency_minor_unit),
    })),
    {
      header: t("finance.carryOver.total"),
      cell: (row) => majorAmount(row.total_minor, row.currency_minor_unit),
    },
  ];

  return (
    <Card as="section" aria-label={t("financeReports.reports.center.tabs.carryOver")}>
      <Card.Body>
        <p>
          {report?.active_year
            ? t("finance.carryOver.description", { year: isolate(report.active_year.name) })
            : t("finance.carryOver.descriptionNoYear")}
        </p>

        {query.isPending ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.reports.table.running")}
          </p>
        ) : query.isError ? (
          <p role="alert" className="reports-panel__error">
            {t("finance.carryOver.error")}
          </p>
        ) : rows.length === 0 ? (
          <p className="reports-panel__idle">{t("finance.carryOver.empty")}</p>
        ) : (
          <div className="reports-panel__results">
            <FinanceDataGrid
              caption={t("finance.carryOver.caption")}
              columns={columns}
              rows={rows}
              getRowId={(row) => `${row.family_id ?? row.students[0]?.id ?? ""}:${row.currency}`}
              getRowLabel={(row) => row.family_name}
              empty={t("finance.carryOver.empty")}
            />
            <ul className="reports-panel__totals" aria-label={t("finance.carryOver.total")}>
              {(report?.totals ?? []).map((total) => (
                <li key={total.currency}>
                  {t("finance.carryOver.grandTotal", {
                    amount: money(total.total, total.currency),
                  })}
                </li>
              ))}
            </ul>
            <div className="reports-panel__downloads">
              <ExportExcelButton
                filenameBase="previous-years-balance"
                sheetName={t("financeReports.reports.center.tabs.carryOver")}
                build={() => ({ rows: excelRows(excelColumns, rows), truncated: false })}
              />
            </div>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}
