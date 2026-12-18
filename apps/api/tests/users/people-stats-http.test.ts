/**
 * Headcounts for the home dashboards (`GET /api/users/people-stats`): school-wide by role, narrowed
 * to one class through its enrollments, parent links and lead teacher, with how many of each
 * joined within a date range. Archived accounts and Studafy's own staff are never counted.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { AUTH_CHANNELS } from "../../src/modules/auth";
import {
  assignRole,
  authenticatedRequest,
  createAcademicYear,
  createClass,
  createCourse,
  createEnrollment,
  createRoom,
  createSchool,
  createStudent,
  createSubject,
  createTeacher,
  createTerm,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";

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

interface Seeded {
  schoolId: string;
  principalId: string;
  classAId: string;
  classBId: string;
}

/**
 * One school with two classes. Class A: students Ali (enrolled) and Sara (withdrawn), Ali's mother,
 * lead teacher Tariq. Class B: student Omar, lead teacher Huda. Plus an attendance officer, an
 * archived student, and a SUPER_ADMIN sitting in the tenant. Omar joined on 2026-03-10; everyone
 * else on 2026-01-05.
 */
async function seed(): Promise<Seeded> {
  const sql = database!.sql;
  const school = await createSchool(sql);
  const principal = await createUser(sql, school.id);
  await assignRole(sql, school.id, principal.id, "PRINCIPAL");

  const student = async (firstName: string) => {
    const record = await createStudent(sql, school.id, { firstName, lastName: "Test" });
    await assignRole(sql, school.id, record.userId, "STUDENT");
    return record;
  };
  const teacher = async () => {
    const record = await createTeacher(sql, school.id);
    await assignRole(sql, school.id, record.userId, "INSTRUCTOR");
    return record;
  };
  const ali = await student("Ali");
  const sara = await student("Sara");
  const omar = await student("Omar");
  const archived = await student("Gone");
  const tariq = await teacher();
  const huda = await teacher();

  const mother = await createUser(sql, school.id);
  await assignRole(sql, school.id, mother.id, "PARENT");
  const officer = await createUser(sql, school.id);
  await assignRole(sql, school.id, officer.id, "ATTENDANCE_OFFICER");
  const staff = await createUser(sql, school.id);
  await assignRole(sql, school.id, staff.id, "SUPER_ADMIN");

  const year = await createAcademicYear(sql, school.id);
  const term = await createTerm(sql, school.id, year.id);
  const subject = await createSubject(sql, school.id);
  const course = await createCourse(sql, school.id, subject.id);
  const room = await createRoom(sql, school.id);
  const classOf = (leadTeacherId: string) =>
    createClass(sql, school.id, {
      courseId: course.id,
      academicYearId: year.id,
      termId: term.id,
      leadTeacherId,
      roomId: room.id,
    });
  const classA = await classOf(tariq.id);
  const classB = await classOf(huda.id);
  await createEnrollment(sql, school.id, classA.id, ali.id);
  await createEnrollment(sql, school.id, classA.id, sara.id);
  await createEnrollment(sql, school.id, classB.id, omar.id);

  await sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${school.id}, true)`;
    await tx`
      UPDATE app.enrollments SET status = 'withdrawn', withdrawn_at = CURRENT_TIMESTAMP
      WHERE school_id = ${school.id}::uuid AND student_id = ${sara.id}::uuid
    `;
    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${school.id}::uuid, 'Test', ${mother.id}::uuid) RETURNING id
    `;
    await tx`
      INSERT INTO app.parent_child_links
        (school_id, family_id, parent_user_id, student_id, relationship)
      VALUES (${school.id}::uuid, ${family!.id}::uuid, ${mother.id}::uuid, ${ali.id}::uuid,
              'mother')
    `;
    await tx`UPDATE app.users SET status = 'archived' WHERE id = ${archived.userId}::uuid`;
    // Fixed join dates, so the ranges below do not depend on when the test runs. The school's
    // default timezone is Africa/Casablanca; noon UTC is the same calendar day there.
    await tx`UPDATE app.users SET created_at = '2026-01-05T12:00:00Z', updated_at = '2026-01-05T12:00:00Z'
             WHERE school_id = ${school.id}::uuid`;
    await tx`UPDATE app.users SET created_at = '2026-03-10T12:00:00Z', updated_at = '2026-03-10T12:00:00Z'
             WHERE id = ${omar.userId}::uuid`;
  });

  return {
    schoolId: school.id,
    principalId: principal.id,
    classAId: classA.id,
    classBId: classB.id,
  };
}

