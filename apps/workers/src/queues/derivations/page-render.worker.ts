/**
 * On-demand render of one PDF page (derivations queue, `render-material-page`).
 *
 * The AI model cannot draw, so a math or physics answer has no figure. But an Ask AI answer cites
 * the school's own material by page, and that page has the book's real figure on it. The API
 * (GET /api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image) enqueues this job
 * the first time a student asks for a cited page that is not rendered yet; the student's app shows
 * a skeleton and polls until the image is there.
 *
 * The render is the first-page preview's, page N instead of page 1: the same unpdf +
 * @napi-rs/canvas path at scale 2, fit within 1280px, JPEG (derivation.worker.ts
 * renderPdfPageJpeg). It is written to materialPageImageKey -- `permanent/<schoolId>/<materialId>/
 * page-<n>.jpg`, next to the material's thumbnail and preview -- so no column records it.
 *
 * ## Bounds
 *
 *  - Only a `ready` PDF material with a stored file renders. Anything else (a raster, which the API
 *    serves as-is; PPTX/DOCX; an assignment source with no file of its own) is a skip.
 *  - The page must exist in the PDF (its own page count is the last word; the API has already
 *    checked that a chunk of the material cites the page).
 *  - At most MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL pages of one material are kept. Counted by listing
 *    the material's page prefix, so with two jobs in flight the cap can be passed by one -- a soft
 *    cap, which is all a storage bound needs.
 *  - The job id is deterministic (materialPageRenderJobId), so concurrent asks for one page queue
 *    one render, and a duplicate or retried job finds the page already there and stops.
 *
 * ## Deletes racing the render
 *
 * The material is read again after the image is written. If it was deleted in between, its delete
 * has already listed (and freed) its pages without this one, so the job removes what it just
 * wrote. Anything that still slips through is a page whose material no longer exists, which the
 * orphan sweep reports like any other leftover file (billing/storage-orphan-sweep.ts).
 *
 * Failure posture matches the preview's: content problems (not a PDF, corrupt, missing, too big,
 * page out of range, cap reached) resolve to a skip the API reports as "not available"; only
 * infrastructure errors (S3, the database) throw so BullMQ retries them.
 */

import {
  MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL,
  materialPageImageKey,
  materialPageImagePrefix,
} from "@studafy/constants";
import { z } from "zod";

import { leaseDatabase } from "../../db/pool";
import { withSystemTenantTx } from "../../db/tenant-tx";

import {
  DerivationSkipError,
  PDF_MIME_TYPES,
  readObject,
  renderPdfPageJpeg,
} from "./derivation.worker";

import type { MaterialDerivationConfig } from "./derivation.worker";
import type { Job } from "bullmq";
import type { Sql } from "postgres";

/** One `render-material-page` job. The worker reads storage_key/mime_type from the row. */
export const renderMaterialPageJobDataSchema = z.object({
  schoolId: z.string().uuid(),
  materialId: z.string().uuid(),
  // A citation's page number; the PDF's own page count bounds it again below.
  page: z.number().int().min(1).max(100_000),
});

export type RenderMaterialPageJobData = z.infer<typeof renderMaterialPageJobDataSchema>;

/**
 * `rendered`: the page image exists (written now, or found from an earlier run). `skipped`: it
 * will not exist -- the API reads this outcome back from the kept job and answers "not available"
 * instead of letting the app poll a page that will never come.
 */
export type PageRenderResult =
  | { processed: true; outcome: "rendered" }
  | { processed: true; outcome: "skipped"; reason: string }
  | { processed: false; reason: string };

interface RenderableMaterialRow {
  storage_key: string | null;
  mime_type: string;
  ingest_status: string;
}

async function loadMaterial(
  sql: Sql,
  schoolId: string,
  materialId: string,
): Promise<RenderableMaterialRow | undefined> {
  return withSystemTenantTx(sql, { schoolId }, async (tx) => {
    const [row] = await tx<RenderableMaterialRow[]>`
      SELECT storage_key, mime_type, ingest_status::text AS ingest_status
      FROM app.materials
      WHERE id = ${materialId}::uuid AND school_id = ${schoolId}::uuid
    `;
    return row;
  });
}

/**
 * Process one `render-material-page` job. `config` is the derivation job's (injected, so the
 * processor runs in a test against a disposable database and an in-memory fake S3).
 */
export async function processMaterialPageRender(
  job: Job,
  config: MaterialDerivationConfig,
): Promise<PageRenderResult> {
  const parsed = renderMaterialPageJobDataSchema.safeParse(job.data);
  if (!parsed.success) return { processed: false, reason: "invalid job data" };
  const { schoolId, materialId, page } = parsed.data;

  const s3 = config.s3;
  const bucket = config.bucket;
  if (!s3 || !bucket) throw new Error("derivation storage is not configured");

  const sqlLease = leaseDatabase(config.sql ?? config.databaseUrl, {
    databaseCaCert: config.databaseCaCert,
  });
  const sql = sqlLease.sql;
  const skipped = (reason: string): PageRenderResult => ({
    processed: true,
    outcome: "skipped",
    reason,
  });

  try {
    const material = await loadMaterial(sql, schoolId, materialId);
    if (!material || material.ingest_status !== "ready") return skipped("material is not ready");
    if (!material.storage_key || !PDF_MIME_TYPES.has(material.mime_type)) {
      return skipped("material is not a PDF");
    }

    const key = materialPageImageKey(schoolId, materialId, page);
    const existing = await s3.listKeys({
      Bucket: bucket,
      Prefix: materialPageImagePrefix(schoolId, materialId),
    });
    if (existing.includes(key)) return { processed: true, outcome: "rendered" };
    if (existing.length >= MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL) {
      return skipped("page image limit reached for this material");
    }

    const jpeg = await renderPdfPageJpeg(await readObject(s3, bucket, material.storage_key), page);
    await s3.putObject({ Bucket: bucket, Key: key, Body: jpeg, ContentType: "image/jpeg" });

    // The material may have been deleted while this rendered; its delete freed the pages it could
    // list, which did not include this one yet.
    const after = await loadMaterial(sql, schoolId, materialId);
    if (!after) {
      await s3.deleteObject({ Bucket: bucket, Key: key });
      return skipped("material was deleted");
    }

    return { processed: true, outcome: "rendered" };
  } catch (error) {
    if (error instanceof DerivationSkipError) return skipped(error.message);
    throw error;
  } finally {
    await sqlLease.release();
  }
}
