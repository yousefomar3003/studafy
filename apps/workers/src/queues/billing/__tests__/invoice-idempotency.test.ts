/**
 * QA-022: a Sales Invoice is created in ERPNext at most once per idempotency key.
 *
 * ERPNext does not deduplicate POSTs. The worker client used to retry every method on a timeout,
 * a network error or a 5xx, so an invoice that ERPNext created but answered late (or behind a
 * proxy 502) was POSTed again: a second bill to the same parent. A worker killed after the POST but
 * before its transaction committed lost the mapping row, and the BullMQ retry POSTed once more.
 *
 * Now the client never auto-retries a POST, every invoice carries its key in the unique
 * `custom_studafy_idempotency_key` field, and `generateInvoice` looks the key up in ERPNext before
 * it POSTs, adopting an invoice that already exists.
 *
 * The client tests run anywhere; the generateInvoice tests need TEST_DATABASE_URL.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import { withSystemTenantTx } from "../../../db/tenant-tx";
import { ErpNextClient, ErpNextError } from "../erpnext-client";
import { generateInvoice } from "../invoice.service";

import type { Sql } from "postgres";

const IDEMPOTENCY_FIELD = "custom_studafy_idempotency_key";
const databaseUrl = process.env.TEST_DATABASE_URL;
const dbTest = test.skipIf(!databaseUrl);

type PostBehaviour = "ok" | "create-then-502" | "reject-400";

/**
 * A Sales Invoice and Customer store that speaks the slice of Frappe's REST API the worker uses.
 * Customers are named after `customer_name`, like a site under the default "Customer Name" naming.
 */
