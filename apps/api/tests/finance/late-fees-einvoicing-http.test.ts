/**
 * Late fees (000300) and government e-invoicing (000301), through HTTP and the services: both off
 * by default, saved only by a school admin, the late fee preview making the nightly job's decision,
 * a waiver raising an ERPNext credit note once, the e-invoicing credentials sealed and never
 * returned, and failed e-invoices retried by the officer. ERPNext is a fake here (the end-to-end run
 * against a real site is in docs/runbooks/finance-late-fees-einvoicing.md). Requires a live
 * PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/late-fees-einvoicing-http.test.ts
 */

import { ROLES } from "@studafy/constants";
import { DEVELOPMENT_RECORD_KEYRING } from "@studafy/records";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withTenantTx } from "../../src/db/tenant-tx";
import {
  queueEInvoiceDocument,
  testEInvoicingConnection,
} from "../../src/modules/finance/einvoicing/service";
import { waiveLateFee } from "../../src/modules/finance/late-fees/service";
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
} from "../harness";

import type { TenantErpNextFactory } from "../../src/modules/finance/client/tenant-client";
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

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

async function financeOf(fixture: TenantFixture): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `finance-${crypto.randomUUID().slice(0, 8)}@test.local`,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, ROLES.FINANCE);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [ROLES.FINANCE] };
}

function adminOf(fixture: TenantFixture): Actor {
  return {
    schoolId: fixture.schoolId,
    userId: fixture.users.ORG_ADMIN.id,
    roles: [ROLES.ORG_ADMIN],
  };
}

