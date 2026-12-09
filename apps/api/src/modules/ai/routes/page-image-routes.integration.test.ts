/**
 * The Ask AI cited-page image route on a live PostgreSQL with its real RLS: a page is served only
 * from a material the student's own Ask AI answers could cite.
 *
 *   - a ready PDF of the student's class, on a page its text sits on: pending, then ready once the
 *     worker has written the page image;
 *   - another school's material, a material in a class the student is not in, a material of a class
 *     with AI materials off, another student's own AI source: 404, and nothing is rendered;
 *   - a page none of the material's text sits on (past its end): 404;
 *   - a slide deck: unavailable.
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/ai/routes/page-image-routes.integration.test.ts
 */

import { OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES, ROLES, materialPageImageKey } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import {
  createEnrollment,
  createFullTenant,
  createStudent,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
  type TenantFixture,
  type TestDatabase,
} from "../../../../tests/harness";
import { errorHandlerMiddleware } from "../../../middleware/errorHandler";
import { openApiValidationHook } from "../../../openapi/hook";
import { AUTH_CHANNELS } from "../../auth/channels";
import { aiSubscriberFeatureService } from "../../features/__tests__/fakes";
import { RETRIEVAL_EMBEDDING_MODEL } from "../retrieval/embeddings";

import { aiPageImageRoutes } from "./page-image-routes";

import type { PageRenderQueue } from "./page-image-routes";
import type { StorageService } from "../../../lib/storage";
import type { Logger } from "../../../logger";
import type { AuthContext } from "../../../middleware/authContext";
import type { AppEnv } from "../../../middleware/requestId";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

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

const PDF = "application/pdf";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const objects = new Set<string>();
const storage: StorageService = {
  ttlSeconds: 900,
  check: async () => true,
  presign: (key, _method, _type, ttl) => ({
    url: `https://storage.example/${key}?signed`,
    expiresAt: new Date(Date.now() + (ttl ?? 900) * 1000),
  }),
  exists: async (key) => objects.has(key),
  size: async () => 0,
  head: async () => null,
  checksumSha256: async () => "a".repeat(64),
  copy: async () => undefined,
  remove: async (key) => {
    objects.delete(key);
  },
  async *list() {
    // Not used by this route.
  },
};
const enqueued: string[] = [];
const renderQueue: PageRenderQueue = {
  state: async (jobId) => (enqueued.includes(jobId) ? "pending" : null),
  enqueue: async (jobId) => {
    enqueued.push(jobId);
  },
};

interface Student {
  userId: string;
  studentId: string;
  schoolId: string;
}

let db: TestDatabase;
let adminClient: ReturnType<typeof postgres> | undefined;
let tenantClient: ReturnType<typeof postgres> | undefined;
let tenant: TenantFixture;
let otherTenant: TenantFixture;
let student: Student;
let classmate: Student;
let outsider: Student;
let foreigner: Student;
const materials: Record<string, string> = {};

async function asAdmin<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await adminClient!.begin(async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    result = await fn(tx);
  });
  return result as T;
}

