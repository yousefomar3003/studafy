/**
 * The guided setup's "done" checks (000274): app.school_setup_done_steps() against real rows.
 *
 * - every id it returns is a step of @studafy/setup-guide (the database and the package agree);
 * - a freshly seeded school (createFullTenant) is partly done, and adding the missing data moves the
 *   checks it should and nothing else;
 * - the answer does not depend on who asks: a FINANCE caller's role scopes hide the grading set-up,
 *   but the definer function still sees it;
 * - a new year started from last year's set-up (copy-setup) and then rolled over to is as done as
 *   the old year was: the checks follow the copied rows, not anything the old year still holds.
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
import {
  appDatabaseFor,
  assignRole,
  createFullTenant,
  createSubject,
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
    expect(await notApplicable()).toEqual(["student_ai_billing"]);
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
      // Saving the settings page, not merely creating the row, completes the profile.
      await tx`INSERT INTO app.school_settings (school_id) VALUES (${tenant.schoolId}::uuid)`;
    });
    expect(await doneSteps(tenant.users.ORG_ADMIN.id)).not.toContain("school_profile");
    await seed(
      (tx) => tx`
        UPDATE app.school_settings SET timezone = 'Asia/Amman', updated_at = created_at + interval '1 minute'
        WHERE school_id = ${tenant.schoolId}::uuid
      `,
    );

    const done = await doneSteps(tenant.users.ORG_ADMIN.id);
    for (const id of ["school_profile", "students_parents", "teachers_staff", "finance_access"]) {
      expect(done).toContain(id);
    }
    // Nobody has signed in yet.
    expect(done).not.toContain("login_slips");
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
});
