import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  ERROR_CODES,
  JOB_NAMES,
  MATERIAL_PAGE_RENDER_JOB_OPTIONS,
  QUEUE_NAMES,
  materialPageImageKey,
  materialPageRenderJobId,
} from "@studafy/constants";
import { Queue } from "bullmq";
import { z } from "zod";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { requireAuth } from "../../../middleware/authContext";
import { getLocalizedMessage } from "../../../middleware/locale";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { requireFeature } from "../../features/middleware";
import { DOWNLOAD_PRESIGN_TTL_SECONDS } from "../../storage/download-service";
import { resolveCitedPage } from "../ask/page-images";
import { AI_FEATURE_ROUTE } from "../gate/token-budget";

import type { Database } from "../../../db/client";
import type { StorageService } from "../../../lib/storage";
import type { SupportedLocale } from "../../../middleware/locale";
import type { AppEnv } from "../../../middleware/requestId";
import type { RedisClient } from "../../../redis";
import type { Context } from "hono";

/**
 * The page an Ask AI answer cites, as a picture:
 * `GET /api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image`.
 *
 * The app shows it under the answer -- "From <material>, page N" -- so a math or physics answer
 * comes with the book's own figure, which the model cannot draw. Who may see which page is
 * `ask/page-images.ts`'s rule (the same one a material-scoped Ask AI question grounds on); this
 * route turns its verdict into one of three answers:
 *
 *   - `ready`: a short-lived signed GET URL for the image (the download gateway's 5-minute TTL).
 *     A picture material's own file; for a PDF, the rendered page.
 *   - `pending`: a PDF page not rendered yet. The first ask enqueues one `render-material-page` job
 *     on the derivations queue, under a deterministic job id, so any number of students and polls
 *     for the same page queue one render. The app polls a few times, `retry_after_seconds` apart,
 *     then gives up quietly.
 *   - `unavailable`: a material type with no page picture (PPTX, DOCX, text), or a page the worker
 *     could not render (corrupt file, past the per-material cap), or no render queue/storage in
 *     this deployment. The app then shows nothing.
 *
 * A material the student cannot use in Ask AI, or a page none of its text sits on, is 404.
 *
 * Reads only, plus the render enqueue: no model call and no token spend, so it sits behind the
 * Ask AI feature check (`ai_tutor`) like the chat history, not behind the token budget. The
 * `aiStudentSelfGate` mounted in app.ts keeps the path's student the caller's own -- parents and
 * staff get 403, as on every per-student AI route. Rate limiting is the global per-user bucket every
 * authenticated route has (config/rateLimits.ts); the work behind a request is bounded by the job
 * dedupe and the per-material page cap, not by the request rate.
 */

/** How long the app waits before asking again about a page that is still rendering. */
export const PAGE_IMAGE_RETRY_AFTER_SECONDS = 2;

/**
 * Where a page render stands, read from the kept BullMQ job (MATERIAL_PAGE_RENDER_JOB_OPTIONS keeps
 * it for a while after it ends): null when no job is held for the page.
 */
export type PageRenderState = "pending" | "rendered" | "skipped" | "failed" | null;

/** The derivations-queue seam the route needs. A test hands in a fake; production uses BullMQ. */
export interface PageRenderQueue {
  state(jobId: string): Promise<PageRenderState>;
  enqueue(
    jobId: string,
    data: { schoolId: string; materialId: string; page: number },
  ): Promise<void>;
}

function bullmqRenderQueue(redis: RedisClient): PageRenderQueue {
  const queue = new Queue(QUEUE_NAMES.DERIVATIONS, { connection: redis as never });
  return {
    async state(jobId) {
      const job = await queue.getJob(jobId);
      if (!job) return null;
      const state = await job.getState();
      if (state === "completed") {
        const outcome = (job.returnvalue as { outcome?: unknown } | null)?.outcome;
        return outcome === "rendered" ? "rendered" : "skipped";
      }
      if (state === "failed") return "failed";
      return "pending";
    },
    async enqueue(jobId, data) {
      // An id BullMQ already holds makes this a no-op, which is the dedupe.
      await queue.add(JOB_NAMES.RENDER_MATERIAL_PAGE, data, {
        ...MATERIAL_PAGE_RENDER_JOB_OPTIONS,
        jobId,
      });
    },
  };
}

const paramsSchema = z.object({
  studentId: z
    .string()
    .uuid()
    .openapi({
      param: { name: "studentId", in: "path" },
      description: "The student whose Ask AI answer cites the page.",
    }),
  materialId: z
    .string()
    .uuid()
    .openapi({
      param: { name: "materialId", in: "path" },
      description: "The cited material: a citation's `material_id`.",
    }),
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .openapi({
      param: { name: "page", in: "path" },
      description: "The cited page, 1-based: a citation's `page_number`.",
      example: 12,
    }),
});

