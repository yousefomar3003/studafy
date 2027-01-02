/**
 * The guided setup's "done" checks (000274): app.school_setup_done_steps() against real rows.
 *
 * - every id it returns is a step of @studafy/setup-guide (the database and the package agree);
 * - a freshly seeded school (createFullTenant) is partly done, and adding the missing data moves the
 *   checks it should and nothing else;
 * - the answer does not depend on who asks: a FINANCE caller's role scopes hide the grading set-up,
 *   but the definer function still sees it;
 * - a new year started from last year's set-up (copy-setup) and then rolled over to is as done as
 *   the old year was: the checks follow the copied rows, not anything the old year still holds;
 * - guide v2 (000307): each done check it fixed (the profile stamp, submitted fee structures,
 *   pending invitations, placement, teachers from classes, grade rules, published grading, classes
 *   this term, the timetable of this term, the budget of this fiscal year, scholarships without the
 *   sibling discount) and the new not-applicable rules (homeroom teachers, secondary grades,
 *   Tawjihi in Jordan).
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/setup/setup-done-steps.test.ts
 */

import { DEVELOPMENT_RECORD_KEYRING } from "@studafy/records";
import { SETUP_STEP_IDS } from "@studafy/setup-guide";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withTenantTx } from "../../src/db/tenant-tx";
import { rolloverAcademicYear } from "../../src/modules/academics/rollover-service";
import { startYearFromPrevious } from "../../src/modules/academics/year-setup-copy-service";
import {
  confirmStructureImport,
  uploadStructureImport,
} from "../../src/modules/imports/structure-import-service";
import { applyStarter, publishTemplate } from "../../src/modules/records/template-service";
import { recordLoginSlipGeneration } from "../../src/modules/users/slip-context";
import {
  appDatabaseFor,
  assignRole,
  createAcademicYear,
  createFullTenant,
  createSchool,
  createStudent,
  createSubject,
  createTerm,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TenantFixture, TestDatabase } from "../harness";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let tenant: TenantFixture;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  tenant = await createFullTenant(database.sql);
}, 120_000);

afterAll(async () => {
  await database?.cleanup();
});

