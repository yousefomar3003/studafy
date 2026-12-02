/**
 * Starting a planned year from last year's set-up (POST /api/academics/years/{yearId}/copy-setup),
 * against a real migrated database with RLS armed.
 *
 * One school with a set-up active year (two terms, a grade with a section, a scale, a program, a
 * subject weighted across both terms, a teacher on it) is copied into fresh planned years:
 *
 * - a dry run reports the real counts and writes nothing;
 * - the copy creates the missing terms (dates moved a year on, inside the new year), the grading
 *   set-up, section and teacher assignment, reports the school-wide set-up as carried over, and
 *   leaves the target planned and draft and the source year exactly as it was;
 * - a target that already has sections, or is not planned, is refused with 409;
 * - a target that already has terms keeps them, and an unmatched source term is a warning;
 * - only `timetable:manage` may call it.
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/academics/__tests__/year-setup-copy.integration.test.ts
 */

import { ERROR_CODES, PERMISSIONS } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  appDatabaseFor,
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../../../../tests/harness";
import { withTenantTx } from "../../../db/tenant-tx";
import { observePermissionChecks } from "../../../middleware/authz";

import type { TenantFixture, TestApp, TestDatabase } from "../../../../tests/harness";
import type { StartYearFromPreviousResult } from "../year-setup-copy-service";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

const YEAR = new Date().getFullYear();

let db: TestDatabase;
let harness: TestApp | undefined;
let tenant: TenantFixture;
const ids = {} as Record<string, string>;

/** Seed as studafy_admin with the tenant armed (tenant isolation still applies). */
async function seed<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let out: T | undefined;
  await db.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${tenant.schoolId}, true)`;
    out = await fn(tx);
  });
  return out as T;
}

/** Read as the runtime role, armed as the school's admin. */
function read<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return withTenantTx(
    appDatabaseFor(db.sql),
    { schoolId: tenant.schoolId, userId: tenant.users.ORG_ADMIN.id },
    fn,
  );
}

async function plannedYear(offset: number): Promise<string> {
  return seed(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${tenant.schoolId}::uuid, ${`AY+${offset}-${tenant.schoolSlug}`}, ${`Year +${offset}`},
              ${`${YEAR + offset}-01-01`}::date, ${`${YEAR + offset}-12-31`}::date, 'planned')
      RETURNING id
    `;
    return row!.id;
  });
}

