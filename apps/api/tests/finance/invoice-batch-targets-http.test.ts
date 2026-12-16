/**
 * Invoice batch targets: who a batch bills. A FINANCE user cannot see app.students under its
 * role-scope policy, so target resolution runs through the finance identity read
 * (modules/finance/students/service.ts) — these tests pin that finance can bill the whole school,
 * whole grades or sections (by this year's section placement), or hand-picked students, and that
 * picking is exact. Requires a live PostgreSQL instance, gated on
 * TEST_DATABASE_URL like every other integration suite.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/invoice-batch-targets-http.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  assignRole,
  authenticatedRequest,
  createFullTenant,
  createStudent,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TenantFixture, TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";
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
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

async function financeOf(fixture: TenantFixture): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `finance-${crypto.randomUUID().slice(0, 8)}@test.local`,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, ROLES.FINANCE);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [ROLES.FINANCE] };
}

function createBatch(actor: Actor, target: Record<string, unknown>) {
  return authenticatedRequest(harness!, "POST", "/api/finance/invoices/batches", actor, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fee_structure_erpnext_name: "FS-2026-0001",
      period_title: "Term 1",
      ...target,
    }),
  });
}

function preview(actor: Actor, target: Record<string, unknown>) {
  return authenticatedRequest(harness!, "POST", "/api/finance/invoices/batches/preflight", actor, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
  });
}

function asAdmin<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

interface Placement {
  grade5: string;
  grade6: string;
  sectionA: string;
  sectionB: string;
  sectionC: string;
  /** Placed in 5A, 5B and 6C; `unplaced` is enrolled but in no section this year. */
  inA: string;
  inB: string;
  inC: string;
  unplaced: string;
}

/** Grade 5 (sections A, B) and Grade 6 (section C) this year, one student placed in each. */
async function placeStudents(fixture: TenantFixture): Promise<Placement> {
  const students = [];
  for (const firstName of ["Aya", "Badr", "Cyrine", "Dana"]) {
    students.push(await createStudent(database!.sql, fixture.schoolId, { firstName }));
  }
  const [inA, inB, inC, unplaced] = students;
  return asAdmin(fixture.schoolId, async (tx) => {
    const grade = async (name: string, sortOrder: number) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${fixture.schoolId}::uuid, ${name}, ${sortOrder})
        RETURNING id
      `;
      return row!.id;
    };
    const section = async (gradeId: string, name: string, studentId: string) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${fixture.schoolId}::uuid, ${fixture.academicYear.id}::uuid, ${gradeId}::uuid,
                ${name})
        RETURNING id
      `;
      await tx`
        INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
        VALUES (${fixture.schoolId}::uuid, ${studentId}::uuid, ${fixture.academicYear.id}::uuid,
                ${row!.id}::uuid)
      `;
      return row!.id;
    };
    const grade5 = await grade("Grade 5", 5);
    const grade6 = await grade("Grade 6", 6);
    return {
      grade5,
      grade6,
      sectionA: await section(grade5, "A", inA!.id),
      sectionB: await section(grade5, "B", inB!.id),
      sectionC: await section(grade6, "C", inC!.id),
      inA: inA!.id,
      inB: inB!.id,
      inC: inC!.id,
      unplaced: unplaced!.id,
    };
  });
}

async function billedStudents(batchId: string): Promise<string[]> {
  const items = await database!.sql<{ student_id: string }[]>`
    SELECT student_id FROM app.invoice_batch_items WHERE batch_id = ${batchId}::uuid
  `;
  return items.map((i) => i.student_id).sort();
}

interface BatchBody {
  id: string;
  total_count: number;
  target_class_ids: string[] | null;
  target_grades: { id: string; name: string; name_ar: string | null }[] | null;
  target_sections: { id: string; name: string; grade_name: string }[] | null;
}