function fakeErpNext() {
  const invoices = new Map<string, Record<string, unknown>>();
  const customers = new Map<string, Record<string, unknown>>();
  const requests: { method: string; path: string }[] = [];
  let script: PostBehaviour[] = [];
  let getStatus: number | null = null;
  let sequence = 0;

  function matches(doc: Record<string, unknown>, url: URL): boolean {
    const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as [
      string,
      string,
      string,
    ][];
    return filters.every(([field, op, value]) => op === "=" && doc[field] === value);
  }

  /** ERPNext's totals for a document: 1000 per item line unless a rate says otherwise. */
  function withTotals(doc: Record<string, unknown>): Record<string, unknown> {
    const items = (doc.items ?? []) as { rate?: number; qty?: number }[];
    const total = items.reduce((sum, item) => sum + (item.rate ?? 0) * (item.qty ?? 1), 0) || 1000;
    const schedule = (doc.payment_schedule as Record<string, unknown>[] | undefined) ?? [
      { due_date: doc.due_date ?? doc.posting_date, payment_amount: total },
    ];
    return {
      ...doc,
      grand_total: total,
      rounded_total: 0,
      outstanding_amount: total,
      payment_schedule: schedule.map((row, index) => ({ ...row, idx: index + 1 })),
    };
  }

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      requests.push({ method: request.method, path: url.pathname });
      const base = "/api/resource/Sales%20Invoice";
      const customerBase = "/api/resource/Customer";
      if (request.method === "GET" && getStatus !== null) {
        return Response.json({ message: "upstream down" }, { status: getStatus });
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
        const name = String(body.customer_name);
        if (customers.has(name)) {
          return Response.json({ exc_type: "DuplicateEntryError" }, { status: 409 });
        }
        const doc = { ...body, name };
        customers.set(name, doc);
        return Response.json({ data: doc });
      }
      if (request.method === "PUT" && url.pathname.startsWith(`${customerBase}/`)) {
        const name = decodeURIComponent(url.pathname.slice(customerBase.length + 1));
        const doc = customers.get(name);
        if (!doc) return Response.json({ message: "not found" }, { status: 404 });
        Object.assign(doc, (await request.json()) as Record<string, unknown>);
        return Response.json({ data: doc });
      }
      if (request.method === "GET" && url.pathname === base) {
        const rows = [...invoices.values()].filter((doc) => matches(doc, url));
        return Response.json({ data: rows.map((doc) => ({ name: doc.name })) });
      }
      if (request.method === "GET" && url.pathname.startsWith(`${base}/`)) {
        const doc = invoices.get(decodeURIComponent(url.pathname.slice(base.length + 1)));
        return doc
          ? Response.json({ data: doc })
          : Response.json({ message: "not found" }, { status: 404 });
      }
      if (request.method === "POST" && url.pathname === base) {
        const behaviour = script.shift() ?? "ok";
        if (behaviour === "reject-400") {
          return Response.json({ message: "Customer missing" }, { status: 400 });
        }
        const body = (await request.json()) as Record<string, unknown>;
        const key = body[IDEMPOTENCY_FIELD];
        if (
          typeof key === "string" &&
          [...invoices.values()].some((doc) => doc[IDEMPOTENCY_FIELD] === key)
        ) {
          // The field is unique on the site: a duplicate key is refused like Frappe's DuplicateEntryError.
          return Response.json({ exc_type: "DuplicateEntryError" }, { status: 409 });
        }
        if (!customers.has(String(body.customer))) {
          return Response.json({ message: "Could not find Customer" }, { status: 417 });
        }
        sequence += 1;
        const name = `ACC-SINV-2026-${String(sequence).padStart(5, "0")}`;
        const doc = withTotals({ ...body, name, docstatus: body.docstatus ?? 0 });
        invoices.set(name, doc);
        return behaviour === "create-then-502"
          ? new Response("Bad Gateway", { status: 502 })
          : Response.json({ data: doc });
      }
      if (request.method === "PUT" && url.pathname.startsWith(`${base}/`)) {
        const name = decodeURIComponent(url.pathname.slice(base.length + 1));
        const doc = invoices.get(name);
        if (!doc) return Response.json({ message: "not found" }, { status: 404 });
        if (doc.docstatus !== 0) {
          return Response.json({ message: "Cannot edit a submitted invoice" }, { status: 417 });
        }
        const updated = withTotals({ ...doc, ...((await request.json()) as object) });
        invoices.set(name, updated);
        return Response.json({ data: updated });
      }
      return Response.json({ message: "unexpected" }, { status: 500 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    invoices,
    customers,
    requests,
    posts: () =>
      requests.filter((r) => r.method === "POST" && r.path === "/api/resource/Sales%20Invoice")
        .length,
    script(...behaviours: PostBehaviour[]) {
      script = behaviours;
    },
    failGets(status: number | null) {
      getStatus = status;
    },
    stop: () => server.stop(true),
  };
}

const erp = fakeErpNext();
afterAll(() => erp.stop());

describe("ERPNext worker client retry policy (QA-022)", () => {
  const client = () =>
    new ErpNextClient({ baseUrl: erp.url, apiKey: "k:s", siteHost: "school.erpnext.test" });

  test("a POST answered with a 5xx is sent exactly once", async () => {
    erp.script("create-then-502");
    const before = erp.posts();
    const error = await client()
      .post("/api/resource/Sales%20Invoice", { customer: "C-1" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErpNextError);
    expect(erp.posts() - before).toBe(1);
  });

  test("a GET is still retried on a 5xx", async () => {
    erp.failGets(503);
    const before = erp.requests.length;
    await client()
      .get("/api/resource/Sales%20Invoice")
      .catch(() => undefined);
    erp.failGets(null);
    expect(erp.requests.length - before).toBe(3);
  });
});

let db: Sql | undefined;
let schoolId = "";
let studentId = "";
const FEE_STRUCTURE = "FS-QA022";

beforeAll(async () => {
  if (!databaseUrl) return;
  db = postgres(databaseUrl, { max: 4, ssl: false, prepare: false });
  const slug = `qa022-${crypto.randomUUID().slice(0, 8)}`;
  schoolId = await db.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    const [school] = await tx<{ id: string }[]>`
      INSERT INTO app.schools (slug, name, email, normalized_email, country_id, default_currency_id)
      VALUES (
        ${slug}, ${slug}, ${`${slug}@admin.local`}, ${`${slug}@admin.local`},
        (SELECT id FROM app.countries WHERE alpha2_code = 'US'),
        (SELECT id FROM app.currencies WHERE code = 'USD')
      )
      RETURNING id
    `;
    return school!.id;
  });
  studentId = await withSystemTenantTx(db, { schoolId }, async (tx) => {
    await tx`
      INSERT INTO app.erpnext_site_configs (school_id, site_name, company_name, company_abbr, status)
      VALUES (${schoolId}::uuid, ${`${slug}.erpnext.test`}, ${slug}, 'QA', 'completed')
    `;
    await tx`
      INSERT INTO app.fee_structure_cache (
        school_id, currency_id, erpnext_docname, erpnext_status, title, total_amount_minor,
        erpnext_payload, last_synced_at
      ) VALUES (
        ${schoolId}::uuid, (SELECT id FROM app.currencies WHERE code = 'USD'), ${FEE_STRUCTURE},
        'submitted', 'Tuition', 100000,
        ${tx.json({ components: [{ fee_category: "Tuition", amount: 1000 }] })}::jsonb,
        CURRENT_TIMESTAMP
      )
    `;
    const [user] = await tx<{ id: string }[]>`
      INSERT INTO app.users (school_id, email, normalized_email, status)
      VALUES (${schoolId}::uuid, ${`kid@${slug}.local`}, ${`kid@${slug}.local`}, 'active')
      RETURNING id
    `;
    const [student] = await tx<{ id: string }[]>`
      INSERT INTO app.students (school_id, user_id, admission_number, first_name, last_name)
      VALUES (${schoolId}::uuid, ${user!.id}::uuid, 'QA-022-1', 'A', 'B') RETURNING id
    `;
    return student!.id;
  });
}, 30_000);

