/**
 * Opening balances (000288) and the year-end carry-over (000290) over HTTP, ERPNext unconfigured:
 * an upload is previewed row by row and confirmed once, a re-upload of the same sheet finds every
 * balance already there, and an opening invoice or an earlier year's invoice shows as the family's
 * previous years' balance, apart from this year's charges.
 *
 * Posting to ERPNext is the billing worker's job (opening-balance.ts); here confirming only queues.
 *
 * Skipped unless TEST_DATABASE_URL is set.
 */

import { ERROR_CODES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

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
  financeId: string;
  parentId: string;
  familyId: string;
  students: { id: string; admissionNumber: string }[];
  activeYearId: string;
}
let seeded: Seeded | undefined;

const savedErpNextEnv = { url: process.env.ERPNEXT_API_URL, key: process.env.ERPNEXT_API_KEY };

async function seed(): Promise<Seeded> {
  const sql = database!.sql;
  const school = await createSchool(sql);
  const finance = await createUser(sql, school.id);
  await assignRole(sql, school.id, finance.id, "FINANCE");
  const parent = await createUser(sql, school.id);
  await assignRole(sql, school.id, parent.id, "PARENT");
  const students: Seeded["students"] = [];
  for (const [index, name] of ["Sara", "Omar", "Lina"].entries()) {
    const student = await createStudent(sql, school.id, {
      firstName: name,
      lastName: "Haddad",
      admissionNumber: `OB-${index + 1}`,
    });
    students.push({ id: student.id, admissionNumber: student.admissionNumber });
  }

  return sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${school.id}, true)`;
    await tx`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${school.id}::uuid, 'Y0', '2024-2025', CURRENT_DATE - 465, CURRENT_DATE - 101,
              'closed')
    `;
    const [active] = await tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${school.id}::uuid, 'Y1', '2025-2026', CURRENT_DATE - 100, CURRENT_DATE + 200,
              'active')
      RETURNING id
    `;
    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${school.id}::uuid, 'Haddad family', ${parent.id}::uuid)
      RETURNING id
    `;
    for (const student of students.slice(0, 2)) {
      await tx`
        INSERT INTO app.parent_child_links
          (school_id, family_id, parent_user_id, student_id, relationship)
        VALUES (${school.id}::uuid, ${family!.id}::uuid, ${parent.id}::uuid, ${student.id}::uuid,
                'mother')
      `;
    }
    return {
      schoolId: school.id,
      financeId: finance.id,
      parentId: parent.id,
      familyId: family!.id,
      students,
      activeYearId: active!.id,
    };
  });
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  delete process.env.ERPNEXT_API_URL;
  delete process.env.ERPNEXT_API_KEY;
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
  if (savedErpNextEnv.url !== undefined) process.env.ERPNEXT_API_URL = savedErpNextEnv.url;
  if (savedErpNextEnv.key !== undefined) process.env.ERPNEXT_API_KEY = savedErpNextEnv.key;
});

function request(method: "GET" | "POST", path: string, body?: unknown, role: Role = "FINANCE") {
  return authenticatedRequest(
    harness!,
    method,
    path,
    {
      schoolId: seeded!.schoolId,
      userId: role === "PARENT" ? seeded!.parentId : seeded!.financeId,
      roles: [role],
    },
    body === undefined
      ? undefined
      : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
  );
}

interface ImportDetail {
  id: string;
  status: string;
  create_rows: number;
  exists_rows: number;
  error_rows: number;
  pending_count: number;
  total_amount: string;
  rows: { line_number: number; action: string; issue: string | null; outcome: string | null }[];
}

const SHEET = [
  "Admission number,Student name,Amount,Description,Original due date",
  "OB-1,Sara Haddad,250,Term 3 fees,2025-06-30",
  "OB-2,Omar,1200.5,Bus fees,",
  "OB-3,,75,,",
  "OB-9,Nobody,10,,",
  "OB-1,Sara,250,Term 3 fees,30/06/2025",
  "OB-2,Omar,abc,,",
].join("\n");

async function upload(): Promise<ImportDetail> {
  const response = await request("POST", "/api/finance/opening-balances/imports", {
    file_name: "a-test-opening.xlsx",
    csv: SHEET,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as ImportDetail;
}

describeDb("opening balances", () => {
  test("the template lists every student to fill in", async () => {
    const response = await request("GET", "/api/finance/opening-balances/template-students");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { students: { admission_number: string }[] };
    expect(body.students.map((student) => student.admission_number).sort()).toEqual([
      "OB-1",
      "OB-2",
      "OB-3",
    ]);
  });

  test("an upload is previewed with each row's problem, confirmed once, and never twice", async () => {
    const first = await upload();
    expect(first).toMatchObject({
      status: "validated",
      create_rows: 3,
      error_rows: 3,
      total_amount: "1525.50",
    });
    expect(first.rows.map((row) => row.issue)).toEqual([
      null,
      null,
      null,
      "unknown_student",
      "duplicate_row",
      "bad_amount",
    ]);

    const confirmed = await request(
      "POST",
      `/api/finance/opening-balances/imports/${first.id}/confirm`,
    );
    expect(confirmed.status).toBe(202);
    expect(await confirmed.json()).toMatchObject({ status: "queued", pending_count: 3 });
    // Confirming again answers with what it did.
    const again = await request(
      "POST",
      `/api/finance/opening-balances/imports/${first.id}/confirm`,
    );
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ status: "queued", pending_count: 3 });

    // The same sheet again: every balance is already on its way, nothing to create.
    const second = await upload();
    expect(second).toMatchObject({ create_rows: 0, exists_rows: 3, error_rows: 3 });
    const confirmSecond = await request(
      "POST",
      `/api/finance/opening-balances/imports/${second.id}/confirm`,
    );
    expect(confirmSecond.status).toBe(202);
    expect(await confirmSecond.json()).toMatchObject({ status: "completed", pending_count: 0 });

    const list = await request("GET", "/api/finance/opening-balances/imports");
    expect(((await list.json()) as { imports: unknown[] }).imports).toHaveLength(2);
  });

  test("a single balance is added from the student's page; an unknown import is a 404", async () => {
    const manual = await request(
      "POST",
      `/api/finance/opening-balances/students/${seeded!.students[2]!.id}`,
      { amount: 40, description: "a-test library fine" },
    );
    expect(manual.status).toBe(202);
    expect(await manual.json()).toMatchObject({ source: "manual", status: "queued" });

    const missing = await request(
      "GET",
      "/api/finance/opening-balances/imports/00000000-0000-4000-8000-000000000000",
    );
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { code: string }).code).toBe(
      ERROR_CODES.OPENING_BALANCE_IMPORT_NOT_FOUND,
    );
  });

  test("only finance and school admins may import", async () => {
    expect(
      (await request("GET", "/api/finance/opening-balances/imports", undefined, "PARENT")).status,
    ).toBe(403);
    expect(
      (
        await request(
          "POST",
          "/api/finance/opening-balances/imports",
          { file_name: "x.csv", csv: SHEET },
          "INSTRUCTOR",
        )
      ).status,
    ).toBe(403);
  });
});

describeDb("year-end carry-over", () => {
  test("opening and earlier-year invoices are the previous years' balance", async () => {
    const [sara, omar] = seeded!.students;
    await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${seeded!.schoolId}, true)`;
      const [currency] = await tx<{ id: string }[]>`
        SELECT default_currency_id AS id FROM app.schools WHERE id = ${seeded!.schoolId}::uuid
      `;
      const rows: [string, string, number, string, Record<string, unknown>][] = [
        // An opening balance, an invoice from last year, and this year's tuition.
        ["SINV-OPEN", sara!.id, 25_000, "CURRENT_DATE - 5", { is_opening: "Yes" }],
        ["SINV-LAST", omar!.id, 10_000, "CURRENT_DATE - 200", {}],
        ["SINV-THIS", omar!.id, 30_000, "CURRENT_DATE - 10", {}],
      ];
      for (const [docname, studentId, minor, issued, payload] of rows) {
        await tx`
          INSERT INTO app.invoice_cache (
            school_id, student_id, currency_id, erpnext_docname, erpnext_status,
            total_amount_minor, outstanding_amount_minor, issued_date, due_date, erpnext_payload,
            last_synced_at
          ) VALUES (
            ${seeded!.schoolId}::uuid, ${studentId}::uuid, ${currency!.id}::uuid, ${docname},
            'submitted', ${minor}, ${minor}, ${tx.unsafe(issued)}, ${tx.unsafe(issued)} + 20,
            ${tx.json(payload as never)}, CURRENT_TIMESTAMP
          )
        `;
      }
    });

    const view = await request("GET", `/api/finance/families/${seeded!.familyId}`);
    expect(view.status).toBe(200);
    const body = (await view.json()) as {
      household_totals: { outstanding_amount: string; previous_years_outstanding: string }[];
      students: {
        student_id: string;
        invoices: { invoice_id: string; is_opening_balance: boolean; is_previous_year: boolean }[];
      }[];
    };
    expect(body.household_totals[0]).toMatchObject({
      outstanding_amount: "650.00",
      previous_years_outstanding: "350.00",
    });
    const invoices = body.students.flatMap((student) => student.invoices);
    const flags = (opening: boolean, previous: boolean) =>
      invoices.filter(
        (invoice) =>
          invoice.is_opening_balance === opening && invoice.is_previous_year === previous,
      ).length;
    expect(flags(true, true)).toBe(1);
    expect(flags(false, true)).toBe(1);
    expect(flags(false, false)).toBe(1);

    const previousOnly = await request(
      "GET",
      "/api/finance/families?balance=outstanding&year_scope=previous_years",
    );
    expect(previousOnly.status).toBe(200);
    const families = (
      (await previousOnly.json()) as {
        families: { id: string; balances: { previous_years_outstanding: string }[] }[];
      }
    ).families;
    expect(families.map((family) => family.id)).toEqual([seeded!.familyId]);
    expect(families[0]!.balances[0]!.previous_years_outstanding).toBe("350.00");

    const report = await request("GET", "/api/finance/carry-over/summary");
    expect(report.status).toBe(200);
    const summary = (await report.json()) as {
      buckets: { key: string; kind: string }[];
      rows: { family_id: string | null; total: string }[];
      totals: { total: string }[];
    };
    expect(summary.buckets.map((bucket) => bucket.kind).sort()).toEqual(["opening", "year"]);
    expect(summary.rows).toEqual([
      expect.objectContaining({ family_id: seeded!.familyId, total: "350.00" }),
    ]);
    expect(summary.totals[0]!.total).toBe("350.00");
  });
});