function send(
  actor: Actor,
  method: "GET" | "PUT" | "POST" | "DELETE",
  path: string,
  body?: unknown,
) {
  return authenticatedRequest(harness!, method, path, actor, {
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function asAdmin<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

async function invoice(
  schoolId: string,
  studentId: string,
  docname: string,
  money: { total: number; outstanding: number; due: string; issued?: string },
): Promise<void> {
  await asAdmin(
    schoolId,
    (tx) => tx`
    INSERT INTO app.invoice_cache
      (school_id, student_id, currency_id, erpnext_docname, erpnext_status,
       total_amount_minor, outstanding_amount_minor, issued_date, due_date, last_synced_at)
    VALUES (${schoolId}::uuid, ${studentId}::uuid, (SELECT id FROM app.currencies WHERE code = 'JOD'),
            ${docname}, 'submitted', ${money.total}, ${money.outstanding},
            ${money.issued ?? "2026-01-01"}::date, ${money.due}::date, now())
  `,
  );
}

async function instalment(
  schoolId: string,
  studentId: string,
  key: string,
  money: { total: number; outstanding: number; due: string },
): Promise<void> {
  await asAdmin(
    schoolId,
    (tx) => tx`
    INSERT INTO app.installment_cache
      (school_id, erpnext_fee_schedule_id, student_id, due_date, total_amount_minor,
       paid_amount_minor, outstanding_amount_minor, currency_id, status, synced_at)
    VALUES (${schoolId}::uuid, ${key}, ${studentId}::uuid, ${money.due}::date, ${money.total},
            ${money.total - money.outstanding}, ${money.outstanding},
            (SELECT id FROM app.currencies WHERE code = 'JOD'), 'pending', now())
  `,
  );
}

const LATE = "/api/finance/late-fees";
const RULE = {
  is_enabled: true,
  method: "fixed",
  fixed_amount: 5,
  currency: "JOD",
  grace_days: 7,
  recurrence: "once",
  max_per_invoice: null,
};

describeDb("late fees", () => {
  test("off by default; finance reads the rule but only a school admin saves it", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);

    const initial = await send(finance, "GET", `${LATE}/settings`);
    expect(initial.status).toBe(200);
    expect(await initial.json()).toMatchObject({
      configured: false,
      is_enabled: false,
      exclusions: [],
    });
    expect((await send(finance, "PUT", `${LATE}/settings`, RULE)).status).toBe(403);
    expect(
      (await send(adminOf(fixture), "PUT", `${LATE}/settings`, { ...RULE, fixed_amount: null }))
        .status,
    ).toBe(400);

    const saved = await send(adminOf(fixture), "PUT", `${LATE}/settings`, RULE);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      configured: true,
      is_enabled: true,
      method: "fixed",
      fixed_amount: "5.000",
      currency: "JOD",
      grace_days: 7,
    });
    const [audit] = await database!.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM app.audit_logs
      WHERE school_id = ${fixture.schoolId}::uuid AND target_table = 'school_late_fee_settings'
    `;
    expect(audit!.count).toBeGreaterThan(0);
  }, 30_000);

  test("the preview charges late invoices and instalments past grace, skipping exclusions and late fees", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const studentId = fixture.students[0]!.id;
    const other = await createStudent(database!.sql, fixture.schoolId);
    await send(adminOf(fixture), "PUT", `${LATE}/settings`, {
      ...RULE,
      method: "percentage",
      fixed_amount: null,
      percentage: 2,
    });
    // Today in the school is at least 2026-12-15; these are all long past their 7 grace days.
    await invoice(fixture.schoolId, studentId, "SINV-PLAIN", {
      total: 300_000,
      outstanding: 250_000,
      due: "2026-01-10",
    });
    await invoice(fixture.schoolId, studentId, "SINV-PLAN", {
      total: 600_000,
      outstanding: 600_000,
      due: "2026-03-10",
    });
    await instalment(fixture.schoolId, studentId, "SINV-PLAN#1", {
      total: 300_000,
      outstanding: 300_000,
      due: "2026-02-10",
    });
    // Not due yet: the plan's second instalment is far in the future.
    await instalment(fixture.schoolId, studentId, "SINV-PLAN#2", {
      total: 300_000,
      outstanding: 300_000,
      due: "2099-03-10",
    });
    await invoice(fixture.schoolId, other.id, "SINV-OTHER", {
      total: 100_000,
      outstanding: 100_000,
      due: "2026-01-10",
    });

    const excluded = await send(finance, "POST", `${LATE}/exclusions`, {
      student_id: other.id,
      reason: "Scholarship",
    });
    expect(excluded.status).toBe(201);
    expect(
      (await send(finance, "POST", `${LATE}/exclusions`, { student_id: other.id })).status,
    ).toBe(409);

    const preview = await send(finance, "GET", `${LATE}/preview`);
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as {
      charges: { source_item: string; amount: string; overdue_amount: string }[];
      skipped: { source_item: string; skip_reason: string }[];
      total_amount: string;
    };
    expect(
      body.charges
        .map((charge) => [charge.source_item, charge.overdue_amount, charge.amount])
        .sort(),
    ).toEqual([
      ["SINV-PLAIN", "250.000", "5.000"],
      ["SINV-PLAN#1", "300.000", "6.000"],
    ]);
    expect(body.total_amount).toBe("11.000");
    expect(body.skipped).toMatchObject([{ source_item: "SINV-OTHER", skip_reason: "excluded" }]);

    // A charge already made for an item is not made again; and the late fee's own invoice is
    // never charged a late fee.
    await invoice(fixture.schoolId, studentId, "SINV-LATEFEE", {
      total: 5_000,
      outstanding: 5_000,
      due: "2026-01-11",
    });
    await asAdmin(
      fixture.schoolId,
      (tx) => tx`
      INSERT INTO app.late_fee_charges (
        school_id, student_id, source_invoice, source_item, period, idempotency_key,
        overdue_amount_minor, amount_minor, currency_id, due_date, charged_on, erpnext_invoice
      ) VALUES (
        ${fixture.schoolId}::uuid, ${studentId}::uuid, 'SINV-PLAIN', 'SINV-PLAIN', 'once', gen_random_uuid(),
        250000, 5000, (SELECT id FROM app.currencies WHERE code = 'JOD'), '2026-01-10', '2026-01-18',
        'SINV-LATEFEE'
      )
    `,
    );
    const again = (await (await send(finance, "GET", `${LATE}/preview`)).json()) as typeof body;
    expect(again.charges.map((charge) => charge.source_item)).toEqual(["SINV-PLAN#1"]);

    // The report lists it with what its invoice still owes.
    const report = await send(finance, "GET", `${LATE}/charges`);
    expect(await report.json()).toMatchObject({
      total: 1,
      data: [
        {
          source_item: "SINV-PLAIN",
          amount: "5.000",
          outstanding_amount: "5.000",
          status: "charged",
        },
      ],
      totals: [{ currency: "JOD", charged_count: 1, charged_amount: "5.000", waived_count: 0 }],
    });
  }, 30_000);

  test("waiving raises one ERPNext credit note for what is owed, with the reason, audited", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const studentId = fixture.students[0]!.id;
    await invoice(fixture.schoolId, studentId, "SINV-LF-1", {
      total: 5_000,
      outstanding: 5_000,
      due: "2026-02-01",
    });
    const [charge] = await asAdmin(
      fixture.schoolId,
      (tx) => tx<{ id: string }[]>`
      INSERT INTO app.late_fee_charges (
        school_id, student_id, source_invoice, source_item, period, idempotency_key,
        overdue_amount_minor, amount_minor, currency_id, due_date, charged_on, erpnext_invoice
      ) VALUES (
        ${fixture.schoolId}::uuid, ${studentId}::uuid, 'SINV-X', 'SINV-X', 'once', gen_random_uuid(),
        100000, 5000, (SELECT id FROM app.currencies WHERE code = 'JOD'), '2026-01-01', '2026-02-01',
        'SINV-LF-1'
      ) RETURNING id
    `,
    );

    const posted: { path: string; body: Record<string, unknown> }[] = [];
    let outstanding = 5;
    const erpnext = {
      get: async (path: string) => {
        if (path.includes("filters=")) return { data: { data: [] } };
        return {
          data: {
            data: {
              name: "SINV-LF-1",
              customer: "STU-1",
              custom_student_id: studentId,
              currency: "JOD",
              docstatus: 1,
              grand_total: 5,
              outstanding_amount: outstanding,
              posting_date: "2026-02-01",
              due_date: "2026-02-01",
            },
          },
        };
      },
      post: async (path: string, body: Record<string, unknown>) => {
        posted.push({ path, body });
        if (path.includes("make_sales_return")) {
          return {
            data: {
              message: {
                is_return: 1,
                return_against: "SINV-LF-1",
                items: [{ item_code: "Late fee", qty: -1, rate: 5 }],
              },
            },
          };
        }
        outstanding = 0;
        return { data: { data: { name: "SINV-RET-1" } } };
      },
    };
    const factory = { forSchool: async () => erpnext } as unknown as TenantErpNextFactory;
    const context = { schoolId: fixture.schoolId, userId: finance.userId };

    const waived = await waiveLateFee(
      database!.sql,
      factory,
      context,
      charge!.id,
      "Family hardship",
    );
    expect(waived).toMatchObject({
      status: "waived",
      waive_reason: "Family hardship",
      waiver_credit_note: "SINV-RET-1",
      outstanding_amount: "0.000",
    });
    const created = posted.find((call) => call.path === "/api/resource/Sales%20Invoice")!;
    expect(created.body).toMatchObject({
      is_return: 1,
      return_against: "SINV-LF-1",
      update_outstanding_for_self: 0,
      docstatus: 1,
      custom_studafy_idempotency_key: `late-fee-waiver:${charge!.id}`,
      items: [{ item_code: "Late fee", qty: -1, rate: 5 }],
    });

    // Once only.
    await expect(
      waiveLateFee(database!.sql, factory, context, charge!.id, "Again"),
    ).rejects.toMatchObject({
      status: 409,
    });
    const [audit] = await database!.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM app.audit_logs
      WHERE school_id = ${fixture.schoolId}::uuid AND target_table = 'late_fee_charges'
        AND target_id = ${charge!.id}
    `;
    expect(audit!.count).toBe(1);
    // Finance without billing:update cannot reach the route; a reason is required.
    const short = await send(finance, "POST", `${LATE}/charges/${charge!.id}/waive`, {
      reason: "x",
    });
    expect(short.status).toBe(400);
  }, 30_000);

  test("a paid late fee is refunded, not waived", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const studentId = fixture.students[0]!.id;
    const [charge] = await asAdmin(
      fixture.schoolId,
      (tx) => tx<{ id: string }[]>`
      INSERT INTO app.late_fee_charges (
        school_id, student_id, source_invoice, source_item, period, idempotency_key,
        overdue_amount_minor, amount_minor, currency_id, due_date, charged_on, erpnext_invoice
      ) VALUES (
        ${fixture.schoolId}::uuid, ${studentId}::uuid, 'SINV-Y', 'SINV-Y', 'once', gen_random_uuid(),
        100000, 5000, (SELECT id FROM app.currencies WHERE code = 'JOD'), '2026-01-01', '2026-02-01',
        'SINV-LF-PAID'
      ) RETURNING id
    `,
    );
    const erpnext = {
      get: async (path: string) =>
        path.includes("filters=")
          ? { data: { data: [] } }
          : {
              data: {
                data: { name: "SINV-LF-PAID", docstatus: 1, outstanding_amount: 0, grand_total: 5 },
              },
            },
      post: async () => {
        throw new Error("must not post");
      },
    };
    const factory = { forSchool: async () => erpnext } as unknown as TenantErpNextFactory;
    await expect(
      waiveLateFee(
        database!.sql,
        factory,
        { schoolId: fixture.schoolId, userId: finance.userId },
        charge!.id,
        "Paid already",
      ),
    ).rejects.toMatchObject({ status: 409 });
  }, 30_000);
});

