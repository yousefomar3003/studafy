/**
 * The financial hold (000289) over HTTP: off by default; once a school admin turns it on, a student
 * owing past the threshold is not placed in the next year and the family does not see their results;
 * finance overrides it per student with an audited reason, and the blocked actions go through.
 *
 * Skipped unless TEST_DATABASE_URL is set.
 */

import { ERROR_CODES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { AUTH_CHANNELS } from "../../src/modules/auth";
import {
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

interface Seeded {
  schoolId: string;
  users: Record<"principal" | "admin" | "finance" | "parent", string>;
  debtor: string;
  payer: string;
  sourceYearId: string;
  targetYearId: string;
  target9A: string;
}

let seeded: Seeded | undefined;

async function seed(): Promise<Seeded> {
  const sql = database!.sql;
  const school = await createSchool(sql);
  const users = {} as Seeded["users"];
  for (const [key, role] of [
    ["principal", "PRINCIPAL"],
    ["admin", "ORG_ADMIN"],
    ["finance", "FINANCE"],
    ["parent", "PARENT"],
  ] as const) {
    const user = await createUser(sql, school.id);
    await assignRole(sql, school.id, user.id, role);
    users[key] = user.id;
  }
  const debtor = (await createStudent(sql, school.id, { firstName: "Owes", lastName: "Fees" })).id;
  const payer = (await createStudent(sql, school.id, { firstName: "Paid", lastName: "Up" })).id;

  return sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${school.id}, true)`;
    const [source] = await tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${school.id}::uuid, 'Y1', '2025-2026', CURRENT_DATE - 300, CURRENT_DATE + 30, 'active')
      RETURNING id
    `;
    const [target] = await tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${school.id}::uuid, 'Y2', '2026-2027', CURRENT_DATE + 60, CURRENT_DATE + 360, 'planned')
      RETURNING id
    `;
    const grade = async (name: string, order: number) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${school.id}::uuid, ${name}, ${order}) RETURNING id
      `;
      return row!.id;
    };
    const g8 = await grade("Grade 8", 8);
    const g9 = await grade("Grade 9", 9);
    const [source8A] = await tx<{ id: string }[]>`
      INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
      VALUES (${school.id}::uuid, ${source!.id}::uuid, ${g8}::uuid, 'A') RETURNING id
    `;
    const [target9A] = await tx<{ id: string }[]>`
      INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
      VALUES (${school.id}::uuid, ${target!.id}::uuid, ${g9}::uuid, 'A') RETURNING id
    `;
    const [fin] = await tx<{ id: string }[]>`
      INSERT INTO app.result_finalizations
        (school_id, academic_year_id, section_id, term_id, finalized_by_user_id)
      VALUES (${school.id}::uuid, ${source!.id}::uuid, ${source8A!.id}::uuid, NULL,
              ${users.principal}::uuid)
      RETURNING id
    `;
    for (const studentId of [debtor, payer]) {
      await tx`
        INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
        VALUES (${school.id}::uuid, ${studentId}::uuid, ${source!.id}::uuid, ${source8A!.id}::uuid)
      `;
      await tx`
        INSERT INTO app.student_overall_results
          (school_id, finalization_id, student_id, status, average_percentage, academic_status,
           subjects_failed)
        VALUES (${school.id}::uuid, ${fin!.id}::uuid, ${studentId}::uuid, 'complete', 80,
                'promoted', 0)
      `;
    }

    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${school.id}::uuid, 'Hold family', ${users.parent}::uuid)
      RETURNING id
    `;
    await tx`
      INSERT INTO app.parent_child_links
        (school_id, family_id, parent_user_id, student_id, relationship)
      VALUES (${school.id}::uuid, ${family!.id}::uuid, ${users.parent}::uuid, ${debtor}::uuid,
              'father')
    `;

    // The debtor owes 500, 45 days past due; the payer owes 100 not yet due (school currency, USD).
    const [currency] = await tx<{ id: string }[]>`
      SELECT default_currency_id AS id FROM app.schools WHERE id = ${school.id}::uuid
    `;
    for (const [docname, studentId, minor, dueOffset] of [
      ["SINV-HOLD-1", debtor, 50_000, -45],
      ["SINV-HOLD-2", payer, 10_000, 20],
    ] as const) {
      await tx`
        INSERT INTO app.invoice_cache (
          school_id, student_id, currency_id, erpnext_docname, erpnext_status,
          total_amount_minor, outstanding_amount_minor, issued_date, due_date, erpnext_payload,
          last_synced_at
        ) VALUES (
          ${school.id}::uuid, ${studentId}::uuid, ${currency!.id}::uuid, ${docname}, 'submitted',
          ${minor}, ${minor}, CURRENT_DATE - 60, CURRENT_DATE + ${dueOffset}::int,
          ${tx.json({})}, CURRENT_TIMESTAMP
        )
      `;
    }

    return {
      schoolId: school.id,
      users,
      debtor,
      payer,
      sourceYearId: source!.id,
      targetYearId: target!.id,
      target9A: target9A!.id,
    };
  });
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
  seeded = await seed();
}, 120_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

const ROLE_OF: Record<keyof Seeded["users"], Role> = {
  principal: "PRINCIPAL",
  admin: "ORG_ADMIN",
  finance: "FINANCE",
  parent: "PARENT",
};

function request(
  as: keyof Seeded["users"],
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
) {
  return authenticatedRequest(
    harness!,
    method,
    path,
    {
      schoolId: seeded!.schoolId,
      userId: seeded!.users[as],
      channel: as === "parent" ? AUTH_CHANNELS.MOBILE : AUTH_CHANNELS.WEB,
      roles: [ROLE_OF[as]],
    },
    body === undefined
      ? undefined
      : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
  );
}

function promote(studentId: string) {
  return request("principal", "POST", "/api/academics/promotions/apply", {
    source_year_id: seeded!.sourceYearId,
    target_year_id: seeded!.targetYearId,
    decisions: [{ student_id: studentId, action: "place", target_section_id: seeded!.target9A }],
  });
}

async function outcomeOf(response: Response) {
  expect(response.status).toBe(200);
  const body = (await response.json()) as { outcomes: { outcome: string; error: string | null }[] };
  return body.outcomes[0];
}

describeDb("financial hold", () => {
  test("is off until a school admin turns it on; finance may not change it", async () => {
    const before = await request("finance", "GET", "/api/finance/financial-hold/settings");
    expect(before.status).toBe(200);
    expect(await before.json()).toMatchObject({ configured: false, is_enabled: false });

    const settings = {
      is_enabled: true,
      min_outstanding: 100,
      min_days_overdue: 30,
      blocks_promotion: true,
      blocks_report_cards: true,
    };
    expect(
      (await request("finance", "PUT", "/api/finance/financial-hold/settings", settings)).status,
    ).toBe(403);
    const saved = await request("admin", "PUT", "/api/finance/financial-hold/settings", settings);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      configured: true,
      is_enabled: true,
      min_outstanding: "100.00",
      currency: "USD",
      min_days_overdue: 30,
    });

    const holds = await request(
      "finance",
      "GET",
      `/api/finance/financial-hold/students?student_ids=${seeded!.debtor},${seeded!.payer}`,
    );
    expect(holds.status).toBe(200);
    const body = (await holds.json()) as {
      enabled: boolean;
      holds: { student_id: string; on_hold: boolean; amount: string | null }[];
    };
    expect(body.enabled).toBe(true);
    const byStudent = new Map(body.holds.map((hold) => [hold.student_id, hold]));
    expect(byStudent.get(seeded!.debtor)).toMatchObject({ on_hold: true, amount: "500.00" });
    // Owes 100, but not yet past due: nothing counts.
    expect(byStudent.get(seeded!.payer)?.on_hold).toBe(false);
  });

  test("a held student is flagged in the preview and not placed; others are", async () => {
    const preview = await request(
      "principal",
      "GET",
      `/api/academics/promotions/preview?source_year_id=${seeded!.sourceYearId}&target_year_id=${seeded!.targetYearId}`,
    );
    expect(preview.status).toBe(200);
    const students = new Map(
      (
        (await preview.json()) as { students: { student_id: string; financial_hold: boolean }[] }
      ).students.map((row) => [row.student_id, row.financial_hold]),
    );
    expect(students.get(seeded!.debtor)).toBe(true);
    expect(students.get(seeded!.payer)).toBe(false);

    expect(await outcomeOf(await promote(seeded!.debtor))).toMatchObject({
      outcome: "failed",
      error: "financial_hold",
    });
    expect((await outcomeOf(await promote(seeded!.payer)))?.outcome).toBe("moved_up");
  });

  test("the family cannot see a held student's results; staff can", async () => {
    const path = `/api/grading/students/${seeded!.debtor}/results`;
    const parent = await request("parent", "GET", path);
    expect(parent.status).toBe(403);
    expect(((await parent.json()) as { code: string }).code).toBe(
      ERROR_CODES.FINANCIAL_HOLD_REPORT_CARDS,
    );
    expect((await request("principal", "GET", path)).status).toBe(200);
  });

  test("finance overrides the hold with an audited reason, and the student moves up", async () => {
    const path = `/api/finance/financial-hold/students/${seeded!.debtor}/override`;
    expect((await request("finance", "POST", path, { reason: "" })).status).toBe(400);
    const override = await request("finance", "POST", path, {
      reason: "Payment plan agreed with the father",
    });
    expect(override.status).toBe(200);
    expect(((await override.json()) as { holds: unknown[] }).holds[0]).toMatchObject({
      student_id: seeded!.debtor,
      over_threshold: true,
      overridden: true,
      on_hold: false,
      override: { reason: "Payment plan agreed with the father" },
    });

    expect(
      (await request("parent", "GET", `/api/grading/students/${seeded!.debtor}/results`)).status,
    ).toBe(200);
    expect((await outcomeOf(await promote(seeded!.debtor)))?.outcome).toBe("moved_up");

    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${seeded!.schoolId}, true)`;
      const audit = await tx<{ action: string }[]>`
        SELECT action FROM app.audit_logs
        WHERE school_id = ${seeded!.schoolId}::uuid
          AND target_table = 'financial_hold_overrides'
      `;
      expect(audit.length).toBeGreaterThanOrEqual(1);
    });

    // Revoking puts the hold back.
    const revoked = await request("finance", "DELETE", path);
    expect(revoked.status).toBe(200);
    expect(((await revoked.json()) as { holds: unknown[] }).holds[0]).toMatchObject({
      overridden: false,
      on_hold: true,
    });
    expect((await request("finance", "DELETE", path)).status).toBe(404);
  });
});