function get(seeded: Seeded, query = "", roles: Role[] = ["PRINCIPAL"]) {
  return authenticatedRequest(harness!, "GET", `/api/users/people-stats${query}`, {
    schoolId: seeded.schoolId,
    userId: seeded.principalId,
    channel: AUTH_CHANNELS.WEB,
    roles,
  });
}

async function body(response: Response): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

describeDb("people stats", () => {
  test("counts the whole school by role, leaving out archived accounts and Studafy staff", async () => {
    const seeded = await seed();

    expect(await body(await get(seeded))).toEqual({
      class_id: null,
      start_date: null,
      end_date: null,
      // principal + 3 current students + 2 teachers + parent + officer; Gone is archived and the
      // SUPER_ADMIN is Studafy's.
      users: {
        total: 8,
        joined: 0,
        by_status: { invited: 0, active: 8, suspended: 0, archived: 1 },
      },
      students: { total: 3, joined: 0 },
      parents: { total: 1, joined: 0 },
      teachers: { total: 2, joined: 0 },
      attendance_officers: { total: 1, joined: 0 },
    });
  });

  test("narrows to a class: its enrolled students, their parents and its teacher", async () => {
    const seeded = await seed();

    const classA = await body(await get(seeded, `?class_id=${seeded.classAId}`));
    expect(classA).toMatchObject({
      class_id: seeded.classAId,
      // Ali, his mother and Tariq; Sara withdrew.
      users: { total: 3, by_status: { active: 3, archived: 0 } },
      students: { total: 1 },
      parents: { total: 1 },
      teachers: { total: 1 },
      attendance_officers: { total: 0 },
    });

    const classB = await body(await get(seeded, `?class_id=${seeded.classBId}`));
    expect(classB).toMatchObject({
      users: { total: 2 },
      students: { total: 1 },
      parents: { total: 0 },
      teachers: { total: 1 },
    });
  });

  test("counts who joined within the date range, inclusive of both ends", async () => {
    const seeded = await seed();

    const march = await body(await get(seeded, "?start_date=2026-03-10&end_date=2026-03-31"));
    expect(march).toMatchObject({
      start_date: "2026-03-10",
      end_date: "2026-03-31",
      users: { total: 8, joined: 1 },
      students: { total: 3, joined: 1 },
      teachers: { total: 2, joined: 0 },
    });

    const all = await body(await get(seeded, "?start_date=2026-01-05&end_date=2026-03-10"));
    expect(all).toMatchObject({ users: { joined: 8 }, students: { joined: 3 } });

    const classB = await body(
      await get(seeded, `?class_id=${seeded.classBId}&start_date=2026-03-01&end_date=2026-03-31`),
    );
    expect(classB).toMatchObject({ users: { total: 2, joined: 1 }, teachers: { joined: 0 } });
  });

  test("refuses a half-open range, a reversed range and another school's class", async () => {
    const seeded = await seed();
    const other = await seed();

    expect((await get(seeded, "?start_date=2026-03-01")).status).toBe(400);
    expect((await get(seeded, "?start_date=2026-03-31&end_date=2026-03-01")).status).toBe(400);
    expect((await get(seeded, `?class_id=${other.classAId}`)).status).toBe(404);
  });

  test("needs user:read", async () => {
    const seeded = await seed();
    expect((await get(seeded, "", ["INSTRUCTOR"])).status).toBe(403);
  });
});
