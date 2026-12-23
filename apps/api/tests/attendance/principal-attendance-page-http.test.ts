/**
 * What a principal sees of the school's attendance and people, against what the school admin sees.
 *
 * Full HTTP path -- JWT auth, permission gates and a real tenant transaction with RLS armed. The
 * teacher takes the register through the same endpoints the teacher app uses.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/attendance/principal-attendance-page-http.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  assignRole,
  authenticatedRequest,
  createEnrollment,
  createFullTenant,
  createStudent,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
  setAttendanceCalendar,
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

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

interface World {
  tenant: TenantFixture;
  today: string;
  sectionA: string;
  sectionB: string;
  /** In section A and the fixture class. */
  studentA: string;
  /** In section B and the fixture class. */
  studentB: string;
  principal: Actor;
  admin: Actor;
  officer: Actor;
  /** The fixture class's lead teacher. */
  teacher: Actor;
}

interface DailySections {
  attendance_mode: string;
  sections: {
    section_id: string;
    name: string;
    effective_attendance_mode: string;
    student_count: number;
    register: { id: string; status: string } | null;
  }[];
}

interface Summary {
  totals: { total_records: number; present_count: number; absent_count: number };
  items: { group_by: string; student_id?: string; class_id?: string; total_records: number }[];
}

async function asAdminTx<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let value: T | undefined;
  await database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    value = await fn(tx);
  });
  return value as T;
}

