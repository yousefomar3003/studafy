import { PERMISSIONS } from "@studafy/constants";
import { Button, useToast } from "@studafy/ui";
import { useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { buildXlsx, downloadXlsx } from "../../../lib/xlsx-write";
import { EXCEL_ROW_CAP, excelFilename } from "../export/excel";

import { ExcelIcon, PrintIcon } from "./icons";

import type { ExcelTable } from "../export/excel";

export interface ExportExcelButtonProps {
  /** File name before today's date and the extension, e.g. "overdue-families". Not translated. */
  filenameBase: string;
  /** Leaves today's date out of the file name (for a file already named by its own dates). */
  undated?: boolean;
  /** The sheet's tab name, already translated. */
  sheetName: string;
  /** Fetches (or reads) the rows to write, header first; called on click. */
  build: () => Promise<ExcelTable> | ExcelTable;
  disabled?: boolean;
  /**
   * Formats every column as text, so a code such as an admission number "00123" keeps its leading
   * zeros when the file is filled in and read back (an import template).
   */
  textColumns?: boolean;
  /**
   * Only when one page offers several different files (payroll's register, bank file and social
   * security report): name the file. Everywhere else the button says "Export to Excel".
   */
  label?: string;
}

/**
 * The one Excel button in finance: same label, icon and place (a list's toolbar, or a document's
 * header) on every page. It writes what the page shows: headers in the reader's language, the
 * sheet right to left in Arabic, amounts as numbers. While the file is built the button shows a
 * spinner; a failure says so in a toast, and a file cut at the row cap warns which rows are
 * missing. Hidden from a viewer without `report:export`, the report center's own gate.
 */
export function ExportExcelButton({
  filenameBase,
  undated,
  sheetName,
  build,
  disabled,
  label,
  textColumns,
}: ExportExcelButtonProps) {
  const { t, i18n } = useTranslation();
  const { show } = useToast();
  const permissions = usePermissions();
  const [busy, setBusy] = useState(false);

  if (!permissions.has(PERMISSIONS.REPORT_EXPORT)) return null;

  async function handleClick() {
    setBusy(true);
    try {
      const table = await build();
      downloadXlsx(
        buildXlsx({
          name: sheetName,
          rows: table.rows,
          rightToLeft: i18n.dir() === "rtl",
          textColumns,
        }),
        undated ? `${filenameBase}.xlsx` : excelFilename(filenameBase),
      );
      if (table.truncated) {
        show({
          variant: "warning",
          title: t("finance.excelExport.truncated", { rows: EXCEL_ROW_CAP }),
        });
      }
    } catch {
      show({ variant: "error", title: t("finance.excelExport.error") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="secondary"
      loading={busy}
      disabled={disabled}
      leadingIcon={busy ? undefined : <ExcelIcon />}
      onClick={() => void handleClick()}
    >
      {label ?? t("finance.actions.exportExcel")}
    </Button>
  );
}

/**
 * The one Print button: prints the page as it is (each page's print stylesheet hides the app
 * around it), which is also how a document is saved as a PDF.
 */
export function PrintButton({
  disabled,
  onPrint = () => window.print(),
}: {
  disabled?: boolean;
  /** Defaults to the browser's print dialog for this page. */
  onPrint?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      variant="secondary"
      disabled={disabled}
      leadingIcon={<PrintIcon />}
      onClick={onPrint}
    >
      {t("finance.actions.print")}
    </Button>
  );
}