function copySetup(
  targetYearId: string,
  body: Record<string, unknown>,
  roles: ("ORG_ADMIN" | "INSTRUCTOR")[] = ["ORG_ADMIN"],
): Promise<Response> {
  return authenticatedRequest(
    harness!,
    "POST",
    `/api/academics/years/${targetYearId}/copy-setup`,
    {
      schoolId: tenant.schoolId,
      userId: roles.includes("ORG_ADMIN") ? tenant.users.ORG_ADMIN.id : tenant.users.INSTRUCTOR.id,
      roles,
    },
    {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

/** Every row a copy may create, counted for one year. */
async function yearCounts(yearId: string) {
  const [row] = await read(
    (tx) => tx<
      {
        terms: number;
        sections: number;
        configs: number;
        scales: number;
        programs: number;
        weights: number;
        assignments: number;
      }[]
    >`
      SELECT
        (SELECT count(*) FROM app.terms WHERE academic_year_id = ${yearId}::uuid)::int AS terms,
        (SELECT count(*) FROM app.sections WHERE academic_year_id = ${yearId}::uuid)::int AS sections,
        (SELECT count(*) FROM app.subject_configs WHERE academic_year_id = ${yearId}::uuid)::int AS configs,
        (SELECT count(*) FROM app.grade_scales WHERE academic_year_id = ${yearId}::uuid)::int AS scales,
        (SELECT count(*) FROM app.grade_programs WHERE academic_year_id = ${yearId}::uuid)::int AS programs,
        (SELECT count(*) FROM app.subject_config_term_weights WHERE academic_year_id = ${yearId}::uuid)::int AS weights,
        (SELECT count(*) FROM app.section_subject_teachers WHERE academic_year_id = ${yearId}::uuid)::int AS assignments
    `,
  );
  return row!;
}

/** The source year's rows in full, to prove a copy changed none of them. */
async function sourceSnapshot(): Promise<unknown> {
  const year = tenant.academicYear.id;
  return read(async (tx) => ({
    year: await tx`SELECT * FROM app.academic_years WHERE id = ${year}::uuid`,
    terms:
      await tx`SELECT * FROM app.terms AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    sections:
      await tx`SELECT * FROM app.sections AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    configs:
      await tx`SELECT * FROM app.subject_configs AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    weights:
      await tx`SELECT * FROM app.subject_config_term_weights AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    scales:
      await tx`SELECT * FROM app.grade_scales AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    programs:
      await tx`SELECT * FROM app.grade_programs AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    assignments:
      await tx`SELECT * FROM app.section_subject_teachers AS r WHERE academic_year_id = ${year}::uuid ORDER BY r::text`,
    enrollments: await tx`SELECT * FROM app.enrollments AS r ORDER BY r::text`,
  }));
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  tenant = await createFullTenant(db.sql);
  const created = createTestApp({ database: db.sql });
  await created.ready;
  harness = created;

  // The active year's set-up: its fixture term (seq 1, Jan–Jun) plus a second, one grade with one
  // section, a scale, a program, the subject weighted 50/50 across the terms, and its teacher.
  await seed(async (tx) => {
    const year = tenant.academicYear.id;
    const [term2] = await tx<{ id: string }[]>`
      INSERT INTO app.terms (school_id, academic_year_id, code, name, name_ar, sequence_number, starts_on, ends_on, status)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, 'T2', 'Term 2', 'الفصل الثاني', 2,
              ${`${YEAR}-07-01`}::date, ${`${YEAR}-12-30`}::date, 'planned')
      RETURNING id
    `;
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, sort_order)
      VALUES (${tenant.schoolId}::uuid, 'Grade 7', 7) RETURNING id
    `;
    const [section] = await tx<{ id: string }[]>`
      INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, '7A') RETURNING id
    `;
    const [scale] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_scales (school_id, academic_year_id, name)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, 'Letters') RETURNING id
    `;
    await tx`
      INSERT INTO app.grade_scale_bands (school_id, grade_scale_id, label, min_percentage)
      VALUES (${tenant.schoolId}::uuid, ${scale!.id}::uuid, 'A', 90),
             (${tenant.schoolId}::uuid, ${scale!.id}::uuid, 'F', 0)
    `;
    await tx`
      INSERT INTO app.grade_programs (school_id, academic_year_id, grade_level_id, grade_scale_id)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${scale!.id}::uuid)
    `;
    const [config] = await tx<{ id: string }[]>`
      INSERT INTO app.subject_configs (school_id, academic_year_id, grade_level_id, subject_id)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, ${grade!.id}::uuid, ${tenant.subject.id}::uuid)
      RETURNING id
    `;
    await tx`
      INSERT INTO app.subject_config_term_weights (school_id, subject_config_id, academic_year_id, term_id, weight)
      VALUES (${tenant.schoolId}::uuid, ${config!.id}::uuid, ${year}::uuid, ${tenant.term.id}::uuid, 50),
             (${tenant.schoolId}::uuid, ${config!.id}::uuid, ${year}::uuid, ${term2!.id}::uuid, 50)
    `;
    await tx`
      INSERT INTO app.section_subject_teachers (school_id, academic_year_id, section_id, subject_id, teacher_id)
      VALUES (${tenant.schoolId}::uuid, ${year}::uuid, ${section!.id}::uuid, ${tenant.subject.id}::uuid,
              ${tenant.teachers[0]!.id}::uuid)
    `;
  });
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await db?.cleanup();
});

