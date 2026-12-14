import type { XlsxCell } from "../../../lib/xlsx-write";
import type { FinancePartyLabel, FinanceReportResponse, ReportColumn } from "../queries";
import type { ReactNode } from "react";

/**
 * Generic "render every column ERPNext sent back" support for the report center's preview grid.
 * `finance/queries.ts` only exports narrow, report-specific extractors (`agingBuckets`,
 * `reportSummaryCards`, …) for the dashboard tiles — this is the report center's own generic
 * counterpart, kept feature-local rather than added to that shared file for the same "each feature
 * folder owns its own data-fetching file" reason `StudentPickerField`'s doc comment gives.
 */

function isReportColumn(value: unknown): value is ReportColumn {
  return value !== null && typeof value === "object";
}

/** Every column ERPNext described, in display order. Not every array entry is necessarily a
 * well-formed column object — anything else is dropped rather than rendered as a guess. */
export function reportColumns(report: FinanceReportResponse): ReportColumn[] {
  return report.columns.filter(isReportColumn);
}

/** A report row's raw value for one column. ERPNext query reports return rows either positionally
 * (array, matched by column order) or by fieldname (dict) depending on the report's own
 * implementation — both are read the same way here, mirroring `finance/queries.ts`'s own
 * `cellValue`. */
function rawCellValue(row: unknown, column: ReportColumn, columnIndex: number): unknown {
  if (Array.isArray(row)) {
    // `columnIndex` is drawn only from this report's own column list, never external input — the
    // same bounded-key shape `finance/queries.ts`'s own `cellValue` documents this rule for.
    // eslint-disable-next-line security/detect-object-injection
    return row[columnIndex];
  }
  if (row !== null && typeof row === "object") {
    const key = column.fieldname ?? String(columnIndex);
    // `key` comes from this report's own column list, never external input — same rule as above.
    // eslint-disable-next-line security/detect-object-injection
    return (row as Record<string, unknown>)[key];
  }
  return undefined;
}

/**
 * The display string for one cell. Currency columns prefer the API's own `currency_display`
 * string (JOD's fixed 3-decimal convention, already formatted server-side) over formatting the raw
 * number again client-side; every other column falls back to the raw value's string form, and a
 * missing value renders as an em dash rather than "undefined" or a blank cell that reads as an
 * error.
 */
export function cellDisplay(
  report: FinanceReportResponse,
  rowIndex: number,
  column: ReportColumn,
  columnIndex: number,
): string {
  if (column.fieldtype === "Currency" && column.fieldname) {
    // eslint-disable-next-line security/detect-object-injection -- `rowIndex` iterates this report's own `rows`, `fieldname` is drawn from its own `columns`
    const formatted = report.presentation.currency_display[rowIndex]?.[column.fieldname];
    if (formatted) return formatted;
  }
  // eslint-disable-next-line security/detect-object-injection -- `rowIndex` iterates this report's own `rows`
  const raw = rawCellValue(report.rows[rowIndex], column, columnIndex);
  if (raw === null || raw === undefined || raw === "") return "—";
  return String(raw);
}

/** Right-aligns numeric-shaped columns; everything else reads left-to-right (or right-to-left,
 * under the report's own `dir`) like text. */
export function columnAlign(column: ReportColumn): "end" | "start" {
  return column.fieldtype === "Currency" ||
    column.fieldtype === "Int" ||
    column.fieldtype === "Float"
    ? "end"
    : "start";
}

// ---------------------------------------------------------------------------
// Display columns: ERPNext's own, plus the student, family and class behind each Customer
// ---------------------------------------------------------------------------

/** One column as the preview grid and the Excel download both show it. */
export interface ReportDisplayColumn {
  id: string;
  header: string;
  align: "start" | "end";
  /** The grid's text for a row (an em dash when empty). */
  display: (rowIndex: number) => ReactNode;
  /** The spreadsheet's cell for a row: a number for an amount, else text. */
  excel: (rowIndex: number) => XlsxCell;
}

const NUMERIC_FIELDTYPES = new Set(["Currency", "Int", "Float", "Percent"]);

/**
 * Every column ERPNext sent, in its order; on a report that names its Customers (`party_labels`,
 * the aging report), the student, family and class follow the Customer column, since ERPNext knows
 * a student only by admission number. `headers` gives those three columns' translated headers.
 */
export function reportDisplayColumns(
  report: FinanceReportResponse,
  headers: {
    columnFallback: (number: number) => string;
    student: string;
    family: string;
    className: string;
  },
  renderLink?: (label: FinancePartyLabel, kind: "student" | "family") => ReactNode,
): ReportDisplayColumn[] {
  const columns = reportColumns(report);
  const result: ReportDisplayColumn[] = [];
  columns.forEach((column, columnIndex) => {
    result.push({
      id: column.fieldname ?? `col-${columnIndex}`,
      header: column.label ?? column.fieldname ?? headers.columnFallback(columnIndex + 1),
      align: columnAlign(column),
      display: (rowIndex) => cellDisplay(report, rowIndex, column, columnIndex),
      excel: (rowIndex) => {
        // eslint-disable-next-line security/detect-object-injection -- `rowIndex` iterates this report's own `rows`
        const raw = rawCellValue(report.rows[rowIndex], column, columnIndex);
        if (raw === null || raw === undefined) return "";
        if (column.fieldtype && NUMERIC_FIELDTYPES.has(column.fieldtype)) {
          const number = typeof raw === "number" ? raw : Number(raw);
          if (Number.isFinite(number)) return number;
        }
        return typeof raw === "object" ? JSON.stringify(raw) : String(raw);
      },
    });

    if (column.fieldname !== "party" || !report.party_labels) return;
    const labels = report.party_labels;
    const labelFor = (rowIndex: number): FinancePartyLabel | undefined => {
      // eslint-disable-next-line security/detect-object-injection -- `rowIndex` iterates this report's own `rows`
      const party = rawCellValue(report.rows[rowIndex], column, columnIndex);
      // eslint-disable-next-line security/detect-object-injection -- keyed by this report's own Customer names
      return typeof party === "string" ? labels[party] : undefined;
    };
    result.push(
      {
        id: "studafy-student",
        header: headers.student,
        align: "start",
        display: (rowIndex) => {
          const label = labelFor(rowIndex);
          if (!label) return "—";
          return renderLink ? renderLink(label, "student") : label.student_name;
        },
        excel: (rowIndex) => labelFor(rowIndex)?.student_name ?? "",
      },
      {
        id: "studafy-family",
        header: headers.family,
        align: "start",
        display: (rowIndex) => {
          const label = labelFor(rowIndex);
          if (!label?.family_id) return "—";
          return renderLink ? renderLink(label, "family") : (label.family_name ?? "—");
        },
        excel: (rowIndex) => labelFor(rowIndex)?.family_name ?? "",
      },
      {
        id: "studafy-class",
        header: headers.className,
        align: "start",
        display: (rowIndex) => labelFor(rowIndex)?.class_label ?? "—",
        excel: (rowIndex) => labelFor(rowIndex)?.class_label ?? "",
      },
    );
  });
  return result;
}

/** The report as spreadsheet rows: the header, then one row per report row. */
export function reportExcelRows(
  columns: readonly ReportDisplayColumn[],
  rowCount: number,
): XlsxCell[][] {
  return [
    columns.map((column) => column.header),
    ...Array.from({ length: rowCount }, (_, rowIndex) =>
      columns.map((column) => column.excel(rowIndex)),
    ),
  ];
}