afterAll(async () => {
  await db?.end({ timeout: 5 });
});

function job(idempotencyKey: string) {
  return {
    version: 1 as const,
    schoolId,
    studentId,
    feeStructureErpnextName: FEE_STRUCTURE,
    idempotencyKey,
    periodTitle: "Term 1",
  };
}

function generate(idempotencyKey: string) {
  return withSystemTenantTx(db!, { schoolId }, (tx) =>
    generateInvoice(tx, schoolId, job(idempotencyKey), erp.url, "k:s"),
  );
}

function invoicesFor(key: string) {
  return [...erp.invoices.values()].filter((doc) => doc[IDEMPOTENCY_FIELD] === key);
}

async function mappedDocname(key: string): Promise<string | null> {
  const [row] = await withSystemTenantTx(
    db!,
    { schoolId },
    (tx) => tx<{ erpnext_docname: string | null }[]>`
      SELECT erpnext_docname FROM app.erpnext_id_mappings
      WHERE school_id = ${schoolId}::uuid AND entity = 'invoice' AND studafy_id = ${key}::uuid
    `,
  );
  return row?.erpnext_docname ?? null;
}

describe("generateInvoice creates each invoice once (QA-022)", () => {
  dbTest("an invoice created behind a 502 is adopted by the retry, not billed twice", async () => {
    const key = crypto.randomUUID();
    erp.script("create-then-502", "ok", "ok");

    await expect(generate(key)).rejects.toThrow();
    expect(invoicesFor(key)).toHaveLength(1);

    const retried = await generate(key);
    expect(invoicesFor(key)).toHaveLength(1);
    expect(retried.erpnextDocname).toBe(invoicesFor(key)[0]!.name as string);
    expect(await mappedDocname(key)).toBe(retried.erpnextDocname);
  });

  dbTest("a crash after the POST but before COMMIT does not create a second invoice", async () => {
    const key = crypto.randomUUID();
    erp.script("ok", "ok");

    await expect(
      withSystemTenantTx(db!, { schoolId }, async (tx) => {
        await generateInvoice(tx, schoolId, job(key), erp.url, "k:s");
        throw new Error("SIGKILL before COMMIT");
      }),
    ).rejects.toThrow("SIGKILL");
    expect(await mappedDocname(key)).toBeNull();

    const retried = await generate(key);
    expect(invoicesFor(key)).toHaveLength(1);
    expect(await mappedDocname(key)).toBe(retried.erpnextDocname);
  });

  dbTest("when ERPNext cannot be asked whether the invoice exists, nothing is POSTed", async () => {
    const key = crypto.randomUUID();
    const before = erp.posts();
    erp.failGets(503);
    await expect(generate(key)).rejects.toThrow();
    erp.failGets(null);
    expect(erp.posts()).toBe(before);
  });

  dbTest("a clean first run still creates exactly one invoice stamped with its key", async () => {
    const key = crypto.randomUUID();
    erp.script("ok");
    const result = await generate(key);
    expect(result.status).toBe("created");
    expect(invoicesFor(key)).toHaveLength(1);
    expect((await generate(key)).status).toBe("already_exists");
    expect(invoicesFor(key)).toHaveLength(1);
  });
});