/** Seed as studafy_admin with the tenant armed (tenant isolation still applies). */
async function seed(fn: (tx: TransactionSql) => Promise<unknown>): Promise<void> {
  await database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${tenant.schoolId}, true)`;
    await fn(tx);
  });
}

/** What the API sees: the runtime role, armed as `userId`. */
async function doneSteps(userId: string): Promise<string[]> {
  return withTenantTx(
    appDatabaseFor(database!.sql),
    { schoolId: tenant.schoolId, userId },
    async (tx) => {
      const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
      return row!.done;
    },
  );
}

/** A school's done steps and step counts, asked by `userId` through the runtime role. */
function asSchool(schoolId: string, userId: string) {
  const run = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
    withTenantTx(appDatabaseFor(database!.sql), { schoolId, userId }, fn);
  return {
    run,
    done: () =>
      run(async (tx) => {
        const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
        return row!.done;
      }),
    counts: () =>
      run(async (tx) => [
        ...(await tx<{ step_id: string; done_count: number; total_count: number }[]>`
          SELECT step_id, done_count, total_count FROM app.school_setup_step_counts()
        `),
      ]),
  };
}

/** A new school with a school admin and nothing else. */
async function emptySchool(): Promise<{ schoolId: string; adminId: string }> {
  const school = await createSchool(database!.sql);
  const admin = await createUser(database!.sql, school.id);
  await assignRole(database!.sql, school.id, admin.id, "ORG_ADMIN");
  return { schoolId: school.id, adminId: admin.id };
}

/** Someone holding `role` in the school. */
async function member(schoolId: string, role: "STUDENT" | "PARENT" | "INSTRUCTOR") {
  const user = await createUser(database!.sql, schoolId);
  await assignRole(database!.sql, schoolId, user.id, role);
  return user;
}

async function notApplicable(): Promise<string[]> {
  return withTenantTx(appDatabaseFor(database!.sql), { schoolId: tenant.schoolId }, async (tx) => {
    const [row] = await tx<
      { ids: string[] }[]
    >`SELECT app.school_setup_not_applicable_steps() AS ids`;
    return row!.ids;
  });
}

describeDb("app.school_setup_done_steps()", () => {
  test("a freshly seeded school: some steps done, the rest not, every id a known step", async () => {
    const done = await doneSteps(tenant.users.ORG_ADMIN.id);
    for (const id of done) expect(SETUP_STEP_IDS).toContain(id);

    // createFullTenant has an active year with a term, nothing else of the guided setup.
    expect(done).toContain("academic_year");
    for (const id of [
      "school_profile",
      "grades_sections",
      "students_parents",
      "teachers_staff",
      "finance_access",
      "login_slips",
      "subjects",
      "weights",
      "teacher_assignments",
      "fee_structure",
    ]) {
      expect(done).not.toContain(id);
    }
    // Student AI is not offered, the school is not in Jordan (no e-invoicing, no Tawjihi), it has
    // no secondary grade and takes attendance per subject (no homeroom registers).
    expect(await notApplicable()).toEqual([
      "einvoicing",
      "external_exams",
      "graduation_requirements",
      "homeroom_teachers",
      "multi_year_results",
      "student_ai_billing",
      "student_ai_optin",
      "tawjihi_equivalency",
    ]);
  });

  test("adding the missing people data ticks the people steps", async () => {
    const parent = await createUser(database!.sql, tenant.schoolId);
    await assignRole(database!.sql, tenant.schoolId, parent.id, "PARENT");
    const finance = await createUser(database!.sql, tenant.schoolId);
    await assignRole(database!.sql, tenant.schoolId, finance.id, "FINANCE");
    await assignRole(database!.sql, tenant.schoolId, tenant.teachers[0]!.userId, "INSTRUCTOR");

    await seed(async (tx) => {
      const [family] = await tx<{ id: string }[]>`
        INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
        VALUES (${tenant.schoolId}::uuid, 'Family', ${parent.id}::uuid) RETURNING id
      `;
      await tx`
        INSERT INTO app.parent_child_links (school_id, family_id, parent_user_id, student_id, relationship)
        VALUES (${tenant.schoolId}::uuid, ${family!.id}::uuid, ${parent.id}::uuid,
                ${tenant.students[0]!.id}::uuid, 'guardian')
      `;
      // Saving the language or time zone, not merely creating the row or saving another card,
      // completes the profile (000307 profile_saved_at, stamped by the settings PATCH).
      await tx`INSERT INTO app.school_settings (school_id) VALUES (${tenant.schoolId}::uuid)`;
      await tx`
        UPDATE app.school_settings
        SET remedial_plans_family_visible = true, updated_at = created_at + interval '1 minute'
        WHERE school_id = ${tenant.schoolId}::uuid
      `;
      // The one student placed in a section of the year (000307: placement counts too).
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${tenant.schoolId}::uuid, 'Grade 1', 1) RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid, '1A')
        RETURNING id
      `;
      await tx`
        INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
        VALUES (${tenant.schoolId}::uuid, ${tenant.students[0]!.id}::uuid,
                ${tenant.academicYear.id}::uuid, ${section!.id}::uuid)
      `;
    });
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).not.toContain("school_profile");
    await seed(
      (tx) => tx`
        UPDATE app.school_settings SET timezone = 'Asia/Amman', profile_saved_at = CURRENT_TIMESTAMP
        WHERE school_id = ${tenant.schoolId}::uuid
      `,
    );

    const done = await doneSteps(tenant.users.ORG_ADMIN.id);
    for (const id of ["school_profile", "students_parents", "teachers_staff", "finance_access"]) {
      expect(done).toContain(id);
    }
    // Nobody has signed in yet.
    expect(done).not.toContain("login_slips");

    // The next test builds the grading set-up from scratch: take the placement away again.
    await seed(async (tx) => {
      await tx`DELETE FROM app.student_sections WHERE school_id = ${tenant.schoolId}::uuid`;
      await tx`DELETE FROM app.sections WHERE school_id = ${tenant.schoolId}::uuid`;
      await tx`DELETE FROM app.grade_levels WHERE school_id = ${tenant.schoolId}::uuid`;
    });
  });

  test("grades, subjects, weights and teacher assignments follow the grading set-up", async () => {
    const second = await createSubject(database!.sql, tenant.schoolId);
    let sectionId = "";
    let configId = "";
    await seed(async (tx) => {
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${tenant.schoolId}::uuid, 'Grade 7', 7) RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid, '7A')
        RETURNING id
      `;
      sectionId = section!.id;
      await tx`
        INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid)
      `;
      const [config] = await tx<{ id: string }[]>`
        INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid,
                ${tenant.subject.id}::uuid)
        RETURNING id
      `;
      configId = config!.id;
      // 60 + 30 = 90: one weight short.
      await tx`
        INSERT INTO app.subject_config_term_weights
          (school_id, subject_config_id, academic_year_id, term_id, weight)
        VALUES (${tenant.schoolId}::uuid, ${configId}::uuid, ${tenant.academicYear.id}::uuid,
                ${tenant.term.id}::uuid, 60)
      `;
      await tx`
        INSERT INTO app.subject_config_categories (school_id, subject_config_id, name, scope, weight)
        VALUES (${tenant.schoolId}::uuid, ${configId}::uuid, 'Final', 'annual', 30)
      `;
      // A second subject the section opts out of: it needs no teacher.
      const [excluded] = await tx<{ id: string }[]>`
        INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid,
                ${second.id}::uuid)
        RETURNING id
      `;
      await tx`
        INSERT INTO app.subject_configs
          (school_id, academic_year_id, grade_level_id, section_id, subject_id, is_excluded,
           based_on_revision)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${grade!.id}::uuid,
                ${sectionId}::uuid, ${second.id}::uuid, true, 1)
      `;
      await tx`
        INSERT INTO app.subject_config_term_weights
          (school_id, subject_config_id, academic_year_id, term_id, weight)
        VALUES (${tenant.schoolId}::uuid, ${excluded!.id}::uuid, ${tenant.academicYear.id}::uuid,
                ${tenant.term.id}::uuid, 100)
      `;
    });

    let done = await doneSteps(tenant.users.ORG_ADMIN.id);
    expect(done).toContain("grades_sections");
    expect(done).toContain("subjects");
    expect(done).not.toContain("weights");
    expect(done).not.toContain("teacher_assignments");

    await seed(async (tx) => {
      await tx`
        UPDATE app.subject_config_categories SET weight = 40
        WHERE subject_config_id = ${configId}::uuid
      `;
      await tx`
        INSERT INTO app.section_subject_teachers
          (school_id, academic_year_id, section_id, subject_id, teacher_id)
        VALUES (${tenant.schoolId}::uuid, ${tenant.academicYear.id}::uuid, ${sectionId}::uuid,
                ${tenant.subject.id}::uuid, ${tenant.teachers[0]!.id}::uuid)
      `;
    });

    // Asked by a FINANCE user, whose role scopes do not reach the grading set-up: same answer.
    const finance = await createUser(database!.sql, tenant.schoolId);
    await assignRole(database!.sql, tenant.schoolId, finance.id, "FINANCE");
    done = await doneSteps(finance.id);
    expect(done).toContain("weights");
    expect(done).toContain("teacher_assignments");
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).toEqual(done);
  });

  test("a new year copied from last year's set-up and rolled over to is just as done", async () => {
    const school = await createFullTenant(database!.sql);
    const year = school.academicYear.id;
    const app = appDatabaseFor(database!.sql);
    const asAdmin = { schoolId: school.schoolId, userId: school.users.ORG_ADMIN.id };
    const stepsOf = () =>
      withTenantTx(app, asAdmin, async (tx) => {
        const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
        return row!.done;
      });

    // Last year's complete set-up: a grade with a section, a scale, the subject weighted 100% on
    // the year's term, and its teacher.
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${school.schoolId}, true)`;
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${school.schoolId}::uuid, 'Grade 7', 7) RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, '7A') RETURNING id
      `;
      await tx`
        INSERT INTO app.grade_scales (school_id, academic_year_id, name)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, 'Letters')
      `;
      await tx`
        INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid)
      `;
      const [config] = await tx<{ id: string }[]>`
        INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${school.subject.id}::uuid)
        RETURNING id
      `;
      await tx`
        INSERT INTO app.subject_config_term_weights
          (school_id, subject_config_id, academic_year_id, term_id, weight)
        VALUES (${school.schoolId}::uuid, ${config!.id}::uuid, ${year}::uuid, ${school.term.id}::uuid, 100)
      `;
      await tx`
        INSERT INTO app.section_subject_teachers
          (school_id, academic_year_id, section_id, subject_id, teacher_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${section!.id}::uuid,
                ${school.subject.id}::uuid, ${school.teachers[0]!.id}::uuid)
      `;
    });
    const copiedSteps = [
      "academic_year",
      "grades_sections",
      "subjects",
      "weights",
      "grading_system",
      "teacher_assignments",
    ];
    const before = await stepsOf();
    for (const id of copiedSteps) expect(before).toContain(id);

    // Next year: created planned with no terms, set up from this one, then started.
    const next = new Date().getFullYear() + 1;
    const [nextYear] = await withTenantTx(
      app,
      asAdmin,
      (tx) => tx<{ id: string }[]>`
        INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
        VALUES (${school.schoolId}::uuid, ${`AY-NEXT-${school.schoolSlug}`}, 'Next year',
                ${`${next}-01-01`}::date, ${`${next}-12-31`}::date, 'planned')
        RETURNING id
      `,
    );
    const copied = await startYearFromPrevious(app, asAdmin, nextYear!.id, {
      sourceYearId: year,
      includeTeacherAssignments: true,
      dryRun: false,
    });
    expect(copied.terms.created).toBe(1);
    expect(copied.warnings).toEqual([]);
    await rolloverAcademicYear(app, asAdmin, nextYear!.id);

    const after = await stepsOf();
    for (const id of copiedSteps) expect(after).toContain(id);
  });

  test("records: a draft template does not count, publishing the ready-made one does", async () => {
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).not.toContain("records");

    const admin = { schoolId: tenant.schoolId, userId: tenant.users.ORG_ADMIN.id };
    await withTenantTx(appDatabaseFor(database!.sql), admin, async (tx) => {
      const { added } = await applyStarter(tx, tenant.schoolId, "student", admin.userId);
      expect(added.length).toBeGreaterThan(0);
    });
    // The draft fields created the template row with published_version 0 (000170, 000276).
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).not.toContain("records");

    await withTenantTx(appDatabaseFor(database!.sql), admin, (tx) =>
      publishTemplate(tx, tenant.schoolId, "student", admin.userId, DEVELOPMENT_RECORD_KEYRING),
    );
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).toContain("records");
  });

  test("another school's data never counts", async () => {
    const other = await createFullTenant(database!.sql);
    const done = await withTenantTx(
      appDatabaseFor(database!.sql),
      { schoolId: other.schoolId, userId: other.users.ORG_ADMIN.id },
      async (tx) => {
        const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
        return row!.done;
      },
    );
    expect(done).toEqual(["academic_year"]);
  });

  test("a structure imported from the Excel template ticks grades, subjects and teachers", async () => {
    const school = await createFullTenant(database!.sql);
    const admin = { schoolId: school.schoolId, userId: school.users.ORG_ADMIN.id };
    const asAdmin = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
      withTenantTx(appDatabaseFor(database!.sql), admin, fn);
    const steps = () =>
      asAdmin(async (tx) => {
        const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
        return row!.done;
      });
    const teacher = `teacher@primary.test-${school.schoolSlug}.local`;

    const imported = await asAdmin(async (tx) => {
      const preview = await uploadStructureImport(tx, school.schoolId, admin.userId, {
        file_name: "structure.xlsx",
        sheets: {
          grades: "name_en,name_ar\nGrade 1,الصف الأول\nGrade 2,الصف الثاني\n",
          sections: "grade,section\nGrade 1,A\nGrade 1,B\nGrade 2,A\n",
          subjects:
            "grade,subject_en,subject_ar\nGrade 1,Arabic,اللغة العربية\nGrade 2,Arabic,اللغة العربية\n",
          teaching:
            "grade,section,subject,teacher\n" +
            `Grade 1,A,Arabic,${teacher}\nGrade 1,B,Arabic,${teacher}\nGrade 2,A,Arabic,${teacher}\n`,
        },
      });
      expect(preview.error_rows).toBe(0);
      return confirmStructureImport(tx, school.schoolId, admin.userId, preview.id);
    });
    expect(imported).toMatchObject({ created_rows: 10, failed_rows: 0 });

    const done = await steps();
    for (const id of ["grades_sections", "subjects", "teacher_assignments"]) {
      expect(done).toContain(id);
    }
  });

  test("academic_year: a created (planned) year with a term does not count; starting it does", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const year = new Date().getFullYear();
    const [planned] = await school.run(
      (tx) => tx<{ id: string }[]>`
        INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
        VALUES (${schoolId}::uuid, 'AY-PLANNED', 'This year', ${`${year}-01-01`}::date,
                ${`${year}-12-31`}::date, 'planned')
        RETURNING id
      `,
    );
    await createTerm(database!.sql, schoolId, planned!.id);
    expect(await school.done()).not.toContain("academic_year");

    // "Start this year" on the Years page (POST /api/academics/years/{yearId}/rollover).
    await rolloverAcademicYear(
      appDatabaseFor(database!.sql),
      { schoolId, userId: adminId },
      planned!.id,
    );
    expect(await school.done()).toContain("academic_year");
  });

  test("login_slips: done once slips were generated for students, parents and teachers", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const generate = (role: string) =>
      school.run((tx) => recordLoginSlipGeneration(tx, role, adminId));
    await member(schoolId, "STUDENT");
    await member(schoolId, "PARENT");
    await member(schoolId, "INSTRUCTOR");

    expect(await school.done()).not.toContain("login_slips");
    await generate("STUDENT");
    await generate("INSTRUCTOR");
    // Attendance officers are optional, and do not stand in for the parents.
    await generate("ATTENDANCE_OFFICER");
    expect(await school.done()).not.toContain("login_slips");

    await generate("PARENT");
    expect(await school.done()).toContain("login_slips");

    // Generating again (a reprint) keeps one row per group and moves its last time.
    await generate("PARENT");
    const rows = await school.run(
      (tx) => tx<{ role: string; first: Date; last: Date }[]>`
        SELECT role::text, first_generated_at AS first, last_generated_at AS last
        FROM app.login_slip_generations WHERE role = 'PARENT'
      `,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.last.getTime()).toBeGreaterThanOrEqual(rows[0]!.first.getTime());
  });

  test("login_slips: a group the school has nobody in does not hold the step back", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const generate = (role: string) =>
      school.run((tx) => recordLoginSlipGeneration(tx, role, adminId));

    // Nobody at all: nothing was handed out, so not done.
    expect(await school.done()).not.toContain("login_slips");

    // Students and teachers but no parents yet: their two groups are enough.
    await member(schoolId, "STUDENT");
    await member(schoolId, "INSTRUCTOR");
    await generate("STUDENT");
    expect(await school.done()).not.toContain("login_slips");
    await generate("INSTRUCTOR");
    expect(await school.done()).toContain("login_slips");

    // The first parents join: they need their slips, so the step reopens until they get them.
    await member(schoolId, "PARENT");
    expect(await school.done()).not.toContain("login_slips");
    await generate("PARENT");
    expect(await school.done()).toContain("login_slips");
  });

  test("login_slips: a school where most people already signed in keeps the tick", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const people = await Promise.all([
      member(schoolId, "STUDENT"),
      member(schoolId, "PARENT"),
      member(schoolId, "INSTRUCTOR"),
    ]);
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
      await tx`
        UPDATE app.users SET last_login_at = CURRENT_TIMESTAMP
        WHERE school_id = ${schoolId}::uuid AND id = ANY(${people.map((person) => person.id)}::uuid[])
      `;
    });
    // No slip was ever generated here (000274's rule, kept so no school loses its tick).
    expect(await school.done()).toContain("login_slips");
  });

  test("students_parents: the counts behind the step, the 80% linked and 95% placed rules", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const countsOf = async () =>
      Object.fromEntries(
        (await school.counts()).map((row) => [row.step_id, [row.done_count, row.total_count]]),
      );
    expect(await countsOf()).toEqual({
      students_parents: [0, 0],
      students_placed: [0, 0],
      classes: [0, 0],
    });
    expect(await school.done()).not.toContain("students_parents");

    const students: { id: string }[] = [];
    for (let index = 0; index < 5; index += 1) {
      students.push(await createStudent(database!.sql, schoolId));
    }
    const parent = await member(schoolId, "PARENT");
    const admin = (fn: (tx: TransactionSql) => Promise<unknown>) =>
      database!.sql.begin(async (tx) => {
        await tx.unsafe("SET LOCAL ROLE studafy_admin");
        await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
        await fn(tx);
      });
    const link = (count: number) =>
      admin(async (tx) => {
        const [family] = await tx<{ id: string }[]>`
          INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
          VALUES (${schoolId}::uuid, 'Family', ${parent.id}::uuid) RETURNING id
        `;
        for (const student of students.slice(0, count)) {
          await tx`
            INSERT INTO app.parent_child_links
              (school_id, family_id, parent_user_id, student_id, relationship)
            VALUES (${schoolId}::uuid, ${family!.id}::uuid, ${parent.id}::uuid,
                    ${student.id}::uuid, 'guardian')
            ON CONFLICT DO NOTHING
          `;
        }
      });
    const year = await createAcademicYear(database!.sql, schoolId);
    let sectionId = "";
    await admin(async (tx) => {
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${schoolId}::uuid, 'Grade 1', 1) RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${schoolId}::uuid, ${year.id}::uuid, ${grade!.id}::uuid, '1A') RETURNING id
      `;
      sectionId = section!.id;
    });
    const place = (count: number) =>
      admin(async (tx) => {
        for (const student of students.slice(0, count)) {
          await tx`
            INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
            VALUES (${schoolId}::uuid, ${student.id}::uuid, ${year.id}::uuid, ${sectionId}::uuid)
            ON CONFLICT DO NOTHING
          `;
        }
      });

    // 3 of 5 is 60%: counted, not done.
    await link(3);
    await place(5);
    expect((await countsOf()).students_parents).toEqual([3, 5]);
    expect(await school.done()).not.toContain("students_parents");

    // 4 of 5 is 80%: done. Asked by a FINANCE user, whose scopes hide students: same numbers.
    await link(4);
    const finance = await createUser(database!.sql, schoolId);
    await assignRole(database!.sql, schoolId, finance.id, "FINANCE");
    const asFinance = await asSchool(schoolId, finance.id).counts();
    expect(asFinance.find((row) => row.step_id === "students_parents")).toEqual({
      step_id: "students_parents",
      done_count: 4,
      total_count: 5,
    });
    expect(await school.done()).toContain("students_parents");

    // A student who is not in a section of the year: 4 of 5 placed is under 95%, not done.
    await admin(
      (tx) => tx`
        DELETE FROM app.student_sections
        WHERE school_id = ${schoolId}::uuid AND student_id = ${students[4]!.id}::uuid
      `,
    );
    expect((await countsOf()).students_placed).toEqual([4, 5]);
    expect(await school.done()).not.toContain("students_parents");
  });

  test("the money steps (000303) tick from the school's own rows", async () => {
    const { schoolId, adminId } = await emptySchool();
    const school = asSchool(schoolId, adminId);
    const moneySteps = [
      "einvoicing",
      "late_fee_rule",
      "financial_hold",
      "opening_balances",
      "bank_accounts",
      "payroll_setup",
      "budgets",
    ];
    const seedIn = (fn: (tx: TransactionSql, usd: string) => Promise<unknown>) =>
      database!.sql.begin(async (tx) => {
        await tx.unsafe("SET LOCAL ROLE studafy_admin");
        await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
        const [currency] = await tx<{ id: string }[]>`
          SELECT id::text AS id FROM app.currencies WHERE code = 'USD'
        `;
        await fn(tx, currency!.id);
      });
    const done = async () => (await school.done()).filter((id) => moneySteps.includes(id));
    const notApplicableHere = () =>
      school.run(async (tx) => {
        const [row] = await tx<
          { ids: string[] }[]
        >`SELECT app.school_setup_not_applicable_steps() AS ids`;
        return row!.ids;
      });

    expect(await done()).toEqual([]);

    // Late fees and the financial hold: saved, even switched off, is a decision made.
    await seedIn(async (tx, usd) => {
      await tx`
        INSERT INTO app.school_late_fee_settings (school_id, is_enabled, currency_id, updated_by)
        VALUES (${schoolId}::uuid, false, ${usd}::uuid, ${adminId}::uuid)
      `;
      await tx`
        INSERT INTO app.financial_hold_settings (school_id, is_enabled, updated_by)
        VALUES (${schoolId}::uuid, false, ${adminId}::uuid)
      `;
    });
    expect(await done()).toEqual(["financial_hold", "late_fee_rule"]);

    // Opening balances: an Excel preview that was never confirmed posts nothing.
    let batchId = "";
    await seedIn(async (tx, usd) => {
      const [batch] = await tx<{ id: string }[]>`
        INSERT INTO app.opening_balance_imports
          (school_id, source, file_name, currency_id, uploaded_by, row_count, create_rows)
        VALUES (${schoolId}::uuid, 'upload', 'balances.xlsx', ${usd}::uuid, ${adminId}::uuid, 1, 1)
        RETURNING id::text AS id
      `;
      batchId = batch!.id;
    });
    expect(await done()).not.toContain("opening_balances");
    await seedIn(
      (tx) => tx`
        UPDATE app.opening_balance_imports
        SET status = 'completed', confirmed_at = now(), confirmed_by = ${adminId}::uuid,
            completed_at = now(), created_count = 1
        WHERE id = ${batchId}::uuid
      `,
    );
    expect(await done()).toContain("opening_balances");

    // A bank account, and a budget line for the fiscal year that includes today.
    const thisYear = new Date().getUTCFullYear();
    const fiscalYear = `${thisYear}-${thisYear + 1}`;
    await seedIn(async (tx, usd) => {
      await tx`
        INSERT INTO app.bank_accounts
          (school_id, bank_name, account_name, currency_id, gl_account, erpnext_bank_account)
        VALUES (${schoolId}::uuid, 'Arab Bank', 'School current account', ${usd}::uuid,
                'Bank - STUD', 'School current account - Arab Bank')
      `;
      await tx`
        INSERT INTO app.finance_budgets
          (school_id, fiscal_year, account, root_type, currency_code, annual_amount_minor,
           created_by, updated_by)
        VALUES (${schoolId}::uuid, ${fiscalYear}, 'Utility Expenses - STUD', 'Expense', 'USD',
                120000, ${adminId}::uuid, ${adminId}::uuid)
      `;
    });
    expect(await done()).toEqual(
      ["bank_accounts", "budgets", "financial_hold", "late_fee_rule", "opening_balances"].sort(),
    );

    // Payroll: the settings alone are not enough; someone on payroll with a salary is.
    await seedIn(
      (tx, usd) => tx`
        INSERT INTO app.payroll_settings (school_id, currency_id, updated_by)
        VALUES (${schoolId}::uuid, ${usd}::uuid, ${adminId}::uuid)
      `,
    );
    expect(await done()).not.toContain("payroll_setup");
    const teacher = await member(schoolId, "INSTRUCTOR");
    await seedIn(async (tx, usd) => {
      const [profile] = await tx<{ id: string }[]>`
        INSERT INTO app.payroll_staff_profiles
          (school_id, user_id, employee_number, start_date, created_by)
        VALUES (${schoolId}::uuid, ${teacher.id}::uuid, 'E-1', DATE '2026-09-01', ${adminId}::uuid)
        RETURNING id::text AS id
      `;
      await tx`
        INSERT INTO app.payroll_salary_versions
          (school_id, profile_id, effective_from, currency_id, basic_minor, created_by)
        VALUES (${schoolId}::uuid, ${profile!.id}::uuid, DATE '2026-09-01', ${usd}::uuid, 800000,
                ${adminId}::uuid)
      `;
    });
    expect(await done()).toContain("payroll_setup");

    // E-invoicing is Jordan's: not applicable here (the test school is in the US) until the school
    // saves e-invoicing settings anyway; then a dry run is not done, sending for real is.
    expect(await notApplicableHere()).toContain("einvoicing");
    await seedIn(
      (tx) => tx`
        INSERT INTO app.school_einvoicing_settings
          (school_id, taxpayer_tin, income_source_sequence, registration_name, enabled_from,
           is_enabled, updated_by)
        VALUES (${schoolId}::uuid, '12345678', '1234', 'Test School LLC', current_date, true,
                ${adminId}::uuid)
      `,
    );
    expect(await notApplicableHere()).not.toContain("einvoicing");
    expect(await done()).not.toContain("einvoicing");
    await seedIn(
      (tx) => tx`
        UPDATE app.school_einvoicing_settings
        SET environment = 'production', client_id_ciphertext = '\\x01'::bytea,
            client_id_mask = '••01', secret_key_ciphertext = '\\x02'::bytea,
            secret_key_mask = '••02', credentials_key_id = 'test-key'
        WHERE school_id = ${schoolId}::uuid
      `,
    );
    expect(await done()).toEqual([...moneySteps].sort());
  });

  test("opening balances: a posted opening entry for cash and bank counts too", async () => {
    const { schoolId, adminId } = await emptySchool();
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
      await tx`
        INSERT INTO app.ledger_opening_entries
          (school_id, status, posting_date, currency_id, total_debit_minor, lines, created_by)
        VALUES (${schoolId}::uuid, 'posting', current_date,
                (SELECT id FROM app.currencies WHERE code = 'USD'), 5000, '[]'::jsonb,
                ${adminId}::uuid)
      `;
    });
    const school = asSchool(schoolId, adminId);
    // Still being posted to the books: not yet.
    expect(await school.done()).not.toContain("opening_balances");
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
      await tx`
        UPDATE app.ledger_opening_entries
        SET status = 'posted', erpnext_docname = 'ACC-JV-0001', posted_at = now()
        WHERE school_id = ${schoolId}::uuid
      `;
    });
    expect(await school.done()).toContain("opening_balances");
  });

  test("e-invoicing applies to a school in Jordan with nothing saved yet", async () => {
    const { schoolId, adminId } = await emptySchool();
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`
        UPDATE app.schools SET country_id = (SELECT id FROM app.countries WHERE alpha2_code = 'JO')
        WHERE id = ${schoolId}::uuid
      `;
    });
    const ids = await asSchool(schoolId, adminId).run(async (tx) => {
      const [row] = await tx<
        { ids: string[] }[]
      >`SELECT app.school_setup_not_applicable_steps() AS ids`;
      return row!.ids;
    });
    expect(ids).not.toContain("einvoicing");
    expect(ids).toContain("student_ai_billing");
  });
});

