// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";

import { parseCsv } from "./csv";
import { prepareImport } from "./data-transfer";
import { buildImportTemplateXlsx } from "./import-template";
import { xlsxSheetsToCsv, xlsxToCsv } from "./xlsx";

import type { ImportField } from "./data-transfer";
import type { TFunction } from "i18next";

const FIELDS: ImportField[] = [
  { key: "display_name", label: "Name", required: true, maxLength: 200, example: "Sara Haddad" },
  { key: "phone", label: "Phone", required: true, type: "phone", example: "+962 79 123 4567" },
  { key: "hire_date", label: "Hire date", type: "date", example: "2026-09-01" },
  { key: "status", label: "Status", options: ["pending", "active"], example: "active" },
];

// The keys themselves, with any interpolation values, so the test reads what went where.
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

describe("buildImportTemplateXlsx", () => {
  const bytes = buildImportTemplateXlsx(FIELDS, "teachers", t, false);

  test("the import reads its first sheet: the header row of field keys, and no rows to delete", () => {
    expect(parseCsv(xlsxToCsv(bytes))).toEqual([["display_name", "phone", "hire_date", "status"]]);
  });

  test("its columns are Text, so a typed phone keeps its + and leading zero; fixed values are a list", () => {
    const sheet = strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]!);
    expect(sheet.match(/<col [^>]*style="2"/g)).toHaveLength(FIELDS.length);
    expect(sheet).toContain('<dataValidation type="list"');
    expect(sheet).toContain('sqref="D2:D1001"');
    expect(sheet).toContain("<formula1>&quot;pending,active&quot;</formula1>");
    const styles = strFromU8(unzipSync(bytes)["xl/styles.xml"]!);
    expect(styles).toContain('numFmtId="49"');
  });

  test("the second sheet explains every column, with an example", () => {
    const sheets = [...xlsxSheetsToCsv(bytes).entries()];
    expect(sheets.map(([name]) => name)).toEqual([
      "teachers",
      // The real name is "How to fill"; this stand-in key is cut to Excel's 31 characters.
      "dataTransfer.import.template.he",
    ]);
    const help = parseCsv(sheets[1]![1]);
    expect(help[1]).toEqual([
      "display_name",
      "Name",
      "dataTransfer.import.template.yes",
      'dataTransfer.import.template.formats.textMax {"max":200}',
      "Sara Haddad",
    ]);
    expect(help[2]?.[4]).toBe("+962 79 123 4567");
    expect(help[4]?.[3]).toContain("pending, active");
  });

  test("a filled-in copy imports: what the template asks for is what the import accepts", () => {
    const filled =
      "display_name,phone,hire_date,status\nSara Haddad,+962 79 123 4567,2026-09-01,active\nOmar Ali,0791234567,,pending\n";
    const result = prepareImport(filled, {
      fields: FIELDS,
      toRecord: (values) => values,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rows.every((row) => row.issues.length === 0)).toBe(true);
      expect(result.rows[1]?.record).toMatchObject({ phone: "0791234567" });
    }
  });
});
