/**
 * The school quick setup against a real migrated database: the preview writes
 * nothing, an apply creates grades, sections, two semesters, subjects and their grading in one
 * step, running it again changes nothing, and what a school already made is reused, never changed.
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/grading/__tests__/quick-setup.integration.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import {
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../../../../tests/harness";
import { withTenantTx } from "../../../db/tenant-tx";
import { createGradeLevel, createSection } from "../../academics/section-service";
import { createSubject } from "../../academics/subject-service";
import { listGradeConfigs, upsertProgram } from "../config-service";
import { loadProgramDescriptorViews } from "../descriptor-service";
import { applyQuickSetup, previewQuickSetup } from "../quick-setup-service";

import type { TestApp, TestDatabase, TenantFixture } from "../../../../tests/harness";
import type { QuickSetupRequest } from "../quick-setup-service";
import type { Role } from "@studafy/constants";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let db: TestDatabase;
let client: ReturnType<typeof postgres> | undefined;
let harness: TestApp | undefined;
let tenant: TenantFixture;
/** A planned year with no terms, sections or grading yet. */
let yearId: string;

const nextYear = new Date().getFullYear() + 1;

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  tenant = await createFullTenant(db.sql);
  client = postgres(db.url, { max: 1, prepare: false });
  const created = createTestApp({ database: db.sql });
  await created.ready;
  harness = created;
  const [year] = await admin(
    (tx) => tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${tenant.schoolId}, ${`AY-${nextYear}`}, ${`${nextYear}/${nextYear + 1}`},
              ${`${nextYear}-09-01`}::date, ${`${nextYear + 1}-06-30`}::date, 'planned')
      RETURNING id
    `,
  );
  yearId = year!.id;
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  if (client) await client.end({ timeout: 1 });
  if (db?.cleanup) await db.cleanup();
});

function admin<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return withTenantTx(
    client!,
    { schoolId: tenant.schoolId, userId: tenant.users.ORG_ADMIN.id },
    fn,
  );
}

const DEFAULT_SUBJECTS = [
  "arabic",
  "english",
  "mathematics",
  "science",
  "islamic_education",
  "art",
  "physics",
];

const request = (overrides: Partial<QuickSetupRequest> = {}): QuickSetupRequest => ({
  setup_id: "jordan_private",
  grades: [
    { key: "kg1", sections: 1 },
    { key: "g4", sections: 2 },
    { key: "g10", sections: 1 },
  ],
  subjects: DEFAULT_SUBJECTS,
  locale: "en",
  ...overrides,
});

const preview = (req: QuickSetupRequest, year = yearId) =>
  admin((tx) => previewQuickSetup(tx, tenant.schoolId, year, req));
const apply = (req: QuickSetupRequest, year = yearId) =>
  admin((tx) => applyQuickSetup(tx, tenant.schoolId, tenant.users.ORG_ADMIN.id, year, req));

const count = async (table: string) =>
  (
    await admin(
      (tx) => tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM ${tx(`app.${table}`)} WHERE school_id = ${tenant.schoolId}
      `,
    )
  )[0]!.n;