/** A ready material with one chunk of text on each of `pages`. */
async function seedMaterial(
  schoolId: string,
  options: {
    classId?: string | null;
    ownerStudentId?: string;
    mimeType?: string;
    uploadedBy: string;
    pages: number[];
  },
): Promise<string> {
  return asAdmin(schoolId, async (tx) => {
    const personal = options.ownerStudentId !== undefined;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.materials (
        school_id, class_id, uploaded_by_user_id, last_edited_by_user_id, title, storage_key,
        original_file_name, mime_type, size_bytes, ingest_status, ingested_at, source_kind,
        owner_student_id
      ) VALUES (
        ${schoolId}, ${personal ? null : options.classId!}, ${options.uploadedBy},
        ${options.uploadedBy}, 'Physics Unit 2',
        ${`permanent/${schoolId}/${crypto.randomUUID()}/physics.pdf`}, 'physics.pdf',
        ${options.mimeType ?? PDF}, 4096, 'ready', now(), ${personal ? "personal" : "class"},
        ${personal ? options.ownerStudentId! : null}
      )
      RETURNING id
    `;
    for (const [index, page] of options.pages.entries()) {
      await tx`
        INSERT INTO app.material_chunks
          (school_id, material_id, chunk_index, content, page_number, embedding, embedding_model)
        VALUES (
          ${schoolId}, ${row!.id}, ${index}, ${`Forces on an inclined plane, page ${page}.`},
          ${page}, array_fill(0.01::real, ARRAY[1536])::public.vector, ${RETRIEVAL_EMBEDDING_MODEL}
        )
      `;
    }
    return row!.id;
  });
}

function buildApp() {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  app.use("*", async (c, next) => {
    const who = JSON.parse(c.req.header("x-test-student") ?? "{}") as Student;
    const auth: AuthContext = {
      userId: who.userId,
      schoolId: who.schoolId,
      roles: [ROLES.STUDENT],
      channel: AUTH_CHANNELS.API,
      jti: "jti-page-images",
      exp: Math.floor(Date.now() / 1000) + 900,
      entitlementsVer: 1,
      subscriptionStatus: "active",
    };
    c.set("auth", auth);
    c.set("locale", "en");
    c.set("features", aiSubscriberFeatureService());
    await next();
  });
  app.route("/", aiPageImageRoutes({ database: tenantClient!, storage, renderQueue }));
  app.onError(errorHandlerMiddleware(silentLogger));
  return app;
}

let app: OpenAPIHono<AppEnv>;

function ask(who: Student, materialId: string, page: number) {
  return app.request(
    `/api/ai/students/${who.studentId}/materials/${materialId}/pages/${page}/image`,
    { headers: { "x-test-student": JSON.stringify(who) } },
  );
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  adminClient = postgres(db.url, { max: 1, prepare: false });
  tenantClient = postgres(db.url, { max: 1, prepare: false });

  tenant = await createFullTenant(db.sql);
  otherTenant = await createFullTenant(db.sql);
  const primary = tenant.students[0]!;
  student = { userId: primary.userId, studentId: primary.id, schoolId: tenant.schoolId };
  // Same school, enrolled in nothing.
  const loner = await createStudent(db.sql, tenant.schoolId);
  outsider = { userId: loner.userId, studentId: loner.id, schoolId: tenant.schoolId };
  // Same school and class as `student`.
  const mate = await createStudent(db.sql, tenant.schoolId);
  await createEnrollment(db.sql, tenant.schoolId, tenant.cls.id, mate.id);
  classmate = { userId: mate.userId, studentId: mate.id, schoolId: tenant.schoolId };
  const away = otherTenant.students[0]!;
  foreigner = { userId: away.userId, studentId: away.id, schoolId: otherTenant.schoolId };

  const teacherUser = tenant.teachers[0]!.userId;
  materials.pdf = await seedMaterial(tenant.schoolId, {
    classId: tenant.cls.id,
    uploadedBy: teacherUser,
    pages: [1, 2, 3],
  });
  materials.deck = await seedMaterial(tenant.schoolId, {
    classId: tenant.cls.id,
    uploadedBy: teacherUser,
    mimeType: PPTX,
    pages: [1],
  });
  materials.personal = await seedMaterial(tenant.schoolId, {
    ownerStudentId: student.studentId,
    uploadedBy: student.userId,
    pages: [1],
  });
  // A class of the same course with AI materials off; the student is enrolled in it too.
  const offClassId = await asAdmin(tenant.schoolId, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.classes (
        school_id, course_id, academic_year_id, term_id, lead_teacher_id, room_id, code, status,
        ai_materials_enabled
      )
      SELECT school_id, course_id, academic_year_id, term_id, lead_teacher_id, room_id,
             code || '-OFF', status, false
      FROM app.classes WHERE id = ${tenant.cls.id}
      RETURNING id
    `;
    return row!.id;
  });
  await createEnrollment(db.sql, tenant.schoolId, offClassId, student.studentId);
  materials.aiOff = await seedMaterial(tenant.schoolId, {
    classId: offClassId,
    uploadedBy: teacherUser,
    pages: [1],
  });
  materials.foreign = await seedMaterial(otherTenant.schoolId, {
    classId: otherTenant.cls.id,
    uploadedBy: otherTenant.teachers[0]!.userId,
    pages: [1],
  });

  app = buildApp();
}, 120_000);

afterAll(async () => {
  await adminClient?.end();
  await tenantClient?.end();
  await db?.cleanup();
});

async function expectNotFound(res: Response): Promise<void> {
  expect(res.status).toBe(404);
  expect(((await res.json()) as { code: string }).code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
}

describeDb("cited page images over RLS", () => {
  test("a cited page of the student's class PDF is queued, then served once rendered", async () => {
    const before = enqueued.length;
    const first = await ask(student, materials.pdf!, 2);
    expect(await first.json()).toMatchObject({ status: "pending" });
    expect(enqueued.length).toBe(before + 1);

    // A second poll while it renders queues nothing more.
    expect(await (await ask(student, materials.pdf!, 2)).json()).toMatchObject({
      status: "pending",
    });
    expect(enqueued.length).toBe(before + 1);

    objects.add(materialPageImageKey(tenant.schoolId, materials.pdf!, 2));
    const ready = await ask(student, materials.pdf!, 2);
    expect(await ready.json()).toMatchObject({
      status: "ready",
      material_title: "Physics Unit 2",
      page: 2,
    });
  });

  test("a classmate may see the same class page; the student's own source is theirs alone", async () => {
    expect((await ask(classmate, materials.pdf!, 1)).status).toBe(200);
    expect((await ask(student, materials.personal!, 1)).status).toBe(200);

    const before = enqueued.length;
    await expectNotFound(await ask(classmate, materials.personal!, 1));
    // Even with the owner's student id in the path (the self gate's job in production), RLS
    // still hides another student's source.
    await expectNotFound(
      await ask({ ...classmate, studentId: student.studentId }, materials.personal!, 1),
    );
    expect(enqueued.length).toBe(before);
  });

  test("another school's material is not found, even by its id", async () => {
    const before = enqueued.length;
    await expectNotFound(await ask(student, materials.foreign!, 1));
    // And the other school's own student cannot reach this school's material.
    await expectNotFound(await ask(foreigner, materials.pdf!, 1));
    expect(enqueued.length).toBe(before);
  });

  test("a material of a class the student is not in is not found", async () => {
    await expectNotFound(await ask(outsider, materials.pdf!, 1));
  });

  test("a material of a class with AI materials off is not found", async () => {
    await expectNotFound(await ask(student, materials.aiOff!, 1));
  });

  test("a page none of the material's text sits on is not found", async () => {
    const before = enqueued.length;
    await expectNotFound(await ask(student, materials.pdf!, 4));
    await expectNotFound(await ask(student, materials.pdf!, 999));
    expect(enqueued.length).toBe(before);
  });

  test("a slide deck has no page picture", async () => {
    const res = await ask(student, materials.deck!, 1);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "unavailable" });
  });
});
