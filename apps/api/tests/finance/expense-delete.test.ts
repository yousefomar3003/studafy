/**
 * Deleting a draft expense (DELETE /api/finance/expenses/{expenseId}): the ERPNext draft and the
 * Studafy row go, audited; a posted expense is refused with 409, also when it was submitted in
 * ERPNext since the last sync; an ERPNext draft already gone is not an error. The route and the bank-account edit route are gated on billing:update.
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/expense-delete.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../src/coded-http-exception";
import { ErpNextError } from "../../src/erpnext/client";
import { deleteExpense } from "../../src/modules/finance/expenses/service";
import {
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
  mintTestToken,
} from "../harness";

import type { TenantErpNext } from "../../src/modules/finance/client/tenant-client";
import type { TenantFixture, TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;
let tenant: TenantFixture;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  tenant = await createFullTenant(database.sql);
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

async function asFinance<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await database!.sql.begin(async (tx) => {
    await tx`
      SELECT set_config('role', 'studafy_app', true),
             set_config('app.school_id', ${tenant.schoolId}, true),
             set_config('app.user_id', ${tenant.users.ORG_ADMIN.id}, true)
    `;
    result = await fn(tx);
  });
  return result as T;
}

/** ERPNext's Purchase Invoices, by name, with each call recorded. */
function fakeSite(docs: Record<string, { docstatus: number }>) {
  const calls: string[] = [];
  const nameOf = (path: string) => decodeURIComponent(path.split("/").pop()!);
  const client = {
    get<T>(path: string) {
      calls.push(`GET ${path}`);
      const doc = docs[nameOf(path)];
      if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
      return Promise.resolve({
        data: { data: { name: nameOf(path), ...doc } } as T,
        status: 200,
        headers: new Headers(),
      });
    },
    delete<T>(path: string) {
      calls.push(`DELETE ${path}`);
      delete docs[nameOf(path)];
      return Promise.resolve({ data: {} as T, status: 202, headers: new Headers() });
    },
  } as unknown as TenantErpNext;
  return { client, calls, docs };
}

async function seed(docname: string, status: string): Promise<string> {
  const [row] = await asFinance(
    (tx) => tx<{ id: string }[]>`
      INSERT INTO app.expense_cache (
        school_id, document_type, category, vendor, currency_id, amount_minor,
        erpnext_docname, erpnext_status, expense_date, last_synced_at
      )
      SELECT ${tenant.schoolId}::uuid, 'purchase_invoice', 'Office Rent - STUD', 'Landlord',
             c.id, 125500, ${docname}, ${status}, DATE '2026-12-01', now()
      FROM app.currencies AS c WHERE c.code = 'JOD'
      RETURNING id
    `,
  );
  return row!.id;
}

async function statusOf(id: string): Promise<string | undefined> {
  const [row] = await asFinance(
    (tx) => tx<{ erpnext_status: string }[]>`
      SELECT erpnext_status FROM app.expense_cache WHERE id = ${id}::uuid
    `,
  );
  return row?.erpnext_status;
}

async function expectCoded(promise: Promise<unknown>, status: number): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CodedHttpException);
  expect(Number((error as CodedHttpException).status)).toBe(status);
}

describeDb("deleting a draft expense", () => {
  test("the ERPNext draft and the row are deleted, and the delete is audited", async () => {
    const id = await seed("ACC-PINV-DEL-1", "draft");
    const site = fakeSite({ "ACC-PINV-DEL-1": { docstatus: 0 } });

    const result = await asFinance((tx) => deleteExpense(tx, site.client, tenant.schoolId, id));

    expect(result).toEqual({ attachmentStorageKey: null });
    expect(site.calls).toEqual([
      "GET /api/resource/Purchase%20Invoice/ACC-PINV-DEL-1",
      "DELETE /api/resource/Purchase%20Invoice/ACC-PINV-DEL-1",
    ]);
    expect(await statusOf(id)).toBeUndefined();
    const [audit] = await asFinance(
      (tx) => tx<{ action: string; old_values: Record<string, unknown> }[]>`
        SELECT action::text, old_values FROM app.audit_logs
        WHERE target_table = 'expense_cache' AND target_id = ${id}::uuid
      `,
    );
    expect(audit).toMatchObject({
      action: "delete",
      old_values: {
        erpnext_name: "ACC-PINV-DEL-1",
        erpnext_status: "draft",
        vendor: "Landlord",
        amount_minor: 125500,
      },
    });
  });

  test("an ERPNext draft already gone still lets the row be deleted", async () => {
    const id = await seed("ACC-PINV-DEL-2", "draft");
    const site = fakeSite({});

    await asFinance((tx) => deleteExpense(tx, site.client, tenant.schoolId, id));

    expect(site.calls).toEqual(["GET /api/resource/Purchase%20Invoice/ACC-PINV-DEL-2"]);
    expect(await statusOf(id)).toBeUndefined();
  });

  test("a posted expense is refused without touching ERPNext", async () => {
    const id = await seed("ACC-PINV-DEL-3", "submitted");
    const site = fakeSite({ "ACC-PINV-DEL-3": { docstatus: 1 } });

    await expectCoded(
      asFinance((tx) => deleteExpense(tx, site.client, tenant.schoolId, id)),
      409,
    );
    expect(site.calls).toEqual([]);
    expect(await statusOf(id)).toBe("submitted");
  });

  test("a draft submitted in ERPNext since the last sync is refused and kept", async () => {
    const id = await seed("ACC-PINV-DEL-4", "draft");
    const site = fakeSite({ "ACC-PINV-DEL-4": { docstatus: 1 } });

    await expectCoded(
      asFinance((tx) => deleteExpense(tx, site.client, tenant.schoolId, id)),
      409,
    );
    expect(site.calls).toEqual(["GET /api/resource/Purchase%20Invoice/ACC-PINV-DEL-4"]);
    expect(site.docs["ACC-PINV-DEL-4"]).toBeDefined();
    expect(await statusOf(id)).toBe("draft");
  });

  test("an unknown expense is 404", async () => {
    await expectCoded(
      asFinance((tx) =>
        deleteExpense(tx, fakeSite({}).client, tenant.schoolId, crypto.randomUUID()),
      ),
      404,
    );
  });
});

async function request(role: Role, method: string, path: string, body?: unknown) {
  const token = await mintTestToken(harness!.keyStore, {
    schoolId: tenant.schoolId,
    userId: tenant.users[role].id,
    roles: [role],
    channel: "web",
  });
  const response = await harness!.app.request(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return response.status;
}

describeDb("delete and edit routes need billing:update", () => {
  const routes = [
    ["DELETE", `/api/finance/expenses/${crypto.randomUUID()}`, undefined],
    ["PATCH", `/api/finance/bank-accounts/${crypto.randomUUID()}`, { disabled: true }],
  ] as const;

  for (const [method, path, body] of routes) {
    for (const role of [ROLES.STUDENT, ROLES.PARENT, ROLES.INSTRUCTOR]) {
      test(`${method} ${path.split("/").slice(0, 4).join("/")} refuses ${role}`, async () => {
        expect(await request(role, method, path, body)).toBe(403);
      });
    }
    test(`${method} ${path.split("/").slice(0, 4).join("/")} lets the school admin through`, async () => {
      // No ERPNext site is provisioned here, so the handler answers after the gate; the point is
      // only that the gate does not refuse a billing:update holder.
      expect(await request(ROLES.ORG_ADMIN, method, path, body)).not.toBe(403);
    });
  }
});
