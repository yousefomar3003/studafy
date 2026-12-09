/**
 * A study material's rendered page images: "the page an Ask AI answer cites", shown under the
 * answer like a screenshot of the book, figures included.
 *
 * The derivations worker renders one PDF page on demand (the API enqueues it the first time a
 * student asks for that cited page) and stores it here; the API signs a short-lived URL for it.
 * The key is a pure function of the material and the page, so no column records it: the API and
 * the workers read this one definition, and every cleanup path finds a material's pages by
 * listing {@link materialPageImagePrefix}.
 *
 * The keys sit inside the canonical `permanent/<schoolId>/<objectId>/<filename>` scheme (see
 * apps/api/src/lib/storage/keys.ts) with the material id as the object id -- the folder the
 * material's thumbnail.jpg and preview.jpg already use (000093). The material's own file lives
 * under a per-upload object id instead (QA-009), so nothing a user uploads is written under a
 * material id's folder.
 */

/**
 * How many distinct pages of one material may be rendered. An answer cites a few pages and
 * students of one class tend to ask about the same ones, so this is rarely reached; it bounds the
 * storage and render work one long book can cost. A page past the cap is "not available".
 */
export const MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL = 40;

/** Every rendered page of one material is under this prefix. */
export function materialPageImagePrefix(schoolId: string, materialId: string): string {
  return `permanent/${schoolId}/${materialId}/page-`;
}

/** The JPEG of one rendered page (1-based, like a citation's page number). */
export function materialPageImageKey(schoolId: string, materialId: string, page: number): string {
  return `${materialPageImagePrefix(schoolId, materialId)}${page}.jpg`;
}

// permanent/<school uuid>/<material uuid>/page-<1..999999>.jpg
const PAGE_IMAGE_KEY =
  /^permanent\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/page-([1-9][0-9]{0,5})\.jpg$/;

/**
 * The material and page a key names when it is shaped like one of `schoolId`'s rendered pages,
 * else null. The shape alone does not prove the object is one: a user's own upload named
 * "page-3.jpg" sits under a per-upload uuid that looks the same, so a caller decides what a match
 * means by checking the material id against the database.
 */
export function parseMaterialPageImageKey(
  key: string,
  schoolId: string,
): { materialId: string; page: number } | null {
  const match = PAGE_IMAGE_KEY.exec(key);
  if (!match || match[1] !== schoolId) return null;
  return { materialId: match[2]!, page: Number(match[3]) };
}

/**
 * BullMQ options for one `render-material-page` job. A kept job is the dedupe: while it is held,
 * adding the same job id again is a no-op, and the API reads its outcome to tell "still rendering"
 * from "this page cannot be rendered". So a completed job (rendered, or skipped as unrenderable or
 * past the cap) is kept a day -- an unrenderable page is retried at most daily -- and a job that
 * failed on infrastructure errors (S3, the database) only an hour, so an outage heals on its own.
 * Plain object for the same reason as INGESTION_JOB_OPTIONS (queues.ts): no BullMQ dependency here.
 */
export const MATERIAL_PAGE_RENDER_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2_000 },
  removeOnComplete: { age: 24 * 60 * 60 },
  removeOnFail: { age: 60 * 60 },
} as const;

/**
 * The BullMQ job id of one page render. Deterministic, so a page cited by many answers at once (a
 * whole class asking about the same homework) queues one render: BullMQ ignores an add whose id it
 * already holds. Hyphen-separated: BullMQ reserves ':' in custom ids.
 */
export function materialPageRenderJobId(
  schoolId: string,
  materialId: string,
  page: number,
): string {
  return `page-${schoolId}-${materialId}-${page}`;
}
