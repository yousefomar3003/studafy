/**
 * The nightly late-fee run and the e-invoicing submission run (000300, 000301), against a real
 * database and a fake ERPNext that speaks the slice of Frappe's REST API they use.
 *
 * Late fees: a run twice over the same late invoice raises exactly one late-fee invoice in ERPNext
 * and one charge row, under the same idempotency key in both. E-invoicing: an invoice is built,
 * checked and sent to a mocked JoFotara, and the government's UUID and QR are stored against the
 * ERPNext invoice; a rejection waits for the officer, and no answer is retried with backoff.
 *
 * The pure-function tests run anywhere; the rest need TEST_DATABASE_URL (a migrated database).
 */

import { JOFOTARA_SUBMIT_URL } from "@studafy/billing";
import { DEVELOPMENT_RECORD_KEYRING, sealRecordValue } from "@studafy/records";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import { withSystemTenantTx } from "../../../db/tenant-tx";
import { einvoiceRetryDelayMs, runEInvoiceSubmissions } from "../einvoicing";
import { LATE_FEE_CATEGORY, lateFeeIdempotencyKey, runLateFees } from "../late-fees";

import type { Sql } from "postgres";

const IDEMPOTENCY_FIELD = "custom_studafy_idempotency_key";
const databaseUrl = process.env.TEST_DATABASE_URL;
const dbTest = test.skipIf(!databaseUrl);
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe("pure parts", () => {
  test("the late fee key is stable per school, item and period", () => {
    const a = lateFeeIdempotencyKey("s1", "SINV-1", "once");
    expect(lateFeeIdempotencyKey("s1", "SINV-1", "once")).toBe(a);
    expect(lateFeeIdempotencyKey("s1", "SINV-1", "month-1")).not.toBe(a);
    expect(lateFeeIdempotencyKey("s2", "SINV-1", "once")).not.toBe(a);
  });

  test("retries back off from 5 minutes, doubling, to at most 6 hours", () => {
    expect(einvoiceRetryDelayMs(1)).toBe(5 * 60_000);
    expect(einvoiceRetryDelayMs(2)).toBe(10 * 60_000);
    expect(einvoiceRetryDelayMs(20)).toBe(6 * 60 * 60_000);
  });
});