describe("generateInvoice bills a real school's student (billing core)", () => {
  dbTest("the student's Customer is created once, named after the admission number", async () => {
    erp.script("ok", "ok");
    await generate(crypto.randomUUID());
    await generate(crypto.randomUUID());
    const customer = erp.customers.get("QA-022-1");
    expect(customer?.customer_name).toBe("A B");
    expect(customer?.customer_group).toBe("Student");
    expect(customer?.customer_details).toBe(`studafy-student:${studentId}`);
    expect([...erp.customers.keys()].filter((name) => name === "QA-022-1")).toHaveLength(1);
  });

  dbTest("an invoice without a plan is inserted submitted", async () => {
    const key = crypto.randomUUID();
    erp.script("ok");
    await generate(key);
    const [invoice] = invoicesFor(key);
    expect(invoice?.docstatus).toBe(1);
    expect(invoice?.customer).toBe("QA-022-1");
    expect(invoice?.disable_rounded_total).toBe(1);
  });

  dbTest(
    "a three-date plan submits the invoice with three schedule rows and instalments",
    async () => {
      const key = crypto.randomUUID();
      erp.script("ok");
      const dates = ["2099-03-01", "2099-01-01", "2099-02-01"];
      const result = await withSystemTenantTx(db!, { schoolId }, (tx) =>
        generateInvoice(tx, schoolId, { ...job(key), dueDates: dates }, erp.url, "k:s"),
      );
      const [invoice] = invoicesFor(key);
      expect(invoice?.docstatus).toBe(1);
      const schedule = invoice?.payment_schedule as { due_date: string; payment_amount: number }[];
      expect(schedule.map((row) => row.due_date)).toEqual([
        "2099-01-01",
        "2099-02-01",
        "2099-03-01",
      ]);
      expect(schedule.reduce((sum, row) => sum + row.payment_amount, 0)).toBeCloseTo(1000, 6);
      expect(invoice?.due_date).toBe("2099-03-01");

      const instalments = await withSystemTenantTx(
        db!,
        { schoolId },
        (tx) => tx<
          {
            erpnext_fee_schedule_id: string;
            due_date: string;
            total_amount_minor: string;
            status: string;
          }[]
        >`
        SELECT erpnext_fee_schedule_id, due_date::text AS due_date, total_amount_minor::text, status
        FROM app.installment_cache
        WHERE school_id = ${schoolId}::uuid AND student_id = ${studentId}::uuid
          AND left(erpnext_fee_schedule_id, ${result.erpnextDocname!.length + 1}) = ${`${result.erpnextDocname}#`}
        ORDER BY due_date
      `,
      );
      expect(instalments.map((row) => row.due_date)).toEqual([
        "2099-01-01",
        "2099-02-01",
        "2099-03-01",
      ]);
      expect(instalments.map((row) => row.status)).toEqual(["pending", "pending", "pending"]);
      expect(instalments.reduce((sum, row) => sum + Number(row.total_amount_minor), 0)).toBe(
        100000,
      );
    },
  );

  dbTest("a draft left by an earlier attempt is submitted when adopted", async () => {
    const key = crypto.randomUUID();
    erp.script("create-then-502");
    const dates = ["2099-05-01", "2099-06-01"];
    await expect(
      withSystemTenantTx(db!, { schoolId }, (tx) =>
        generateInvoice(tx, schoolId, { ...job(key), dueDates: dates }, erp.url, "k:s"),
      ),
    ).rejects.toThrow();
    expect(invoicesFor(key)[0]?.docstatus).toBe(0);

    const retried = await withSystemTenantTx(db!, { schoolId }, (tx) =>
      generateInvoice(tx, schoolId, { ...job(key), dueDates: dates }, erp.url, "k:s"),
    );
    expect(retried.status).toBe("already_exists");
    expect(invoicesFor(key)).toHaveLength(1);
    expect(invoicesFor(key)[0]?.docstatus).toBe(1);
    expect((invoicesFor(key)[0]?.payment_schedule as unknown[]).length).toBe(2);
  });
});