describeDb("POST /api/academics/years/{yearId}/copy-setup", () => {
  test("only timetable:manage may copy a set-up", async () => {
    const target = await plannedYear(9);
    const res = await copySetup(target, { source_year_id: tenant.academicYear.id }, ["INSTRUCTOR"]);
    expect(res.status).toBe(403);
    expect(await yearCounts(target)).toMatchObject({ terms: 0, sections: 0 });
  });

  test("an allowed caller passes both gates: timetable:manage and academicConfig:manage", async () => {
    // No built-in role holds one of the two without the other, so the second gate is proven by
    // watching which permissions the request is actually checked against.
    const checked: string[] = [];
    observePermissionChecks((permission) => checked.push(permission));
    try {
      // Copying a year onto itself: rejected by the handler (400), so only the gates run.
      const res = await copySetup(tenant.academicYear.id, {
        source_year_id: tenant.academicYear.id,
      });
      expect(res.status).toBe(400);
    } finally {
      observePermissionChecks(undefined);
    }
    expect(checked).toContain(PERMISSIONS.TIMETABLE_MANAGE);
    expect(checked).toContain(PERMISSIONS.ACADEMIC_CONFIG_MANAGE);
  });

  test("a dry run reports what would be copied and writes nothing", async () => {
    ids.target = await plannedYear(1);
    const before = await sourceSnapshot();
    const [audits] = await read(
      (tx) => tx<{ count: number }[]>`SELECT count(*)::int AS count FROM app.audit_logs`,
    );

    const res = await copySetup(ids.target, {
      source_year_id: tenant.academicYear.id,
      dry_run: true,
    });
    expect(res.status).toBe(200);
    const preview = (await res.json()) as StartYearFromPreviousResult;
    expect(preview).toMatchObject({
      dry_run: true,
      terms: { created: 2, kept: 0 },
      grading: {
        scales: 1,
        grade_programs: 1,
        sections_created: 1,
        subject_configs: 1,
        teacher_assignments: 1,
      },
      carried_over: { grade_levels: 1 },
      warnings: [],
    });

    expect(await yearCounts(ids.target)).toEqual({
      terms: 0,
      sections: 0,
      configs: 0,
      scales: 0,
      programs: 0,
      weights: 0,
      assignments: 0,
    });
    const [after] = await read(
      (tx) => tx<{ count: number }[]>`SELECT count(*)::int AS count FROM app.audit_logs`,
    );
    expect(after!.count).toBe(audits!.count);
    expect(await sourceSnapshot()).toEqual(before);
  });

  test("copies terms, grading, sections and teachers; the target stays planned, the source untouched", async () => {
    const before = await sourceSnapshot();
    const res = await copySetup(ids.target!, { source_year_id: tenant.academicYear.id });
    expect(res.status).toBe(200);
    const result = (await res.json()) as StartYearFromPreviousResult;
    const [templates] = await read(
      (tx) => tx<{ count: number }[]>`SELECT count(*)::int AS count FROM app.record_templates`,
    );
    expect(result).toMatchObject({
      source_year_id: tenant.academicYear.id,
      target_year_id: ids.target,
      dry_run: false,
      terms: { created: 2, kept: 0 },
      grading: {
        scales: 1,
        grade_programs: 1,
        sections_created: 1,
        sections_reused: 0,
        subject_configs: 1,
        teacher_assignments: 1,
        warnings: [],
      },
      carried_over: { grade_levels: 1, record_templates: templates!.count },
      warnings: [],
    });

    expect(await yearCounts(ids.target!)).toEqual({
      terms: 2,
      sections: 1,
      configs: 1,
      scales: 1,
      programs: 1,
      weights: 2,
      assignments: 1,
    });

    // Terms mirror the source by sequence, moved a year on and kept inside the new year.
    const terms = await read(
      (tx) => tx<
        {
          code: string;
          name: string;
          name_ar: string | null;
          sequence_number: number;
          starts_on: string;
          ends_on: string;
          status: string;
        }[]
      >`
        SELECT code, name, name_ar, sequence_number, status,
               to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on
        FROM app.terms WHERE academic_year_id = ${ids.target!}::uuid ORDER BY sequence_number
      `,
    );
    expect(terms.map((t) => [t.code, t.sequence_number, t.status])).toEqual([
      [tenant.term.code, 1, "planned"],
      ["T2", 2, "planned"],
    ]);
    expect(terms[1]!.name_ar).toBe("الفصل الثاني");
    expect(terms[0]!.starts_on).toBe(`${YEAR + 1}-01-01`);
    for (const term of terms) {
      expect(term.starts_on >= `${YEAR + 1}-01-01`).toBe(true);
      expect(term.ends_on <= `${YEAR + 1}-12-31`).toBe(true);
      expect(term.ends_on > term.starts_on).toBe(true);
    }

    const [year] = await read(
      (tx) => tx<{ status: string; grading_config_status: string }[]>`
        SELECT status, grading_config_status FROM app.academic_years WHERE id = ${ids.target!}::uuid
      `,
    );
    expect(year).toEqual({ status: "planned", grading_config_status: "draft" });
    expect(await sourceSnapshot()).toEqual(before);

    const audits = await read(
      (tx) => tx<{ action: string }[]>`
        SELECT action::text FROM app.audit_logs
        WHERE target_table = 'academic_years' AND target_id = ${ids.target!}::uuid
      `,
    );
    expect(audits.map((a) => a.action)).toEqual(["update"]);
  });

  test("a target that already has sections is refused, and nothing is written", async () => {
    const again = await copySetup(ids.target!, { source_year_id: tenant.academicYear.id });
    expect(again.status).toBe(409);

    const target = await plannedYear(2);
    await seed(
      (tx) => tx`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        SELECT school_id, ${target}::uuid, grade_level_id, 'Hand-made'
        FROM app.sections WHERE academic_year_id = ${tenant.academicYear.id}::uuid LIMIT 1
      `,
    );
    for (const dryRun of [true, false]) {
      const res = await copySetup(target, {
        source_year_id: tenant.academicYear.id,
        dry_run: dryRun,
      });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code?: string }).code).toBe(
        ERROR_CODES.CONFLICT_STATE_MISMATCH,
      );
    }
    expect(await yearCounts(target)).toMatchObject({ terms: 0, sections: 1, configs: 0 });
  });

  test("a year that is not planned is refused", async () => {
    const res = await copySetup(tenant.academicYear.id, { source_year_id: ids.target! });
    expect(res.status).toBe(409);
  });

  test("a target with terms keeps them; an unmatched source term is a warning", async () => {
    const target = await plannedYear(3);
    await seed(
      (tx) => tx`
        INSERT INTO app.terms (school_id, academic_year_id, code, name, sequence_number, starts_on, ends_on)
        VALUES (${tenant.schoolId}::uuid, ${target}::uuid, 'WHOLE', 'Whole year', 1,
                ${`${YEAR + 3}-01-01`}::date, ${`${YEAR + 3}-12-31`}::date)
      `,
    );
    const res = await copySetup(target, {
      source_year_id: tenant.academicYear.id,
      include_teacher_assignments: false,
    });
    expect(res.status).toBe(200);
    const result = (await res.json()) as StartYearFromPreviousResult;
    expect(result.terms).toEqual({ created: 0, kept: 1 });
    expect(result.grading.teacher_assignments).toBe(0);
    expect(result.warnings).toEqual([
      "Term 2 has no matching term in the new year; its weights and assessments were not copied.",
    ]);
    expect(await yearCounts(target)).toMatchObject({
      terms: 1,
      sections: 1,
      configs: 1,
      weights: 1,
      assignments: 0,
    });
  });

  test("copying a year onto itself is a validation error", async () => {
    const res = await copySetup(ids.target!, { source_year_id: ids.target! });
    expect(res.status).toBe(400);
  });
});
