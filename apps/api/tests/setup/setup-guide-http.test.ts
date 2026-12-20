/**
 * Guided setup HTTP tests (000274, v2 000306): GET /api/setup/progress, skipping a step or a group,
 * a school admin covering another role, both reminder switches and the public unsubscribe link,
 * through the real app (JWT auth, permission guards, validation, tenant transactions with RLS
 * armed).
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

interface Text {
  en: string;
  ar: string;
}
interface Step {
  id: string;
  order: number;
  group_id: string;
  phase: number;
  extra: boolean;
  status: "done" | "skipped" | "todo";
  skippable: boolean;
  skip_label: Text | null;
  path: string;
  title: Text;
  waiting_on: { id: string; role: string; path: string; title: Text }[];
  counts: { key: string; done: number; total: number }[];
}
interface Group {
  id: string;
  phase: number;
  extra: boolean;
  done: number;
  total: number;
  complete: boolean;
  step_ids: string[];
  shortcut: { path: string; label: Text; after_step_id: string } | null;
  group_skip_label: Text | null;
}
interface Section {
  role: string;
  covered_by: string | null;
  done: number;
  skipped: number;
  total: number;
  complete: boolean;
  next_step_id: string | null;
  groups: Group[];
  steps: Step[];
}
interface Phase {
  id: number;
  complete: boolean;
  roles: { role: string; done: number; skipped: number; total: number; complete: boolean }[];
}
interface Progress {
  sections: Section[];
  phases: Phase[];
  current_phase: number | null;
  next_step_id: string | null;
  finance_ready: boolean;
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
    expect(body.sections.map((section) => [section.role, section.covered_by])).toEqual([
      ["ORG_ADMIN", null],
    ]);
    const [section] = body.sections;
    // The test school is not in Jordan, so e-invoicing (JoFotara) is left off, and it has no
    // Student AI licence, so the parents' sign-up is too.
    const expected = SETUP_STEPS.filter(
      (step) =>
        step.role === "ORG_ADMIN" && step.id !== "einvoicing" && step.id !== "student_ai_optin",
    );
    expect(section!.steps.map((step) => step.id)).toEqual(expected.map((step) => step.id));
    expect(section!.total).toBe(expected.filter((step) => !step.extra).length);
    expect(section!.done).toBe(0);
    expect(section!.complete).toBe(false);
    expect(section!.next_step_id).toBe("school_profile");
    expect(body.next_step_id).toBe("school_profile");
    expect(section!.steps[0]!.path).toBe("/portal/admin/settings");
    expect(section!.steps[0]!.title.ar).toMatch(/[؀-ۿ]/);
    expect(section!.steps[0]!).toMatchObject({ order: 1, group_id: "admin_basics", phase: 1 });
    // Grades and sections wait on the school year; the subjects on them and the exam system.
    expect(stepOf(body, "grades_sections").waiting_on.map((step) => step.id)).toEqual([
      "academic_year",
    ]);
    expect(stepOf(body, "subjects").waiting_on.map((step) => step.id)).toEqual([
      "grades_sections",
      "exam_system",
    ]);
    expect(stepOf(body, "school_profile").waiting_on).toEqual([]);
    expect(stepOf(body, "finance_access").skip_label?.en).toBe("I'll do the finance myself");
    expect(stepOf(body, "custom_lists").extra).toBe(true);

    // Groups in order; the grades group offers the quick setup after the exam system.
    expect(section!.groups.map((group) => group.id)).toEqual([
      "admin_basics",
      "admin_team",
      "admin_staff",
      "admin_academic",
      "admin_students",
      "admin_money",
      "admin_go_live",
      "admin_extras",
    ]);
    const academic = section!.groups.find((group) => group.id === "admin_academic")!;
    expect(academic.step_ids).toEqual([
      "exam_system",
      "grades_sections",
      "subjects",
      "attendance_settings",
    ]);
    expect(academic.shortcut?.after_step_id).toBe("exam_system");
    const extras = section!.groups.at(-1)!;
    expect(extras).toMatchObject({ extra: true, total: 0, complete: true });

    // Every phase shows all three roles; nothing is done, so the school is in phase 1.
    expect(body.phases.map((phase) => phase.id)).toEqual([1, 2, 3, 4, 5]);
    expect(body.phases[0]!.roles.map((role) => role.role)).toEqual([
      "ORG_ADMIN",
      "PRINCIPAL",
      "FINANCE",
    ]);
    expect(body.phases[3]!.roles.find((role) => role.role === "PRINCIPAL")!.total).toBe(3);
    expect(body.current_phase).toBe(1);
    // No ERPNext site yet.
    expect(body.finance_ready).toBe(false);
    expect(body.reminders_enabled).toBe(true);
    expect(body.my_reminders_enabled).toBe(true);
  });

  test("a principal who is also finance gets both lists; what does not apply is left out", async () => {
    const school = await createSchool(database!.sql);
    const both = await person(school.id, [ROLES.PRINCIPAL, ROLES.FINANCE]);

    const body = await progress(both);
    expect(body.sections.map((section) => section.role)).toEqual(["PRINCIPAL", "FINANCE"]);
    const finance = body.sections[1]!;
    expect(finance.steps.map((step) => step.id)).not.toContain("student_ai_billing");
    expect(finance.total).toBe(
      SETUP_STEPS.filter((step) => step.role === "FINANCE" && !step.extra).length - 1,
    );
    // No secondary grade and no daily registers: the secondary group and the homeroom step go.
    const principal = body.sections[0]!;
    expect(principal.groups.map((group) => group.id)).not.toContain("principal_secondary");
    expect(principal.steps.map((step) => step.id)).not.toContain("homeroom_teachers");
  });

  test("a secondary grade brings the secondary group, with its one-click skip", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    const principal = await person(school.id, [ROLES.PRINCIPAL]);
    // The grade API guesses the stage from the name.
    const created = await call(admin, "POST", "/api/academics/grade-levels", {
      name: "Grade 11",
      name_ar: "الصف الحادي عشر",
      sort_order: 11,
    });
    expect(created.status).toBe(201);
    expect(((await created.json()) as { stage: string | null }).stage).toBe("secondary");

    const body = await progress(principal);
    const secondary = body.sections[0]!.groups.find((group) => group.id === "principal_secondary");
    // Tawjihi equivalency is Jordan's; the test school is not.
    expect(secondary?.step_ids).toEqual([
      "external_exams",
      "graduation_requirements",
      "multi_year_results",
    ]);
    expect(secondary?.group_skip_label?.en).toBe("We don't teach secondary");
  });

  test("a role without a checklist is refused", async () => {
    const school = await createSchool(database!.sql);
    const teacher = await person(school.id, [ROLES.INSTRUCTOR]);
    expect((await call(teacher, "GET", "/api/setup/progress")).status).toBe(403);
  });

  test("the parents step carries its counts; other steps carry none", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN, ROLES.PRINCIPAL]);
    await createStudent(database!.sql, school.id);
    await createStudent(database!.sql, school.id);

    const body = await progress(admin);
    expect(stepOf(body, "students_parents").counts).toEqual([
      { key: "students_parents", done: 0, total: 2 },
      { key: "students_placed", done: 0, total: 2 },
    ]);
    expect(stepOf(body, "students_parents").status).toBe("todo");
    expect(stepOf(body, "classes").counts).toEqual([{ key: "classes", done: 0, total: 0 }]);
    expect(stepOf(body, "login_slips").counts).toEqual([]);
  });

  test("saving the language ticks the profile; saving remedial sharing does not", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN, ROLES.PRINCIPAL]);

    const remedial = await call(admin, "PUT", "/api/grading/remedial-plan-settings", {
      family_visible: true,
    });
    expect(remedial.status).toBe(200);
    let body = await progress(admin);
    expect(stepOf(body, "school_profile").status).toBe("todo");
    expect(stepOf(body, "remedial_sharing").status).toBe("done");

    // The settings page, which only a web session reaches.
    const saveSettings = (body: Record<string, unknown>) =>
      authenticatedRequest(
        harness!,
        "PATCH",
        "/api/schools/current/settings",
        { ...admin, channel: AUTH_CHANNELS.WEB },
        { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      );
    // Another card (the alerts) is not the profile either.
    const alerts = await saveSettings({ absence_alert_threshold: 3 });
    expect(alerts.status).toBe(200);
    body = await progress(admin);
    expect(stepOf(body, "school_profile").status).toBe("todo");
    expect(stepOf(body, "alerts_parent_app").status).toBe("done");
    expect(stepOf(body, "exam_system").status).toBe("todo");

    const profile = await saveSettings({ timezone: "Asia/Amman" });
    expect(profile.status).toBe(200);
    expect(stepOf(await progress(admin), "school_profile").status).toBe("done");
  });

  test("keeping remedial sharing off is a decision too: saving it off ticks the step", async () => {
    const school = await createSchool(database!.sql);
    const principal = await person(school.id, [ROLES.PRINCIPAL]);

    const before = await call(principal, "GET", "/api/grading/remedial-plan-settings");
    expect(await before.json()).toEqual({ family_visible: false, decided: false });
    expect(stepOf(await progress(principal), "remedial_sharing").status).toBe("todo");

    // "Keep it off" saves the value the school already has.
    const kept = await call(principal, "PUT", "/api/grading/remedial-plan-settings", {
      family_visible: false,
    });
    expect(kept.status).toBe(200);
    expect(await kept.json()).toEqual({ family_visible: false, decided: true });
    expect(stepOf(await progress(principal), "remedial_sharing").status).toBe("done");
    const after = await call(principal, "GET", "/api/grading/remedial-plan-settings");
    expect(await after.json()).toEqual({ family_visible: false, decided: true });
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

  test("a school admin who does the finance themselves gets the finance list and can skip in it", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);

    // Not on the admin's guide yet.
    const before = await call(admin, "PUT", "/api/setup/steps/payroll_setup/skip", {
      skipped: true,
    });
    expect(before.status).toBe(403);

    const covered = await call(admin, "PUT", "/api/setup/steps/finance_access/skip", {
      skipped: true,
    });
    expect(covered.status).toBe(200);
    const body = (await covered.json()) as Progress;
    expect(body.sections.map((section) => [section.role, section.covered_by])).toEqual([
      ["ORG_ADMIN", null],
      ["FINANCE", "ORG_ADMIN"],
    ]);

    const payroll = await call(admin, "PUT", "/api/setup/steps/payroll_setup/skip", {
      skipped: true,
    });
    expect(payroll.status).toBe(200);
    expect(stepOf((await payroll.json()) as Progress, "payroll_setup").status).toBe("skipped");

    // A finance officer invited later: the step is done and the cover stops by itself.
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${school.id}, true)`;
      await tx`
        INSERT INTO app.invitations
          (school_id, email, normalized_email, role, token_hash, invited_by_user_id, expires_at)
        VALUES (${school.id}::uuid, 'finance@example.test', 'finance@example.test', 'FINANCE',
                decode(md5(random()::text) || md5(random()::text), 'hex'), ${admin.userId}::uuid,
                CURRENT_TIMESTAMP + interval '7 days')
      `;
    });
    const after = await progress(admin);
    expect(stepOf(after, "finance_access").status).toBe("done");
    expect(after.sections.map((section) => section.role)).toEqual(["ORG_ADMIN"]);
  });

  test("a role without a checklist cannot skip", async () => {
    const school = await createSchool(database!.sql);
    const teacher = await person(school.id, [ROLES.INSTRUCTOR]);
    const res = await call(teacher, "PUT", "/api/setup/steps/coordinators/skip", { skipped: true });
    expect(res.status).toBe(403);
  });
});

describeDb("POST /api/setup/groups/{groupId}/skip", () => {
  test("skips every step of the secondary group, idempotent and audited per step", async () => {
    const school = await createSchool(database!.sql);
    const principal = await person(school.id, [ROLES.PRINCIPAL]);

    const skipped = await call(principal, "POST", "/api/setup/groups/principal_secondary/skip");
    expect(skipped.status).toBe(200);
    // Every skippable step of the group, applicable here or not.
    expect(await auditRows(school.id, "school_setup_skips")).toBe(4);
    const rows = await database!.sql<{ step_id: string }[]>`
      SELECT step_id FROM app.school_setup_skips WHERE school_id = ${school.id}::uuid
      ORDER BY step_id
    `;
    expect(rows.map((row) => row.step_id)).toEqual([
      "external_exams",
      "graduation_requirements",
      "multi_year_results",
      "tawjihi_equivalency",
    ]);

    const again = await call(principal, "POST", "/api/setup/groups/principal_secondary/skip", {
      skipped: true,
    });
    expect(again.status).toBe(200);
    expect(await auditRows(school.id, "school_setup_skips")).toBe(4);

    const restored = await call(principal, "POST", "/api/setup/groups/principal_secondary/skip", {
      skipped: false,
    });
    expect(restored.status).toBe(200);
    expect(await auditRows(school.id, "school_setup_skips")).toBe(8);
  });

  test("a group without a one-click skip or unknown is 404; another role's group is 403", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);
    const finance = await person(school.id, [ROLES.FINANCE]);

    expect((await call(admin, "POST", "/api/setup/groups/admin_basics/skip")).status).toBe(404);
    expect((await call(admin, "POST", "/api/setup/groups/not_a_group/skip")).status).toBe(404);
    expect((await call(finance, "POST", "/api/setup/groups/principal_secondary/skip")).status).toBe(
      403,
    );
    // The admin covering the principal may.
    await call(admin, "PUT", "/api/setup/steps/principal_access/skip", { skipped: true });
    expect((await call(admin, "POST", "/api/setup/groups/principal_secondary/skip")).status).toBe(
      200,
    );
  });
});

describeDb("grade level stage (000306)", () => {
  test("created with a guessed stage, changed, cleared and listed; only kg, primary, secondary", async () => {
    const school = await createSchool(database!.sql);
    const admin = await person(school.id, [ROLES.ORG_ADMIN]);

    const named = await call(admin, "POST", "/api/academics/grade-levels", {
      name: "Explorers",
      sort_order: 1,
    });
    expect(named.status).toBe(201);
    const grade = (await named.json()) as { id: string; stage: string | null };
    expect(grade.stage).toBeNull();

    const given = await call(admin, "POST", "/api/academics/grade-levels", {
      name: "Grade 10",
      sort_order: 10,
      stage: "secondary",
    });
    expect(((await given.json()) as { stage: string }).stage).toBe("secondary");

    const changed = await call(admin, "PATCH", `/api/academics/grade-levels/${grade.id}`, {
      stage: "kg",
    });
    expect(changed.status).toBe(200);
    expect(((await changed.json()) as { stage: string }).stage).toBe("kg");

    const bad = await call(admin, "PATCH", `/api/academics/grade-levels/${grade.id}`, {
      stage: "middle",
    });
    expect(bad.status).toBe(400);

    // Another field leaves the stage alone; null clears it.
    const renamed = await call(admin, "PATCH", `/api/academics/grade-levels/${grade.id}`, {
      name: "Little explorers",
    });
    expect(((await renamed.json()) as { stage: string }).stage).toBe("kg");
    const cleared = await call(admin, "PATCH", `/api/academics/grade-levels/${grade.id}`, {
      stage: null,
    });
    expect(((await cleared.json()) as { stage: string | null }).stage).toBeNull();

    const list = await call(admin, "GET", "/api/academics/grade-levels");
    const listed = (await list.json()) as {
      grade_levels: { name: string; stage: string | null }[];
    };
    expect(listed.grade_levels.map((row) => [row.name, row.stage])).toEqual([
      ["Little explorers", null],
      ["Grade 10", "secondary"],
    ]);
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
