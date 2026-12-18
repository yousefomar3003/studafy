/**
 * Guided setup HTTP tests (000274): GET /api/setup/progress, skipping a step, both reminder
 * switches and the public unsubscribe link, through the real app (JWT auth, permission guards,
 * validation, tenant transactions with RLS armed).
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/setup/setup-guide-http.test.ts
 */

import { ROLES } from "@studafy/constants";
import { SETUP_STEPS } from "@studafy/setup-guide";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { AUTH_CHANNELS } from "../../src/modules/auth/channels";
import {
  appDatabaseFor,
  assignRole,
  authenticatedRequest,
  createSchool,
  createStudent,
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
  const created = createTestApp({ database: appDatabaseFor(database.sql) });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

interface Step {
  id: string;
  status: "done" | "skipped" | "todo";
  skippable: boolean;
  path: string;
  title: { en: string; ar: string };
  waiting_on: { id: string; role: string; path: string; title: { en: string; ar: string } }[];
  counts: { done: number; total: number } | null;
}
interface Section {
  role: string;
  done: number;
  skipped: number;
  total: number;
  complete: boolean;
  next_step_id: string | null;
  steps: Step[];
}
interface Progress {
  sections: Section[];
  reminders_enabled: boolean;
  my_reminders_enabled: boolean;
}

interface Person {
  schoolId: string;
  userId: string;
  roles: Role[];
}

async function person(schoolId: string, roles: Role[]): Promise<Person> {
  const user = await createUser(database!.sql, schoolId);
  for (const role of roles) await assignRole(database!.sql, schoolId, user.id, role);
  return { schoolId, userId: user.id, roles };
}

function call(who: Person, method: string, path: string, body?: unknown): Promise<Response> {
  return authenticatedRequest(
    harness!,
    method,
    path,
    who,
    body === undefined
      ? undefined
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

async function progress(who: Person): Promise<Progress> {
  const res = await call(who, "GET", "/api/setup/progress");
  expect(res.status).toBe(200);
  return (await res.json()) as Progress;
}

function stepOf(body: Progress, id: string): Step {
  const found = body.sections.flatMap((section) => section.steps).find((step) => step.id === id);
  if (!found) throw new Error(`no step ${id}`);
  return found;
}

async function auditRows(schoolId: string, table: string): Promise<number> {
  const [row] = await database!.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM app.audit_logs
    WHERE school_id = ${schoolId}::uuid AND target_table = ${table}
  `;
  return row!.n;
}

async function unsubscribe(token: string): Promise<Response> {
  return harness!.app.request("/api/setup/reminders/unsubscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
}

describeDb("GET /api/setup/progress", () => {
  test("a school admin gets the admin checklist, nothing done in an empty school", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);

    const body = await progress(admin);
    expect(body.sections.map((section) => section.role)).toEqual(["ORG_ADMIN"]);
    const [section] = body.sections;
    // The test school is not in Jordan, so e-invoicing (JoFotara) is left off.
    const expected = SETUP_STEPS.filter(
      (step) => step.role === "ORG_ADMIN" && step.id !== "einvoicing",
    );
    expect(section!.steps.map((step) => step.id)).toEqual(expected.map((step) => step.id));
    expect(section!.total).toBe(expected.length);
    expect(section!.done).toBe(0);
    expect(section!.complete).toBe(false);
    expect(section!.next_step_id).toBe("school_profile");
    expect(section!.steps[0]!.path).toBe("/portal/admin/settings");
    expect(section!.steps[0]!.title.ar).toMatch(/[؀-ۿ]/);
    // Grades and sections wait on the school year; the timetable on the principal's assignments.
    expect(stepOf(body, "grades_sections").waiting_on.map((step) => step.id)).toEqual([
      "academic_year",
    ]);
    const timetable = stepOf(body, "timetable").waiting_on;
    expect(timetable.map((step) => step.id)).toEqual([
      "attendance_settings",
      "teacher_assignments",
    ]);
    expect(timetable[1]!.role).toBe("PRINCIPAL");
    expect(timetable[1]!.title.en).toBe("Give every subject in every section a teacher");
    expect(stepOf(body, "school_profile").waiting_on).toEqual([]);
    expect(body.reminders_enabled).toBe(true);
    expect(body.my_reminders_enabled).toBe(true);
  });

  test("a principal who is also finance gets both lists; Student AI billing is left out", async () => {
    const school = await createSchool(database!.sql);
    const both = await person(school.id, [ROLES.PRINCIPAL, ROLES.FINANCE]);

    const body = await progress(both);
    expect(body.sections.map((section) => section.role)).toEqual(["PRINCIPAL", "FINANCE"]);
    const finance = body.sections[1]!;
    expect(finance.steps.map((step) => step.id)).not.toContain("student_ai_billing");
    expect(finance.total).toBe(SETUP_STEPS.filter((step) => step.role === "FINANCE").length - 1);
  });

  test("a role without a checklist is refused", async () => {
    const school = await createSchool(database!.sql);
    const teacher = await person(school.id, [ROLES.INSTRUCTOR]);
    expect((await call(teacher, "GET", "/api/setup/progress")).status).toBe(403);
  });

  test("the parents step carries its counts; other steps carry none", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    await createStudent(database!.sql, school.id);
    await createStudent(database!.sql, school.id);

    const body = await progress(admin);
    expect(stepOf(body, "students_parents").counts).toEqual({ done: 0, total: 2 });
    expect(stepOf(body, "students_parents").status).toBe("todo");
    expect(stepOf(body, "login_slips").counts).toBeNull();
  });

  test("preparing login slips for students, parents and teachers ticks the slips step", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    for (const role of [ROLES.STUDENT, ROLES.PARENT, ROLES.INSTRUCTOR]) {
      await person(school.id, [role]);
    }
    // The Login slips page, which only a web session reaches.
    const prepare = (role: string) =>
      authenticatedRequest(
        harness!,
        "POST",
        "/api/users/member-setup-codes",
        { ...admin, channel: AUTH_CHANNELS.WEB },
        { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }) },
      );

    for (const role of ["STUDENT", "INSTRUCTOR"]) expect((await prepare(role)).status).toBe(200);
    expect(stepOf(await progress(admin), "login_slips").status).toBe("todo");

    const parents = await prepare("PARENT");
    expect(parents.status).toBe(200);
    expect(((await parents.json()) as { issued: unknown[] }).issued).toHaveLength(1);
    expect(stepOf(await progress(admin), "login_slips").status).toBe("done");

    // Preparing again finds nobody left needing a slip: still fine, still done.
    const again = await prepare("PARENT");
    expect(((await again.json()) as { issued: unknown[] }).issued).toEqual([]);
    expect(stepOf(await progress(admin), "login_slips").status).toBe("done");
  });
});

describeDb("PUT /api/setup/steps/{stepId}/skip", () => {
  test("skips and restores a skippable step of the caller's role, audited once each", async () => {
    const school = await createSchool(database!.sql);
    const principal = await person(school.id, [ROLES.PRINCIPAL]);

    const skipped = await call(principal, "PUT", "/api/setup/steps/coordinators/skip", {
      skipped: true,
    });
    expect(skipped.status).toBe(200);
    const body = (await skipped.json()) as Progress;
    expect(stepOf(body, "coordinators").status).toBe("skipped");
    expect(body.sections[0]!.skipped).toBe(1);

    // Idempotent, and school-wide: another principal sees it skipped.
    await call(principal, "PUT", "/api/setup/steps/coordinators/skip", { skipped: true });
    expect(await auditRows(school.id, "school_setup_skips")).toBe(1);
    const other = await person(school.id, [ROLES.PRINCIPAL]);
    expect(stepOf(await progress(other), "coordinators").status).toBe("skipped");

    const restored = await call(principal, "PUT", "/api/setup/steps/coordinators/skip", {
      skipped: false,
    });
    expect(restored.status).toBe(200);
    expect(stepOf((await restored.json()) as Progress, "coordinators").status).toBe("todo");
    expect(await auditRows(school.id, "school_setup_skips")).toBe(2);
  });

  test("an unknown or unskippable step is 404; another role's step is 403", async () => {
    const school = await createSchool(database!.sql);
    const finance = await person(school.id, [ROLES.FINANCE]);

    const unknown = await call(finance, "PUT", "/api/setup/steps/not_a_step/skip", {
      skipped: true,
    });
    expect(unknown.status).toBe(404);
    const required = await call(finance, "PUT", "/api/setup/steps/fee_structure/skip", {
      skipped: true,
    });
    expect(required.status).toBe(404);
    const othersStep = await call(finance, "PUT", "/api/setup/steps/coordinators/skip", {
      skipped: true,
    });
    expect(othersStep.status).toBe(403);
    const malformed = await call(finance, "PUT", "/api/setup/steps/Not-A-Step/skip", {
      skipped: true,
    });
    expect(malformed.status).toBe(400);

    expect(await auditRows(school.id, "school_setup_skips")).toBe(0);
  });

  test("a role without a checklist cannot skip", async () => {
    const school = await createSchool(database!.sql);
    const teacher = await person(school.id, [ROLES.INSTRUCTOR]);
    const res = await call(teacher, "PUT", "/api/setup/steps/coordinators/skip", { skipped: true });
    expect(res.status).toBe(403);
  });
});

describeDb("reminder switches", () => {
  test("PUT /api/setup/reminders/me turns the caller's own reminders off and on", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    const colleague = await person(school.id, [ROLES.ORG_ADMIN]);

    const off = await call(admin, "PUT", "/api/setup/reminders/me", { enabled: false });
    expect(off.status).toBe(200);
    expect(((await off.json()) as Progress).my_reminders_enabled).toBe(false);
    // Only the caller's own row.
    expect((await progress(colleague)).my_reminders_enabled).toBe(true);
    expect(await auditRows(school.id, "setup_reminders")).toBe(1);

    const on = await call(admin, "PUT", "/api/setup/reminders/me", { enabled: true });
    expect(((await on.json()) as Progress).my_reminders_enabled).toBe(true);
    expect(await auditRows(school.id, "setup_reminders")).toBe(2);
  });

  test("PUT /api/setup/reminders/school is the school admin's, and leaves the profile step alone", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    const principal = await person(school.id, [ROLES.PRINCIPAL]);

    const refused = await call(principal, "PUT", "/api/setup/reminders/school", { enabled: false });
    expect(refused.status).toBe(403);

    const off = await call(admin, "PUT", "/api/setup/reminders/school", { enabled: false });
    expect(off.status).toBe(200);
    const body = (await off.json()) as Progress;
    expect(body.reminders_enabled).toBe(false);
    expect(stepOf(body, "school_profile").status).toBe("todo");
    expect((await progress(principal)).reminders_enabled).toBe(false);
    expect(await auditRows(school.id, "school_settings")).toBe(1);
  });
});

describeDb("POST /api/setup/reminders/unsubscribe", () => {
  test("the emailed token turns that person's reminders off, without signing in", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    // The reminder job creates the row; here the caller's own switch does.
    await call(admin, "PUT", "/api/setup/reminders/me", { enabled: true });
    const [row] = await database!.sql<{ token: string }[]>`
      SELECT unsubscribe_token AS token FROM app.setup_reminders WHERE user_id = ${admin.userId}::uuid
    `;
    expect(row!.token).toMatch(/^[0-9a-f]{64}$/);

    const first = await unsubscribe(row!.token);
    expect(first.status).toBe(204);
    expect((await progress(admin)).my_reminders_enabled).toBe(false);
    // Idempotent: the second click is fine and writes nothing more.
    const audits = await auditRows(school.id, "setup_reminders");
    expect((await unsubscribe(row!.token)).status).toBe(204);
    expect(await auditRows(school.id, "setup_reminders")).toBe(audits);
  });

  test("an unknown token is 404 and a malformed one 400, with nothing about either", async () => {
    const unknown = await unsubscribe("0".repeat(64));
    expect(unknown.status).toBe(404);
    const text = await unknown.text();
    expect(text).not.toContain("0".repeat(64));
    expect((await unsubscribe("not-a-token")).status).toBe(400);
  });
});
