import type { TransactionSql } from "postgres";

/**
 * The cited page of an Ask AI answer, as a picture (the page-image route).
 *
 * The model cannot draw, so a math or physics answer has no figure; but it cites the school's own
 * material by page, and that page has the book's real figure on it. This module decides, under the
 * student's own RLS context, whether that page may be shown and where its picture comes from:
 *
 *   - a PDF: page N rendered on demand by the derivations worker (render-material-page) into
 *     materialPageImageKey -- @studafy/constants material-page-images.ts;
 *   - a picture material (a photo of a worksheet): the picture itself, which is its only page;
 *   - anything else (PPTX, DOCX, text, an assignment source with no file of its own): not available.
 *
 * ## Authorization
 *
 * Exactly the rule a material-scoped Ask AI question grounds on (retrieval/search.ts groundable,
 * summary/materials.ts loadSummaryMaterial), so a page is shown only from a material the student's
 * own answers could cite:
 *
 *   - the material is visible to the caller under the materials RLS policy (`withTenantTx` arms the
 *     school and the user): a class material only in a class they can read, a personal AI source
 *     only to its owner (000232) -- and, belt and braces, only when its owner is the path's student;
 *   - it is a student's own source, or its class has AI materials on (000196);
 *   - it finished its pipeline (`ready`: scanned clean and ingested);
 *   - and a chunk of it carries that page number. That is both the page-range check (a page past the
 *     document's end has no chunk) and the guarantee that only a page the materials could cite is
 *     ever rendered: a student cannot use the route to render arbitrary pages of a book.
 *
 * Every failed condition reads as "not found": another school's material, one in a class the
 * student cannot read and one that does not exist are indistinguishable (the download gateway's
 * posture, storage/download-service.ts).
 */

/**
 * Picture materials served as their own page image. The materials upload class's image types
 * (storage/content-classes.ts material.file) plus BMP, which the derivations worker also decodes.
 * Not SVG (script-capable) and not TIFF (no mobile decoder).
 */
export const PAGE_IMAGE_RASTER_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

/** The PDF MIME types the derivations worker renders (derivation.worker.ts PDF_MIME_TYPES). */
export const PAGE_IMAGE_PDF_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/x-pdf",
  "text/pdf",
]);

export type CitedPageSource =
  /** Hidden from this caller, not ready, not AI-groundable, or the page is not one it cites. */
  | { kind: "not_found" }
  /** Visible, but not a type with a page picture. */
  | { kind: "unavailable"; title: string | null }
  /** A picture material: serve its own file. */
  | { kind: "raster"; title: string | null; storageKey: string }
  /** A PDF: serve (or render) the page image. */
  | { kind: "pdf"; title: string | null };

interface CitedPageRow {
  title: string | null;
  mime_type: string;
  storage_key: string | null;
  ingest_status: string;
  ai_enabled: boolean;
  page_cited: boolean;
}

/**
 * Resolve where the picture of `page` of `materialId` comes from, for `studentId`. `tx` must be the
 * caller's own tenant transaction (`withTenantTx` with their user id): the materials policy is the
 * row-scope check.
 */
export async function resolveCitedPage(
  tx: TransactionSql,
  params: { schoolId: string; studentId: string; materialId: string; page: number },
): Promise<CitedPageSource> {
  const { schoolId, studentId, materialId, page } = params;
  const [row] = await tx<CitedPageRow[]>`
    SELECT m.title, m.mime_type, m.storage_key, m.ingest_status::text AS ingest_status,
           (m.source_kind = 'personal' OR COALESCE(cl.ai_materials_enabled, false)) AS ai_enabled,
           EXISTS (
             SELECT 1 FROM app.material_chunks AS ch
             WHERE ch.material_id = m.id AND ch.school_id = m.school_id
               AND ch.page_number = ${page}
           ) AS page_cited
    FROM app.materials AS m
    LEFT JOIN app.classes AS cl ON cl.id = m.class_id AND cl.school_id = m.school_id
    WHERE m.id = ${materialId}::uuid AND m.school_id = ${schoolId}::uuid
      AND (m.source_kind <> 'personal' OR m.owner_student_id = ${studentId}::uuid)
  `;
  if (!row || row.ingest_status !== "ready" || !row.ai_enabled || !row.page_cited) {
    return { kind: "not_found" };
  }

  const title = row.title;
  if (row.storage_key === null) return { kind: "unavailable", title };
  if (PAGE_IMAGE_PDF_MIME_TYPES.has(row.mime_type)) return { kind: "pdf", title };
  if (PAGE_IMAGE_RASTER_MIME_TYPES.has(row.mime_type)) {
    return { kind: "raster", title, storageKey: row.storage_key };
  }
  return { kind: "unavailable", title };
}
