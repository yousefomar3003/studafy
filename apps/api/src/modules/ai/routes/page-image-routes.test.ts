/**
 * The Ask AI cited-page image route over a fake database, storage and render queue.
 *
 * Covers the route's own decisions: which answer (ready / pending / unavailable / 404) each
 * material state gets, that the render is enqueued once under its deterministic job id, and that
 * the material lookup is scoped to the caller's school and, for a personal source, to the path's
 * student. The row-scope half of the authorization -- RLS hiding another class's or another
 * student's material -- needs a real database and is in page-image-routes.integration.test.ts.
 */

import { OpenAPIHono } from "@hono/zod-openapi";
import {
  ERROR_CODES,
  ROLES,
  materialPageImageKey,
  materialPageRenderJobId,
} from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { errorHandlerMiddleware } from "../../../middleware/errorHandler";
import { openApiValidationHook } from "../../../openapi/hook";
import { AUTH_CHANNELS } from "../../auth/channels";
import { aiSubscriberFeatureService, fakeFeatureService } from "../../features/__tests__/fakes";

import { aiPageImageRoutes, PAGE_IMAGE_RETRY_AFTER_SECONDS } from "./page-image-routes";

import type { PageRenderQueue, PageRenderState } from "./page-image-routes";
import type { Database } from "../../../db/client";
import type { StorageService } from "../../../lib/storage";
import type { Logger } from "../../../logger";
import type { AuthContext } from "../../../middleware/authContext";
import type { AppEnv } from "../../../middleware/requestId";
import type { FeatureService } from "../../features/service";
import type { TransactionSql } from "postgres";

const SCHOOL_ID = "00000000-0000-4000-8000-000000000001";
const STUDENT_ID = "00000000-0000-4000-8000-000000000002";
const USER_ID = "00000000-0000-4000-8000-000000000003";
const MATERIAL_ID = "00000000-0000-4000-8000-000000000050";
const ORIGINAL_KEY = `permanent/${SCHOOL_ID}/00000000-0000-4000-8000-000000000099/worksheet.png`;

const silentLogger: Logger = {
  level: "info",
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  child: () => silentLogger,
};

const auth: AuthContext = {
  userId: USER_ID,
  schoolId: SCHOOL_ID,
  roles: [ROLES.STUDENT],
  channel: AUTH_CHANNELS.API,
  jti: "jti-1",
  exp: Math.floor(Date.now() / 1000) + 900,
  entitlementsVer: 1,
  subscriptionStatus: "active",
};

interface MaterialRow {
  title: string | null;
  mime_type: string;
  storage_key: string | null;
  ingest_status: string;
  ai_enabled: boolean;
  page_cited: boolean;
}

const readyPdf: MaterialRow = {
  title: "Physics Unit 2",
  mime_type: "application/pdf",
  storage_key: `permanent/${SCHOOL_ID}/00000000-0000-4000-8000-000000000098/physics.pdf`,
  ingest_status: "ready",
  ai_enabled: true,
  page_cited: true,
};

/** Fake postgres.js pool answering the material lookup with `row`; records each query. */
function fakeDatabase(row: MaterialRow | undefined) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const rows = (list: unknown[]) =>
    Object.assign(Promise.resolve(list), { execute: () => Promise.resolve() });
  const tx = ((strings: TemplateStringsArray, ...params: unknown[]) => {
    const sql = strings.join("\u0000");
    queries.push({ sql, params });
    if (sql.includes("FROM app.materials")) return rows(row ? [row] : []);
    return rows([]);
  }) as unknown as TransactionSql;
  (tx as unknown as { unsafe: unknown }).unsafe = async () => undefined;
  const database = Object.assign((() => undefined) as unknown as Database, {
    begin: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  });
  return { database, queries };
}

