/**
 * Family financial view over HTTP, with the ERPNext integration switched off.
 *
 * GET /api/finance/families/{familyId} reads only the local finance read models, so it must be
 * mounted (and answer) on a deployment — or a dev machine — with no ERPNEXT_* configuration. The
 * ERPNext-backed finance routes stay mounted too and answer 503 ERPNEXT_NOT_CONFIGURED; that is
 * their contract and is covered elsewhere. Also proves a parent can discover their own family id
 * through GET /api/families, which is how the parent app finds the id to ask for.
 *
 * Skipped unless TEST_DATABASE_URL is set.
 */

import { ERROR_CODES, ROLES } from "@studafy/constants";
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
} from "../../../../tests/harness";

import type { TenantFixture, TestApp, TestDatabase } from "../../../../tests/harness";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;
let fixture: TenantFixture | undefined;
let familyId: string | undefined;
const savedErpNextEnv = {
  url: process.env.ERPNEXT_API_URL,
  key: process.env.ERPNEXT_API_KEY,
};

beforeAll(async () => {
  if (!integrationEnabled) return;
  delete process.env.ERPNEXT_API_URL;
  delete process.env.ERPNEXT_API_KEY;

  database = await createTestDatabase();
  await migrateDatabase(database.url);
  fixture = await createFullTenant(database.sql);

  await database.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${fixture!.schoolId}, true)`;
    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${fixture!.schoolId}::uuid, 'No-ERPNext family', ${fixture!.users.PARENT.id}::uuid)
      RETURNING id
    `;
    familyId = family!.id;
    await tx`
      INSERT INTO app.parent_child_links
        (school_id, family_id, parent_user_id, student_id, relationship)
      VALUES (
        ${fixture!.schoolId}::uuid, ${familyId}::uuid, ${fixture!.users.PARENT.id}::uuid,
        ${fixture!.students[0]!.id}::uuid, 'father'
      )
    `;
  });

  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
  if (savedErpNextEnv.url !== undefined) process.env.ERPNEXT_API_URL = savedErpNextEnv.url;
  if (savedErpNextEnv.key !== undefined) process.env.ERPNEXT_API_KEY = savedErpNextEnv.key;
});

function asParent() {
  return {
    schoolId: fixture!.schoolId,
    userId: fixture!.users.PARENT.id,
    roles: [ROLES.PARENT],
  };
}

describeDb("family financial view without ERPNext", () => {
  test("a parent finds their family id through GET /api/families", async () => {
    const response = await authenticatedRequest(harness!, "GET", "/api/families", asParent());

    expect(response.status).toBe(200);
    const body = (await response.json()) as { families: { id: string }[]; total: number };
    expect(body.families.map((family) => family.id)).toEqual([familyId!]);
    expect(body.total).toBe(1);
  });

  test("serves the household view from the local read models", async () => {
    const response = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/families/${familyId}`,
      asParent(),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      family_id: string;
      students: { student_id: string; invoices: unknown[]; payments: unknown[] }[];
    };
    expect(body.family_id).toBe(familyId!);
    expect(body.students.map((student) => student.student_id)).toEqual([fixture!.students[0]!.id]);
    expect(body.students[0]!.invoices).toEqual([]);
    expect(body.students[0]!.payments).toEqual([]);
  });

  test("still hides a family from a parent who is not in it", async () => {
    const stranger = await createUser(database!.sql, fixture!.schoolId, {
      displayName: "Stranger Parent",
    });
    await assignRole(database!.sql, fixture!.schoolId, stranger.id, ROLES.PARENT);

    const response = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/families/${familyId}`,
      { schoolId: fixture!.schoolId, userId: stranger.id, roles: [ROLES.PARENT] },
    );

    expect(response.status).toBe(404);
    expect(((await response.json()) as { code: string }).code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
  });
});

