import { Card, DataGrid } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { useTranslation } from "../../../lib/i18n";
import { excelRows, majorAmount } from "../export/excel";
import { ExcelExportButton } from "../export/ExcelExportButton";

import type { ExcelColumn } from "../export/excel";
import type { components } from "@studafy/api-client";
import type { DataGridColumn } from "@studafy/ui";

type Row = components["schemas"]["OutstandingByClassRow"];

interface ClassLine {
  key: string;
  grade: string;
  section: string;
  currency: string;
  minorUnit: number;
  students: number;
  invoices: number;
  outstandingMinor: number;
  overdueMinor: number;
  isTotal: boolean;
}

function money(minor: number, unit: number, currency: string): string {
  return `${(minor / 10 ** unit).toFixed(unit)} ${currency}`;
}

/** The API's rows as lines, then one total line per currency (never summed across currencies). */
export function outstandingLines(
  rows: readonly Row[],
  names: { arabic: boolean; unplaced: string; total: string },
): ClassLine[] {
  const lines = rows.map((row, index): ClassLine => ({
    key: `${row.section_id ?? "none"}:${row.currency}:${index}`,
    grade: row.grade_level_id
      ? (names.arabic && row.grade_name_ar) || row.grade_name || ""
      : names.unplaced,
    section: row.section_id ? (names.arabic && row.section_name_ar) || row.section_name || "" : "",
    currency: row.currency,
    minorUnit: row.currency_minor_unit,
    students: row.students,
    invoices: row.invoices,
    outstandingMinor: row.outstanding_minor,
    overdueMinor: row.overdue_minor,
    isTotal: false,
  }));
  const totals = new Map<string, ClassLine>();
  for (const line of lines) {
    const total = totals.get(line.currency) ?? {
      ...line,
      key: `total:${line.currency}`,
      grade: names.total,
      section: "",
      students: 0,
      invoices: 0,
      outstandingMinor: 0,
      overdueMinor: 0,
      isTotal: true,
    };
    total.students += line.students;
    total.invoices += line.invoices;
    total.outstandingMinor += line.outstandingMinor;
    total.overdueMinor += line.overdueMinor;
    totals.set(line.currency, total);
  }
  return [...lines, ...totals.values()];
}

/**
 * What is still owed per grade and section (`GET /api/finance/reports/outstanding-by-class`), from
 * the invoices the school issued and each student's section this school year, so it runs while
 * ERPNext is down. Students in no section are grouped on their own line. Downloads as Excel.
 */
export default function OutstandingByClassReportPanel() {
  const { t, i18n } = useTranslation();
  const query = useQuery({
    queryKey: ["finance", "reports", "outstanding-by-class"],
    queryFn: async () => {
      const { data } = await api.GET("/api/finance/reports/outstanding-by-class");
      if (!data) throw new Error("The report returned no data.");
      return (data.rows ?? []) as Row[];
    },
  });

  const lines = outstandingLines(query.data ?? [], {
    arabic: i18n.language.startsWith("ar"),
    unplaced: t("financeReports.reports.outstandingByClass.unplaced"),
    total: t("financeReports.reports.outstandingByClass.total"),
  });

  const columns: DataGridColumn<ClassLine>[] = [
    {
      id: "grade",
      header: t("financeReports.reports.outstandingByClass.grade"),
      renderCell: (row) => (row.isTotal ? <strong>{row.grade}</strong> : row.grade),
    },
    {
      id: "section",
      header: t("financeReports.reports.outstandingByClass.section"),
      renderCell: (row) => row.section || "—",
    },
    {
      id: "students",
      header: t("financeReports.reports.outstandingByClass.students"),
      align: "end",
      renderCell: (row) => row.students,
    },
    {
      id: "invoices",
      header: t("financeReports.reports.outstandingByClass.invoices"),
      align: "end",
      renderCell: (row) => row.invoices,
    },
    {
      id: "outstanding",
      header: t("financeReports.reports.outstandingByClass.outstanding"),
      align: "end",
      renderCell: (row) => money(row.outstandingMinor, row.minorUnit, row.currency),
    },
    {
      id: "overdue",
      header: t("financeReports.reports.outstandingByClass.overdue"),
      align: "end",
      renderCell: (row) => money(row.overdueMinor, row.minorUnit, row.currency),
    },
  ];

  const excelColumns: ExcelColumn<ClassLine>[] = [
    { header: t("financeReports.reports.outstandingByClass.grade"), cell: (row) => row.grade },
    { header: t("financeReports.reports.outstandingByClass.section"), cell: (row) => row.section },
    { header: t("finance.common.currency"), cell: (row) => row.currency },
    {
      header: t("financeReports.reports.outstandingByClass.students"),
      cell: (row) => row.students,
    },
    {
      header: t("financeReports.reports.outstandingByClass.invoices"),
      cell: (row) => row.invoices,
    },
    {
      header: t("financeReports.reports.outstandingByClass.outstanding"),
      cell: (row) => majorAmount(row.outstandingMinor, row.minorUnit),
    },
    {
      header: t("financeReports.reports.outstandingByClass.overdue"),
      cell: (row) => majorAmount(row.overdueMinor, row.minorUnit),
    },
  ];

  return (
    <Card as="section" aria-label={t("financeReports.reports.center.tabs.outstandingByClass")}>
      <Card.Body>
        <p>{t("financeReports.reports.outstandingByClass.description")}</p>

        {query.isPending ? (
          <p role="status" className="reports-panel__idle">
            {t("financeReports.reports.table.running")}
          </p>
        ) : query.isError ? (
          <p role="alert" className="reports-panel__error">
            {t("financeReports.reports.outstandingByClass.error")}
          </p>
        ) : lines.length === 0 ? (
          <p className="reports-panel__idle">
            {t("financeReports.reports.outstandingByClass.empty")}
          </p>
        ) : (
          <div className="reports-panel__results">
            <DataGrid
              caption={t("financeReports.reports.outstandingByClass.caption")}
              columns={columns}
              rows={lines}
              getRowId={(row) => row.key}
              getRowLabel={(row) => `${row.grade} ${row.section}`.trim()}
              empty={t("financeReports.reports.outstandingByClass.empty")}
            />
            <div className="reports-panel__downloads">
              <ExcelExportButton
                filenameBase="outstanding-by-class"
                sheetName={t("financeReports.reports.center.tabs.outstandingByClass")}
                build={() => ({ rows: excelRows(excelColumns, lines), truncated: false })}
              />
            </div>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}