function fakeStorage(keys: string[] = []): StorageService & { presigned: string[] } {
  const objects = new Set(keys);
  const presigned: string[] = [];
  return {
    presigned,
    ttlSeconds: 900,
    check: async () => true,
    presign: (key, method, _type, ttl) => {
      presigned.push(`${method} ${key} ${ttl}`);
      return {
        url: `https://storage.example/${key}?signed`,
        expiresAt: new Date("2026-12-09T10:05:00Z"),
      };
    },
    exists: async (key) => objects.has(key),
    size: async () => 0,
    head: async () => null,
    checksumSha256: async () => "a".repeat(64),
    copy: async () => undefined,
    remove: async () => undefined,
    async *list() {
      // Not used by this route.
    },
  };
}

function fakeQueue(state: PageRenderState = null) {
  const enqueued: { jobId: string; data: unknown }[] = [];
  const queue: PageRenderQueue = {
    state: async () => state,
    enqueue: async (jobId, data) => {
      enqueued.push({ jobId, data });
    },
  };
  return { queue, enqueued };
}

function buildApp(options: {
  row: MaterialRow | undefined;
  storage?: StorageService | null;
  queue?: PageRenderQueue | null;
  features?: FeatureService;
}) {
  const db = fakeDatabase(options.row);
  const app = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  app.use("*", async (c, next) => {
    c.set("auth", auth);
    c.set("locale", "en");
    c.set("features", options.features ?? aiSubscriberFeatureService());
    await next();
  });
  app.route(
    "/",
    aiPageImageRoutes({
      database: db.database,
      storage: options.storage === undefined ? fakeStorage() : options.storage,
      renderQueue: options.queue === undefined ? fakeQueue().queue : options.queue,
    }),
  );
  app.onError(errorHandlerMiddleware(silentLogger));
  return { app, db };
}

const path = (page: number | string, materialId = MATERIAL_ID) =>
  `/api/ai/students/${STUDENT_ID}/materials/${materialId}/pages/${page}/image`;