describeDb("invoice batch targets", () => {
  test("finance bills a whole grade: its sections' students, not other grades or the unplaced", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const placed = await placeStudents(fixture);

    const check = await preview(finance, { target_grade_level_ids: [placed.grade5] });
    expect(check.status).toBe(200);
    expect(((await check.json()) as { total_count: number }).total_count).toBe(2);

    const response = await createBatch(finance, { target_grade_level_ids: [placed.grade5] });
    expect(response.status).toBe(201);
    const batch = (await response.json()) as BatchBody;
    expect(batch.total_count).toBe(2);
    expect(await billedStudents(batch.id)).toEqual([placed.inA, placed.inB].sort());
    expect(batch.target_grades).toEqual([expect.objectContaining({ name: "Grade 5" })]);
    expect(batch.target_sections).toBeNull();
    expect(batch.target_class_ids).toBeNull();

    // The batch still says who it billed when read back, in the list and on its own.
    const detail = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/invoices/batches/${batch.id}`,
      finance,
    );
    expect(((await detail.json()) as BatchBody).target_grades).toEqual([
      { id: placed.grade5, name: "Grade 5", name_ar: null },
    ]);
  });

  test("grades and sections combine: the union of their students is billed", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const placed = await placeStudents(fixture);

    const sectionOnly = await createBatch(finance, { target_section_ids: [placed.sectionC] });
    expect(sectionOnly.status).toBe(201);
    const sectionBatch = (await sectionOnly.json()) as BatchBody;
    expect(await billedStudents(sectionBatch.id)).toEqual([placed.inC]);
    expect(sectionBatch.target_sections).toEqual([
      expect.objectContaining({ id: placed.sectionC, name: "C", grade_name: "Grade 6" }),
    ]);

    const union = await createBatch(finance, {
      target_grade_level_ids: [placed.grade5],
      target_section_ids: [placed.sectionA, placed.sectionC],
    });
    expect(union.status).toBe(201);
    const unionBatch = (await union.json()) as BatchBody;
    expect(await billedStudents(unionBatch.id)).toEqual(
      [placed.inA, placed.inB, placed.inC].sort(),
    );

    const list = await authenticatedRequest(
      harness!,
      "GET",
      "/api/finance/invoices/batches",
      finance,
    );
    const listed = ((await list.json()) as { invoice_batches: BatchBody[] }).invoice_batches.find(
      (row) => row.id === unionBatch.id,
    );
    expect(listed?.target_grades?.map((g) => g.name)).toEqual(["Grade 5"]);
    expect(listed?.target_sections?.map((s) => s.name)).toEqual(["A", "C"]);
  });

  test("another school's grade or section, or a section of another year, is refused", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const placed = await placeStudents(fixture);
    const theirs = await placeStudents(other);

    const foreignGrade = await createBatch(finance, {
      target_grade_level_ids: [placed.grade5, theirs.grade5],
    });
    expect(foreignGrade.status).toBe(400);
    const foreignSection = await preview(finance, { target_section_ids: [theirs.sectionA] });
    expect(foreignSection.status).toBe(400);

    const lastYearSection = await asAdmin(fixture.schoolId, async (tx) => {
      const [year] = await tx<{ id: string }[]>`
        INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
        VALUES (${fixture.schoolId}::uuid, 'AY-OLD', 'Old year', '2001-09-01', '2002-06-30',
                'archived')
        RETURNING id
      `;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${fixture.schoolId}::uuid, ${year!.id}::uuid, ${placed.grade5}::uuid, 'Old A')
        RETURNING id
      `;
      return row!.id;
    });
    const stale = await createBatch(finance, { target_section_ids: [lastYearSection] });
    expect(stale.status).toBe(400);
  });

  test("teaching-class targets still work for older clients", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);

    const response = await createBatch(finance, { target_class_ids: [fixture.cls.id] });
    expect(response.status).toBe(201);
    const batch = (await response.json()) as BatchBody;
    expect(batch.target_class_ids).toEqual([fixture.cls.id]);
    expect(await billedStudents(batch.id)).toEqual([fixture.students[0]!.id]);
  });

  test("grades and sections cannot be mixed with classes or picked students", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const placed = await placeStudents(fixture);

    const withStudents = await createBatch(finance, {
      target_grade_level_ids: [placed.grade5],
      target_student_ids: [placed.inC],
    });
    expect(withStudents.status).toBe(400);
    const withClasses = await preview(finance, {
      target_section_ids: [placed.sectionA],
      target_class_ids: [fixture.cls.id],
    });
    expect(withClasses.status).toBe(400);
  });

  test("finance bills the whole school", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);

    const response = await createBatch(finance, {});
    expect(response.status).toBe(201);
    expect(((await response.json()) as { total_count: number }).total_count).toBe(
      fixture.students.length,
    );
  });

  test("finance bills exactly the students it picked", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const picked = fixture.students[0]!;

    const response = await createBatch(finance, { target_student_ids: [picked.id, picked.id] });
    expect(response.status).toBe(201);
    const batch = (await response.json()) as { id: string; total_count: number };
    expect(batch.total_count).toBe(1);

    const items = await database!.sql<{ student_id: string }[]>`
      SELECT student_id FROM app.invoice_batch_items WHERE batch_id = ${batch.id}::uuid
    `;
    expect(items.map((i) => i.student_id)).toEqual([picked.id]);
  });

  test("a picked student from another school, or a mixed target, is refused", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);

    const foreign = await createBatch(finance, {
      target_student_ids: [fixture.students[0]!.id, other.students[0]!.id],
    });
    expect(foreign.status).toBe(400);

    const mixed = await createBatch(finance, {
      target_student_ids: [fixture.students[0]!.id],
      target_class_ids: [fixture.cls.id],
    });
    expect(mixed.status).toBe(400);
  });

  test("a payment plan bills on the plan's dates and is due on the last one", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const plan = ["2099-03-01", "2099-01-01", "2099-02-01"];

    const response = await createBatch(finance, { installment_due_dates: plan });
    expect(response.status).toBe(201);
    expect(((await response.json()) as { due_date: string }).due_date).toBe("2099-03-01");

    const past = await createBatch(finance, {
      installment_due_dates: ["2000-01-01", "2099-01-01"],
    });
    expect(past.status).toBe(400);
    const repeated = await createBatch(finance, {
      installment_due_dates: ["2099-01-01", "2099-01-01"],
    });
    expect(repeated.status).toBe(400);
    const both = await createBatch(finance, {
      due_date: "2099-01-01",
      installment_due_dates: ["2099-02-01"],
    });
    expect(both.status).toBe(400);
    // ERPNext refuses an invoice due before it is posted: refused here, not student by student.
    const pastDue = await createBatch(finance, { due_date: "2000-01-01" });
    expect(pastDue.status).toBe(400);
    const tooMany = await createBatch(finance, {
      installment_due_dates: Array.from(
        { length: 13 },
        (_, i) => `2099-${String(i + 1).padStart(2, "0")}-01`,
      ),
    });
    expect(tooMany.status).toBe(400);
  });

  test("finance lists its school's students and filters them by name", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const lina = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Lina",
      lastName: "Haddad",
    });
    const list = async (query: string) => {
      const response = await authenticatedRequest(
        harness!,
        "GET",
        `/api/finance/students${query}`,
        finance,
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { students: { id: string; name: string }[] }).students;
    };

    // No search: the whole list to pick from, this school only.
    const all = await list("");
    expect(all.map((s) => s.id).sort()).toEqual(
      [...fixture.students.map((s) => s.id), lina.id].sort(),
    );
    expect(all.some((s) => s.id === other.students[0]!.id)).toBe(false);

    // A name filters it; an admission number does not match.
    expect((await list("?search=lin")).map((s) => s.name)).toEqual(["Lina Haddad"]);
    expect(await list(`?search=${encodeURIComponent(lina.admissionNumber)}`)).toEqual([]);

    const teacher = {
      schoolId: fixture.schoolId,
      userId: fixture.users.INSTRUCTOR.id,
      roles: [ROLES.INSTRUCTOR],
    };
    const denied = await authenticatedRequest(harness!, "GET", "/api/finance/students", teacher);
    expect(denied.status).toBe(403);
  });
});
