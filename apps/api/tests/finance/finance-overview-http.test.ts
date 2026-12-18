/**
 * The finance dashboard's overview (`GET /api/finance/reports/overview`): billed and collected in a
 * range, owed and overdue today with its aging, collections over time and by method, invoice
 * status and what each grade owes — from Studafy's own invoice and payment records, narrowed to a
 * grade or section through this year's placements. Drafts, cancelled invoices and unconfirmed
 * payments never count. Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/finance-overview-http.test.ts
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

async function actorOf(fixture: TenantFixture, role: Role): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@test.local`,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, role);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [role] };
}

function asAdmin<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** A date `days` from today (negative for the past), far enough from any edge to not flake. */
function daysFromToday(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function invoice(
  schoolId: string,
  studentId: string,
  money: { total: number; outstanding: number; issued: string; due: string; status?: string },
): Promise<void> {
  await asAdmin(schoolId, async (tx) => {
    await tx`
      INSERT INTO app.invoice_cache
        (school_id, student_id, currency_id, erpnext_docname, erpnext_status,
         total_amount_minor, outstanding_amount_minor, issued_date, due_date, last_synced_at)
      VALUES (${schoolId}::uuid, ${studentId}::uuid,
              (SELECT id FROM app.currencies WHERE code = 'JOD'), ${crypto.randomUUID()},
              ${money.status ?? "submitted"}, ${money.total}, ${money.outstanding},
              ${money.issued}::date, ${money.due}::date, now())
    `;
  });
}

async function payment(
  schoolId: string,
  studentId: string,
  money: { amount: number; date: string; mode: string; status?: string },
): Promise<void> {
  await asAdmin(schoolId, async (tx) => {
    await tx`
      INSERT INTO app.payment_cache
        (school_id, student_id, currency_id, erpnext_docname, erpnext_status, amount_minor,
         payment_date, last_synced_at, payment_mode, status, confirmed_at)
      VALUES (${schoolId}::uuid, ${studentId}::uuid,
              (SELECT id FROM app.currencies WHERE code = 'JOD'), ${crypto.randomUUID()},
              'Submitted', ${money.amount}, ${money.date}::date, now(), ${money.mode},
              ${money.status ?? "confirmed"},
              -- The database's clock, as created_at's default is: a confirmed_at from the test
              -- runner's clock can land before created_at (ck_payment_cache_confirmed_after_created).
              CASE WHEN ${money.status ?? "confirmed"} = 'confirmed' THEN now() END)
    `;
  });
}

/** Grade 5 with sections A and B this year; `placements` puts students in them. */
async function classes(
  fixture: TenantFixture,
  placements: { a: string[]; b: string[] },
): Promise<{ gradeId: string; sectionA: string; sectionB: string }> {
  return asAdmin(fixture.schoolId, async (tx) => {
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, name_ar, sort_order)
      VALUES (${fixture.schoolId}::uuid, 'Grade 5', 'الصف الخامس', 5)
      RETURNING id
    `;
    const section = async (name: string) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${fixture.schoolId}::uuid, ${fixture.academicYear.id}::uuid, ${grade!.id}::uuid,
                ${name})
        RETURNING id
      `;
      return row!.id;
    };
    const sectionA = await section("A");
    const sectionB = await section("B");
    for (const [sectionId, students] of [
      [sectionA, placements.a],
      [sectionB, placements.b],
    ] as const) {
      for (const studentId of students) {
        await tx`
          INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
          VALUES (${fixture.schoolId}::uuid, ${studentId}::uuid, ${fixture.academicYear.id}::uuid,
                  ${sectionId}::uuid)
        `;
      }
    }
    return { gradeId: grade!.id, sectionA, sectionB };
  });
}

interface Overview {
  interval: string;
  currencies: {
    currency: string;
    invoiced: { amount_minor: number; count: number };
    collected: { amount_minor: number; count: number };
    outstanding: { amount_minor: number; count: number; students: number };
    overdue: { amount_minor: number; count: number; students: number };
    trend: { bucket_start: string; collected_minor: number }[];
    by_method: { payment_mode: string | null; amount_minor: number; count: number }[];
    invoice_states: Record<string, number>;
    aging: Record<string, number>;
    by_grade: { id: string | null; name: string | null; outstanding_minor: number }[];
  }[];
}

const RANGE = `from_date=${daysFromToday(-60)}&to_date=${daysFromToday(0)}`;

/**
 * Ali (section A) and Sara (section B) of Grade 5, and Omar placed nowhere. In the range: Ali paid
 * one invoice in full and owes another, 45 days late; Sara owes one not yet due and paid part of
 * it. Before the range: Omar owes one 120 days late. Plus a draft and a pending payment that must
 * not count.
 */