describe("GET /api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image", () => {
  test("serves an already rendered PDF page as a short-lived signed URL", async () => {
    const key = materialPageImageKey(SCHOOL_ID, MATERIAL_ID, 7);
    const storage = fakeStorage([key]);
    const { queue, enqueued } = fakeQueue();
    const { app } = buildApp({ row: readyPdf, storage, queue });

    const res = await app.request(path(7));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ready",
      url: `https://storage.example/${key}?signed`,
      expires_at: "2026-12-09T10:05:00.000Z",
      material_title: "Physics Unit 2",
      page: 7,
    });
    // Signed for GET with the download gateway's 5-minute TTL; no render queued.
    expect(storage.presigned).toEqual([`GET ${key} 300`]);
    expect(enqueued).toEqual([]);
  });

  test("queues one render under the page's deterministic job id and answers pending", async () => {
    const { queue, enqueued } = fakeQueue(null);
    const { app } = buildApp({ row: readyPdf, queue });

    const res = await app.request(path(3));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "pending",
      retry_after_seconds: PAGE_IMAGE_RETRY_AFTER_SECONDS,
    });
    expect(enqueued).toEqual([
      {
        jobId: materialPageRenderJobId(SCHOOL_ID, MATERIAL_ID, 3),
        data: { schoolId: SCHOOL_ID, materialId: MATERIAL_ID, page: 3 },
      },
    ]);
  });

  test("a poll while the render is queued or running enqueues nothing more", async () => {
    const { queue, enqueued } = fakeQueue("pending");
    const { app } = buildApp({ row: readyPdf, queue });

    const res = await app.request(path(3));

    expect(await res.json()).toMatchObject({ status: "pending" });
    expect(enqueued).toEqual([]);
  });

  test("a render that ended without an image is unavailable, not pending forever", async () => {
    for (const state of ["skipped", "failed", "rendered"] as const) {
      const { queue, enqueued } = fakeQueue(state);
      const { app } = buildApp({ row: readyPdf, queue });
      const res = await app.request(path(3));
      expect(await res.json()).toEqual({ status: "unavailable" });
      expect(enqueued).toEqual([]);
    }
  });

  test("a picture material serves its own file as its page", async () => {
    const storage = fakeStorage();
    const { queue, enqueued } = fakeQueue();
    const { app } = buildApp({
      row: { ...readyPdf, mime_type: "image/png", storage_key: ORIGINAL_KEY, title: "Worksheet" },
      storage,
      queue,
    });

    const res = await app.request(path(1));

    expect(await res.json()).toMatchObject({
      status: "ready",
      url: `https://storage.example/${ORIGINAL_KEY}?signed`,
      material_title: "Worksheet",
      page: 1,
    });
    expect(enqueued).toEqual([]);
  });

  test("slides, documents, text and file-less sources are unavailable", async () => {
    for (const row of [
      {
        ...readyPdf,
        mime_type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
      {
        ...readyPdf,
        mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      { ...readyPdf, mime_type: "text/plain" },
      { ...readyPdf, mime_type: "image/svg+xml" },
      // An assignment's AI source stores no file of its own.
      { ...readyPdf, storage_key: null },
    ]) {
      const { queue, enqueued } = fakeQueue();
      const { app } = buildApp({ row, queue });
      const res = await app.request(path(2));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "unavailable" });
      expect(enqueued).toEqual([]);
    }
  });

  test("without storage or a render queue the page is unavailable", async () => {
    const noStorage = buildApp({ row: readyPdf, storage: null }).app;
    expect(await (await noStorage.request(path(2))).json()).toEqual({ status: "unavailable" });

    const noQueue = buildApp({ row: readyPdf, queue: null }).app;
    expect(await (await noQueue.request(path(2))).json()).toEqual({ status: "unavailable" });
  });

  test("answers 404 for a material the student cannot use in Ask AI, and renders nothing", async () => {
    for (const row of [
      // Hidden by RLS (another school, a class the student cannot read, another student's source)
      // or simply absent: the lookup finds no row.
      undefined,
      // Not finished (scanning, quarantined, failed).
      { ...readyPdf, ingest_status: "scanning" },
      // Its class has AI materials off.
      { ...readyPdf, ai_enabled: false },
      // No text of it sits on that page: past the end, or a page it never cites.
      { ...readyPdf, page_cited: false },
    ]) {
      const storage = fakeStorage();
      const { queue, enqueued } = fakeQueue();
      const { app } = buildApp({ row, storage, queue });
      const res = await app.request(path(9));
      expect(res.status).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
      expect(enqueued).toEqual([]);
      expect(storage.presigned).toEqual([]);
    }
  });

  test("looks the material up in the caller's school, the path's student owning a personal one", async () => {
    const { app, db } = buildApp({ row: readyPdf });

    await app.request(path(4));

    const lookup = db.queries.find((q) => q.sql.includes("FROM app.materials"))!;
    expect(lookup.params).toEqual([4, MATERIAL_ID, SCHOOL_ID, STUDENT_ID]);
    const text = lookup.sql.replace(/\s+/g, " ");
    expect(text).toContain("m.school_id =");
    expect(text).toContain("m.owner_student_id =");
    expect(text).toContain("ch.page_number =");
  });

  test("rejects a page that is not a positive whole number", async () => {
    for (const page of ["0", "-1", "1.5", "abc", "100001"]) {
      const { queue, enqueued } = fakeQueue();
      const { app } = buildApp({ row: readyPdf, queue });
      const res = await app.request(path(page));
      expect(res.status).toBe(400);
      expect(enqueued).toEqual([]);
    }
    const bad = await buildApp({ row: readyPdf }).app.request(path(1, "not-a-uuid"));
    expect(bad.status).toBe(400);
  });

  test("is refused without the Ask AI feature", async () => {
    const { queue, enqueued } = fakeQueue();
    const { app } = buildApp({ row: readyPdf, queue, features: fakeFeatureService() });

    const res = await app.request(path(1));

    expect([402, 403]).toContain(res.status);
    expect(enqueued).toEqual([]);
  });
});
