import { PERMISSIONS } from "@studafy/constants";
import { Button, useToast } from "@studafy/ui";
import { useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { buildXlsx, downloadXlsx } from "../../../lib/xlsx-write";

import { EXCEL_ROW_CAP, excelFilename } from "./excel";

import type { ExcelTable } from "./excel";

export interface ExcelExportButtonProps {
  /** File name before today's date and the extension, e.g. "overdue-families". Not translated. */
  filenameBase: string;
  /** Leaves today's date out of the file name (for a file already named by its own dates). */
  undated?: boolean;
  /** The sheet's tab name, already translated. */
  sheetName: string;
  /** Fetches (or reads) the rows to write, header first; called on click. */
  build: () => Promise<ExcelTable> | ExcelTable;
  disabled?: boolean;
  /** Button text; defaults to "Download Excel". */
  label?: string;
}

/**
 * One button that writes an Excel file of what the page shows: headers in the reader's language,
 * the sheet right to left when the app is in Arabic, amounts as numbers. Hidden from a viewer
 * without `report:export`, the same gate as the report center's downloads.
 */
export function ExcelExportButton({
  filenameBase,
  undated,
  sheetName,
  build,
  disabled,
  label,
}: ExcelExportButtonProps) {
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
        buildXlsx({ name: sheetName, rows: table.rows, rightToLeft: i18n.dir() === "rtl" }),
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
      onClick={() => void handleClick()}
    >
      {label ?? t("finance.excelExport.button")}
    </Button>
  );
}
