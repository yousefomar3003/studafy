/**
 * Finance's students list (`GET /api/finance/student-accounts`): every student with their class this
 * year, family, guardians (with phones) and what they owe per currency. FINANCE holds billing:read
 * but not student:read, so the list must still name every student and guardian for a finance
 * caller, never reach another school, and stay closed to roles without billing:read. Requires a live
 * PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/student-accounts-http.test.ts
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
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

interface StudentAccount {
  id: string;
  name: string;
  admission_number: string;
  status: string;
  grade_level_name: string | null;
  section_name: string | null;
  family_id: string | null;
  family_name: string | null;
  guardians: { name: string; phone: string | null; email: string | null; is_primary: boolean }[];
  balances: { currency: string; outstanding: string; overdue: string; overdue_minor: number }[];
  last_payment_date: string | null;
}

interface StudentAccountList {
  students: StudentAccount[];
  total: number;
}

async function financeOf(fixture: TenantFixture): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `finance-${crypto.randomUUID().slice(0, 8)}@test.local`,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, ROLES.FINANCE);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [ROLES.FINANCE] };
}

async function list(actor: Actor, query = ""): Promise<StudentAccountList> {
  const response = await authenticatedRequest(
    harness!,
    "GET",
    `/api/finance/student-accounts${query}`,
    actor,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as StudentAccountList;
}

/** As the database owner role, armed for the school: fixtures only. */
async function seed<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>) {
  let result: T | undefined;
  await database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    result = await fn(tx);
  });
  return result as T;
}

async function invoice(
  schoolId: string,
  studentId: string,
  fields: { docname: string; currency: string; minor: number; due: string; status?: string },
) {
  await database!.sql`
    INSERT INTO app.invoice_cache
      (school_id, student_id, currency_id, erpnext_docname, erpnext_status,
       total_amount_minor, outstanding_amount_minor, issued_date, due_date, last_synced_at)
    SELECT ${schoolId}::uuid, ${studentId}::uuid, c.id, ${fields.docname},
           ${fields.status ?? "submitted"}, ${fields.minor}, ${fields.minor}, '2026-09-01'::date,
           ${fields.due}::date, now()
    FROM app.currencies AS c WHERE c.code = ${fields.currency}
  `;
}