/** Sales Invoices, Customers and Fee Categories, kept in memory. */
function fakeErpNext() {
  const invoices = new Map<string, Record<string, unknown>>();
  const customers = new Map<string, Record<string, unknown>>();
  const categories = new Set<string>();
  let sequence = 0;

  function matches(doc: Record<string, unknown>, url: URL): boolean {
    const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as [
      string,
      string,
      string,
    ][];
    return filters.every(([field, op, value]) => op === "=" && doc[field] === value);
  }

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const invoiceBase = "/api/resource/Sales%20Invoice";
      const customerBase = "/api/resource/Customer";
      const categoryBase = "/api/resource/Fee%20Category";
      if (request.method === "GET" && url.pathname.startsWith(`${categoryBase}/`)) {
        const name = decodeURIComponent(url.pathname.slice(categoryBase.length + 1));
        return categories.has(name)
          ? Response.json({ data: { name } })
          : Response.json({ message: "not found" }, { status: 404 });
      }
      if (request.method === "POST" && url.pathname === categoryBase) {
        const body = (await request.json()) as { category_name: string };
        categories.add(body.category_name);
        return Response.json({ data: { name: body.category_name } });
      }
      if (request.method === "GET" && url.pathname === "/api/resource/Customer%20Group") {
        return Response.json({ data: [{ name: "Student" }] });
      }
      if (request.method === "GET" && url.pathname === customerBase) {
        const rows = [...customers.values()].filter((doc) => matches(doc, url));
        return Response.json({
          data: rows.map((doc) => ({ name: doc.name, customer_name: doc.customer_name })),
        });
      }
      if (request.method === "POST" && url.pathname === customerBase) {
        const body = (await request.json()) as Record<string, unknown>;
        const doc = { ...body, name: String(body.customer_name) };
        customers.set(doc.name, doc);
        return Response.json({ data: doc });
      }
      if (request.method === "PUT" && url.pathname.startsWith(`${customerBase}/`)) {
        const doc = customers.get(decodeURIComponent(url.pathname.slice(customerBase.length + 1)));
        if (!doc) return Response.json({ message: "not found" }, { status: 404 });
        Object.assign(doc, (await request.json()) as Record<string, unknown>);
        return Response.json({ data: doc });
      }
      if (request.method === "GET" && url.pathname === invoiceBase) {
        const rows = [...invoices.values()].filter((doc) => matches(doc, url));
        return Response.json({ data: rows.map((doc) => ({ name: doc.name })) });
      }
      if (request.method === "GET" && url.pathname.startsWith(`${invoiceBase}/`)) {
        const doc = invoices.get(decodeURIComponent(url.pathname.slice(invoiceBase.length + 1)));
        return doc
          ? Response.json({ data: doc })
          : Response.json({ message: "not found" }, { status: 404 });
      }
      if (request.method === "POST" && url.pathname === invoiceBase) {
        const body = (await request.json()) as Record<string, unknown>;
        const key = body[IDEMPOTENCY_FIELD];
        if ([...invoices.values()].some((doc) => doc[IDEMPOTENCY_FIELD] === key)) {
          return Response.json({ exc_type: "DuplicateEntryError" }, { status: 409 });
        }
        if (!customers.has(String(body.customer))) {
          return Response.json({ message: "Could not find Customer" }, { status: 417 });
        }
        const items = (body.items as { item_code: string; rate: number; qty: number }[]).map(
          (item, index) => ({
            ...item,
            idx: index + 1,
            item_name: (item as { item_name?: string }).item_name ?? item.item_code,
            amount: item.rate * item.qty,
            net_rate: item.rate,
            net_amount: item.rate * item.qty,
          }),
        );
        const total = items.reduce((sum, item) => sum + item.amount, 0);
        sequence += 1;
        const name = `ACC-SINV-T-${String(sequence).padStart(5, "0")}`;
        const doc = {
          ...body,
          name,
          items,
          customer_name: customers.get(String(body.customer))?.customer_name,
          total,
          net_total: total,
          grand_total: total,
          rounded_total: 0,
          total_taxes_and_charges: 0,
          outstanding_amount: total,
          taxes: [],
          payment_schedule: [{ idx: 1, due_date: body.due_date, payment_amount: total }],
        };
        invoices.set(name, doc);
        return Response.json({ data: doc });
      }
      return Response.json(
        { message: `unexpected ${request.method} ${url.pathname}` },
        { status: 500 },
      );
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    invoices,
    categories,
    stop: () => server.stop(true),
  };
}

const erp = fakeErpNext();
afterAll(() => erp.stop());

let db: Sql | undefined;
let schoolId = "";
let studentId = "";

beforeAll(async () => {
  if (!databaseUrl) return;
  db = postgres(databaseUrl, { max: 4, ssl: false, prepare: false });
  const slug = `ws-e-${crypto.randomUUID().slice(0, 8)}`;
  schoolId = await db.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    const [school] = await tx<{ id: string }[]>`
      INSERT INTO app.schools (slug, name, email, normalized_email, country_id, default_currency_id)
      VALUES (
        ${slug}, ${slug}, ${`${slug}@admin.local`}, ${`${slug}@admin.local`},
        (SELECT id FROM app.countries WHERE alpha2_code = 'JO'),
        (SELECT id FROM app.currencies WHERE code = 'JOD')
      )
      RETURNING id
    `;
    return school!.id;
  });
  studentId = await withSystemTenantTx(db, { schoolId }, async (tx) => {
    await tx`
      INSERT INTO app.erpnext_site_configs (school_id, site_name, company_name, company_abbr, status)
      VALUES (${schoolId}::uuid, ${`${slug}.erpnext.test`}, ${slug}, 'WE', 'completed')
    `;
    const [user] = await tx<{ id: string }[]>`
      INSERT INTO app.users (school_id, email, normalized_email, status)
      VALUES (${schoolId}::uuid, ${`kid@${slug}.local`}, ${`kid@${slug}.local`}, 'active')
      RETURNING id
    `;
    const [student] = await tx<{ id: string }[]>`
      INSERT INTO app.students (school_id, user_id, admission_number, first_name, last_name)
      VALUES (${schoolId}::uuid, ${user!.id}::uuid, 'WSE-1', 'Lina', 'Haddad') RETURNING id
    `;
    // A tuition invoice two months overdue, half paid.
    await tx`
      INSERT INTO app.invoice_cache
        (school_id, student_id, currency_id, erpnext_docname, erpnext_status, total_amount_minor,
         outstanding_amount_minor, issued_date, due_date, last_synced_at)
      VALUES (${schoolId}::uuid, ${student!.id}::uuid, (SELECT id FROM app.currencies WHERE code = 'JOD'),
              'SINV-TUITION-1', 'submitted', 400000, 200000, '2026-01-01', '2026-01-15', now())
    `;
    await tx`
      INSERT INTO app.school_late_fee_settings
        (school_id, is_enabled, method, percentage, currency_id, grace_days, recurrence, updated_by)
      VALUES (${schoolId}::uuid, true, 'percentage', 2.5,
              (SELECT id FROM app.currencies WHERE code = 'JOD'), 5, 'once', ${user!.id}::uuid)
    `;
    return student!.id;
  });
}, 30_000);