/** A fresh seeded school (createFullTenant) with a seeding helper and its done/not-applicable ids. */
async function v2School() {
  const school = await createFullTenant(database!.sql);
  const adminId = school.users.ORG_ADMIN.id;
  const view = asSchool(school.schoolId, adminId);
  const seedHere = (fn: (tx: TransactionSql) => Promise<unknown>) =>
    database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${school.schoolId}, true)`;
      await fn(tx);
    });
  const notApplicableHere = () =>
    view.run(async (tx) => {
      const [row] = await tx<
        { ids: string[] }[]
      >`SELECT app.school_setup_not_applicable_steps() AS ids`;
      return row!.ids;
    });
  return { school, adminId, ...view, seed: seedHere, notApplicable: notApplicableHere };
}

describeDb("guide v2 checks (000307)", () => {
  test("school profile, exam system, alerts and remedial sharing follow their own saved stamps", async () => {
    const { school, done, seed: seedHere } = await v2School();
    // Any save bumps updated_at; only the stamps count.
    await seedHere(
      (tx) => tx`
        INSERT INTO app.school_settings (school_id, remedial_plans_family_visible, updated_at)
        VALUES (${school.schoolId}::uuid, true, CURRENT_TIMESTAMP + interval '1 minute')
      `,
    );
    const stamps = ["school_profile", "exam_system", "alerts_parent_app", "remedial_sharing"];
    expect((await done()).filter((id) => stamps.includes(id))).toEqual([]);
    await seedHere(
      (tx) => tx`
        UPDATE app.school_settings
        SET profile_saved_at = now(), exam_settings_saved_at = now(), alerts_saved_at = now(),
            remedial_settings_saved_at = now()
        WHERE school_id = ${school.schoolId}::uuid
      `,
    );
    expect((await done()).filter((id) => stamps.includes(id)).sort()).toEqual([...stamps].sort());
  });

  test("an open invitation ticks the invitation steps; a revoked or expired one does not", async () => {
    const { school, adminId, done, seed: seedHere } = await v2School();
    const invite = (role: string, state: "open" | "revoked" | "expired") =>
      seedHere(
        (tx) => tx`
          INSERT INTO app.invitations
            (school_id, email, normalized_email, role, token_hash, invited_by_user_id,
             created_at, expires_at, revoked_at)
          VALUES (${school.schoolId}::uuid, ${`${role.toLowerCase()}-${state}@example.test`},
                  ${`${role.toLowerCase()}-${state}@example.test`}, ${role}::app.user_role,
                  decode(md5(random()::text) || md5(random()::text), 'hex'), ${adminId}::uuid,
                  now() - interval '30 days',
                  CASE WHEN ${state === "expired"}::boolean
                    THEN now() - interval '1 day' ELSE now() + interval '7 days' END,
                  CASE WHEN ${state === "revoked"}::boolean THEN now() END)
        `,
      );
    const invites = ["principal_access", "finance_access", "attendance_officers", "extra_admin"];
    const ticked = async () => (await done()).filter((id) => invites.includes(id)).sort();

    expect(await ticked()).toEqual([]);
    await invite("PRINCIPAL", "revoked");
    await invite("FINANCE", "expired");
    expect(await ticked()).toEqual([]);

    await invite("PRINCIPAL", "open");
    await invite("FINANCE", "open");
    await invite("ATTENDANCE_OFFICER", "open");
    await invite("ORG_ADMIN", "open");
    expect(await ticked()).toEqual([...invites].sort());
  });

  test("teachers from classes, grade rules, classes this term, published grading", async () => {
    const { school, done, counts, seed: seedHere } = await v2School();
    const year = school.academicYear.id;
    let sectionId = "";
    let otherGradeId = "";
    await seedHere(async (tx) => {
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${school.schoolId}::uuid, 'Grade 5', 5) RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, '5A') RETURNING id
      `;
      sectionId = section!.id;
      await tx`
        INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid)
      `;
      const [config] = await tx<{ id: string }[]>`
        INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid,
                ${school.subject.id}::uuid)
        RETURNING id
      `;
      await tx`
        INSERT INTO app.subject_config_term_weights
          (school_id, subject_config_id, academic_year_id, term_id, weight)
        VALUES (${school.schoolId}::uuid, ${config!.id}::uuid, ${year}::uuid,
                ${school.term.id}::uuid, 100)
      `;
      // A second grade with a section but no grade rules (no program) yet.
      const [other] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${school.schoolId}::uuid, 'Grade 6', 6) RETURNING id
      `;
      otherGradeId = other!.id;
      await tx`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${otherGradeId}::uuid, '6A')
      `;
    });
    const classesCount = async () => (await counts()).find((row) => row.step_id === "classes");

    let ids = await done();
    // Subjects exist, so the exam system was chosen; the weights add up, but grade 6 has no rules.
    expect(ids).toContain("exam_system");
    expect(ids).not.toContain("weights");
    expect(ids).not.toContain("teacher_assignments");
    expect(ids).not.toContain("classes");
    expect(await classesCount()).toEqual({ step_id: "classes", done_count: 0, total_count: 1 });

    await seedHere(async (tx) => {
      await tx`
        INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id)
        VALUES (${school.schoolId}::uuid, ${year}::uuid, ${otherGradeId}::uuid)
      `;
      // A class of the section and subject: the teacher comes from it, no assignment row needed.
      await tx`
        INSERT INTO app.classes
          (school_id, course_id, academic_year_id, term_id, lead_teacher_id, code, section_id)
        VALUES (${school.schoolId}::uuid, ${school.course.id}::uuid, ${year}::uuid,
                ${school.term.id}::uuid, ${school.teachers[0]!.id}::uuid, '5A-MATH',
                ${sectionId}::uuid)
      `;
    });
    ids = await done();
    expect(ids).toContain("weights");
    expect(ids).toContain("teacher_assignments");
    expect(ids).toContain("classes");
    expect(await classesCount()).toEqual({ step_id: "classes", done_count: 1, total_count: 1 });
    expect(ids).not.toContain("grading_published");

    await seedHere(
      (tx) => tx`
        UPDATE app.academic_years SET grading_config_status = 'active' WHERE id = ${year}::uuid
      `,
    );
    expect(await done()).toContain("grading_published");
  });

  test("the timetable counts for the current term only", async () => {
    const { school, adminId, done, seed: seedHere } = await v2School();
    const thisYear = new Date().getUTCFullYear();
    // The second term is the half of the year that holds today; the fixture's term is the other half.
    let currentTermId = "";
    await seedHere(async (tx) => {
      const [half] = await tx<{ current_start: string; other_start: string }[]>`
        SELECT (year_start + CASE WHEN first_half THEN 0 ELSE 6 END * interval '1 month')::date::text
                 AS current_start,
               (year_start + CASE WHEN first_half THEN 6 ELSE 0 END * interval '1 month')::date::text
                 AS other_start
        FROM (
          SELECT date_trunc('year', CURRENT_DATE) AS year_start,
                 extract(month FROM CURRENT_DATE) <= 6 AS first_half
        ) AS today
      `;
      await tx`
        UPDATE app.terms
        SET starts_on = ${half!.other_start}::date,
            ends_on = (${half!.other_start}::date + interval '6 months' - interval '1 day')::date
        WHERE id = ${school.term.id}::uuid
      `;
      const [term] = await tx<{ id: string }[]>`
        INSERT INTO app.terms
          (school_id, academic_year_id, code, name, sequence_number, starts_on, ends_on, status)
        VALUES (${school.schoolId}::uuid, ${school.academicYear.id}::uuid, 'T2-NOW', 'Term 2', 2,
                ${half!.current_start}::date,
                (${half!.current_start}::date + interval '6 months' - interval '1 day')::date, 'active')
        RETURNING id
      `;
      currentTermId = term!.id;
    });
    // Versions start as drafts and are submitted, then approved (enforce_timetable_version_transition).
    const approve = (termId: string, name: string) =>
      seedHere(async (tx) => {
        const [version] = await tx<{ id: string }[]>`
          INSERT INTO app.timetable_versions (school_id, academic_year_id, term_id, name)
          VALUES (${school.schoolId}::uuid, ${school.academicYear.id}::uuid, ${termId}::uuid,
                  ${name})
          RETURNING id
        `;
        await tx`
          UPDATE app.timetable_versions SET status = 'pending', submitted_by_user_id = ${adminId}::uuid
          WHERE id = ${version!.id}::uuid
        `;
        await tx`
          UPDATE app.timetable_versions SET status = 'approved', approved_by_user_id = ${adminId}::uuid
          WHERE id = ${version!.id}::uuid
        `;
      });
    await approve(school.term.id, `Term 1 ${thisYear}`);
    expect(await done()).not.toContain("timetable");
    await approve(currentTermId, "Term 2");
    expect(await done()).toContain("timetable");
  });

  test("fee structures: a draft or deleted one does not count, a submitted one does", async () => {
    const { school, done, seed: seedHere } = await v2School();
    const structure = (docname: string, status: string) =>
      seedHere(
        (tx) => tx`
          INSERT INTO app.fee_structure_cache
            (school_id, academic_year_id, currency_id, erpnext_docname, erpnext_status, title,
             total_amount_minor, last_synced_at)
          VALUES (${school.schoolId}::uuid, ${school.academicYear.id}::uuid,
                  (SELECT id FROM app.currencies WHERE code = 'USD'), ${docname}, ${status},
                  'Tuition', 100000, now())
        `,
      );
    await structure("FS-DRAFT", "Draft");
    await structure("FS-DELETED", "deleted");
    expect(await done()).not.toContain("fee_structure");
    await structure("FS-SUBMITTED", "Submitted");
    expect(await done()).toContain("fee_structure");
  });

  test("the sibling discount is the admin's own step; discounts need a scholarship", async () => {
    const { school, adminId, done, seed: seedHere } = await v2School();
    await seedHere(
      (tx) => tx`
        INSERT INTO app.sibling_discount_settings (school_id, is_enabled, updated_by)
        VALUES (${school.schoolId}::uuid, true, ${adminId}::uuid)
      `,
    );
    let ids = await done();
    expect(ids).toContain("sibling_discount");
    expect(ids).not.toContain("discounts");
    await seedHere(
      (tx) => tx`
        INSERT INTO app.scholarships (school_id, name, discount_type, percentage, created_by)
        VALUES (${school.schoolId}::uuid, 'Merit', 'percentage', 25, ${adminId}::uuid)
      `,
    );
    ids = await done();
    expect(ids).toContain("discounts");
  });

  test("a budget counts only for the fiscal year that includes today", async () => {
    const { school, adminId, done, seed: seedHere } = await v2School();
    const thisYear = new Date().getUTCFullYear();
    const budget = (fiscalYear: string) =>
      seedHere(
        (tx) => tx`
          INSERT INTO app.finance_budgets
            (school_id, fiscal_year, account, root_type, currency_code, annual_amount_minor,
             created_by, updated_by)
          VALUES (${school.schoolId}::uuid, ${fiscalYear}, 'Utility Expenses - STUD', 'Expense',
                  'USD', 1000, ${adminId}::uuid, ${adminId}::uuid)
        `,
      );
    await budget(`${thisYear - 3}-${thisYear - 2}`);
    expect(await done()).not.toContain("budgets");
    await budget(String(thisYear));
    expect(await done()).toContain("budgets");
  });

  test("homeroom teachers apply with daily registers, and are done once every such section has one", async () => {
    const { school, done, notApplicable: notApplicableHere, seed: seedHere } = await v2School();
    let sectionId = "";
    await seedHere(async (tx) => {
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order, attendance_mode)
        VALUES (${school.schoolId}::uuid, 'KG 1', 0, 'daily') RETURNING id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${school.schoolId}::uuid, ${school.academicYear.id}::uuid, ${grade!.id}::uuid,
                'KG1-A')
        RETURNING id
      `;
      sectionId = section!.id;
    });
    expect(await notApplicableHere()).not.toContain("homeroom_teachers");
    expect(await done()).not.toContain("homeroom_teachers");
    await seedHere(
      (tx) => tx`
        UPDATE app.sections SET homeroom_teacher_id = ${school.teachers[0]!.id}::uuid
        WHERE id = ${sectionId}::uuid
      `,
    );
    expect(await done()).toContain("homeroom_teachers");
  });

  test("the secondary steps apply with a secondary grade; Tawjihi only in Jordan", async () => {
    const { school, notApplicable: notApplicableHere, seed: seedHere } = await v2School();
    const secondarySteps = ["external_exams", "graduation_requirements", "multi_year_results"];
    const left = async () =>
      (await notApplicableHere()).filter(
        (id) => secondarySteps.includes(id) || id === "tawjihi_equivalency",
      );
    // A grade named like a secondary one but with its stage set otherwise does not count: the
    // stage decides, not the name.
    await seedHere(
      (tx) => tx`
        INSERT INTO app.grade_levels (school_id, name, sort_order, stage)
        VALUES (${school.schoolId}::uuid, 'Grade 11', 11, 'primary')
      `,
    );
    expect(await left()).toEqual([...secondarySteps, "tawjihi_equivalency"].sort());

    await seedHere(
      (tx) => tx`
        INSERT INTO app.grade_levels (school_id, name, sort_order, stage)
        VALUES (${school.schoolId}::uuid, 'Grade 12', 12, 'secondary')
      `,
    );
    // Outside Jordan, Tawjihi still does not apply.
    expect(await left()).toEqual(["tawjihi_equivalency"]);

    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`
        UPDATE app.schools SET country_id = (SELECT id FROM app.countries WHERE alpha2_code = 'JO')
        WHERE id = ${school.schoolId}::uuid
      `;
    });
    expect(await left()).toEqual([]);
  });
});