async function seed() {
  const fixture = await createFullTenant(database!.sql);
  const student = (firstName: string) =>
    createStudent(database!.sql, fixture.schoolId, { firstName, lastName: "Test" });
  const ali = await student("Ali");
  const sara = await student("Sara");
  const omar = await student("Omar");
  const places = await classes(fixture, { a: [ali.id], b: [sara.id] });
  const id = fixture.schoolId;

  await invoice(id, ali.id, {
    total: 50_000,
    outstanding: 0,
    issued: daysFromToday(-50),
    due: daysFromToday(-40),
  });
  await invoice(id, ali.id, {
    total: 30_000,
    outstanding: 30_000,
    issued: daysFromToday(-55),
    due: daysFromToday(-45),
  });
  await invoice(id, sara.id, {
    total: 40_000,
    outstanding: 15_000,
    issued: daysFromToday(-10),
    due: daysFromToday(20),
  });
  await invoice(id, omar.id, {
    total: 20_000,
    outstanding: 20_000,
    issued: daysFromToday(-200),
    due: daysFromToday(-120),
  });
  await invoice(id, omar.id, {
    total: 99_000,
    outstanding: 99_000,
    issued: daysFromToday(-5),
    due: daysFromToday(-1),
    status: "Draft",
  });

  await payment(id, ali.id, { amount: 50_000, date: daysFromToday(-42), mode: "cash" });
  await payment(id, sara.id, { amount: 25_000, date: daysFromToday(-3), mode: "bank_transfer" });
  await payment(id, sara.id, {
    amount: 7_000,
    date: daysFromToday(-2),
    mode: "cash",
    status: "pending",
  });
  return { fixture, ...places };
}

async function overview(actor: Actor, query: string): Promise<Overview> {
  const response = await authenticatedRequest(
    harness!,
    "GET",
    `/api/finance/reports/overview?${query}`,
    actor,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Overview;
}

describeDb("finance overview", () => {
  test("adds up billing, collections, what is owed and how late, for the school admin", async () => {
    const { fixture, gradeId } = await seed();
    const admin = await actorOf(fixture, ROLES.ORG_ADMIN);

    const report = await overview(admin, RANGE);
    expect(report.currencies).toHaveLength(1);
    const jod = report.currencies[0]!;
    expect(jod.currency).toBe("JOD");
    // Issued in the range: Ali's two and Sara's (not Omar's old one, not the draft).
    expect(jod.invoiced).toEqual({ amount_minor: 120_000, count: 3 });
    // Confirmed payments only.
    expect(jod.collected).toEqual({ amount_minor: 75_000, count: 2 });
    // Owed today on every issued invoice, whenever issued.
    expect(jod.outstanding).toEqual({ amount_minor: 65_000, count: 3, students: 3 });
    expect(jod.overdue).toEqual({ amount_minor: 50_000, count: 2, students: 2 });
    expect(jod.invoice_states).toEqual({ paid: 1, partly_paid: 1, unpaid: 0, overdue: 1 });
    expect(jod.aging).toEqual({
      not_due: 15_000,
      days_1_30: 0,
      days_31_60: 30_000,
      days_61_90: 0,
      days_90_plus: 20_000,
    });
    expect(jod.by_method).toEqual([
      { payment_mode: "cash", amount_minor: 50_000, count: 1 },
      { payment_mode: "bank_transfer", amount_minor: 25_000, count: 1 },
    ]);
    expect(jod.trend.map((point) => point.collected_minor)).toEqual([50_000, 25_000]);
    // Grade 5 (Ali and Sara), then the unplaced Omar.
    expect(jod.by_grade).toEqual([
      expect.objectContaining({ id: gradeId, name: "Grade 5", outstanding_minor: 45_000 }),
      expect.objectContaining({ id: null, outstanding_minor: 20_000 }),
    ]);
  });

  test("a grade narrows everything to its students and groups by section", async () => {
    const { fixture, gradeId, sectionA, sectionB } = await seed();
    const admin = await actorOf(fixture, ROLES.ORG_ADMIN);

    const jod = (await overview(admin, `${RANGE}&grade_level_id=${gradeId}`)).currencies[0]!;
    expect(jod.outstanding.amount_minor).toBe(45_000);
    expect(jod.collected.amount_minor).toBe(75_000);
    expect(jod.by_grade.map((row) => [row.id, row.name, row.outstanding_minor])).toEqual([
      [sectionA, "Grade 5 – A", 30_000],
      [sectionB, "Grade 5 – B", 15_000],
    ]);

    const sectionOnly = (await overview(admin, `${RANGE}&section_id=${sectionB}`)).currencies[0]!;
    expect(sectionOnly.invoiced).toEqual({ amount_minor: 40_000, count: 1 });
    expect(sectionOnly.collected).toEqual({ amount_minor: 25_000, count: 1 });
  });

  test("buckets the collections trend by month", async () => {
    const { fixture } = await seed();
    const finance = await actorOf(fixture, ROLES.FINANCE);

    const report = await overview(finance, `${RANGE}&interval=month`);
    expect(report.interval).toBe("month");
    for (const point of report.currencies[0]!.trend) {
      expect(point.bucket_start.endsWith("-01")).toBe(true);
    }
    expect(report.currencies[0]!.trend.reduce((sum, p) => sum + p.collected_minor, 0)).toBe(75_000);
  });

  test("is the finance report's audience only, and refuses a reversed range", async () => {
    const fixture = await createFullTenant(database!.sql);
    const principal = await actorOf(fixture, ROLES.PRINCIPAL);
    const admin = await actorOf(fixture, ROLES.ORG_ADMIN);

    const denied = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/reports/overview?${RANGE}`,
      principal,
    );
    expect(denied.status).toBe(403);

    const reversed = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/reports/overview?from_date=${daysFromToday(0)}&to_date=${daysFromToday(-5)}`,
      admin,
    );
    expect(reversed.status).toBe(400);

    const empty = await overview(admin, RANGE);
    expect(empty.currencies).toEqual([]);
  });
});