describeDb("school quick setup", () => {
  test("the preview lists what would be created and writes nothing", async () => {
    const before = await Promise.all(["grade_levels", "sections", "terms", "subjects"].map(count));
    const plan = await preview(request());
    expect(await Promise.all(["grade_levels", "sections", "terms", "subjects"].map(count))).toEqual(
      before,
    );

    expect(plan.applied).toBe(false);
    expect(plan.terms).toEqual({ action: "create", names: ["First semester", "Second semester"] });
    expect(plan.scale).toEqual({ action: "create", name: "National percentage" });
    expect(plan.grades.map((g) => [g.key, g.name, g.action, g.grading, g.program])).toEqual([
      ["kg1", "KG1", "create", "descriptive", "create"],
      ["g4", "Grade 4", "create", "marks", "create"],
      ["g10", "Grade 10", "create", "marks", "create"],
    ]);
    expect(plan.grades[1]!.sections.create).toEqual(["A", "B"]);
    // Only the subjects each grade studies: Physics from Grade 9, Science up to Grade 8.
    expect(plan.grades[0]!.subjects.map((s) => s.key)).toEqual(
      DEFAULT_SUBJECTS.filter((key) => key !== "physics"),
    );
    expect(plan.grades[2]!.subjects.map((s) => s.key)).not.toContain("science");
    expect(plan.grades[2]!.subjects.map((s) => s.key)).toContain("physics");
    expect(plan.totals).toEqual({
      grades: 3,
      sections: 4,
      catalog_subjects: 7,
      grade_subjects: 18,
    });
  });

  test("apply creates the structure, semesters, weights and descriptive grading", async () => {
    const plan = await apply(request());
    expect(plan.applied).toBe(true);
    expect(plan.grades.flatMap((g) => g.subjects).every((s) => s.action === "create")).toBe(true);

    const terms = await admin(
      (tx) => tx<{ code: string; name_ar: string; starts_on: string; ends_on: string }[]>`
        SELECT code, name_ar, starts_on::text, ends_on::text FROM app.terms
        WHERE academic_year_id = ${yearId} ORDER BY sequence_number
      `,
    );
    expect(terms.map((t) => [t.code, t.name_ar])).toEqual([
      ["S1", "الفصل الدراسي الأول"],
      ["S2", "الفصل الدراسي الثاني"],
    ]);
    expect(terms[0]!.starts_on).toBe(`${nextYear}-09-01`);
    expect(terms[1]!.ends_on).toBe(`${nextYear + 1}-06-30`);

    const grade4 = plan.grades.find((g) => g.key === "g4")!.grade_level_id!;
    const [gradeRow] = await admin(
      (tx) => tx<{ name: string; name_ar: string }[]>`
        SELECT name, name_ar FROM app.grade_levels WHERE id = ${grade4}
      `,
    );
    expect(gradeRow).toEqual({ name: "Grade 4", name_ar: "الصف الرابع" });

    const math = (await admin((tx) => listGradeConfigs(tx, tenant.schoolId, yearId, grade4))).find(
      (config) => config.subject.name === "Mathematics",
    )!;
    expect(math.grading_method).toBe("weighted");
    expect(math.pass_percentage).toBe(50);
    expect(math.term_weights.map((w) => w.weight)).toEqual([50, 50]);
    expect(math.categories.map((c) => [c.name, c.kind, c.weight])).toEqual([
      ["First exam", "first_period", 20],
      ["Second exam", "second_period", 20],
      ["Participation, homework and projects", "participation", 20],
      ["Final exam", "final_exam", 40],
    ]);
    // One assessment per part per semester, each marked out of its weight.
    expect(math.assessments).toHaveLength(8);
    expect(math.include_in_average).toBe(true);
    // Art must be passed but stays out of the grade average (the Ministry's pass rules).
    const art = (await admin((tx) => listGradeConfigs(tx, tenant.schoolId, yearId, grade4))).find(
      (config) => config.subject.name === "Art",
    )!;
    expect(art.include_in_average).toBe(false);
    expect(art.pass_percentage).toBe(50);

    const kg1 = plan.grades.find((g) => g.key === "kg1")!.grade_level_id!;
    const kgSubjects = await admin((tx) => listGradeConfigs(tx, tenant.schoolId, yearId, kg1));
    expect(kgSubjects.every((config) => config.grading_method === "descriptive")).toBe(true);
    const descriptors = (
      await admin((tx) => loadProgramDescriptorViews(tx, tenant.schoolId, yearId))
    ).get(kg1)!;
    expect(descriptors.map((d) => d.label)).toEqual([
      "Excellent",
      "Very good",
      "Good",
      "Needs support",
    ]);
  });

  test("running it again creates nothing and changes nothing", async () => {
    const before = await Promise.all(
      ["grade_levels", "sections", "terms", "subjects", "subject_configs"].map(count),
    );
    const plan = await apply(request());
    expect(plan.totals).toEqual({ grades: 0, sections: 0, catalog_subjects: 0, grade_subjects: 0 });
    expect(plan.terms.action).toBe("keep");
    expect(plan.scale).toBeNull();
    expect(plan.grades.every((g) => g.action === "reuse" && g.program === "keep")).toBe(true);
    expect(
      await Promise.all(
        ["grade_levels", "sections", "terms", "subjects", "subject_configs"].map(count),
      ),
    ).toEqual(before);
  });

  test("an existing grade, its sections and grading are reused; sections are topped up", async () => {
    // The school already made Grade 5, in Arabic, with one section and its own grading.
    const grade5 = await admin((tx) =>
      createGradeLevel(tx, tenant.schoolId, { name: "الصف الخامس", sort_order: 20 }),
    );
    await admin((tx) =>
      createSection(tx, tenant.schoolId, {
        academic_year_id: yearId,
        grade_level_id: grade5.id,
        name: "1",
      }),
    );
    await admin((tx) =>
      upsertProgram(tx, tenant.schoolId, yearId, grade5.id, { average_rounding_decimals: 1 }),
    );

    const plan = await apply(request({ grades: [{ key: "g5", sections: 3 }] }));
    const grade = plan.grades[0]!;
    expect(grade.action).toBe("reuse");
    expect(grade.grade_level_id).toBe(grade5.id);
    expect(grade.program).toBe("keep");
    expect(grade.sections).toEqual({ existing: ["1"], create: ["A", "B"] });
    // Catalog subjects made by the first run are reused, not duplicated.
    expect(grade.subjects.every((s) => s.catalog === "reuse")).toBe(true);

    const [program] = await admin(
      (tx) => tx<{ average_rounding_decimals: number }[]>`
        SELECT average_rounding_decimals FROM app.grade_programs
        WHERE academic_year_id = ${yearId} AND grade_level_id = ${grade5.id}
      `,
    );
    expect(program!.average_rounding_decimals).toBe(1);
  });

  test("a subject the school has under a former name is reused and keeps its name", async () => {
    const computer = await admin((tx) =>
      createSubject(tx, tenant.schoolId, { code: "IT-OLD", name: "Computer", status: "active" }),
    );
    const plan = await preview(
      request({ grades: [{ key: "g8", sections: 1 }], subjects: ["computer"] }),
    );
    const subject = plan.grades[0]!.subjects.find((s) => s.key === "computer")!;
    expect(subject.catalog).toBe("reuse");

    await apply(request({ grades: [{ key: "g8", sections: 1 }], subjects: ["computer"] }));
    const rows = await admin(
      (tx) => tx<{ id: string; name: string }[]>`
        SELECT id, name FROM app.subjects
        WHERE school_id = ${tenant.schoolId} AND (code LIKE 'COMP%' OR id = ${computer.id})
      `,
    );
    expect([...rows]).toEqual([{ id: computer.id, name: "Computer" }]);
  });

  test("offering both religious education subjects makes each an elective", async () => {
    const plan = await preview(
      request({
        grades: [{ key: "g6", sections: 1 }],
        subjects: ["islamic_education", "christian_education", "arabic"],
      }),
    );
    expect(plan.grades[0]!.subjects.map((s) => [s.key, s.requirement])).toEqual([
      ["arabic", "mandatory"],
      ["islamic_education", "elective"],
      ["christian_education", "elective"],
    ]);
  });

  test("unknown grades and subjects are refused", async () => {
    await expect(preview(request({ grades: [{ key: "g13", sections: 1 }] }))).rejects.toThrow(
      /Unknown grade/,
    );
    await expect(preview(request({ subjects: ["astrology"] }))).rejects.toThrow(/Unknown subject/);
  });

  test("HTTP: leadership previews and applies; teachers are refused", async () => {
    const http = harness!;
    const post = (path: string, roles: Role[], userId: string, body: unknown) =>
      authenticatedRequest(
        http,
        "POST",
        path,
        { schoolId: tenant.schoolId, userId, roles },
        { headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
    const base = `/api/grading/years/${yearId}/quick-setup`;
    const body = {
      setup_id: "jordan_private",
      grades: [{ key: "g7", sections: 1 }],
      subjects: ["history"],
    };
    const teacher = tenant.teachers[0]!.userId;
    expect((await post(`${base}/preview`, [ROLES.INSTRUCTOR], teacher, body)).status).toBe(403);
    expect((await post(`${base}/apply`, [ROLES.INSTRUCTOR], teacher, body)).status).toBe(403);

    const adminId = tenant.users.ORG_ADMIN.id;
    const previewed = await post(`${base}/preview`, [ROLES.ORG_ADMIN], adminId, body);
    expect(previewed.status).toBe(200);
    const applied = await post(`${base}/apply`, [ROLES.ORG_ADMIN], adminId, body);
    expect(applied.status).toBe(200);
    expect(((await applied.json()) as { totals: { grades: number } }).totals.grades).toBe(1);
  });
});