describeDb("finance students list", () => {
  test("lists every student with class, family, guardian phones and balances; filters and pages", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const schoolId = fixture.schoolId;

    const amina = await createStudent(database!.sql, schoolId, {
      firstName: "Amina",
      lastName: "Tazi",
      admissionNumber: "FIN-001",
    });
    const omar = await createStudent(database!.sql, schoolId, {
      firstName: "Omar",
      lastName: "Haddad",
      admissionNumber: "FIN-002",
    });
    const lina = await createStudent(database!.sql, schoolId, {
      firstName: "Lina",
      lastName: "Saleh",
      admissionNumber: "FIN-003",
    });
    const mother = await createUser(database!.sql, schoolId, { displayName: "Huda Tazi" });
    const father = await createUser(database!.sql, schoolId, { displayName: "Karim Tazi" });

    const placed = await seed(schoolId, async (tx) => {
      await tx`UPDATE app.users SET phone = '+962 79 123 4567' WHERE id = ${mother.id}::uuid`;
      // A parent who signs in with a Studafy ID: no email.
      await tx`UPDATE app.users SET email = NULL, normalized_email = NULL, phone = '0777 000 111' WHERE id = ${father.id}::uuid`;
      await tx`UPDATE app.students SET status = 'withdrawn' WHERE id = ${omar.id}::uuid`;
      // The tenant's active year: class placements are read for it.
      const [year] = await tx<{ id: string; name: string }[]>`
        SELECT id::text AS id, name FROM app.academic_years
        WHERE school_id = ${schoolId}::uuid AND status = 'active'
      `;
      const [grade] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${schoolId}::uuid, 'Grade 5', 5) RETURNING id::text AS id
      `;
      const [section] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${schoolId}::uuid, ${year!.id}::uuid, ${grade!.id}::uuid, 'A')
        RETURNING id::text AS id
      `;
      await tx`
        INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
        VALUES (${schoolId}::uuid, ${amina.id}::uuid, ${year!.id}::uuid, ${section!.id}::uuid)
      `;
      const [family] = await tx<{ id: string }[]>`
        INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
        VALUES (${schoolId}::uuid, 'Family of Huda Tazi', ${mother.id}::uuid)
        RETURNING id::text AS id
      `;
      for (const parent of [mother.id, father.id]) {
        await tx`
          INSERT INTO app.parent_child_links
            (school_id, parent_user_id, student_id, relationship, family_id)
          VALUES (${schoolId}::uuid, ${parent}::uuid, ${amina.id}::uuid, 'guardian',
                  ${family!.id}::uuid)
        `;
      }
      return {
        gradeId: grade!.id,
        sectionId: section!.id,
        familyId: family!.id,
        yearName: year!.name,
      };
    });

    // Amina owes 100 JOD past due and 50 JOD not yet due; a draft is not debt. Lina owes 20 USD.
    await invoice(schoolId, amina.id, {
      docname: "SINV-A1",
      currency: "JOD",
      minor: 100_000,
      due: "2026-10-01",
    });
    await invoice(schoolId, amina.id, {
      docname: "SINV-A2",
      currency: "JOD",
      minor: 50_000,
      due: "2099-01-01",
    });
    await invoice(schoolId, amina.id, {
      docname: "SINV-A3",
      currency: "JOD",
      minor: 999_000,
      due: "2026-10-01",
      status: "draft",
    });
    await invoice(schoolId, lina.id, {
      docname: "SINV-L1",
      currency: "USD",
      minor: 2_000,
      due: "2099-01-01",
    });

    const all = await list(finance, "?limit=100");
    const names = all.students.map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["Amina Tazi", "Omar Haddad", "Lina Saleh"]));
    // Another school's students never appear.
    for (const student of other.students) {
      expect(all.students.some((s) => s.id === student.id)).toBe(false);
    }
    expect(all.total).toBe(all.students.length);

    const row = all.students.find((s) => s.id === amina.id)!;
    expect(row).toMatchObject({
      admission_number: "FIN-001",
      status: "enrolled",
      grade_level_name: "Grade 5",
      section_name: "A",
      family_id: placed.familyId,
      family_name: "Family of Huda Tazi",
      last_payment_date: null,
    });
    expect(row.guardians).toEqual([
      expect.objectContaining({ name: "Huda Tazi", phone: "+962 79 123 4567", is_primary: true }),
      expect.objectContaining({ name: "Karim Tazi", phone: "0777 000 111", email: null }),
    ]);
    expect(row.balances).toEqual([
      expect.objectContaining({ currency: "JOD", outstanding: "150.000", overdue: "100.000" }),
    ]);

    // A guardian's phone as typed differently, digits only, finds the child.
    expect((await list(finance, "?search=0791234567")).students.map((s) => s.id)).toEqual([
      amina.id,
    ]);
    expect((await list(finance, "?search=FIN-003")).students.map((s) => s.id)).toEqual([lina.id]);
    expect((await list(finance, `?grade_level_id=${placed.gradeId}`)).students).toHaveLength(1);
    expect((await list(finance, `?section_id=${placed.sectionId}`)).students[0]!.id).toBe(amina.id);
    expect((await list(finance, "?balance=overdue")).students.map((s) => s.id)).toEqual([amina.id]);
    expect((await list(finance, "?balance=outstanding")).students.map((s) => s.id).sort()).toEqual(
      [amina.id, lina.id].sort(),
    );
    expect((await list(finance, "?status=withdrawn")).students.map((s) => s.id)).toEqual([omar.id]);
    // Largest balance first (150 JOD before 20 USD), then everyone owing nothing.
    const byBalance = await list(finance, "?sort=outstanding&limit=2");
    expect(byBalance.students.map((s) => s.id)).toEqual([amina.id, lina.id]);
    expect(byBalance.total).toBe(all.total);
    // Past the last page: no rows, the total still told.
    const past = await list(finance, `?offset=${all.total + 5}`);
    expect(past).toEqual({ students: [], total: all.total });

    const options = (await (
      await authenticatedRequest(harness!, "GET", "/api/finance/student-accounts/options", finance)
    ).json()) as { academic_year: { name: string }; grade_levels: { name: string }[] };
    expect(options.academic_year.name).toBe(placed.yearName);
    expect(options.grade_levels).toContainEqual(
      expect.objectContaining({
        name: "Grade 5",
        sections: [expect.objectContaining({ name: "A" })],
      }),
    );

    // The student's own finance page carries the guardians too.
    const identity = (await (
      await authenticatedRequest(harness!, "GET", `/api/finance/students/${amina.id}`, finance)
    ).json()) as { guardians: { phone: string | null }[] };
    expect(identity.guardians.map((g) => g.phone)).toEqual(["+962 79 123 4567", "0777 000 111"]);
  });

  test("is closed to roles without billing:read", async () => {
    const fixture = await createFullTenant(database!.sql);
    for (const role of [ROLES.INSTRUCTOR, ROLES.PARENT, ROLES.STUDENT] as const) {
      const response = await authenticatedRequest(
        harness!,
        "GET",
        "/api/finance/student-accounts",
        { schoolId: fixture.schoolId, userId: fixture.users[role].id, roles: [role] },
      );
      expect(response.status).toBe(403);
    }
  });
});