describeDb("a parent only ever sees their own family", () => {
  /** Another household in the same school: its own guardian, child and invoice. */
  async function otherHousehold() {
    const guardian = await createUser(database!.sql, fixture!.schoolId, {
      displayName: "Other Guardian",
    });
    await assignRole(database!.sql, fixture!.schoolId, guardian.id, ROLES.PARENT);
    const child = await createStudent(database!.sql, fixture!.schoolId, { firstName: "Other" });
    return database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${fixture!.schoolId}, true)`;
      const [family] = await tx<{ id: string }[]>`
        INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
        VALUES (${fixture!.schoolId}::uuid, 'Other family', ${guardian.id}::uuid)
        RETURNING id
      `;
      await tx`
        INSERT INTO app.parent_child_links
          (school_id, family_id, parent_user_id, student_id, relationship)
        VALUES (${fixture!.schoolId}::uuid, ${family!.id}::uuid, ${guardian.id}::uuid,
                ${child.id}::uuid, 'mother')
      `;
      const [invoice] = await tx<{ id: string }[]>`
        INSERT INTO app.invoice_cache (
          school_id, student_id, currency_id, erpnext_docname, erpnext_status,
          total_amount_minor, outstanding_amount_minor, issued_date, due_date,
          erpnext_payload, last_synced_at
        ) VALUES (
          ${fixture!.schoolId}::uuid, ${child.id}::uuid,
          (SELECT id FROM app.currencies WHERE code = 'JOD'),
          ${`INV-OTHER-${child.id.slice(0, 8)}`}, 'submitted', 1500000, 1500000,
          CURRENT_DATE, CURRENT_DATE + 30,
          ${tx.json({ items: [{ item_code: "Tuition", item_name: "Tuition", qty: 1, amount: 1500 }] })},
          now()
        )
        RETURNING id
      `;
      return { guardian, child, familyId: family!.id, invoiceId: invoice!.id };
    });
  }

  test("their view lists only their children, and another family's is 404", async () => {
    const other = await otherHousehold();

    const own = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/families/${familyId}`,
      asParent(),
    );
    expect(own.status).toBe(200);
    const body = (await own.json()) as {
      students: { student_id: string }[];
      household_tuition_summary: unknown[];
    };
    expect(body.students.map((student) => student.student_id)).toEqual([fixture!.students[0]!.id]);
    // The other household's invoice is in the same school, but never in this parent's totals.
    expect(body.household_tuition_summary).toEqual([]);

    const theirs = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/families/${other.familyId}`,
      asParent(),
    );
    expect(theirs.status).toBe(404);

    // The other guardian, in turn, sees their child and their invoice.
    const otherView = await authenticatedRequest(
      harness!,
      "GET",
      `/api/finance/families/${other.familyId}`,
      { schoolId: fixture!.schoolId, userId: other.guardian.id, roles: [ROLES.PARENT] },
    );
    expect(otherView.status).toBe(200);
    const otherBody = (await otherView.json()) as {
      students: { student_id: string; invoices: { id: string; pdf_url: string }[] }[];
    };
    expect(otherBody.students.map((student) => student.student_id)).toEqual([other.child.id]);
    expect(otherBody.students[0]!.invoices[0]!.pdf_url).toBe(
      `/api/finance/invoices/${other.invoiceId}/pdf`,
    );
  });

  test("an invoice PDF is served to its own guardian and finance staff, 404 to anyone else", async () => {
    const other = await otherHousehold();
    const path = `/api/finance/invoices/${other.invoiceId}/pdf`;

    const asGuardian = await authenticatedRequest(harness!, "GET", path, {
      schoolId: fixture!.schoolId,
      userId: other.guardian.id,
      roles: [ROLES.PARENT],
    });
    expect(asGuardian.status).toBe(200);
    expect(asGuardian.headers.get("content-type")).toBe("application/pdf");
    expect(new TextDecoder().decode((await asGuardian.arrayBuffer()).slice(0, 5))).toBe("%PDF-");

    const asOtherParent = await authenticatedRequest(harness!, "GET", path, asParent());
    expect(asOtherParent.status).toBe(404);

    const asStudent = await authenticatedRequest(harness!, "GET", path, {
      schoolId: fixture!.schoolId,
      userId: fixture!.users.STUDENT.id,
      roles: [ROLES.STUDENT],
    });
    expect(asStudent.status).toBe(403);

    const asFinance = await authenticatedRequest(harness!, "GET", path, {
      schoolId: fixture!.schoolId,
      userId: fixture!.users.ORG_ADMIN.id,
      roles: [ROLES.ORG_ADMIN],
    });
    expect(asFinance.status).toBe(200);
  });
});
