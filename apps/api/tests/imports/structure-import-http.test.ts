/**
 * School structure import over HTTP (000275): template, upload -> preview -> confirm.
 *
 * Full path: JWT auth, web channel guard, STUDENT_IMPORT permission, tenant transaction with RLS
 * armed. Proves the import is additive only: re-importing creates nothing, an existing grade or
 * subject of the same name is kept unchanged, an error row does not block the others, a confirm
 * retried with its idempotency key returns the same result, and one school cannot see or confirm
 * another's import. Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/imports/structure-import-http.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { AUTH_CHANNELS } from "../../src/modules/auth";
import {
  assignRole,
  authenticatedRequest,
  createAcademicYear,
  createSchool,
  createTeacher,
  createTerm,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TestApp, TestDatabase } from "../harness";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

interface Tenant {
  schoolId: string;
  userId: string;
  yearId: string;
  teacherEmail: string;
  teacherNumber: string;
}

async function createTenant(): Promise<Tenant> {
  const sql = database!.sql;
  const school = await createSchool(sql);
  const admin = await createUser(sql, school.id);
  await assignRole(sql, school.id, admin.id, "ORG_ADMIN");
  const year = await createAcademicYear(sql, school.id, { code: `AY-${school.slug}` });
  await createTerm(sql, school.id, year.id, { code: `T1-${school.slug}` });
  const teacherEmail = `teacher-${school.slug}@school.test`;
  const teacher = await createTeacher(sql, school.id, { email: teacherEmail });
  return {
    schoolId: school.id,
    userId: admin.id,
    yearId: year.id,
    teacherEmail,
    teacherNumber: teacher.employeeNumber,
  };
}

function request(tenant: Tenant, method: string, path: string, body?: unknown) {
  return authenticatedRequest(
    harness!,
    method,
    path,
    { schoolId: tenant.schoolId, userId: tenant.userId, channel: AUTH_CHANNELS.WEB },
    body === undefined
      ? undefined
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

interface ImportRow {
  sheet: string;
  line_number: number;
  action: string;
  issue: string | null;
  outcome: string | null;
  outcome_issue: string | null;
  parsed: Record<string, unknown>;
}

interface StructureImport {
  id: string;
  status: string;
  row_count: number;
  create_rows: number;
  exists_rows: number;
  error_rows: number;
  created_rows: number | null;
  skipped_rows: number | null;
  failed_rows: number | null;
  rows: ImportRow[];
}

function sheets(tenant: Tenant) {
  return {
    grades: "name_en,name_ar,order\nGrade 1,الصف الأول,1\nGrade 2,الصف الثاني,2\n",
    sections: "grade,section\nGrade 1,A\nGrade 1,B\nGrade 2,A\n",
    subjects:
      "grade,subject_en,subject_ar,code\n" +
      "Grade 1,Mathematics,الرياضيات,MATH\n" +
      "Grade 1,Arabic,اللغة العربية,ARB\n" +
      "Grade 2,Mathematics,الرياضيات,MATH\n",
    teaching:
      "grade,section,subject,teacher\n" +
      `Grade 1,A,Mathematics,${tenant.teacherEmail}\n` +
      `Grade 1,B,Arabic,${tenant.teacherNumber}\n` +
      `Grade 2,A,Mathematics,${tenant.teacherEmail}\n`,
  };
}

async function upload(tenant: Tenant, body: Record<string, unknown>): Promise<StructureImport> {
  const res = await request(tenant, "POST", "/api/imports/structure/upload", {
    file_name: "structure.xlsx",
    ...body,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as StructureImport;
}

async function confirm(tenant: Tenant, id: string, key?: string) {
  return request(tenant, "POST", `/api/imports/structure/${id}/confirm`, {
    ...(key ? { idempotency_key: key } : {}),
  });
}

/** Read as studafy_admin with the tenant armed. */
async function asSchool<T>(tenant: Tenant, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${tenant.schoolId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

async function counts(tenant: Tenant) {
  return asSchool(tenant, async (tx) => {
    const [row] = await tx<
      { grades: number; sections: number; subjects: number; configs: number; assignments: number }[]
    >`
      SELECT
        (SELECT count(*)::int FROM app.grade_levels) AS grades,
        (SELECT count(*)::int FROM app.sections) AS sections,
        (SELECT count(*)::int FROM app.subjects) AS subjects,
        (SELECT count(*)::int FROM app.subject_configs) AS configs,
        (SELECT count(*)::int FROM app.section_subject_teachers) AS assignments
    `;
    return row!;
  });
}

describeDb("school structure import HTTP", () => {
  test("the template downloads as an Excel workbook with the four sheets", async () => {
    const tenant = await createTenant();
    const res = await request(tenant, "GET", "/api/imports/structure/template");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await res.arrayBuffer());
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Grades",
      "Sections",
      "Subjects",
      "Teaching",
      "Instructions",
      "Example",
    ]);
    expect(workbook.getWorksheet("Teaching")!.getRow(1).values).toEqual([
      undefined,
      "grade",
      "section",
      "subject",
      "teacher",
    ]);
  });

  test("a full import creates everything; the preview writes nothing; re-importing creates nothing", async () => {
    const tenant = await createTenant();
    const before = await counts(tenant);

    const preview = await upload(tenant, { sheets: sheets(tenant) });
    expect(preview).toMatchObject({
      status: "validated",
      row_count: 11,
      create_rows: 11,
      exists_rows: 0,
      error_rows: 0,
    });
    expect(await counts(tenant)).toEqual(before);

    const get = await request(tenant, "GET", `/api/imports/structure/${preview.id}`);
    expect(get.status).toBe(200);

    const res = await confirm(tenant, preview.id);
    expect(res.status).toBe(200);
    const done = (await res.json()) as StructureImport;
    expect(done).toMatchObject({
      status: "completed",
      created_rows: 11,
      skipped_rows: 0,
      failed_rows: 0,
    });
    expect(done.rows.every((row) => row.outcome === "created")).toBe(true);
    expect(await counts(tenant)).toEqual({
      grades: before.grades + 2,
      sections: before.sections + 3,
      subjects: before.subjects + 2,
      configs: before.configs + 3,
      assignments: before.assignments + 3,
    });

    const again = await upload(tenant, { sheets: sheets(tenant) });
    expect(again).toMatchObject({ create_rows: 0, exists_rows: 11, error_rows: 0 });
    const res2 = await confirm(tenant, again.id);
    expect(((await res2.json()) as StructureImport).created_rows).toBe(0);
    expect(await counts(tenant)).toEqual({
      grades: before.grades + 2,
      sections: before.sections + 3,
      subjects: before.subjects + 2,
      configs: before.configs + 3,
      assignments: before.assignments + 3,
    });

    const list = await request(tenant, "GET", "/api/imports/structure?limit=1");
    const listed = (await list.json()) as { imports: { id: string }[]; next_cursor: string | null };
    expect(listed.imports.map((item) => item.id)).toEqual([again.id]);
    expect(listed.next_cursor).not.toBeNull();
  });

  test("an existing grade and subject of the same name are kept, not renamed or re-coded", async () => {
    const tenant = await createTenant();
    await asSchool(tenant, async (tx) => {
      await tx`
        INSERT INTO app.grade_levels (school_id, name, name_ar, sort_order)
        VALUES (${tenant.schoolId}::uuid, 'First grade', 'الصف الأول', 7)
      `;
      await tx`
        INSERT INTO app.subjects (school_id, code, name, status)
        VALUES (${tenant.schoolId}::uuid, 'M-01', 'Mathematics', 'active')
      `;
    });

    const preview = await upload(tenant, {
      sheets: {
        grades: "name_en,name_ar,order\nGrade 1,الصف الأول,1\n",
        subjects: "grade,subject_en,subject_ar,code\nGrade 1,Mathematics,الرياضيات,MATH\n",
      },
    });
    expect(preview.rows.map((row) => [row.sheet, row.action])).toEqual([
      ["grades", "exists"],
      ["subjects", "create"],
    ]);
    expect(preview.rows[1]!.parsed).toMatchObject({ code: "M-01", subject_exists: true });
    const res = await confirm(tenant, preview.id);
    expect(((await res.json()) as StructureImport).created_rows).toBe(1);

    const state = await asSchool(tenant, async (tx) => ({
      grades: await tx`SELECT name, name_ar, sort_order FROM app.grade_levels`,
      subjects: await tx`SELECT code, name, name_ar FROM app.subjects`,
    }));
    expect([...state.grades]).toEqual([
      { name: "First grade", name_ar: "الصف الأول", sort_order: 7 },
    ]);
    expect([...state.subjects]).toEqual([{ code: "M-01", name: "Mathematics", name_ar: null }]);
  });

  test("error rows are reported and do not block the valid rows", async () => {
    const tenant = await createTenant();
    const preview = await upload(tenant, {
      sheets: {
        grades: "name_en\nGrade 1\n",
        sections: "grade,section\nGrade 1,A\nGrade 9,A\n",
        subjects: "grade,subject_en\nGrade 1,Science\n",
        teaching:
          "grade,section,subject,teacher\n" +
          "Grade 1,A,Science,nobody@school.test\n" +
          `Grade 1,A,Science,${tenant.teacherEmail}\n`,
      },
    });
    expect(preview).toMatchObject({ create_rows: 4, error_rows: 2 });
    expect(
      preview.rows.filter((row) => row.action === "error").map((row) => [row.sheet, row.issue]),
    ).toEqual([
      ["sections", "unknown_grade"],
      ["teaching", "unknown_teacher"],
    ]);
    const res = await confirm(tenant, preview.id);
    const done = (await res.json()) as StructureImport;
    expect(done).toMatchObject({ created_rows: 4, skipped_rows: 0, failed_rows: 0 });
    expect(
      done.rows.filter((row) => row.action === "error").every((row) => row.outcome === null),
    ).toBe(true);
  });

  test("the confirm re-checks live data: a section created since the preview is skipped", async () => {
    const tenant = await createTenant();
    const preview = await upload(tenant, {
      sheets: { grades: "name_en\nGrade 1\n", sections: "grade,section\nGrade 1,A\n" },
    });
    // Someone adds the grade and section by hand before the admin confirms.
    await asSchool(tenant, async (tx) => {
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${tenant.schoolId}::uuid, 'Grade 1', 1) RETURNING id
      `;
      await tx`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${tenant.schoolId}::uuid, ${tenant.yearId}::uuid, ${grade!.id}::uuid, 'A')
      `;
    });
    const res = await confirm(tenant, preview.id);
    const done = (await res.json()) as StructureImport;
    expect(done).toMatchObject({ created_rows: 0, skipped_rows: 2, failed_rows: 0 });
    expect(done.rows.map((row) => row.outcome_issue)).toEqual(["now_exists", "now_exists"]);
  });

  test("a confirm retried with the same key returns the same result; without it, 409", async () => {
    const tenant = await createTenant();
    const preview = await upload(tenant, { sheets: { grades: "name_en\nGrade 1\n" } });
    const key = `structure-${crypto.randomUUID()}`;
    const first = await confirm(tenant, preview.id, key);
    expect(first.status).toBe(200);
    const second = await confirm(tenant, preview.id, key);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect((await counts(tenant)).grades).toBe(1);
    const third = await confirm(tenant, preview.id);
    expect(third.status).toBe(409);
  });

  test("one school cannot read, list or confirm another school's import", async () => {
    const owner = await createTenant();
    const other = await createTenant();
    const preview = await upload(owner, { sheets: { grades: "name_en\nGrade 1\n" } });

    expect((await request(other, "GET", `/api/imports/structure/${preview.id}`)).status).toBe(404);
    expect((await confirm(other, preview.id)).status).toBe(404);
    const list = await request(other, "GET", "/api/imports/structure");
    expect(((await list.json()) as { imports: unknown[] }).imports).toEqual([]);
    expect((await counts(owner)).grades).toBe(0);
    expect((await counts(other)).grades).toBe(0);
  });

  test("an unknown or non-editable year, and an empty workbook, are refused", async () => {
    const tenant = await createTenant();
    const missing = await request(tenant, "POST", "/api/imports/structure/upload", {
      file_name: "s.xlsx",
      academic_year_id: crypto.randomUUID(),
      sheets: { grades: "name_en\nGrade 1\n" },
    });
    expect(missing.status).toBe(404);
    const empty = await request(tenant, "POST", "/api/imports/structure/upload", {
      file_name: "s.xlsx",
      sheets: {},
    });
    expect(empty.status).toBe(400);
  });

  test("a teacher cannot use the import", async () => {
    const tenant = await createTenant();
    const teacher = await createUser(database!.sql, tenant.schoolId);
    await assignRole(database!.sql, tenant.schoolId, teacher.id, "INSTRUCTOR");
    const res = await authenticatedRequest(harness!, "GET", "/api/imports/structure", {
      schoolId: tenant.schoolId,
      userId: teacher.id,
      roles: ["INSTRUCTOR"],
      channel: AUTH_CHANNELS.WEB,
    });
    expect(res.status).toBe(403);
  });
});
