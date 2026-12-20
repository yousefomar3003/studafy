/**
 * Suppliers (000309): ERPNext Suppliers created, listed, renamed and disabled from Studafy, each
 * mirrored into app.supplier_cache for a stable id and audited. ERPNext is an in-memory double
 * speaking the slice of Frappe's REST API used. Requires a live PostgreSQL instance, gated on
 * TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/suppliers-erpnext.test.ts
 */

import { ERROR_CODES, ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { ErpNextError } from "../../src/erpnext/client";
import {
  createSupplier,
  listSuppliers,
  updateSupplier,
} from "../../src/modules/finance/suppliers/service";
import {
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { Logger } from "../../src/logger";
import type { TenantErpNext } from "../../src/modules/finance/client/tenant-client";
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

interface Supplier {
  name: string;
  supplier_name: string;
  tax_id: string | null;
  disabled: number;
  supplier_group?: string;
  supplier_type?: string;
}

/** A school's site with its suppliers, answering Supplier list/insert/update and Buying Settings. */
function site(initial: Supplier[] = []) {
  const suppliers = new Map(initial.map((supplier) => [supplier.name, { ...supplier }]));
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const ok = <T>(data: unknown) =>
    Promise.resolve({ data: data as T, status: 200, headers: new Headers() });

  const client = {
    get<T>(path: string) {
      calls.push({ method: "GET", path });
      const url = new URL(`http://erp${path}`);
      if (url.pathname === "/api/resource/Buying%20Settings/Buying%20Settings") {
        return ok<T>({ data: { supplier_group: "All Supplier Groups" } });
      }
      if (url.pathname === "/api/resource/Supplier") {
        const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as [
          string,
          string,
          unknown,
        ][];
        const rows = [...suppliers.values()].filter((supplier) =>
          filters.every(([field, op, value]) => {
            const actual = supplier[field as keyof Supplier];
            return op === "=" ? actual === value : actual !== value;
          }),
        );
        return ok<T>({ data: rows });
      }
      return Promise.reject(new ErpNextError(`Unexpected GET ${path}`, 500, null));
    },
    post<T>(path: string, body: Record<string, unknown>) {
      calls.push({ method: "POST", path, body });
      if (path === "/api/resource/Supplier") {
        // ERPNext names a Supplier after its name.
        const doc: Supplier = {
          name: String(body.supplier_name),
          supplier_name: String(body.supplier_name),
          tax_id: (body.tax_id as string | undefined) ?? null,
          disabled: 0,
          supplier_group: body.supplier_group as string,
          supplier_type: body.supplier_type as string,
        };
        suppliers.set(doc.name, doc);
        return ok<T>({ data: doc });
      }
      return Promise.reject(new ErpNextError(`Unexpected POST ${path}`, 500, null));
    },
    put<T>(path: string, body: Record<string, unknown>) {
      calls.push({ method: "PUT", path, body });
      const name = decodeURIComponent(new URL(`http://erp${path}`).pathname.split("/").pop()!);
      const doc = suppliers.get(name);
      if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
      Object.assign(doc, body, body.tax_id === "" ? { tax_id: null } : {});
      return ok<T>({ data: doc });
    },
  } as unknown as TenantErpNext;

  return { client, suppliers, calls };
}

async function asFinance<T>(fixture: TenantFixture, fn: (tx: TransactionSql) => Promise<T>) {
  let result: T | undefined;
  await database!.sql.begin(async (tx) => {
    await tx`
      SELECT set_config('role', 'studafy_app', true),
             set_config('app.school_id', ${fixture.schoolId}, true),
             set_config('app.user_id', ${fixture.users.ORG_ADMIN.id}, true)
    `;
    result = await fn(tx);
  });
  return result as T;
}

function send(fixture: TenantFixture, role: Role, method: string, path: string, body?: unknown) {
  return authenticatedRequest(
    harness!,
    method,
    path,
    { schoolId: fixture.schoolId, userId: fixture.users[role]!.id, roles: [role] },
    {
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );
}

describeDb("suppliers in ERPNext", () => {
  test("finance adds an Arabic-named supplier with a tax number; it is listed, cached and audited", async () => {
    const fixture = await createFullTenant(database!.sql);
    const erp = site([
      { name: "Office Depot", supplier_name: "Office Depot", tax_id: null, disabled: 0 },
    ]);

    const created = await asFinance(fixture, (tx) =>
      createSupplier(tx, erp.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
        supplier_name: "  شركة النقل المدرسي  ",
        tax_id: "1234567",
      }),
    );
    expect(created).toMatchObject({
      erpnext_name: "شركة النقل المدرسي",
      supplier_name: "شركة النقل المدرسي",
      tax_id: "1234567",
      disabled: false,
    });
    expect(erp.calls.find((call) => call.method === "POST")!.body).toEqual({
      supplier_name: "شركة النقل المدرسي",
      supplier_type: "Company",
      supplier_group: "All Supplier Groups",
      tax_id: "1234567",
    });

    // The list reads ERPNext and gives the supplier made there a Studafy id too.
    const listed = await asFinance(fixture, (tx) =>
      listSuppliers(tx, erp.client, fixture.schoolId, { includeDisabled: false }),
    );
    expect(listed.map((supplier) => supplier.supplier_name).sort()).toEqual([
      "Office Depot",
      "شركة النقل المدرسي",
    ]);
    expect(listed.find((supplier) => supplier.erpnext_name === created.erpnext_name)!.id).toBe(
      created.id,
    );

    const audit = await database!.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      return tx<{ action: string; target_id: string; new_values: Record<string, unknown> }[]>`
        SELECT action::text AS action, target_id, new_values FROM app.audit_logs
        WHERE school_id = ${fixture.schoolId}::uuid AND target_table = 'supplier_cache'
      `;
    });
    expect([...audit]).toEqual([
      {
        action: "insert",
        target_id: created.id,
        new_values: {
          erpnext_name: "شركة النقل المدرسي",
          supplier_name: "شركة النقل المدرسي",
          tax_id: "1234567",
        },
      },
    ]);
  });

  test("a site whose integration user lacks the Supplier role: a clear 503, logged, nothing cached", async () => {
    const fixture = await createFullTenant(database!.sql);
    const erp = site([
      { name: "Office Depot", supplier_name: "Office Depot", tax_id: null, disabled: 0 },
    ]);
    // Frappe's answer to a write the user's roles do not allow (sites provisioned before 000309).
    const refused = () =>
      Promise.reject(
        new ErpNextError("Insufficient Permission for Supplier", 403, {
          exc_type: "PermissionError",
        }),
      );
    const client = { ...erp.client, post: refused, put: refused } as unknown as TenantErpNext;
    const warnings: unknown[] = [];
    const log = { warn: (...args: unknown[]) => warnings.push(args) } as unknown as Logger;

    await expect(
      asFinance(fixture, (tx) =>
        createSupplier(
          tx,
          client,
          fixture.schoolId,
          fixture.users.ORG_ADMIN.id,
          { supplier_name: "شركة النقل المدرسي" },
          "ar",
          log,
        ),
      ),
    ).rejects.toMatchObject({
      status: 503,
      code: ERROR_CODES.ERPNEXT_SETUP_OUTDATED,
      localized: true,
    });
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain("Purchase Master Manager");

    const [office] = await asFinance(fixture, (tx) =>
      listSuppliers(tx, erp.client, fixture.schoolId, { includeDisabled: false }),
    );
    await expect(
      asFinance(fixture, (tx) =>
        updateSupplier(tx, client, fixture.schoolId, office!.id, { disabled: true }, "en", log),
      ),
    ).rejects.toMatchObject({ status: 503, code: ERROR_CODES.ERPNEXT_SETUP_OUTDATED });
    expect(warnings).toHaveLength(2);

    const cached = await asFinance(
      fixture,
      (tx) => tx<{ supplier_name: string; disabled: boolean }[]>`
        SELECT supplier_name, disabled FROM app.supplier_cache ORDER BY supplier_name
      `,
    );
    expect([...cached]).toEqual([{ supplier_name: "Office Depot", disabled: false }]);
  });

  test("the same name twice is refused before anything is sent to ERPNext", async () => {
    const fixture = await createFullTenant(database!.sql);
    const erp = site([
      { name: "Office Depot", supplier_name: "Office Depot", tax_id: null, disabled: 0 },
    ]);
    await expect(
      asFinance(fixture, (tx) =>
        createSupplier(tx, erp.client, fixture.schoolId, fixture.users.ORG_ADMIN.id, {
          supplier_name: "Office Depot",
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(erp.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("renamed and disabled in ERPNext under the same docname; disabled ones drop out of the list", async () => {
    const fixture = await createFullTenant(database!.sql);
    const erp = site([
      { name: "Cleaners Co", supplier_name: "Cleaners Co", tax_id: "999", disabled: 0 },
      { name: "Office Depot", supplier_name: "Office Depot", tax_id: null, disabled: 0 },
    ]);
    const [cleaners] = await asFinance(fixture, (tx) =>
      listSuppliers(tx, erp.client, fixture.schoolId, { includeDisabled: false }),
    );
    expect(cleaners!.erpnext_name).toBe("Cleaners Co");

    const renamed = await asFinance(fixture, (tx) =>
      updateSupplier(tx, erp.client, fixture.schoolId, cleaners!.id, {
        supplier_name: "شركة التنظيف",
        tax_id: "",
      }),
    );
    expect(renamed).toMatchObject({
      id: cleaners!.id,
      erpnext_name: "Cleaners Co",
      supplier_name: "شركة التنظيف",
      tax_id: null,
      disabled: false,
    });
    expect(erp.calls.find((call) => call.method === "PUT")).toMatchObject({
      path: "/api/resource/Supplier/Cleaners%20Co",
      body: { supplier_name: "شركة التنظيف", tax_id: "" },
    });

    // Renaming onto another supplier's name is refused.
    await expect(
      asFinance(fixture, (tx) =>
        updateSupplier(tx, erp.client, fixture.schoolId, cleaners!.id, {
          supplier_name: "Office Depot",
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });

    const disabled = await asFinance(fixture, (tx) =>
      updateSupplier(tx, erp.client, fixture.schoolId, cleaners!.id, { disabled: true }),
    );
    expect(disabled.disabled).toBe(true);
    expect(erp.suppliers.get("Cleaners Co")!.disabled).toBe(1);

    const active = await asFinance(fixture, (tx) =>
      listSuppliers(tx, erp.client, fixture.schoolId, { includeDisabled: false }),
    );
    expect(active.map((supplier) => supplier.erpnext_name)).toEqual(["Office Depot"]);
    const all = await asFinance(fixture, (tx) =>
      listSuppliers(tx, erp.client, fixture.schoolId, { includeDisabled: true }),
    );
    expect(all.map((supplier) => [supplier.erpnext_name, supplier.disabled])).toEqual([
      ["Cleaners Co", true],
      ["Office Depot", false],
    ]);

    // Another school never sees the row.
    const other = await createFullTenant(database!.sql);
    await expect(
      asFinance(other, (tx) =>
        updateSupplier(tx, erp.client, other.schoolId, cleaners!.id, { disabled: false }),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  test("only finance and the school admin change suppliers; a teacher or parent cannot list them", async () => {
    const fixture = await createFullTenant(database!.sql);
    for (const role of [ROLES.INSTRUCTOR, ROLES.PARENT, ROLES.STUDENT] as Role[]) {
      expect((await send(fixture, role, "GET", "/api/finance/suppliers")).status).toBe(403);
      expect(
        (await send(fixture, role, "POST", "/api/finance/suppliers", { supplier_name: "X" }))
          .status,
      ).toBe(403);
    }
    // The body is checked before ERPNext is reached.
    expect(
      (
        await send(fixture, ROLES.ORG_ADMIN, "POST", "/api/finance/suppliers", {
          supplier_name: "   ",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await send(
          fixture,
          ROLES.ORG_ADMIN,
          "PATCH",
          `/api/finance/suppliers/${crypto.randomUUID()}`,
          {},
        )
      ).status,
    ).toBe(400);
  });
});
