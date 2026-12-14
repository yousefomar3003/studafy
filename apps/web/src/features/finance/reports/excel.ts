import { reportDisplayColumns, reportExcelRows } from "./erp-report";

import type { XlsxCell } from "../../../lib/xlsx-write";
import type { FinanceReportResponse } from "../queries";
import type { TFunction } from "i18next";

export interface ReportSheet {
  name: string;
  rows: XlsxCell[][];
}

/**
 * A report the page already ran, as one spreadsheet sheet: the same columns the preview grid shows
 * (ERPNext's, plus the student, family and class on the aging report), amounts as numbers.
 */
export function reportSheet(
  report: FinanceReportResponse,
  name: string,
  t: TFunction,
): ReportSheet {
  const columns = reportDisplayColumns(report, {
    columnFallback: (number) => t("financeReports.reports.table.columnFallback", { number }),
    student: t("financeReports.reports.table.student"),
    family: t("financeReports.reports.table.family"),
    className: t("financeReports.reports.table.class"),
  });
  return { name, rows: reportExcelRows(columns, report.rows.length) };
}
