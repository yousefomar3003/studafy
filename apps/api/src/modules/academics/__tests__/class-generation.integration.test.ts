/**
 * Bulk class set-up for a term (plan F2.4), against a real migrated database with RLS armed:
 *
 *   POST /api/academics/classes/generate        from the year's subjects and teacher assignments
 *   POST /api/academics/classes/copy-from-term  another term's classes, into this one
 *
 * One school: Grade 5 with sections A and B; three grade subjects (the fixture subject with its
 * course, renamed Maths; Arabic with no course; Art); section B excludes Art. Teachers are
 * assigned to A's Maths and Arabic and to B's Maths; A's Art and B's Arabic have none. A student
 * sits in section A.
 *
 * - a dry run reports the real lists and writes nothing;
 * - generation creates the three teachable classes (and Arabic's course), enrolls section A's
 *   student, audits each class, skips the excluded subject, reports the two with no teacher, and a
 *   second run creates nothing;
 * - names follow the requested locale;
 * - copying T1 into T2 carries every class over with the term swapped in the code, and is
 *   idempotent; into next year, sections match by grade and name and the unmatched one is skipped;
 * - only timetable:manage may call either, and another school's term is not found.
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/academics/__tests__/class-generation.integration.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  assignRole,
  authenticatedRequest,
  createFullTenant,
  createTeacher,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../../../../tests/harness";
import { stripTermLabel } from "../class-generation-service";

import type { TenantFixture, TestApp, TestDatabase } from "../../../../tests/harness";
import type { CopyClassesResult, GenerateClassesResult } from "../class-generation-service";
import type { Role } from "@studafy/constants";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

const YEAR = new Date().getFullYear();

let db: TestDatabase;
let harness: TestApp | undefined;
let tenant: TenantFixture;
let principal: { schoolId: string; userId: string; roles: Role[] };
const ids = {} as Record<string, string>;

async function seed<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let out: T | undefined;
  await db.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    out = await fn(tx);
  });
  return out as T;
}

function post(
  actor: { schoolId: string; userId: string; roles: Role[] },
  path: string,
  body: unknown,
): Promise<Response> {
  return authenticatedRequest(harness!, "POST", path, actor, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function generate(body: Record<string, unknown>): Promise<GenerateClassesResult> {
  const response = await post(principal, "/api/academics/classes/generate", body);
  expect(response.status).toBe(200);
  return (await response.json()) as GenerateClassesResult;
}

async function copy(body: Record<string, unknown>): Promise<CopyClassesResult> {
  const response = await post(principal, "/api/academics/classes/copy-from-term", body);
  expect(response.status).toBe(200);
  return (await response.json()) as CopyClassesResult;
}

async function classesIn(termId: string) {
  return seed(
    tenant.schoolId,
    (tx) => tx<{ id: string; code: string; section_id: string | null; lead_teacher_id: string }[]>`
      SELECT id, code, section_id, lead_teacher_id FROM app.classes
      WHERE school_id = ${tenant.schoolId}::uuid AND term_id = ${termId}::uuid
      ORDER BY code
    `,
  );
}

async function principalOf(schoolId: string) {
  const user = await createUser(db.sql, schoolId, {
    email: `principal-${crypto.randomUUID().slice(0, 8)}@test.local`,
  });
  await assignRole(db.sql, schoolId, user.id, ROLES.PRINCIPAL);
  return { schoolId, userId: user.id, roles: [ROLES.PRINCIPAL] as Role[] };
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  tenant = await createFullTenant(db.sql);
  const created = createTestApp({ database: db.sql });
  await created.ready;
  harness = created;
  principal = await principalOf(tenant.schoolId);

  const second = await createTeacher(db.sql, tenant.schoolId);
  ids.teacherA = tenant.teachers[0]!.id;
  ids.teacherB = second.id;

  await seed(tenant.schoolId, async (tx) => {
    const school = tenant.schoolId;
    const year = tenant.academicYear.id;
    const [term2] = await tx<{ id: string }[]>`
      INSERT INTO app.terms (school_id, academic_year_id, code, name, sequence_number, starts_on, ends_on, status)
      VALUES (${school}::uuid, ${year}::uuid, 'T2', 'Term 2', 2,
              ${`${YEAR}-07-01`}::date, ${`${YEAR}-12-30`}::date, 'planned')
      RETURNING id
    `;
    ids.term2 = term2!.id;
    await tx`UPDATE app.subjects SET name = 'Maths' WHERE id = ${tenant.subject.id}::uuid`;
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, name_ar, sort_order)
      VALUES (${school}::uuid, 'Grade 5', 'الصف الخامس', 5) RETURNING id
    `;
    ids.grade = grade!.id;
    const sections = await tx<{ id: string; name: string }[]>`
      INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
      VALUES (${school}::uuid, ${year}::uuid, ${grade!.id}::uuid, 'A'),
             (${school}::uuid, ${year}::uuid, ${grade!.id}::uuid, 'B')
      RETURNING id, name
    `;
    ids.sectionA = sections.find((s) => s.name === "A")!.id;
    ids.sectionB = sections.find((s) => s.name === "B")!.id;
    const [arabic] = await tx<{ id: string }[]>`
      INSERT INTO app.subjects (school_id, code, name, name_ar, status)
      VALUES (${school}::uuid, 'ARB', 'Arabic', 'اللغة العربية', 'active') RETURNING id
    `;
    const [art] = await tx<{ id: string }[]>`
      INSERT INTO app.subjects (school_id, code, name, status)
      VALUES (${school}::uuid, 'ART', 'Art', 'active') RETURNING id
    `;
    ids.arabic = arabic!.id;
    ids.art = art!.id;
    const [scale] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_scales (school_id, academic_year_id, name)
      VALUES (${school}::uuid, ${year}::uuid, 'Letters') RETURNING id
    `;
    await tx`
      INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id, grade_scale_id)
      VALUES (${school}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${scale!.id}::uuid)
    `;
    for (const subjectId of [tenant.subject.id, arabic!.id, art!.id]) {
      await tx`
        INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
        VALUES (${school}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${subjectId}::uuid)
      `;
    }
    // Section B does not take Art.
    await tx`
      INSERT INTO app.subject_configs
        (school_id, academic_year_id, grade_level_id, section_id, subject_id, is_excluded)
      VALUES (${school}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${ids.sectionB!}::uuid,
              ${art!.id}::uuid, true)
    `;
    await tx`
      INSERT INTO app.section_subject_teachers
        (school_id, academic_year_id, section_id, subject_id, teacher_id)
      VALUES (${school}::uuid, ${year}::uuid, ${ids.sectionA!}::uuid, ${tenant.subject.id}::uuid, ${ids.teacherA!}::uuid),
             (${school}::uuid, ${year}::uuid, ${ids.sectionA!}::uuid, ${arabic!.id}::uuid, ${ids.teacherA!}::uuid),
             (${school}::uuid, ${year}::uuid, ${ids.sectionB!}::uuid, ${tenant.subject.id}::uuid, ${ids.teacherB!}::uuid)
    `;
    await tx`
      INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
      VALUES (${school}::uuid, ${tenant.students[0]!.id}::uuid, ${year}::uuid, ${ids.sectionA!}::uuid)
    `;
  });
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await db?.cleanup();
});

describe("stripTermLabel", () => {
  test("removes the source term's label in each code style", () => {
    expect(stripTermLabel("Grade 5 A — Maths (T1)", "T1")).toBe("Grade 5 A — Maths");
    expect(stripTermLabel("Grade 5 A — Maths (2026-2027 T1)", "T1")).toBe("Grade 5 A — Maths");
    expect(stripTermLabel("Grade 5 A — Maths (T1 2)", "T1")).toBe("Grade 5 A — Maths");
    expect(stripTermLabel("MATH101-A-T1", "T1")).toBe("MATH101-A");
    expect(stripTermLabel("MATH101-A", "T1")).toBe("MATH101-A");
    expect(stripTermLabel("T1", "T1")).toBe("T1");
  });
});

describeDb("POST /api/academics/classes/generate", () => {
  test("a dry run lists what would be created and writes nothing", async () => {
    const before = await classesIn(tenant.term.id);
    const preview = await generate({ term_id: tenant.term.id, dry_run: true });

    expect(preview.dry_run).toBe(true);
    expect(preview.counts).toEqual({
      to_create: 3,
      already_exist: 0,
      no_teacher: 2,
      new_courses: 1,
      enrollments: 2,
    });
    expect(preview.to_create.every((item) => item.class_id === null)).toBe(true);
    const arabicItem = preview.to_create.find((item) => item.subject_id === ids.arabic)!;
    expect(arabicItem.new_course).toBe(true);
    expect(arabicItem.course_id).toBeNull();
    expect(preview.new_courses).toEqual([
      expect.objectContaining({ subject_id: ids.arabic, code: "ARB", course_id: null }),
    ]);
    // Art is excluded in B, so only A's Art and B's Arabic lack a teacher.
    expect(
      preview.no_teacher.map((item) => `${item.section_name}:${item.subject_name}`).sort(),
    ).toEqual(["A:Art", "B:Arabic"]);

    expect(await classesIn(tenant.term.id)).toEqual(before);
    const [courses] = await seed(
      tenant.schoolId,
      (tx) => tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM app.courses WHERE subject_id = ${ids.arabic!}::uuid
      `,
    );
    expect(courses!.count).toBe(0);
  });

  test("Arabic names are used for the codes when asked", async () => {
    const preview = await generate({ term_id: ids.term2, dry_run: true, locale: "ar" });
    const arabicItem = preview.to_create.find((item) => item.subject_id === ids.arabic)!;
    expect(arabicItem.grade_level_name).toBe("الصف الخامس");
    expect(arabicItem.code).toBe("الصف الخامس A — اللغة العربية (T2)");
  });

  test("creates the classes once, with courses, enrolments and audit rows", async () => {
    const result = await generate({ term_id: tenant.term.id });

    expect(result.dry_run).toBe(false);
    expect(result.counts.to_create).toBe(3);
    expect(result.counts.enrollments).toBe(2);
    expect(result.to_create.every((item) => item.class_id !== null)).toBe(true);
    const termCode = tenant.term.code;
    expect(result.to_create.map((item) => item.code).sort()).toEqual(
      [
        `Grade 5 A — Arabic (${termCode})`,
        `Grade 5 A — Maths (${termCode})`,
        `Grade 5 B — Maths (${termCode})`,
      ].sort(),
    );

    const created = await classesIn(tenant.term.id);
    const sectionB = created.find((row) => row.section_id === ids.sectionB)!;
    expect(sectionB.lead_teacher_id).toBe(ids.teacherB!);
    // The fixture subject reuses its course; Arabic got a new one.
    const fixtureItem = result.to_create.find(
      (item) => item.subject_id === tenant.subject.id && item.section_id === ids.sectionA,
    )!;
    expect(fixtureItem.course_id).toBe(tenant.course.id);
    expect(result.new_courses[0]!.course_id).not.toBeNull();
    // The new course is named after the subject in both languages (000306 course name_ar).
    const [newCourse] = await seed(
      tenant.schoolId,
      (tx) => tx<{ name: string; name_ar: string | null }[]>`
        SELECT name, name_ar FROM app.courses WHERE id = ${result.new_courses[0]!.course_id!}::uuid
      `,
    );
    expect(newCourse).toEqual({ name: "Arabic", name_ar: "اللغة العربية" });

    const [counts] = await seed(
      tenant.schoolId,
      (tx) => tx<{ audits: number; enrolled: number }[]>`
        SELECT
          (SELECT count(*) FROM app.audit_logs
           WHERE target_table = 'classes' AND action = 'insert'
             AND target_id = ANY (${result.to_create.map((item) => item.class_id!)}::uuid[]))::int AS audits,
          (SELECT count(*) FROM app.enrollments
           WHERE student_id = ${tenant.students[0]!.id}::uuid
             AND class_id = ANY (${result.to_create.map((item) => item.class_id!)}::uuid[]))::int AS enrolled
      `,
    );
    expect(counts).toEqual({ audits: 3, enrolled: 2 });

    const again = await generate({ term_id: tenant.term.id });
    expect(again.counts.to_create).toBe(0);
    expect(again.counts.already_exist).toBe(3);
    expect(again.counts.new_courses).toBe(0);
    expect((await classesIn(tenant.term.id)).length).toBe(created.length);
  });

  test("needs timetable:manage, and another school's term is not found", async () => {
    const teacher = {
      schoolId: tenant.schoolId,
      userId: tenant.users.INSTRUCTOR.id,
      roles: [ROLES.INSTRUCTOR] as Role[],
    };
    const denied = await post(teacher, "/api/academics/classes/generate", {
      term_id: tenant.term.id,
    });
    expect(denied.status).toBe(403);

    const other = await createFullTenant(db.sql);
    const otherPrincipal = await principalOf(other.schoolId);
    const foreign = await post(otherPrincipal, "/api/academics/classes/generate", {
      term_id: tenant.term.id,
    });
    expect(foreign.status).toBe(404);
    const foreignCopy = await post(otherPrincipal, "/api/academics/classes/copy-from-term", {
      source_term_id: tenant.term.id,
      target_term_id: other.term.id,
    });
    expect(foreignCopy.status).toBe(404);
  });
});

describeDb("POST /api/academics/classes/copy-from-term", () => {
  test("copies a term's classes into the next term, once", async () => {
    const source = await classesIn(tenant.term.id);
    const preview = await copy({
      source_term_id: tenant.term.id,
      target_term_id: ids.term2,
      dry_run: true,
    });
    // The three generated classes plus the fixture's own class (no section).
    expect(preview.counts.to_create).toBe(source.length);
    expect((await classesIn(ids.term2!)).length).toBe(0);

    const result = await copy({ source_term_id: tenant.term.id, target_term_id: ids.term2 });
    expect(result.counts.to_create).toBe(source.length);
    // Section A's student, into A's two classes (a class with no section enrolls no one).
    expect(result.counts.enrollments).toBe(2);
    const copied = await classesIn(ids.term2!);
    expect(copied.map((row) => row.code)).toContain(`Grade 5 A — Maths (T2)`);
    expect(copied.map((row) => row.code)).toContain(`${tenant.cls.code} (T2)`);
    expect(copied.find((row) => row.section_id === ids.sectionB)!.lead_teacher_id).toBe(
      ids.teacherB!,
    );

    const again = await copy({
      source_term_id: tenant.term.id,
      target_term_id: ids.term2,
      locale: "ar",
    });
    expect(again.counts.to_create).toBe(0);
    expect(again.counts.already_exist).toBe(source.length);
    // In Arabic, the generated Arabic course shows its own Arabic name.
    expect(again.already_exist.find((item) => item.subject_id === ids.arabic)!.course_name).toBe(
      "اللغة العربية",
    );

    // Generating for T2 now finds everything in place.
    const generated = await generate({ term_id: ids.term2, dry_run: true });
    expect(generated.counts.to_create).toBe(0);
    expect(generated.counts.already_exist).toBe(3);
  });

  test("into next year, sections match by grade and name", async () => {
    const nextTerm = await seed(tenant.schoolId, async (tx) => {
      const [year] = await tx<{ id: string }[]>`
        INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
        VALUES (${tenant.schoolId}::uuid, 'AY-NEXT', 'Next year',
                ${`${YEAR + 2}-01-01`}::date, ${`${YEAR + 2}-12-31`}::date, 'planned')
        RETURNING id
      `;
      await tx`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${tenant.schoolId}::uuid, ${year!.id}::uuid, ${ids.grade!}::uuid, 'A')
      `;
      const [term] = await tx<{ id: string }[]>`
        INSERT INTO app.terms (school_id, academic_year_id, code, name, sequence_number, starts_on, ends_on, status)
        VALUES (${tenant.schoolId}::uuid, ${year!.id}::uuid, 'T2', 'Term 2', 1,
                ${`${YEAR + 2}-01-01`}::date, ${`${YEAR + 2}-06-30`}::date, 'planned')
        RETURNING id
      `;
      return term!.id;
    });

    const result = await copy({ source_term_id: ids.term2, target_term_id: nextTerm });
    // A's two classes and the fixture class; B has no section next year.
    expect(result.counts.to_create).toBe(3);
    expect(result.skipped).toEqual([
      expect.objectContaining({ reason: "no_matching_section", section_id: null }),
    ]);
    // "(T2)" is taken by this year's class, so the year code joins the label.
    expect(result.to_create.map((item) => item.code)).toContain(`Grade 5 A — Maths (AY-NEXT T2)`);
    const placed = await classesIn(nextTerm);
    expect(placed.every((row) => row.section_id === null || row.section_id !== ids.sectionA)).toBe(
      true,
    );
  });

  test("refuses the same term, and needs timetable:manage", async () => {
    const same = await post(principal, "/api/academics/classes/copy-from-term", {
      source_term_id: tenant.term.id,
      target_term_id: tenant.term.id,
    });
    expect(same.status).toBe(400);

    const teacher = {
      schoolId: tenant.schoolId,
      userId: tenant.users.INSTRUCTOR.id,
      roles: [ROLES.INSTRUCTOR] as Role[],
    };
    const denied = await post(teacher, "/api/academics/classes/copy-from-term", {
      source_term_id: tenant.term.id,
      target_term_id: ids.term2,
    });
    expect(denied.status).toBe(403);
  });
});