const pageImageResponseSchema = z
  .discriminatedUnion("status", [
    z.object({
      status: z.literal("ready"),
      /** A signed GET URL for the image. Short-lived: fetch it now, ask again later. */
      url: z.string().url(),
      expires_at: z.string().datetime(),
      material_title: z.string().nullable(),
      page: z.number().int().min(1),
    }),
    z.object({
      status: z.literal("pending"),
      /** Ask again after this many seconds. */
      retry_after_seconds: z.number().int().positive(),
    }),
    z.object({
      status: z.literal("unavailable"),
    }),
  ])
  .openapi("AskAiPageImage");

const pageImageRoute = createRoute({
  method: "get",
  path: "/api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image",
  tags: ["AI"],
  operationId: "getAskAiCitedPageImage",
  summary: "Get the picture of a page an Ask AI answer cites",
  description:
    "The cited page of a study material as an image, to show under an Ask AI answer with the " +
    "book's own figures. `ready` carries a signed GET URL valid for a few minutes: for a PDF the " +
    "rendered page, for a picture material the picture itself. `pending` means a PDF page is " +
    "being rendered: ask again after `retry_after_seconds`. `unavailable` means this material " +
    "type has no page picture (slides, documents, text) or the page could not be rendered. Only " +
    "a material the student's Ask AI answers can cite is served, and only a page its text sits " +
    "on; anything else answers 404 RESOURCE_NOT_FOUND. Draws no LLM tokens and is not " +
    "quota-metered.",
  security: [{ bearerAuth: [] }],
  request: { params: paramsSchema },
  responses: standardResponses(
    { 200: { description: "Where the page picture stands.", schema: pageImageResponseSchema } },
    [400, 401, 402, 403, 404, 422, 429, 500],
  ),
});

function tenantFrom(c: Context<AppEnv>): {
  schoolId: string;
  userId: string;
  requestId?: string;
} {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

export function aiPageImageRoutes(deps: {
  database: Database;
  storage?: StorageService | null;
  redis?: RedisClient | null;
  /** Test seam for the derivations queue; defaults to a BullMQ producer on `redis`. */
  renderQueue?: PageRenderQueue | null;
}): OpenAPIHono<AppEnv> {
  const { database, storage = null } = deps;
  const renderQueue =
    deps.renderQueue !== undefined
      ? deps.renderQueue
      : deps.redis
        ? bullmqRenderQueue(deps.redis)
        : null;
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  routes.use(
    "/api/ai/students/:studentId/materials/:materialId/pages/:page/image",
    requireFeature("ai_tutor", AI_FEATURE_ROUTE),
  );

  routes.openapi(pageImageRoute, async (c) => {
    const auth = requireAuth(c);
    const { studentId, materialId, page } = c.req.valid("param");
    const locale = (c.get("locale") ?? "en") as SupportedLocale;

    const source = await withTenantTx(database, tenantFrom(c), (tx) =>
      resolveCitedPage(tx, { schoolId: auth.schoolId, studentId, materialId, page }),
    );
    if (source.kind === "not_found") {
      throw new CodedHttpException(
        404,
        ERROR_CODES.RESOURCE_NOT_FOUND,
        getLocalizedMessage(ERROR_CODES.RESOURCE_NOT_FOUND, locale),
      );
    }
    if (source.kind === "unavailable" || !storage) {
      return c.json({ status: "unavailable" as const }, 200);
    }

    const ready = async (key: string) => {
      const signed = await storage.presign(key, "GET", undefined, DOWNLOAD_PRESIGN_TTL_SECONDS);
      return c.json(
        {
          status: "ready" as const,
          url: signed.url,
          expires_at: signed.expiresAt.toISOString(),
          material_title: source.title,
          page,
        },
        200,
      );
    };

    // A picture material is its own page: serve it as it is.
    if (source.kind === "raster") return ready(source.storageKey);

    const key = materialPageImageKey(auth.schoolId, materialId, page);
    if (await storage.exists(key)) return ready(key);
    if (!renderQueue) return c.json({ status: "unavailable" as const }, 200);

    const jobId = materialPageRenderJobId(auth.schoolId, materialId, page);
    const state = await renderQueue.state(jobId);
    // Ended without an image: unrenderable (or rendered, then gone -- which only a deleted
    // material's pages are, and that material already answered 404 above). The kept job holds
    // this answer until it ages out, then the next ask renders again.
    if (state === "skipped" || state === "failed" || state === "rendered") {
      return c.json({ status: "unavailable" as const }, 200);
    }
    if (state === null) {
      await renderQueue.enqueue(jobId, { schoolId: auth.schoolId, materialId, page });
    }
    return c.json(
      { status: "pending" as const, retry_after_seconds: PAGE_IMAGE_RETRY_AFTER_SECONDS },
      200,
    );
  });

  return routes;
}
