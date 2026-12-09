/**
 * Attendance once a day, and the school's working days (migration 000280).
 *
 * Full HTTP path -- JWT auth, permission gates and a real tenant transaction with RLS armed -- for:
 *
 *   - the attendance settings (mode + school days), saved from the next school day on;
 *   - daily registers per section, opened by the attendance office or the homeroom teacher;
 *   - registers refused on days that are not school days, and of the wrong kind for the mode;
 *   - the homeroom teacher's access: their own section's daily register and nothing more;
 *   - the shared day view, reports and the alert window counting school days only, both modes;
 *   - the class-register endpoints keeping their exact shape;
 *   - the setup guide's `attendance_settings` step.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/attendance/attendance-daily-mode-http.test.ts
 */

import { ERROR_CODES, ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  appDatabaseFor,
  assignRole,
  authenticatedRequest,
  createEnrollment,
  createFullTenant,
  createStudent,
  createTeacher,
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

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

interface World {
  tenant: TenantFixture;
  schoolId: string;
  today: string;
  tomorrow: string;
  sectionA: string;
  sectionB: string;
  /** In section A, and in the fixture class the homeroom teacher teaches. */
  studentA: string;
  /** In section A, in no class the homeroom teacher teaches. */
  studentA2: string;
  /** In section B. */
  studentB: string;
  admin: Actor;
  officer: Actor;
  /** Teaches the fixture class; homeroom teacher of section A once set. */
  homeroom: Actor;
  homeroomTeacherId: string;
  /** Another teacher, homeroom of nothing. */
  otherTeacher: Actor;
  otherTeacherId: string;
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

/** Runs as the runtime role with the given user armed, exactly as the API does. */
async function asUser<T>(actor: Actor, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let value: T | undefined;
  await appDatabaseFor(database!.sql).begin(async (tx) => {
    await tx`SELECT set_config('app.school_id', ${actor.schoolId}, true)`;
    await tx`SELECT set_config('app.user_id', ${actor.userId}, true)`;
    await tx`SELECT set_config('role', 'studafy_app', true)`;
    value = await fn(tx);
  });
  return value as T;
}

function shift(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** ISO weekday (1=Mon..7=Sun) of a YYYY-MM-DD date. */
function isoWeekday(date: string): number {
  return ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

async function buildWorld(
  calendar: { mode: "per_subject" | "daily"; schoolDays?: number[] } = { mode: "per_subject" },
): Promise<World> {
  const sql = database!.sql;
  const tenant = await createFullTenant(sql);
  const schoolId = tenant.schoolId;
  await setAttendanceCalendar(sql, schoolId, {
    mode: calendar.mode,
    schoolDays: calendar.schoolDays ?? EVERY_DAY,
  });

  const officerUser = await createUser(sql, schoolId);
  await assignRole(sql, schoolId, officerUser.id, ROLES.ATTENDANCE_OFFICER);

  const homeroomTeacher = tenant.teachers[0]!;
  await assignRole(sql, schoolId, homeroomTeacher.userId, ROLES.INSTRUCTOR);
  const other = await createTeacher(sql, schoolId);
  await assignRole(sql, schoolId, other.userId, ROLES.INSTRUCTOR);

  const studentA = tenant.students[0]!.id;
  const studentA2 = (await createStudent(sql, schoolId, { firstName: "Alma", lastName: "Two" })).id;
  const studentB = (await createStudent(sql, schoolId, { firstName: "Badr", lastName: "Bee" })).id;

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
             (${schoolId}, ${studentA2}, ${tenant.academicYear.id}, ${a}),
             (${schoolId}, ${studentB}, ${tenant.academicYear.id}, ${b})
    `;
    const [row] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
    return { sectionA: a, sectionB: b, today: row!.today };
  });

  return {
    tenant,
    schoolId,
    today,
    tomorrow: shift(today, 1),
    sectionA,
    sectionB,
    studentA,
    studentA2,
    studentB,
    admin: { schoolId, userId: tenant.users.ORG_ADMIN.id, roles: [ROLES.ORG_ADMIN] },
    officer: { schoolId, userId: officerUser.id, roles: [ROLES.ATTENDANCE_OFFICER] },
    homeroom: { schoolId, userId: homeroomTeacher.userId, roles: [ROLES.INSTRUCTOR] },
    homeroomTeacherId: homeroomTeacher.id,
    otherTeacher: { schoolId, userId: other.userId, roles: [ROLES.INSTRUCTOR] },
    otherTeacherId: other.id,
  };
}

function request(
  actor: Actor,
  method: string,
  path: string,
  body?: unknown,
  options: { channel?: "web" | "mobile"; language?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (options.language) headers["Accept-Language"] = options.language;
  return authenticatedRequest(
    harness!,
    method,
    path,
    { channel: options.channel ?? "web", ...actor },
    { headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
  );
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function openDaily(actor: Actor, sectionId: string, date: string) {
  return request(actor, "POST", "/api/attendance/daily-registers", {
    section_id: sectionId,
    session_date: date,
  });
}

async function setHomeroom(world: World, sectionId: string, teacherId: string | null) {
  const res = await request(
    world.admin,
    "PUT",
    `/api/academics/sections/${sectionId}/homeroom-teacher`,
    { teacher_id: teacherId },
  );
  expect(res.status).toBe(200);
  return json<{ homeroom_teacher_id: string | null }>(res);
}

// ---------------------------------------------------------------------------
// Settings and the "from the next day" rule
// ---------------------------------------------------------------------------

describeDb("attendance settings", () => {
  test("a change applies from the school's next day, and today keeps its mode", async () => {
    const world = await buildWorld();

    const before = await request(world.admin, "GET", "/api/attendance/settings");
    expect(before.status).toBe(200);
    expect(await json(before)).toMatchObject({
      attendance_mode: "per_subject",
      school_days: EVERY_DAY,
      today: world.today,
      is_school_day_today: true,
      pending: null,
      saved_at: null,
    });

    const saved = await request(world.admin, "PUT", "/api/attendance/settings", {
      attendance_mode: "daily",
      school_days: [7, 1, 2, 3, 4],
    });
    expect(saved.status).toBe(200);
    const body = await json<{
      attendance_mode: string;
      pending: { attendance_mode: string; school_days: number[]; effective_from: string };
      saved_at: string | null;
    }>(saved);
    expect(body.attendance_mode).toBe("per_subject");
    expect(body.pending).toEqual({
      attendance_mode: "daily",
      school_days: [7, 1, 2, 3, 4],
      effective_from: world.tomorrow,
    });
    expect(body.saved_at).not.toBeNull();

    // Today: still per subject, so a class register opens and a daily register is refused.
    const classToday = await request(world.homeroom, "POST", "/api/attendance/sessions", {
      class_id: world.tenant.cls.id,
      session_date: world.today,
    });
    expect(classToday.status).toBe(201);
    const dailyToday = await openDaily(world.officer, world.sectionA, world.today);
    expect(dailyToday.status).toBe(409);
    expect((await json<{ code: string }>(dailyToday)).code).toBe(
      ERROR_CODES.ATTENDANCE_MODE_MISMATCH,
    );

    // From the next school day on: daily. Find one within the new week.
    let day = world.tomorrow;
    while (![7, 1, 2, 3, 4].includes(isoWeekday(day))) day = shift(day, 1);
    const calendar = await request(
      world.officer,
      "GET",
      `/api/attendance/calendar?start_date=${world.today}&end_date=${day}`,
    );
    const { days } = await json<{
      days: { date: string; attendance_mode: string; is_school_day: boolean }[];
    }>(calendar);
    expect(days[0]).toEqual({
      date: world.today,
      attendance_mode: "per_subject",
      is_school_day: true,
    });
    expect(days.at(-1)).toEqual({ date: day, attendance_mode: "daily", is_school_day: true });

    const dailyLater = await openDaily(world.officer, world.sectionA, day);
    expect(dailyLater.status).toBe(201);
    const classLater = await request(world.homeroom, "POST", "/api/attendance/sessions", {
      class_id: world.tenant.cls.id,
      session_date: day,
    });
    expect(classLater.status).toBe(409);
  });

  test("only a school admin on the web changes them; staff who take attendance read them", async () => {
    const world = await buildWorld();
    const body = { attendance_mode: "daily", school_days: [1, 2, 3, 4, 5] };

    expect((await request(world.officer, "PUT", "/api/attendance/settings", body)).status).toBe(
      403,
    );
    expect((await request(world.homeroom, "PUT", "/api/attendance/settings", body)).status).toBe(
      403,
    );
    expect(
      (await request(world.admin, "PUT", "/api/attendance/settings", body, { channel: "mobile" }))
        .status,
    ).toBe(403);
    expect(
      (
        await request(world.homeroom, "GET", "/api/attendance/settings", undefined, {
          channel: "mobile",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(world.admin, "PUT", "/api/attendance/settings", {
          attendance_mode: "daily",
          school_days: [1, 1],
        })
      ).status,
    ).toBe(400);
  });

  test("the timetable's school week is the same setting", async () => {
    const world = await buildWorld();
    await request(world.admin, "PUT", "/api/attendance/settings", {
      attendance_mode: "per_subject",
      school_days: [6, 7, 1, 2, 3],
    });
    const timetable = await request(world.admin, "GET", "/api/academics/timetable-settings");
    expect((await json<{ school_days: number[] }>(timetable)).school_days).toEqual([6, 7, 1, 2, 3]);

    // And the timetable's school-week dialog writes it for attendance, from the next day.
    const put = await request(world.admin, "PUT", "/api/academics/timetable-settings", {
      school_days: [1, 2, 3, 4, 5],
      periods_per_day: 8,
    });
    expect(put.status).toBe(200);
    const settings = await json<{ pending: { school_days: number[] } | null }>(
      await request(world.admin, "GET", "/api/attendance/settings"),
    );
    expect(settings.pending?.school_days).toEqual([1, 2, 3, 4, 5]);
  });

  test("the setup guide ticks attendance_settings once the settings are saved", async () => {
    const world = await buildWorld();
    const doneSteps = () =>
      asUser(world.admin, async (tx) => {
        const [row] = await tx<{ done: string[] }[]>`SELECT app.school_setup_done_steps() AS done`;
        return row!.done;
      });

    expect(await doneSteps()).not.toContain("attendance_settings");
    const profileBefore = (await doneSteps()).includes("school_profile");
    await request(world.admin, "PUT", "/api/attendance/settings", {
      attendance_mode: "per_subject",
      school_days: EVERY_DAY,
    });
    const after = await doneSteps();
    expect(after).toContain("attendance_settings");
    // Saving attendance settings is not setting up the school profile.
    expect(after.includes("school_profile")).toBe(profileBefore);
  });
});

// ---------------------------------------------------------------------------
// Closed days
// ---------------------------------------------------------------------------

describeDb("days that are not school days", () => {
  test("opening or recording a register on a closed day is refused, in English and Arabic", async () => {
    const world = await buildWorld({ mode: "per_subject" });
    // Open a class register today while today is a school day...
    const opened = await request(world.homeroom, "POST", "/api/attendance/sessions", {
      class_id: world.tenant.cls.id,
      session_date: world.today,
    });
    expect(opened.status).toBe(201);
    const sessionId = (await json<{ id: string }>(opened)).id;

    // ...then the school's week no longer includes today's weekday or yesterday's.
    const closed = EVERY_DAY.filter(
      (d) => d !== isoWeekday(world.today) && d !== isoWeekday(shift(world.today, -1)),
    );
    await setAttendanceCalendar(database!.sql, world.schoolId, { schoolDays: closed });

    const yesterday = shift(world.today, -1);
    const refused = await request(world.homeroom, "POST", "/api/attendance/sessions", {
      class_id: world.tenant.cls.id,
      session_date: yesterday,
    });
    expect(refused.status).toBe(422);
    const en = await json<{ code: string; detail: string }>(refused);
    expect(en.code).toBe(ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY);
    expect(en.detail).toContain("not a school day");

    const refusedAr = await request(
      world.homeroom,
      "POST",
      "/api/attendance/sessions",
      { class_id: world.tenant.cls.id, session_date: yesterday },
      { language: "ar" },
    );
    const ar = await json<{ code: string; detail: string }>(refusedAr);
    expect(ar.code).toBe(ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY);
    expect(ar.detail).toContain("ليس يوم دوام");

    // Recording into the register opened before the change is refused too.
    const batch = await request(world.homeroom, "POST", "/api/attendance/records/batch", {
      attendance_session_id: sessionId,
      records: [{ student_id: world.studentA, status: "present" }],
    });
    expect(batch.status).toBe(422);
    expect((await json<{ code: string }>(batch)).code).toBe(ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY);

    // The same for a daily register.
    await setAttendanceCalendar(database!.sql, world.schoolId, {
      schoolDays: closed,
      mode: "daily",
    });
    const daily = await openDaily(world.officer, world.sectionA, yesterday);
    expect(daily.status).toBe(422);
    expect((await json<{ code: string }>(daily)).code).toBe(ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY);
    const sections = await json<{ is_school_day: boolean }>(
      await request(world.officer, "GET", `/api/attendance/daily-sections?date=${yesterday}`),
    );
    expect(sections.is_school_day).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Daily registers
// ---------------------------------------------------------------------------

describeDb("daily registers", () => {
  test("the attendance office lists sections, takes and submits a section's register", async () => {
    const world = await buildWorld({ mode: "daily" });

    const listed = await request(
      world.officer,
      "GET",
      `/api/attendance/daily-sections?date=${world.today}`,
    );
    expect(listed.status).toBe(200);
    const list = await json<{
      attendance_mode: string;
      is_school_day: boolean;
      sections: { section_id: string; name: string; student_count: number; register: unknown }[];
    }>(listed);
    expect(list.attendance_mode).toBe("daily");
    expect(list.is_school_day).toBe(true);
    expect(list.sections.map((s) => [s.name, s.student_count, s.register])).toEqual([
      ["A", 2, null],
      ["B", 1, null],
    ]);

    const opened = await openDaily(world.officer, world.sectionA, world.today);
    expect(opened.status).toBe(201);
    const register = await json<{ id: string; section_id: string; status: string }>(opened);
    expect(register).toMatchObject({ section_id: world.sectionA, status: "open" });
    const again = await openDaily(world.officer, world.sectionA, world.today);
    expect(again.status).toBe(200);
    expect((await json<{ id: string }>(again)).id).toBe(register.id);

    const roster = await json<{ students: { id: string }[] }>(
      await request(world.officer, "GET", `/api/attendance/sections/${world.sectionA}/roster`),
    );
    expect(roster.students.map((s) => s.id).sort()).toEqual(
      [world.studentA, world.studentA2].sort(),
    );

    const outsider = await request(
      world.officer,
      "POST",
      `/api/attendance/daily-registers/${register.id}/records`,
      { records: [{ student_id: world.studentB, status: "present" }] },
    );
    expect(outsider.status).toBe(400);
    expect((await json<{ code: string }>(outsider)).code).toBe(
      ERROR_CODES.ATTENDANCE_STUDENT_NOT_IN_SECTION,
    );

    const recorded = await request(
      world.officer,
      "POST",
      `/api/attendance/daily-registers/${register.id}/records`,
      {
        records: [
          { student_id: world.studentA, status: "absent" },
          { student_id: world.studentA2, status: "late", minutes_late: 10 },
        ],
      },
    );
    expect(recorded.status).toBe(201);
    expect((await json<{ total_count: number }>(recorded)).total_count).toBe(2);

    const submitted = await request(
      world.officer,
      "PATCH",
      `/api/attendance/daily-registers/${register.id}`,
      { status: "submitted" },
    );
    expect(submitted.status).toBe(200);
    expect((await json<{ status: string }>(submitted)).status).toBe("submitted");

    const records = await json<{ records: { student_id: string; status: string }[] }>(
      await request(world.officer, "GET", `/api/attendance/daily-registers/${register.id}/records`),
    );
    expect(records.records).toHaveLength(2);

    const afterList = await json<{
      sections: { name: string; register: { id: string; status: string } | null }[];
    }>(await request(world.officer, "GET", `/api/attendance/daily-sections?date=${world.today}`));
    expect(afterList.sections.find((s) => s.name === "A")?.register).toMatchObject({
      id: register.id,
      status: "submitted",
    });

    // A daily register's records are corrected like any other (same correction endpoint).
    const absent = records.records.find((r) => r.student_id === world.studentA)!;
    const recordId = (absent as unknown as { id: string }).id;
    const corrected = await request(world.officer, "PATCH", `/api/attendance/records/${recordId}`, {
      status: "excused",
      reason: "Note from home",
    });
    expect(corrected.status).toBe(200);

    // The shared day view: the student's day comes from the daily register.
    const days = await json<{ days: { date: string; status: string; source: string }[] }>(
      await request(
        world.officer,
        "GET",
        `/api/attendance/students/${world.studentA2}/days?start_date=${world.today}&end_date=${world.today}`,
      ),
    );
    expect(days.days).toEqual([
      expect.objectContaining({ date: world.today, status: "late", source: "daily" }),
    ]);
  });

  test("the class-register endpoints keep their exact shape and never show a daily register", async () => {
    const world = await buildWorld({ mode: "daily" });
    const register = await json<{ id: string }>(
      await openDaily(world.officer, world.sectionA, world.today),
    );

    const list = await json<{ attendance_sessions: { id: string }[]; total: number }>(
      await request(world.officer, "GET", `/api/attendance/sessions?session_date=${world.today}`),
    );
    expect(list.attendance_sessions.map((s) => s.id)).not.toContain(register.id);
    expect(list.total).toBe(0);
    expect(
      (await request(world.officer, "GET", `/api/attendance/sessions/${register.id}`)).status,
    ).toBe(404);
    expect(
      (
        await request(world.officer, "PATCH", `/api/attendance/sessions/${register.id}`, {
          status: "cancelled",
        })
      ).status,
    ).toBe(404);

    // A per-subject school's class register comes back with exactly the old fields.
    const perSubject = await buildWorld({ mode: "per_subject" });
    const opened = await request(perSubject.homeroom, "POST", "/api/attendance/sessions", {
      class_id: perSubject.tenant.cls.id,
      session_date: perSubject.today,
    });
    expect(opened.status).toBe(201);
    expect(Object.keys(await json<Record<string, unknown>>(opened)).sort()).toEqual([
      "class_id",
      "created_at",
      "id",
      "period",
      "school_id",
      "session_date",
      "status",
      "taken_by_user_id",
      "updated_at",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Homeroom teacher
// ---------------------------------------------------------------------------

describeDb("homeroom teacher", () => {
  test("may take their own section's daily register and no other", async () => {
    const world = await buildWorld({ mode: "daily" });

    // Before being made homeroom teacher: refused.
    expect((await openDaily(world.homeroom, world.sectionA, world.today)).status).toBe(403);

    const section = await setHomeroom(world, world.sectionA, world.homeroomTeacherId);
    expect(section.homeroom_teacher_id).toBe(world.homeroomTeacherId);

    const sections = await json<{ sections: { section_id: string }[] }>(
      await request(
        world.homeroom,
        "GET",
        `/api/attendance/daily-sections?date=${world.today}`,
        undefined,
        {
          channel: "mobile",
        },
      ),
    );
    expect(sections.sections.map((s) => s.section_id)).toEqual([world.sectionA]);

    const opened = await request(
      world.homeroom,
      "POST",
      "/api/attendance/daily-registers",
      { section_id: world.sectionA, session_date: world.today },
      { channel: "mobile" },
    );
    expect(opened.status).toBe(201);
    const registerA = (await json<{ id: string }>(opened)).id;

    const roster = await request(
      world.homeroom,
      "GET",
      `/api/attendance/sections/${world.sectionA}/roster`,
    );
    expect(roster.status).toBe(200);
    expect((await json<{ students: unknown[] }>(roster)).students).toHaveLength(2);

    const recorded = await request(
      world.homeroom,
      "POST",
      `/api/attendance/daily-registers/${registerA}/records`,
      {
        records: [
          { student_id: world.studentA, status: "present" },
          { student_id: world.studentA2, status: "absent" },
        ],
      },
    );
    expect(recorded.status).toBe(201);
    expect(
      (
        await request(world.homeroom, "PATCH", `/api/attendance/daily-registers/${registerA}`, {
          status: "submitted",
        })
      ).status,
    ).toBe(200);

    // Section B: not theirs.
    expect((await openDaily(world.homeroom, world.sectionB, world.today)).status).toBe(403);
    expect(
      (await request(world.homeroom, "GET", `/api/attendance/sections/${world.sectionB}/roster`))
        .status,
    ).toBe(403);
    const registerB = (
      await json<{ id: string }>(await openDaily(world.officer, world.sectionB, world.today))
    ).id;
    expect(
      (await request(world.homeroom, "GET", `/api/attendance/daily-registers/${registerB}`)).status,
    ).toBe(404);
    expect(
      (
        await request(
          world.homeroom,
          "POST",
          `/api/attendance/daily-registers/${registerB}/records`,
          {
            records: [{ student_id: world.studentB, status: "present" }],
          },
        )
      ).status,
    ).toBe(404);

    // Another teacher is no homeroom teacher of A.
    expect((await openDaily(world.otherTeacher, world.sectionA, world.today)).status).toBe(403);
    expect(
      (
        await request(
          world.otherTeacher,
          "POST",
          `/api/attendance/daily-registers/${registerA}/records`,
          {
            records: [{ student_id: world.studentA, status: "present" }],
          },
        )
      ).status,
    ).toBe(404);

    // Cleared: the homeroom teacher loses the section.
    expect((await setHomeroom(world, world.sectionA, null)).homeroom_teacher_id).toBeNull();
    expect(
      (await request(world.homeroom, "GET", `/api/attendance/sections/${world.sectionA}/roster`))
        .status,
    ).toBe(403);
  });

  test("RLS gives the homeroom teacher their section's daily registers and nothing more", async () => {
    const world = await buildWorld({ mode: "daily" });
    await setHomeroom(world, world.sectionA, world.homeroomTeacherId);
    const registerA = (
      await json<{ id: string }>(await openDaily(world.officer, world.sectionA, world.today))
    ).id;
    const registerB = (
      await json<{ id: string }>(await openDaily(world.officer, world.sectionB, world.today))
    ).id;
    await request(world.officer, "POST", `/api/attendance/daily-registers/${registerA}/records`, {
      records: [
        { student_id: world.studentA, status: "present" },
        { student_id: world.studentA2, status: "absent" },
      ],
    });
    await request(world.officer, "POST", `/api/attendance/daily-registers/${registerB}/records`, {
      records: [{ student_id: world.studentB, status: "present" }],
    });

    const seen = await asUser(world.homeroom, async (tx) => {
      const [row] = await tx<Record<string, number>[]>`
        SELECT
          (SELECT count(*)::int FROM app.attendance_sessions WHERE id = ${registerA}) AS register_a,
          (SELECT count(*)::int FROM app.attendance_sessions WHERE id = ${registerB}) AS register_b,
          (SELECT count(*)::int FROM app.attendance_records
            WHERE attendance_session_id = ${registerA}) AS records_a,
          (SELECT count(*)::int FROM app.attendance_records
            WHERE attendance_session_id = ${registerB}) AS records_b,
          (SELECT count(*)::int FROM app.students WHERE id = ${world.studentA2}) AS student_a2,
          (SELECT count(*)::int FROM app.students WHERE id = ${world.studentB}) AS student_b,
          (SELECT count(*)::int FROM app.section_register_roster(${world.sectionB})) AS roster_b
      `;
      return row!;
    });
    expect(seen).toEqual({
      register_a: 1,
      register_b: 0,
      records_a: 2,
      records_b: 0,
      // No wider read of students: A2 is in their section but in no class they teach.
      student_a2: 0,
      student_b: 0,
      roster_b: 0,
    });

    // The other teacher sees neither daily register.
    const other = await asUser(world.otherTeacher, async (tx) => {
      const [row] = await tx<{ registers: number }[]>`
        SELECT count(*)::int AS registers FROM app.attendance_sessions
        WHERE id IN (${registerA}, ${registerB})
      `;
      return row!.registers;
    });
    expect(other).toBe(0);
  });

  test("only an active teacher of the school can be homeroom teacher", async () => {
    const world = await buildWorld();
    const res = await request(
      world.admin,
      "PUT",
      `/api/academics/sections/${world.sectionA}/homeroom-teacher`,
      { teacher_id: crypto.randomUUID() },
    );
    expect(res.status).toBe(400);
    expect((await json<{ code: string }>(res)).code).toBe(
      ERROR_CODES.SECTION_HOMEROOM_TEACHER_INVALID,
    );
    expect(
      (
        await request(
          world.homeroom,
          "PUT",
          `/api/academics/sections/${world.sectionA}/homeroom-teacher`,
          { teacher_id: world.homeroomTeacherId },
        )
      ).status,
    ).toBe(403);
    const section = await json<{ homeroom_teacher_id: string | null }>(
      await request(world.admin, "GET", `/api/academics/sections/${world.sectionA}`),
    );
    expect(section.homeroom_teacher_id).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Least privilege
// ---------------------------------------------------------------------------

describeDb("least privilege", () => {
  test("the runtime role reads the settings history but only the trigger writes it", async () => {
    const [row] = await database!.sql<Record<string, boolean>[]>`
      SELECT
        has_table_privilege('studafy_app', 'app.attendance_settings_history', 'SELECT') AS app_select,
        has_table_privilege('studafy_app', 'app.attendance_settings_history', 'INSERT') AS app_insert,
        has_table_privilege('studafy_app', 'app.attendance_settings_history', 'UPDATE') AS app_update,
        has_table_privilege('studafy_app', 'app.attendance_settings_history', 'DELETE') AS app_delete,
        has_table_privilege('studafy_system', 'app.attendance_settings_history', 'INSERT')
          AS system_insert,
        has_function_privilege('studafy_app', 'app.record_attendance_settings_history()', 'EXECUTE')
          AS app_trigger_fn,
        has_function_privilege('studafy_app', 'app.section_register_roster(uuid)', 'EXECUTE')
          AS app_roster
    `;
    expect(row).toEqual({
      app_select: true,
      app_insert: false,
      app_update: false,
      app_delete: false,
      system_insert: false,
      app_trigger_fn: false,
      app_roster: true,
    });
  });

  test("a daily register and a class register cannot be mixed up in one row", async () => {
    const world = await buildWorld({ mode: "daily" });
    const attempt = (statement: (tx: TransactionSql) => Promise<unknown>) =>
      asAdminTx(world.schoolId, async (tx) => {
        try {
          await tx.savepoint(statement);
          return "allowed";
        } catch (error) {
          return (error as { code?: string }).code ?? "error";
        }
      });

    // Both set, neither set, and a period on a daily register: refused by the CHECK.
    expect(
      await attempt(
        (tx) => tx`
          INSERT INTO app.attendance_sessions (school_id, class_id, section_id, session_date)
          VALUES (${world.schoolId}, ${world.tenant.cls.id}, ${world.sectionA}, ${world.today})
        `,
      ),
    ).toBe("23514");
    expect(
      await attempt(
        (tx) => tx`
          INSERT INTO app.attendance_sessions (school_id, session_date)
          VALUES (${world.schoolId}, ${world.today})
        `,
      ),
    ).toBe("23514");
    expect(
      await attempt(
        (tx) => tx`
          INSERT INTO app.attendance_sessions (school_id, section_id, session_date, period)
          VALUES (${world.schoolId}, ${world.sectionA}, ${world.today}, 1)
        `,
      ),
    ).toBe("23514");
    // One daily register per section per day; a class register on the same day is separate.
    expect(
      await attempt(
        (tx) => tx`
          INSERT INTO app.attendance_sessions (school_id, section_id, session_date)
          VALUES (${world.schoolId}, ${world.sectionA}, ${world.today}),
                 (${world.schoolId}, ${world.sectionA}, ${world.today})
        `,
      ),
    ).toBe("23505");
    expect(
      await attempt(
        (tx) => tx`
          INSERT INTO app.attendance_sessions (school_id, section_id, session_date)
          VALUES (${world.schoolId}, ${world.sectionA}, ${world.today}),
                 (${world.schoolId}, ${world.sectionB}, ${world.today})
        `,
      ),
    ).toBe("allowed");
  });
});

// ---------------------------------------------------------------------------
// Reports, the day view and the alert window: both modes, school days only
// ---------------------------------------------------------------------------

describeDb("reports and alerts count school days in both modes", () => {
  test("per-subject days fold, daily days count once, closed days count not at all", async () => {
    const world = await buildWorld({ mode: "per_subject", schoolDays: [1, 2, 3, 4, 5] });
    const sql = database!.sql;

    // A past Monday..Saturday week, inside the fixture's academic year.
    let monday = shift(world.today, -21);
    while (isoWeekday(monday) !== 1) monday = shift(monday, -1);
    const [tue, wed, thu, sat] = [1, 2, 3, 5].map((n) => shift(monday, n));
    // Daily from Wednesday.
    await setAttendanceCalendar(sql, world.schoolId, {
      schoolDays: [1, 2, 3, 4, 5],
      mode: "daily",
      effectiveFrom: wed!,
    });

    // A second class for the student so a per-subject day has two registers.
    const secondClass = await asAdminTx(world.schoolId, async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.classes
          (school_id, course_id, academic_year_id, term_id, lead_teacher_id, code, status)
        VALUES (${world.schoolId}, ${world.tenant.course.id}, ${world.tenant.academicYear.id},
                ${world.tenant.term.id}, ${world.otherTeacherId},
                ${`C2-${crypto.randomUUID().slice(0, 6)}`}, 'active')
        RETURNING id
      `;
      return row!.id;
    });
    await createEnrollment(sql, world.schoolId, secondClass, world.studentA);

    const seed = (
      register: { classId?: string; sectionId?: string; date: string },
      status: string,
    ) =>
      asAdminTx(world.schoolId, async (tx) => {
        const [session] = await tx<{ id: string; created_at: Date }[]>`
          INSERT INTO app.attendance_sessions
            (school_id, class_id, section_id, session_date, period, status)
          VALUES (${world.schoolId}, ${register.classId ?? null}, ${register.sectionId ?? null},
                  ${register.date}, ${register.classId ? 1 : null}, 'submitted')
          RETURNING id, created_at
        `;
        await tx`
          INSERT INTO app.attendance_records
            (school_id, attendance_session_id, session_created_at, student_id, status, minutes_late)
          VALUES (${world.schoolId}, ${session!.id}, ${session!.created_at}, ${world.studentA},
                  ${status}::app.attendance_status, ${status === "late" ? 5 : null})
        `;
      });

    // Monday: present in one subject, absent in the other -> attended (present), absent_any.
    await seed({ classId: world.tenant.cls.id, date: monday }, "present");
    await seed({ classId: secondClass, date: monday }, "absent");
    // Tuesday: absent from both -> absent.
    await seed({ classId: world.tenant.cls.id, date: tue! }, "absent");
    await seed({ classId: secondClass, date: tue! }, "absent");
    // Wednesday and Thursday: the daily register.
    await seed({ sectionId: world.sectionA, date: wed! }, "absent");
    await seed({ sectionId: world.sectionA, date: thu! }, "late");
    // Saturday is not a school day: never counted.
    await seed({ classId: world.tenant.cls.id, date: sat! }, "absent");

    const days = await json<{
      days: { date: string; status: string; source: string; absent_from_any: boolean }[];
    }>(
      await request(
        world.admin,
        "GET",
        `/api/attendance/students/${world.studentA}/days?start_date=${monday}&end_date=${sat}`,
      ),
    );
    expect(days.days.map((d) => [d.date, d.status, d.source, d.absent_from_any])).toEqual([
      [thu, "late", "daily", false],
      [wed, "absent", "daily", true],
      [tue, "absent", "per_subject", true],
      [monday, "present", "per_subject", true],
    ]);

    // Reports: totals and the student grouping count school days.
    const summary = await json<{
      totals: {
        total_records: number;
        present_count: number;
        absent_count: number;
        late_count: number;
      };
      items: { student_id: string; total_records: number }[];
    }>(
      await request(
        world.admin,
        "GET",
        `/api/attendance/reports/summary?start_date=${monday}&end_date=${sat}&group_by=student`,
      ),
    );
    expect(summary.totals).toMatchObject({
      total_records: 4,
      present_count: 1,
      absent_count: 2,
      late_count: 1,
    });
    expect(summary.items).toEqual([
      expect.objectContaining({ student_id: world.studentA, total_records: 4 }),
    ]);

    // One subject class's report counts that class's registers, on school days only.
    const classReport = await json<{ totals: { total_records: number; absent_count: number } }>(
      await request(
        world.admin,
        "GET",
        `/api/attendance/reports/summary?start_date=${monday}&end_date=${sat}&class_id=${world.tenant.cls.id}`,
      ),
    );
    expect(classReport.totals).toMatchObject({ total_records: 2, absent_count: 1 });

    const trends = await json<{ points: { bucket_start: string; total_records: number }[] }>(
      await request(
        world.admin,
        "GET",
        `/api/attendance/reports/trends?start_date=${monday}&end_date=${sat}&interval=day`,
      ),
    );
    expect(trends.points.map((p) => p.bucket_start)).toEqual([monday, tue, wed, thu]);

    // The alert engine's window (the worker's definer function, no acting user).
    const window = await database!.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.school_id', ${world.schoolId}, true)`;
      await tx.unsafe("SET LOCAL ROLE studafy_system");
      return tx<{ session_date: string; absent: boolean }[]>`
        SELECT session_date::text AS session_date, absent
        FROM app.student_absence_days(${world.studentA}::uuid, ${monday}::date, ${sat}::date)
      `;
    });
    expect(window.map((row) => [row.session_date, row.absent])).toEqual([
      [thu, false],
      [wed, true],
      [tue, true],
      [monday, true],
    ]);
  });
});
