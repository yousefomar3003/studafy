import { buildXlsxWorkbook } from "./xlsx-write";

import type { ImportField } from "./data-transfer";
import type { TFunction } from "i18next";

/**
 * The Excel template an import's "Download template" gives (any `ImportSpec`): two sheets.
 *
 * 1. The data sheet, named after the import: the header row (each field's key, which the import
 *    matches in any language), bold and frozen, and no rows. Every column is formatted as Text, so
 *    what a school types stays as typed (a phone keeps its "+" and leading zero, an ID is never
 *    turned into a number, a date is not reformatted), and a field with fixed values is a dropdown.
 *    The import reads this sheet: it comes first.
 * 2. "How to fill", in the reader's language: one line per column with what it is, whether it is
 *    required, the format or allowed values, and an example.
 */
export function buildImportTemplateXlsx(
  fields: readonly ImportField[],
  sheetName: string,
  t: TFunction,
  rightToLeft: boolean,
): Uint8Array {
  const formatOf = (field: ImportField): string => {
    if (field.options) {
      return t("dataTransfer.import.template.formats.options", {
        options: field.options.join(", "),
      });
    }
    const type = field.type ?? "text";
    if (type === "text" && field.maxLength !== undefined) {
      return t("dataTransfer.import.template.formats.textMax", { max: field.maxLength });
    }
    return t(`dataTransfer.import.template.formats.${type}`);
  };

  const help = [
    [
      t("dataTransfer.import.template.column"),
      t("dataTransfer.import.template.meaning"),
      t("dataTransfer.import.template.required"),
      t("dataTransfer.import.template.format"),
      t("dataTransfer.import.template.example"),
    ],
    ...fields.map((field) => [
      field.key,
      field.label,
      field.required ? t("dataTransfer.import.template.yes") : t("dataTransfer.import.template.no"),
      formatOf(field),
      field.example ?? "",
    ]),
    [],
    [t("dataTransfer.import.template.note")],
  ];

  return buildXlsxWorkbook([
    {
      name: sheetName,
      rows: [fields.map((field) => field.key)],
      textColumns: true,
      lists: fields.flatMap((field, column) =>
        field.options ? [{ column, values: field.options }] : [],
      ),
      rightToLeft,
    },
    { name: t("dataTransfer.import.template.helpSheet"), rows: help, rightToLeft },
  ]);
}