const EINV = "/api/finance/einvoicing";
const JOFOTARA = {
  is_enabled: true,
  environment: "production",
  taxpayer_tin: "8000514",
  income_source_sequence: "4419618",
  registration_name: "Studafy Test School",
  client_id: "client-id-1234567890",
  secret_key: "secret-key-abcdefghijkl",
};

describeDb("government e-invoicing", () => {
  test("off by default; the credentials are sealed and never returned", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    expect(await (await send(finance, "GET", `${EINV}/settings`)).json()).toMatchObject({
      configured: false,
      is_enabled: false,
      environment: "dry_run",
      tax_track: "income",
    });
    expect((await send(finance, "PUT", `${EINV}/settings`, JOFOTARA)).status).toBe(403);
    // Production needs the credentials.
    const { client_id: _c, secret_key: _s, ...withoutCredentials } = JOFOTARA;
    expect(
      (await send(adminOf(fixture), "PUT", `${EINV}/settings`, withoutCredentials)).status,
    ).toBe(400);

    const saved = await send(adminOf(fixture), "PUT", `${EINV}/settings`, JOFOTARA);
    expect(saved.status).toBe(200);
    const text = await saved.text();
    expect(text).not.toContain(JOFOTARA.client_id);
    expect(text).not.toContain(JOFOTARA.secret_key);
    expect(JSON.parse(text)).toMatchObject({
      is_enabled: true,
      environment: "production",
      client_id_set: true,
      secret_key_set: true,
      secret_key_mask: "•••• ijkl",
    });
    const [row] = await asAdmin(
      fixture.schoolId,
      (tx) => tx<{ secret: Buffer; enabled_from: string | null }[]>`
      SELECT secret_key_ciphertext AS secret, enabled_from::text AS enabled_from
      FROM app.school_einvoicing_settings WHERE school_id = ${fixture.schoolId}::uuid
    `,
    );
    expect(Buffer.from(row!.secret).toString("utf8")).not.toContain(JOFOTARA.secret_key);
    expect(row!.enabled_from).not.toBeNull();
    const audits = await database!.sql<{ new_values: string }[]>`
      SELECT new_values::text FROM app.audit_logs
      WHERE school_id = ${fixture.schoolId}::uuid AND target_table = 'school_einvoicing_settings'
    `;
    expect(audits.length).toBeGreaterThan(0);
    for (const audit of audits) expect(audit.new_values).not.toContain(JOFOTARA.secret_key);

    // Saving again without the credentials keeps them.
    const kept = await send(adminOf(fixture), "PUT", `${EINV}/settings`, withoutCredentials);
    expect(await kept.json()).toMatchObject({ client_id_set: true, secret_key_set: true });

    // The connection test opens them and sends them to the provider (a mock here).
    const seen: Record<string, string> = {};
    const check = await withTenantTx(database!.sql, { schoolId: fixture.schoolId }, (tx) =>
      testEInvoicingConnection(tx, DEVELOPMENT_RECORD_KEYRING, fixture.schoolId, {
        fetch: (async (_url: string, init: RequestInit) => {
          Object.assign(seen, init.headers as Record<string, string>);
          return new Response("{}", { status: 400 });
        }) as unknown as typeof fetch,
      }),
    );
    expect(check.status).toBe("ok");
    expect(seen["Client-Id"]).toBe(JOFOTARA.client_id);
    expect(seen["Secret-Key"]).toBe(JOFOTARA.secret_key);
  }, 30_000);

  test("submitted invoices and their credit notes are queued; the officer retries a failed one", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const studentId = fixture.students[0]!.id;
    await send(adminOf(fixture), "PUT", `${EINV}/settings`, {
      ...JOFOTARA,
      environment: "dry_run",
    });
    await invoice(fixture.schoolId, studentId, "ACC-SINV-1", {
      total: 5_000,
      outstanding: 5_000,
      due: "2099-01-01",
      issued: "2099-01-01",
    });

    const queue = (doc: Record<string, unknown>) =>
      withTenantTx(database!.sql, { schoolId: fixture.schoolId }, (tx) =>
        queueEInvoiceDocument(tx, fixture.schoolId, doc),
      );
    // A credit note whose original was never e-invoiced is not queued.
    expect(
      await queue({
        name: "ACC-SINV-RET-0",
        is_return: 1,
        return_against: "OLD-1",
        docstatus: 1,
        posting_date: "2099-01-02",
      }),
    ).toBe(false);
    // Dated before e-invoicing was turned on: not queued.
    expect(await queue({ name: "ACC-SINV-OLD", docstatus: 1, posting_date: "2000-01-01" })).toBe(
      false,
    );
    expect(await queue({ name: "ACC-SINV-1", docstatus: 1, posting_date: "2099-01-01" })).toBe(
      true,
    );
    expect(await queue({ name: "ACC-SINV-1", docstatus: 1, posting_date: "2099-01-01" })).toBe(
      false,
    );
    expect(
      await queue({
        name: "ACC-SINV-RET-1",
        is_return: 1,
        return_against: "ACC-SINV-1",
        docstatus: 1,
        posting_date: "2099-01-02",
      }),
    ).toBe(true);

    const listed = await send(finance, "GET", `${EINV}/documents?erpnext_docname=ACC-SINV-RET-1`);
    expect(await listed.json()).toMatchObject({
      total: 1,
      data: [
        {
          document_kind: "credit_note",
          original_docname: "ACC-SINV-1",
          student_id: studentId,
          status: "pending",
          invoice_number: "ACC-SINV-RET-1",
        },
      ],
    });

    const [document] = await asAdmin(
      fixture.schoolId,
      (tx) => tx<{ id: string }[]>`
      UPDATE app.einvoice_documents SET status = 'failed', last_error = 'Rejected', next_attempt_at = NULL
      WHERE school_id = ${fixture.schoolId}::uuid AND erpnext_docname = 'ACC-SINV-1'
      RETURNING id
    `,
    );
    const failed = await send(finance, "GET", `${EINV}/documents?status=failed`);
    expect(await failed.json()).toMatchObject({ total: 1, data: [{ last_error: "Rejected" }] });

    const retried = await send(finance, "POST", `${EINV}/documents/${document!.id}/retry`);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ status: "pending", attempts: 0 });
    expect((await send(finance, "POST", `${EINV}/documents/${document!.id}/retry`)).status).toBe(
      409,
    );
  }, 30_000);

  test("another school's e-invoices are its own", async () => {
    const fixture = await createFullTenant(database!.sql);
    const other = await createFullTenant(database!.sql);
    await send(adminOf(other), "PUT", `${EINV}/settings`, { ...JOFOTARA, environment: "dry_run" });
    expect(await (await send(adminOf(fixture), "GET", `${EINV}/settings`)).json()).toMatchObject({
      configured: false,
    });
  }, 30_000);
});