afterAll(async () => {
  await db?.end({ timeout: 5 });
});

const env = () => ({ baseUrl: erp.url, apiKey: "k:s" });

describe("late fees", () => {
  dbTest(
    "two runs raise one late-fee invoice in ERPNext, keyed by invoice and period",
    async () => {
      const first = await runLateFees(db!, env(), silent, { schoolIds: [schoolId] });
      expect(first).toMatchObject({ schools: 1, charged: 1, failed: [] });
      const second = await runLateFees(db!, env(), silent, { schoolIds: [schoolId] });
      expect(second).toMatchObject({ schools: 1, charged: 0, failed: [] });

      const key = lateFeeIdempotencyKey(schoolId, "SINV-TUITION-1", "once");
      const raised = [...erp.invoices.values()].filter((doc) => doc[IDEMPOTENCY_FIELD] === key);
      expect(raised).toHaveLength(1);
      expect(erp.categories.has(LATE_FEE_CATEGORY)).toBe(true);
      // 2.5% of the 200.000 JOD still owed.
      expect(raised[0]).toMatchObject({
        customer: "WSE-1",
        currency: "JOD",
        docstatus: 1,
        custom_school_id: schoolId,
        items: [{ item_code: "Late fee", item_name: "Late fee / غرامة تأخير", qty: 1, rate: 5 }],
      });

      const charges = await withSystemTenantTx(
        db!,
        { schoolId },
        (tx) => tx<
          {
            idempotency_key: string;
            amount_minor: string;
            erpnext_invoice: string;
            period: string;
          }[]
        >`
      SELECT idempotency_key::text, amount_minor::text, erpnext_invoice, period
      FROM app.late_fee_charges WHERE school_id = ${schoolId}::uuid
    `,
      );
      expect([...charges]).toEqual([
        {
          idempotency_key: key,
          amount_minor: "5000",
          erpnext_invoice: raised[0]!.name as string,
          period: "once",
        },
      ]);
      // The late fee is an ordinary invoice in the read model, and is never charged a late fee itself.
      const [cached] = await withSystemTenantTx(
        db!,
        { schoolId },
        (tx) => tx<{ total: string }[]>`
      SELECT total_amount_minor::text AS total FROM app.invoice_cache
      WHERE school_id = ${schoolId}::uuid AND erpnext_docname = ${raised[0]!.name as string}
    `,
      );
      expect(cached?.total).toBe("5000");
    },
  );
});

