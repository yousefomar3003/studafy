import { api } from "../../../../lib/api";

import type { components } from "@studafy/api-client";

export type StructureImport = components["schemas"]["StructureImport"];
export type StructureImportRow = components["schemas"]["StructureImportRow"];
export type StructureSheet = StructureImportRow["sheet"];
export type StructureImportSummary = components["schemas"]["StructureImportSummary"];

export const STRUCTURE_IMPORT_HISTORY_KEY = ["structure-import", "history"] as const;

export function structureImportDetailKey(importId: string) {
  return [...STRUCTURE_IMPORT_HISTORY_KEY, "detail", importId] as const;
}

export const STRUCTURE_SHEETS: readonly StructureSheet[] = [
  "grades",
  "sections",
  "subjects",
  "teaching",
];

/** Sheet names the upload recognises: the template's, and the Arabic a school may rename them to. */
const SHEET_NAMES: Readonly<Record<StructureSheet, readonly string[]>> = {
  grades: ["grades", "الصفوف"],
  sections: ["sections", "الشعب"],
  subjects: ["subjects", "المواد"],
  teaching: ["teaching", "التدريس"],
};

/** The workbook's structure sheets as CSV text; other sheets (Instructions, Example) are left out. */
export function structureSheets(
  sheets: ReadonlyMap<string, string>,
): Partial<Record<StructureSheet, string>> {
  const found: Partial<Record<StructureSheet, string>> = {};
  for (const [name, csv] of sheets) {
    const wanted = name.trim().toLocaleLowerCase();
    const sheet = STRUCTURE_SHEETS.find((key) => SHEET_NAMES[key].includes(wanted));
    if (sheet && found[sheet] === undefined) found[sheet] = csv;
  }
  return found;
}

/** `GET /api/imports/structure/template` — the Excel template. */
export async function fetchStructureTemplate(): Promise<Blob> {
  const { data } = await api.GET("/api/imports/structure/template", { parseAs: "blob" });
  if (!data) throw new Error("Template unavailable");
  return data as unknown as Blob;
}

/** `POST /api/imports/structure/upload` — classifies the rows; writes nothing to the structure. */
export async function uploadStructureImport(input: {
  fileName: string;
  academicYearId: string | null;
  sheets: Partial<Record<StructureSheet, string>>;
}): Promise<StructureImport> {
  const { data } = await api.POST("/api/imports/structure/upload", {
    body: {
      file_name: input.fileName,
      ...(input.academicYearId ? { academic_year_id: input.academicYearId } : {}),
      sheets: input.sheets,
    },
  });
  if (!data) throw new Error("Upload returned no data.");
  return data as StructureImport;
}

/** `POST /api/imports/structure/{importId}/confirm` — creates what is still missing. */
export async function confirmStructureImport(
  importId: string,
  idempotencyKey: string,
): Promise<StructureImport> {
  const { data } = await api.POST("/api/imports/structure/{importId}/confirm", {
    params: { path: { importId } },
    body: { idempotency_key: idempotencyKey },
  });
  if (!data) throw new Error("Confirm returned no data.");
  return data as StructureImport;
}

/** `GET /api/imports/structure` — newest first, keyset-paginated. */
export async function fetchStructureImportHistoryPage(
  cursor: string | undefined,
): Promise<{ imports: StructureImportSummary[]; next_cursor: string | null }> {
  const { data } = await api.GET("/api/imports/structure", {
    params: { query: { limit: 20, ...(cursor ? { cursor } : {}) } },
  });
  if (!data) throw new Error("Structure import history returned no data.");
  return { imports: data.imports as StructureImportSummary[], next_cursor: data.next_cursor };
}

/** `GET /api/imports/structure/{importId}` — one import with all its rows. */
export async function fetchStructureImport(importId: string): Promise<StructureImport> {
  const { data } = await api.GET("/api/imports/structure/{importId}", {
    params: { path: { importId } },
  });
  if (!data) throw new Error("Import not found.");
  return data as StructureImport;
}