async function buildWorld(mode: "per_subject" | "daily"): Promise<World> {
  const sql = database!.sql;
  const tenant = await createFullTenant(sql);
  const schoolId = tenant.schoolId;
  await setAttendanceCalendar(sql, schoolId, { mode, schoolDays: EVERY_DAY });

  const principalUser = await createUser(sql, schoolId);
  await assignRole(sql, schoolId, principalUser.id, ROLES.PRINCIPAL);
  const officerUser = await createUser(sql, schoolId);
  await assignRole(sql, schoolId, officerUser.id, ROLES.ATTENDANCE_OFFICER);
  const teacher = tenant.teachers[0]!;
  await assignRole(sql, schoolId, teacher.userId, ROLES.INSTRUCTOR);

  const studentA = tenant.students[0]!.id;
  const studentB = (await createStudent(sql, schoolId, { firstName: "Badr", lastName: "Bee" })).id;
  await createEnrollment(sql, schoolId, tenant.cls.id, studentB);

  const { sectionA, sectionB, today } = await asAdminTx(schoolId, async (tx) => {
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, sort_order)
      VALUES (${schoolId}, 'Grade 7', 7) RETURNING id
    `;
    const sections = await tx<{ id: string; name: string }[]>`
      INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
      VALUES (${schoolId}, ${tenant.academicYear.id}, ${grade!.id}, 'A'),
             (${schoolId}, ${tenant.academicYear.id}, ${grade!.id}, 'B')
      RETURNING id, name
    `;
    const a = sections.find((row) => row.name === "A")!.id;
    const b = sections.find((row) => row.name === "B")!.id;
    await tx`
      INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
      VALUES (${schoolId}, ${studentA}, ${tenant.academicYear.id}, ${a}),
             (${schoolId}, ${studentB}, ${tenant.academicYear.id}, ${b})
    `;
    const [row] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
    return { sectionA: a, sectionB: b, today: row!.today };
  });

  return {
    tenant,
    today,
    sectionA,
    sectionB,
    studentA,
    studentB,
    principal: { schoolId, userId: principalUser.id, roles: [ROLES.PRINCIPAL] },
    admin: { schoolId, userId: tenant.users.ORG_ADMIN.id, roles: [ROLES.ORG_ADMIN] },
    officer: { schoolId, userId: officerUser.id, roles: [ROLES.ATTENDANCE_OFFICER] },
    teacher: { schoolId, userId: teacher.userId, roles: [ROLES.INSTRUCTOR] },
  };
}

function request(actor: Actor, method: string, path: string, body?: unknown) {
  return authenticatedRequest(
    harness!,
    method,
    path,
    { channel: "web", ...actor },
    {
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );
}

async function getJson<T>(actor: Actor, path: string): Promise<T> {
  const res = await request(actor, "GET", path);
  expect(res.status).toBe(200);
  return (await res.json()) as T;
}

/** The teacher takes and submits today's subject register, as the teacher app does. */
async function teacherTakesSubjectRegister(world: World) {
  const opened = await request(world.teacher, "POST", "/api/attendance/sessions", {
    class_id: world.tenant.cls.id,
    session_date: world.today,
  });
  expect(opened.status).toBe(201);
  const sessionId = ((await opened.json()) as { id: string }).id;
  const recorded = await request(world.teacher, "POST", "/api/attendance/records/batch", {
    attendance_session_id: sessionId,
    records: [
      { student_id: world.studentA, status: "present" },
      { student_id: world.studentB, status: "absent" },
    ],
  });
  expect(recorded.status).toBe(201);
  const submitted = await request(world.teacher, "PATCH", `/api/attendance/sessions/${sessionId}`, {
    status: "submitted",
  });
  expect(submitted.status).toBe(200);
}

/** Everything the home page's school statistics read for the last 30 days. */
async function homeStatistics(actor: Actor, today: string) {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 29);
  const range = `start_date=${start.toISOString().slice(0, 10)}&end_date=${today}`;
  return {
    people: await getJson<unknown>(actor, `/api/users/people-stats?${range}`),
    byClass: await getJson<unknown>(
      actor,
      `/api/attendance/reports/summary?${range}&group_by=class&limit=500`,
    ),
    trend: await getJson<unknown>(actor, `/api/attendance/reports/trends?${range}&interval=day`),
    classes: await getJson<{ items?: unknown[]; data?: unknown[] }>(
      actor,
      `/api/academics/classes?limit=100`,
    ),
  };
}

/** The same answer twice differs only in when it was generated. */
function withoutTimestamps(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, item: unknown) => (key === "generated_at" ? undefined : item)),
  );
}

describeDb("principal home statistics", () => {
  test("a principal of the school gets exactly what the school admin gets", async () => {
    const world = await buildWorld("per_subject");
    await teacherTakesSubjectRegister(world);

    const admin = await homeStatistics(world.admin, world.today);
    const principal = await homeStatistics(world.principal, world.today);
    expect(withoutTimestamps(principal)).toEqual(withoutTimestamps(admin));

    // And it is the school's real data, not two empty answers.
    // Accounts by role: the fixture's student, parent and two instructors, and the officer.
    expect(admin.people).toMatchObject({
      students: { total: 1 },
      teachers: { total: 2 },
      parents: { total: 1 },
      attendance_officers: { total: 1 },
    });
    expect(admin.byClass).toMatchObject({
      items: [expect.objectContaining({ class_id: world.tenant.cls.id, total_records: 2 })],
    });
    expect(admin.trend).toMatchObject({
      points: [expect.objectContaining({ bucket_start: world.today, total_records: 2 })],
    });
  });

  test("a principal whose account belongs to another school sees that school, not this one", async () => {
    // The pattern in the report (fewer users, no teachers, no classes, no attendance) is what a
    // session armed with another school's id returns: every query is pinned to the token's school.
    const world = await buildWorld("per_subject");
    await teacherTakesSubjectRegister(world);
    const other = await createFullTenant(database!.sql);
    const elsewhere = await createUser(database!.sql, other.schoolId);
    await assignRole(database!.sql, other.schoolId, elsewhere.id, ROLES.PRINCIPAL);
    const stranger: Actor = {
      schoolId: other.schoolId,
      userId: elsewhere.id,
      roles: [ROLES.PRINCIPAL],
    };

    const stats = await homeStatistics(stranger, world.today);
    expect(stats.byClass).toMatchObject({ items: [] });
    expect(stats.trend).toMatchObject({ points: [] });
    // The other school's own accounts: no attendance officer, unlike this school.
    expect(stats.people).toMatchObject({ attendance_officers: { total: 0 } });
  });
});

describeDb("principal attendance page, per-subject school", () => {
  test("lists every section with the day's folded mark, for the principal and the admin alike", async () => {
    const world = await buildWorld("per_subject");
    await teacherTakesSubjectRegister(world);

    for (const actor of [world.principal, world.admin]) {
      // The default list is the daily-register sections only: none in a per-subject school.
      const dailyOnly = await getJson<DailySections>(
        actor,
        `/api/attendance/daily-sections?date=${world.today}`,
      );
      expect(dailyOnly.attendance_mode).toBe("per_subject");
      expect(dailyOnly.sections).toEqual([]);

      // What the page reads: every section, each with its real mode and no daily register.
      const all = await getJson<DailySections>(
        actor,
        `/api/attendance/daily-sections?date=${world.today}&all_modes=true`,
      );
      expect(
        all.sections.map((s) => [
          s.section_id,
          s.name,
          s.effective_attendance_mode,
          s.student_count,
          s.register,
        ]),
      ).toEqual([
        [world.sectionA, "A", "per_subject", 1, null],
        [world.sectionB, "B", "per_subject", 1, null],
      ]);

      // The rosters the table is built from.
      const roster = await getJson<{ students: { id: string }[] }>(
        actor,
        `/api/attendance/sections/${world.sectionB}/roster`,
      );
      expect(roster.students.map((s) => s.id)).toEqual([world.studentB]);

      // The day's marks: the submitted subject register, folded per student.
      const day = await getJson<Summary>(
        actor,
        `/api/attendance/reports/summary?start_date=${world.today}&end_date=${world.today}&group_by=student`,
      );
      expect(day.totals).toMatchObject({ total_records: 2, present_count: 1, absent_count: 1 });
      expect(new Set(day.items.map((item) => item.student_id))).toEqual(
        new Set([world.studentA, world.studentB]),
      );

      // The class view counts the subject class's register.
      const byClass = await getJson<Summary>(
        actor,
        `/api/attendance/reports/summary?start_date=${world.today}&end_date=${world.today}&group_by=class`,
      );
      expect(byClass.items).toEqual([
        expect.objectContaining({ class_id: world.tenant.cls.id, total_records: 2 }),
      ]);
    }
  });

  test("row scope holds: a subject teacher still sees no section, and the officer sees them all", async () => {
    const world = await buildWorld("per_subject");

    const teacherList = await getJson<DailySections>(
      world.teacher,
      `/api/attendance/daily-sections?date=${world.today}&all_modes=true`,
    );
    expect(teacherList.sections).toEqual([]);

    const officerList = await getJson<DailySections>(
      world.officer,
      `/api/attendance/daily-sections?date=${world.today}&all_modes=true`,
    );
    expect(officerList.sections.map((s) => s.section_id)).toEqual([world.sectionA, world.sectionB]);
  });
});

describeDb("principal attendance page, daily school", () => {
  test("the daily list is unchanged and all_modes adds nothing", async () => {
    const world = await buildWorld("daily");
    const opened = await request(world.officer, "POST", "/api/attendance/daily-registers", {
      section_id: world.sectionA,
      session_date: world.today,
    });
    expect(opened.status).toBe(201);
    const registerId = ((await opened.json()) as { id: string }).id;
    expect(
      (
        await request(
          world.officer,
          "POST",
          `/api/attendance/daily-registers/${registerId}/records`,
          { records: [{ student_id: world.studentA, status: "late", minutes_late: 5 }] },
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await request(world.officer, "PATCH", `/api/attendance/daily-registers/${registerId}`, {
          status: "submitted",
        })
      ).status,
    ).toBe(200);

    const dailyOnly = await getJson<DailySections>(
      world.principal,
      `/api/attendance/daily-sections?date=${world.today}`,
    );
    const all = await getJson<DailySections>(
      world.principal,
      `/api/attendance/daily-sections?date=${world.today}&all_modes=true`,
    );
    expect(all).toEqual(dailyOnly);
    expect(all.sections.map((s) => [s.name, s.effective_attendance_mode, s.register?.id])).toEqual([
      ["A", "daily", registerId],
      ["B", "daily", undefined],
    ]);

    const records = await getJson<{ records: { student_id: string; status: string }[] }>(
      world.principal,
      `/api/attendance/daily-registers/${registerId}/records`,
    );
    expect(records.records).toEqual([
      expect.objectContaining({ student_id: world.studentA, status: "late" }),
    ]);
  });
});