describe("e-invoicing", () => {
  function seal(fieldId: string, value: string) {
    return sealRecordValue(
      DEVELOPMENT_RECORD_KEYRING,
      { schoolId, subjectKind: "school_credential", subjectId: schoolId, fieldId },
      "short_text",
      value,
    );
  }

  dbTest(
    "an invoice is sent to JoFotara once and its QR stored; a rejection waits for the officer",
    async () => {
      const client = seal("einvoicing.client_id", "client-1");
      const secret = seal("einvoicing.secret_key", "secret-1");
      await withSystemTenantTx(db!, { schoolId }, async (tx) => {
        await tx`
        INSERT INTO app.school_einvoicing_settings (
          school_id, is_enabled, environment, taxpayer_tin, income_source_sequence, registration_name,
          client_id_ciphertext, client_id_mask, secret_key_ciphertext, secret_key_mask,
          credentials_key_id, enabled_from, updated_by
        ) VALUES (
          ${schoolId}::uuid, true, 'production', '12345678', '1234567', 'Test School',
          ${client.ciphertext}, ${client.mask}, ${secret.ciphertext}, ${secret.mask}, ${client.keyId},
          '2026-01-01', (SELECT user_id FROM app.students WHERE id = ${studentId}::uuid)
        )
      `;
      });
      const lateFee = [...erp.invoices.values()][0]!;

      const sent: { url: string; headers: Record<string, string>; xml: string }[] = [];
      let answer: () => Response = () =>
        Response.json({
          EINV_STATUS: "SUBMITTED",
          EINV_QR: "QR-PAYLOAD-1",
          EINV_INV_UUID: "gov-uuid-1",
          EINV_NUM: "1",
          EINV_RESULTS: { status: "PASS", ERRORS: [] },
        });
      const submit = {
        fetch: (async (url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body)) as { invoice: string };
          sent.push({
            url,
            headers: init.headers as Record<string, string>,
            xml: Buffer.from(body.invoice, "base64").toString("utf8"),
          });
          return answer();
        }) as unknown as typeof fetch,
      };
      const run = (now = new Date()) =>
        runEInvoiceSubmissions(db!, silent, {
          erpnext: env(),
          keyring: DEVELOPMENT_RECORD_KEYRING,
          submit,
          now,
          schoolIds: [schoolId],
        });

      // The tuition invoice is only in the cache (the fake site does not have it): it cannot be read
      // and is retried; the late-fee invoice is sent and accepted.
      const first = await run();
      expect(first).toMatchObject({ schools: 1, queued: 2, accepted: 1, retrying: 1 });
      expect(sent).toHaveLength(1);
      expect(sent[0]!.url).toBe(JOFOTARA_SUBMIT_URL);
      expect(sent[0]!.headers).toMatchObject({ "Client-Id": "client-1", "Secret-Key": "secret-1" });
      expect(sent[0]!.xml).toContain("<cbc:ProfileID>reporting:1.0</cbc:ProfileID>");
      expect(sent[0]!.xml).toContain('name="021"');

      const documents = () =>
        withSystemTenantTx(
          db!,
          { schoolId },
          (tx) => tx<
            {
              erpnext_docname: string;
              status: string;
              qr_payload: string | null;
              government_uuid: string | null;
              icv: string | null;
              attempts: number;
              last_error: string | null;
              next_attempt_at: Date | null;
            }[]
          >`
        SELECT erpnext_docname, status, qr_payload, government_uuid, icv::text AS icv, attempts,
               last_error, next_attempt_at
        FROM app.einvoice_documents WHERE school_id = ${schoolId}::uuid ORDER BY erpnext_docname
      `,
        );
      const after = await documents();
      expect(after.find((row) => row.erpnext_docname === lateFee.name)).toMatchObject({
        status: "accepted",
        qr_payload: "QR-PAYLOAD-1",
        government_uuid: "gov-uuid-1",
        attempts: 1,
      });
      const tuition = after.find((row) => row.erpnext_docname === "SINV-TUITION-1")!;
      expect(tuition.status).toBe("pending");
      // Each document holds its own invoice counter from its first attempt, resent unchanged.
      expect(after.map((row) => row.icv).sort()).toEqual(["1", "2"]);
      expect(tuition.next_attempt_at!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);

      // Nothing is due again until the backoff has passed; the accepted one is never resent.
      expect(await run()).toMatchObject({ accepted: 0, retrying: 0 });
      expect(sent).toHaveLength(1);

      // A new invoice rejected by the authority is failed with its reason, not retried on its own.
      const rejected = { ...lateFee, name: "ACC-SINV-T-REJ", [IDEMPOTENCY_FIELD]: "rejected" };
      erp.invoices.set("ACC-SINV-T-REJ", rejected);
      await withSystemTenantTx(
        db!,
        { schoolId },
        (tx) => tx`
      INSERT INTO app.invoice_cache
        (school_id, student_id, currency_id, erpnext_docname, erpnext_status, total_amount_minor,
         outstanding_amount_minor, issued_date, due_date, last_synced_at)
      VALUES (${schoolId}::uuid, ${studentId}::uuid, (SELECT id FROM app.currencies WHERE code = 'JOD'),
              'ACC-SINV-T-REJ', 'submitted', 5000, 5000, '2026-12-01', '2026-12-01', now())
    `,
      );
      answer = () =>
        Response.json({
          EINV_STATUS: "NOT_SUBMITTED",
          EINV_RESULTS: {
            status: "ERROR",
            ERRORS: [{ EINV_CODE: "E1", EINV_MESSAGE: "Invalid TIN" }],
          },
        });
      expect(await run()).toMatchObject({ queued: 1, failed: 1 });
      const failed = (await documents()).find((row) => row.erpnext_docname === "ACC-SINV-T-REJ")!;
      expect(failed).toMatchObject({ status: "failed", icv: "3", next_attempt_at: null });
      expect(failed.last_error).toContain("Invalid TIN");
    },
  );
});
