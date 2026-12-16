/**
 * A fee structure written to a real school's ERPNext site, where nothing it depends on exists yet:
 * the gateway creates the academic year, the grade's program and new fee categories (booked to the
 * company's income account) first, puts the company's accounts on the structure, and publishing
 * submits it. ERPNext is an in-memory double that speaks the slice of Frappe's REST API used.
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/fee-structure-erpnext.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CodedHttpException } from "../../src/coded-http-exception";
import { ErpNextError } from "../../src/erpnext/client";
import {
  cancelFeeStructure,
  createFeeStructure,
  deleteFeeStructure,
  listFeeStructures,
  publishFeeStructure,
  updateFeeStructure,
} from "../../src/modules/finance/fee-structures/service";
import {
  createFullTenant,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TenantErpNext } from "../../src/modules/finance/client/tenant-client";
import type { TenantFixture, TestDatabase } from "../harness";
import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
}, 60_000);

afterAll(async () => {
  await database?.cleanup();
});

type Doc = Record<string, unknown> & { name: string };

/** A bare school site: the company and its accounts, and one category made without defaults. */
function bareSite() {
  const docs = new Map<string, Map<string, Doc>>();
  const writes: { method: string; doctype: string; body: Record<string, unknown> }[] = [];
  const table = (doctype: string) => {
    if (!docs.has(doctype)) docs.set(doctype, new Map());
    return docs.get(doctype)!;
  };
  table("Company").set("Studafy", {
    name: "Studafy",
    default_receivable_account: "Debtors - STUD",
    default_income_account: "Sales - STUD",
    cost_center: "Main - STUD",
  });
  table("Fee Category").set("Tuition", { name: "Tuition", item_defaults: [] });
  let sequence = 0;

  const ok = <T>(data: unknown) =>
    Promise.resolve({ data: { data: data as T }, status: 200, headers: new Headers() });
  const parse = (path: string) => {
    const url = new URL(`http://erp${path}`);
    const [, , , doctype, name] = url.pathname.split("/").map(decodeURIComponent);
    return { url, doctype: doctype!, name };
  };
  const nameFor = (doctype: string, body: Record<string, unknown>) => {
    const field = {
      "Academic Year": "academic_year_name",
      Program: "program_name",
      "Fee Category": "category_name",
    }[doctype];
    if (field) return String(body[field]);
    sequence += 1;
    return `EDU-FST-2026-${String(sequence).padStart(5, "0")}`;
  };

  const client = {
    get<T>(path: string) {
      const { url, doctype, name } = parse(path);
      if (doctype === "Global Defaults") return ok<T>({ default_company: "Studafy" });
      if (name) {
        const doc = table(doctype).get(name);
        if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
        return ok<T>(doc);
      }
      const filters = JSON.parse(url.searchParams.get("filters") ?? "[]") as [
        string,
        string,
        string,
      ][];
      const rows = [...table(doctype).values()].filter((doc) =>
        filters.every(([field, , value]) => doc[field] === value),
      );
      return ok<T>(rows);
    },
    post<T>(path: string, body: Record<string, unknown>) {
      const { doctype } = parse(path);
      writes.push({ method: "POST", doctype, body });
      const name = nameFor(doctype, body);
      if (table(doctype).has(name)) {
        return Promise.reject(new ErpNextError("Duplicate", 409, null));
      }
      const components = (body.components as { amount: number }[] | undefined) ?? [];
      const doc: Doc = {
        ...body,
        name,
        docstatus: 0,
        total_amount: components.reduce((sum, c) => sum + c.amount, 0),
      };
      table(doctype).set(name, doc);
      return ok<T>(doc);
    },
    put<T>(path: string, body: Record<string, unknown>) {
      const { doctype, name } = parse(path);
      writes.push({ method: "PUT", doctype, body });
      const doc = table(doctype).get(name!);
      if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
      // Frappe lets a PUT move a submitted document only to cancelled (docstatus 2).
      if (doc.docstatus === 1 && body.docstatus !== 2) {
        return Promise.reject(new ErpNextError("Cannot edit a submitted document", 417, null));
      }
      Object.assign(doc, body);
      if (Array.isArray(body.components)) {
        doc.total_amount = (body.components as { amount: number }[]).reduce(
          (s, c) => s + c.amount,
          0,
        );
      }
      return ok<T>(doc);
    },
    delete<T>(path: string) {
      const { doctype, name } = parse(path);
      writes.push({ method: "DELETE", doctype, body: {} });
      const doc = table(doctype).get(name!);
      if (!doc) return Promise.reject(new ErpNextError("Not found", 404, null));
      // Frappe deletes only a draft or a cancelled document.
      if (doc.docstatus === 1) {
        return Promise.reject(new ErpNextError("Cannot delete a submitted document", 417, null));
      }
      table(doctype).delete(name!);
      return ok<T>("ok");
    },
  } as unknown as TenantErpNext;

  return { client, docs: table, writes };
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

async function createGrade(schoolId: string, name: string): Promise<string> {
  return database!.sql.begin(async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, sort_order)
      VALUES (${schoolId}::uuid, ${name}, 5) RETURNING id
    `;
    return grade!.id;
  });
}

describeDb("fee structures on a bare ERPNext site", () => {
  test("creating one creates the year, the grade's program and new categories first", async () => {
    const fixture = await createFullTenant(database!.sql);
    const gradeId = await createGrade(fixture.schoolId, "Grade 5");
    const site = bareSite();

    const row = await asFinance(fixture, (tx) =>
      createFeeStructure(tx, site.client, fixture.schoolId, {
        title: "Grade 5 — 2026/2027",
        grade_level_id: gradeId,
        currency: "JOD",
        components: [
          { fee_category: "Tuition", amount: 1000 },
          { fee_category: "Bus", amount: 200.5 },
        ],
      }),
    );

    const [year] = [...site.docs("Academic Year").values()];
    expect(year?.name).toBe(`Academic Year ${fixture.academicYear.code}`);
    expect(year?.year_start_date).toBeDefined();
    expect(site.docs("Program").has("Grade 5")).toBe(true);

    const companyDefault = {
      company: "Studafy",
      income_account: "Sales - STUD",
      selling_cost_center: "Main - STUD",
    };
    expect(site.docs("Fee Category").get("Bus")?.item_defaults).toEqual([companyDefault]);
    expect(site.docs("Fee Category").get("Tuition")?.item_defaults).toEqual([
      { ...companyDefault, name: undefined },
    ]);

    const structure = site.writes.find((w) => w.doctype === "Fee Structure")!.body;
    expect(structure).toMatchObject({
      program: "Grade 5",
      academic_year: year?.name,
      company: "Studafy",
      receivable_account: "Debtors - STUD",
      cost_center: "Main - STUD",
      components: [
        { fees_category: "Tuition", amount: 1000 },
        { fees_category: "Bus", amount: 200.5 },
      ],
    });

    expect(row.erpnext_status).toBe("draft");
    expect(row.program).toBe("Grade 5");
    expect(row.academic_year_id).toBe(fixture.academicYear.id);
    expect(row.total_amount).toBe("1200.500");
  });

  test("a second structure reuses what the first created", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const create = () =>
      asFinance(fixture, (tx) =>
        createFeeStructure(tx, site.client, fixture.schoolId, {
          title: "Registration",
          components: [{ fee_category: "Registration", amount: 50 }],
        }),
      );
    await create();
    await create();
    const posts = site.writes.filter((w) => w.method === "POST").map((w) => w.doctype);
    expect(posts).toEqual([
      "Academic Year",
      "Program",
      "Fee Category",
      "Fee Structure",
      "Fee Structure",
    ]);
    // Not for one grade: ERPNext still needs a program.
    expect(site.docs("Program").has("All Grades")).toBe(true);
  });

  test("a draft stays editable and publishing submits it once", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const created = await asFinance(fixture, (tx) =>
      createFeeStructure(tx, site.client, fixture.schoolId, {
        title: "Tuition",
        components: [{ fee_category: "Tuition", amount: 900 }],
      }),
    );

    const edited = await asFinance(fixture, (tx) =>
      updateFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name, {
        components: [{ fee_category: "Tuition", amount: 950 }],
      }),
    );
    expect(edited.total_amount).toBe("950.000");

    const published = await asFinance(fixture, (tx) =>
      publishFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    );
    expect(published.erpnext_status).toBe("submitted");
    expect(site.docs("Fee Structure").get(created.erpnext_name)?.docstatus).toBe(1);

    const writesBefore = site.writes.length;
    const again = await asFinance(fixture, (tx) =>
      publishFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    );
    expect(again.erpnext_status).toBe("submitted");
    expect(site.writes.length).toBe(writesBefore);

    await expect(
      asFinance(fixture, (tx) =>
        updateFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name, {
          title: "Changed",
        }),
      ),
    ).rejects.toBeInstanceOf(CodedHttpException);
  });

  test("publishing an unknown structure is a 404", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const error = await asFinance(fixture, (tx) =>
      publishFeeStructure(tx, site.client, fixture.schoolId, "EDU-FST-NOPE"),
    ).catch((e: unknown) => e);
    expect((error as CodedHttpException).status).toBe(404);
  });

  test("deleting a draft removes it from ERPNext and from the list; a published one is refused", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const create = (title: string) =>
      asFinance(fixture, (tx) =>
        createFeeStructure(tx, site.client, fixture.schoolId, {
          title,
          components: [{ fee_category: "Tuition", amount: 900 }],
        }),
      );
    const draft = await create("Draft");
    const published = await create("Published");
    await asFinance(fixture, (tx) =>
      publishFeeStructure(tx, site.client, fixture.schoolId, published.erpnext_name),
    );

    await asFinance(fixture, (tx) =>
      deleteFeeStructure(tx, site.client, fixture.schoolId, draft.erpnext_name),
    );
    expect(site.docs("Fee Structure").has(draft.erpnext_name)).toBe(false);
    const listed = await asFinance(fixture, (tx) =>
      listFeeStructures(tx, fixture.schoolId, { limit: 50, offset: 0 }),
    );
    expect(listed.rows.map((row) => row.title)).toEqual(["Published"]);
    expect(listed.total).toBe(1);

    // Gone: deleting or publishing it again is a 404.
    const gone = (action: Promise<unknown>) =>
      action.then(
        () => null,
        (e: unknown) => (e as CodedHttpException).status,
      );
    expect(
      await gone(
        asFinance(fixture, (tx) =>
          deleteFeeStructure(tx, site.client, fixture.schoolId, draft.erpnext_name),
        ),
      ),
    ).toBe(404);
    expect(
      await gone(
        asFinance(fixture, (tx) =>
          publishFeeStructure(tx, site.client, fixture.schoolId, draft.erpnext_name),
        ),
      ),
    ).toBe(404);

    const refused = await asFinance(fixture, (tx) =>
      deleteFeeStructure(tx, site.client, fixture.schoolId, published.erpnext_name),
    ).catch((e: unknown) => e);
    expect((refused as CodedHttpException).status).toBe(409);
    expect(site.docs("Fee Structure").has(published.erpnext_name)).toBe(true);
  });

  test("a draft ERPNext no longer has is still deleted locally", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const draft = await asFinance(fixture, (tx) =>
      createFeeStructure(tx, site.client, fixture.schoolId, {
        title: "Removed in ERPNext",
        components: [{ fee_category: "Tuition", amount: 100 }],
      }),
    );
    site.docs("Fee Structure").delete(draft.erpnext_name);

    await asFinance(fixture, (tx) =>
      deleteFeeStructure(tx, site.client, fixture.schoolId, draft.erpnext_name),
    );
    const listed = await asFinance(fixture, (tx) =>
      listFeeStructures(tx, fixture.schoolId, { limit: 50, offset: 0 }),
    );
    expect(listed.total).toBe(0);
  });

  test("cancelling a published structure cancels it once; a draft is refused", async () => {
    const fixture = await createFullTenant(database!.sql);
    const site = bareSite();
    const created = await asFinance(fixture, (tx) =>
      createFeeStructure(tx, site.client, fixture.schoolId, {
        title: "Tuition",
        components: [{ fee_category: "Tuition", amount: 900 }],
      }),
    );

    const refused = await asFinance(fixture, (tx) =>
      cancelFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    ).catch((e: unknown) => e);
    expect((refused as CodedHttpException).status).toBe(409);

    await asFinance(fixture, (tx) =>
      publishFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    );
    const cancelled = await asFinance(fixture, (tx) =>
      cancelFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    );
    expect(cancelled.erpnext_status).toBe("cancelled");
    expect(site.docs("Fee Structure").get(created.erpnext_name)?.docstatus).toBe(2);

    const writesBefore = site.writes.length;
    const again = await asFinance(fixture, (tx) =>
      cancelFeeStructure(tx, site.client, fixture.schoolId, created.erpnext_name),
    );
    expect(again.erpnext_status).toBe("cancelled");
    expect(site.writes.length).toBe(writesBefore);
  });
});
