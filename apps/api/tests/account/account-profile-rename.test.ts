/**
 * Renaming yourself (PATCH /api/account/profile): school staff (admin, principal, finance,
 * teacher, attendance officer) change their own display name, audited with the old and new name;
 * a student's or parent's name comes from the school's records, so they are refused with 403.
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/account/account-profile-rename.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  assignRole,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
  mintTestToken,
} from "../harness";

import type { TenantFixture, TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;
let tenant: TenantFixture;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  tenant = await createFullTenant(database.sql);
  // The shared fixture has no principal, finance or attendance officer: add them.
  for (const role of [ROLES.PRINCIPAL, ROLES.FINANCE, ROLES.ATTENDANCE_OFFICER]) {
    const user = await createUser(database.sql, tenant.schoolId, {
      email: `${role.toLowerCase()}@rename-${tenant.schoolSlug}.local`,
      displayName: `${role} User`,
    });
    await assignRole(database.sql, tenant.schoolId, user.id, role);
    tenant.users[role] = user;
  }
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

async function rename(role: Role, body: unknown) {
  const token = await mintTestToken(harness!.keyStore, {
    schoolId: tenant.schoolId,
    userId: tenant.users[role].id,
    roles: [role],
    channel: "web",
  });
  return harness!.app.request("/api/account/profile", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function nameOf(userId: string): Promise<string | null> {
  let name: string | null = null;
  await database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${tenant.schoolId}, true)`;
    const [row] = await tx<{ display_name: string | null }[]>`
      SELECT display_name FROM app.users WHERE id = ${userId}::uuid
    `;
    name = row?.display_name ?? null;
  });
  return name;
}

describeDb("PATCH /api/account/profile", () => {
  for (const role of [
    ROLES.ORG_ADMIN,
    ROLES.PRINCIPAL,
    ROLES.FINANCE,
    ROLES.INSTRUCTOR,
    ROLES.ATTENDANCE_OFFICER,
  ]) {
    test(`${role} renames themselves, trimmed, and gets the updated profile back`, async () => {
      const response = await rename(role, { display_name: `  ${role} Renamed  ` });
      expect(response.status).toBe(200);
      const profile = (await response.json()) as { user_id: string; display_name: string };
      expect(profile.user_id).toBe(tenant.users[role].id);
      expect(profile.display_name).toBe(`${role} Renamed`);
      expect(await nameOf(tenant.users[role].id)).toBe(`${role} Renamed`);
    });
  }

  test("the rename is audited with the old and new name", async () => {
    const userId = tenant.users.PRINCIPAL.id;
    const before = await nameOf(userId);
    expect((await rename(ROLES.PRINCIPAL, { display_name: "Head of School" })).status).toBe(200);

    let rows: { old_values: unknown; new_values: unknown }[] = [];
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${tenant.schoolId}, true)`;
      rows = await tx`
        SELECT old_values, new_values FROM app.audit_logs
         WHERE target_table = 'users' AND target_id = ${userId}::uuid AND action = 'update'
         ORDER BY created_at DESC LIMIT 1
      `;
    });
    expect(rows[0]?.old_values).toMatchObject({ display_name: before });
    expect(rows[0]?.new_values).toMatchObject({
      display_name: "Head of School",
      source: "self_service",
    });
  });

  for (const role of [ROLES.STUDENT, ROLES.PARENT]) {
    test(`${role} is refused: the school's records set their name`, async () => {
      const before = await nameOf(tenant.users[role].id);
      const response = await rename(role, { display_name: "Someone Else" });
      expect(response.status).toBe(403);
      expect(((await response.json()) as { code: string }).code).toBe("AUTHZ_FORBIDDEN");
      expect(await nameOf(tenant.users[role].id)).toBe(before);
    });
  }

  test("a blank or overlong name is refused with 400", async () => {
    expect((await rename(ROLES.FINANCE, { display_name: "   " })).status).toBe(400);
    expect((await rename(ROLES.FINANCE, { display_name: "x".repeat(201) })).status).toBe(400);
    expect((await rename(ROLES.FINANCE, {})).status).toBe(400);
  });
});
