/**
 * The finance officer's daily lists: invoices by payment state, grade and section, and found by
 * family name or a guardian's phone; the grades and sections those filters take; what is owed per
 * class; the refunds queue with names and search; and batch runs named by their fee structure.
 * FINANCE holds billing:read but not student:read, so every one must still name students for a
 * finance caller. Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/finance-daily-work-http.test.ts
 */

import { ROLES } from "@studafy/constants";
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
} from "../harness";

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

async function financeOf(fixture: TenantFixture, displayName = "Finance Officer"): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `finance-${crypto.randomUUID().slice(0, 8)}@test.local`,
    displayName,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, ROLES.FINANCE);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [ROLES.FINANCE] };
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
  money: { total: number; outstanding: number; due: string; status?: string },
): Promise<string> {
  return asAdmin(schoolId, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.invoice_cache
        (school_id, student_id, currency_id, erpnext_docname, erpnext_status,
         total_amount_minor, outstanding_amount_minor, issued_date, due_date, last_synced_at)
      VALUES (${schoolId}::uuid, ${studentId}::uuid,
              (SELECT id FROM app.currencies WHERE code = 'JOD'), ${docname},
              ${money.status ?? "submitted"}, ${money.total}, ${money.outstanding}, '2026-01-01',
              ${money.due}::date, now())
      RETURNING id
    `;
    return row!.id;
  });
}

/** A family of `studentIds` with one guardian on `phone`. */
async function family(
  fixture: TenantFixture,
  name: string,
  phone: string,
  studentIds: string[],
): Promise<string> {
  const guardian = await createUser(database!.sql, fixture.schoolId, { displayName: `${name} P` });
  return asAdmin(fixture.schoolId, async (tx) => {
    await tx`UPDATE app.users SET phone = ${phone} WHERE id = ${guardian.id}::uuid`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${fixture.schoolId}::uuid, ${name}, ${guardian.id}::uuid)
      RETURNING id
    `;
    for (const studentId of studentIds) {
      await tx`
        INSERT INTO app.parent_child_links
          (school_id, family_id, parent_user_id, student_id, relationship)
        VALUES (${fixture.schoolId}::uuid, ${row!.id}::uuid, ${guardian.id}::uuid,
                ${studentId}::uuid, 'father')
      `;
    }
    return row!.id;
  });
}

/** Grade 5 with sections A and B this year; `placements` puts students in them. */
async function classes(
  fixture: TenantFixture,
  placements: { a: string[]; b: string[] },
): Promise<{ gradeId: string; sectionA: string; sectionB: string }> {
  return asAdmin(fixture.schoolId, async (tx) => {
    const [grade] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_levels (school_id, name, name_ar, sort_order)
      VALUES (${fixture.schoolId}::uuid, 'Grade 5', 'الصف الخامس', 5)
      RETURNING id
    `;
    const section = async (name: string) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${fixture.schoolId}::uuid, ${fixture.academicYear.id}::uuid, ${grade!.id}::uuid,
                ${name})
        RETURNING id
      `;
      return row!.id;
    };
    const sectionA = await section("A");
    const sectionB = await section("B");
    for (const [sectionId, students] of [
      [sectionA, placements.a],
      [sectionB, placements.b],
    ] as const) {
      for (const studentId of students) {
        await tx`
          INSERT INTO app.student_sections (school_id, student_id, academic_year_id, section_id)
          VALUES (${fixture.schoolId}::uuid, ${studentId}::uuid, ${fixture.academicYear.id}::uuid,
                  ${sectionId}::uuid)
        `;
      }
    }
    return { gradeId: grade!.id, sectionA, sectionB };
  });
}

async function getJson<T>(actor: Actor, path: string): Promise<T> {
  const response = await authenticatedRequest(harness!, "GET", path, actor);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

interface InvoiceList {
  invoices: { erpnext_docname: string }[];
}

const docnames = (list: InvoiceList) => list.invoices.map((i) => i.erpnext_docname).sort();

describeDb("invoice list: payment state, class and wider search", () => {
  test("filters by payment state, grade and section, and finds by family or phone", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const huda = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Huda",
      lastName: "Nasser",
    });
    const sami = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Sami",
      lastName: "Khalil",
    });
    // Unpaid and past due; partly paid, not yet due; paid; a draft (in no payment state).
    await invoice(fixture.schoolId, huda.id, "INV-UNPAID", {
      total: 100_000,
      outstanding: 100_000,
      due: "2026-01-31",
    });
    await invoice(fixture.schoolId, huda.id, "INV-PARTLY", {
      total: 100_000,
      outstanding: 40_000,
      due: "2099-01-31",
    });
    await invoice(fixture.schoolId, sami.id, "INV-PAID", {
      total: 100_000,
      outstanding: 0,
      due: "2026-01-31",
    });
    await invoice(fixture.schoolId, sami.id, "INV-DRAFT", {
      total: 100_000,
      outstanding: 100_000,
      due: "2026-01-31",
      status: "draft",
    });
    await family(fixture, "Nasser household", "+962 79 123 4567", [huda.id]);
    const { gradeId, sectionA, sectionB } = await classes(fixture, { a: [huda.id], b: [sami.id] });

    const list = (query: string) =>
      getJson<InvoiceList>(finance, `/api/finance/invoices?${query}`).then(docnames);

    expect(await list("payment_state=unpaid")).toEqual(["INV-UNPAID"]);
    expect(await list("payment_state=partly_paid")).toEqual(["INV-PARTLY"]);
    expect(await list("payment_state=paid")).toEqual(["INV-PAID"]);
    expect(await list("payment_state=overdue")).toEqual(["INV-UNPAID"]);

    expect(await list(`section_id=${sectionA}`)).toEqual(["INV-PARTLY", "INV-UNPAID"]);
    expect(await list(`section_id=${sectionB}`)).toEqual(["INV-DRAFT", "INV-PAID"]);
    expect(await list(`grade_level_id=${gradeId}`)).toHaveLength(4);
    expect(await list(`grade_level_id=${gradeId}&payment_state=paid`)).toEqual(["INV-PAID"]);

    expect(await list("search=Nasser%20house")).toEqual(["INV-PARTLY", "INV-UNPAID"]);
    expect(await list("search=0791234567")).toEqual(["INV-PARTLY", "INV-UNPAID"]);
    expect(await list("search=Huda%20Nasser")).toEqual(["INV-PARTLY", "INV-UNPAID"]);
    // The exact invoice number still wins, and the other filters still apply to it.
    expect(await list("search=INV-PAID")).toEqual(["INV-PAID"]);
    expect(await list("search=INV-PAID&payment_state=unpaid")).toEqual([]);

    const options = await getJson<{
      grades: { id: string; name: string; sections: { id: string; name: string }[] }[];
    }>(finance, "/api/finance/class-options");
    expect(options.grades).toEqual([
      expect.objectContaining({
        id: gradeId,
        name: "Grade 5",
        sections: [
          expect.objectContaining({ id: sectionA, name: "A" }),
          expect.objectContaining({ id: sectionB, name: "B" }),
        ],
      }),
    ]);

    const parent = await authenticatedRequest(harness!, "GET", "/api/finance/class-options", {
      schoolId: fixture.schoolId,
      userId: fixture.users.PARENT.id,
      roles: [ROLES.PARENT],
    });
    expect(parent.status).toBe(403);
  });
});

describeDb("outstanding by class report", () => {
  test("sums what issued invoices owe per section, with the overdue part and the unplaced", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    const placed = await createStudent(database!.sql, fixture.schoolId, { firstName: "Placed" });
    const unplaced = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Unplaced",
    });
    await invoice(fixture.schoolId, placed.id, "OC-1", {
      total: 100_000,
      outstanding: 100_000,
      due: "2026-01-31",
    });
    await invoice(fixture.schoolId, placed.id, "OC-2", {
      total: 50_000,
      outstanding: 25_000,
      due: "2099-01-31",
    });
    await invoice(fixture.schoolId, placed.id, "OC-DRAFT", {
      total: 70_000,
      outstanding: 70_000,
      due: "2026-01-31",
      status: "draft",
    });
    await invoice(fixture.schoolId, unplaced.id, "OC-3", {
      total: 10_000,
      outstanding: 10_000,
      due: "2026-01-31",
    });
    const { sectionA } = await classes(fixture, { a: [placed.id], b: [] });

    const report = await getJson<{ rows: Record<string, unknown>[] }>(
      finance,
      "/api/finance/reports/outstanding-by-class",
    );
    expect(report.rows).toEqual([
      expect.objectContaining({
        section_id: sectionA,
        grade_name: "Grade 5",
        grade_name_ar: "الصف الخامس",
        section_name: "A",
        currency: "JOD",
        students: 1,
        invoices: 2,
        outstanding: "125.000",
        overdue: "100.000",
      }),
      expect.objectContaining({
        section_id: null,
        grade_level_id: null,
        students: 1,
        invoices: 1,
        outstanding: "10.000",
        overdue: "10.000",
      }),
    ]);
  });
});

describeDb("refunds list", () => {
  test("names the student, family, requester and approver, and searches by them", async () => {
    const fixture = await createFullTenant(database!.sql);
    const maker = await financeOf(fixture, "Maker Mona");
    const checker = await financeOf(fixture, "Checker Karim");
    const rania = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Rania",
      lastName: "Odeh",
    });
    const other = await createStudent(database!.sql, fixture.schoolId, {
      firstName: "Other",
      lastName: "Child",
    });
    const invoiceId = await invoice(fixture.schoolId, rania.id, "SINV-RANIA", {
      total: 100_000,
      outstanding: 0,
      due: "2026-01-31",
    });
    const familyId = await family(fixture, "Odeh family", "0777 000 111", [rania.id]);
    await asAdmin(fixture.schoolId, async (tx) => {
      await tx`
        INSERT INTO app.refund_requests
          (school_id, erpnext_invoice_id, student_id, amount_minor, currency_id, reason_code,
           status, maker_id, checker_id, idempotency_key)
        VALUES
          (${fixture.schoolId}::uuid, 'SINV-RANIA', ${rania.id}::uuid, 5000,
           (SELECT id FROM app.currencies WHERE code = 'JOD'), 'overpayment', 'rejected',
           ${maker.userId}::uuid, ${checker.userId}::uuid, 'key-rania'),
          (${fixture.schoolId}::uuid, 'SINV-OTHER', ${other.id}::uuid, 7000,
           (SELECT id FROM app.currencies WHERE code = 'JOD'), 'overpayment', 'pending_approval',
           ${maker.userId}::uuid, NULL, 'key-other')
      `;
    });

    interface RefundList {
      total: number;
      refunds: {
        erpnext_invoice_id: string;
        student_name: string | null;
        admission_number: string | null;
        family_id: string | null;
        family_name: string | null;
        invoice_id: string | null;
        maker_name: string | null;
        checker_name: string | null;
      }[];
    }
    const all = await getJson<RefundList>(maker, "/api/finance/refunds");
    expect(all.total).toBe(2);
    const raniaRefund = all.refunds.find((r) => r.erpnext_invoice_id === "SINV-RANIA");
    expect(raniaRefund).toEqual(
      expect.objectContaining({
        student_name: "Rania Odeh",
        family_id: familyId,
        family_name: "Odeh family",
        invoice_id: invoiceId,
        maker_name: "Maker Mona",
        checker_name: "Checker Karim",
      }),
    );
    expect(raniaRefund?.admission_number).toBeTruthy();
    const pending = all.refunds.find((r) => r.erpnext_invoice_id === "SINV-OTHER");
    expect(pending).toEqual(
      expect.objectContaining({ invoice_id: null, family_id: null, checker_name: null }),
    );

    const search = async (term: string) =>
      (
        await getJson<RefundList>(maker, `/api/finance/refunds?search=${encodeURIComponent(term)}`)
      ).refunds.map((r) => r.erpnext_invoice_id);
    expect(await search("Rania")).toEqual(["SINV-RANIA"]);
    expect(await search("Odeh fam")).toEqual(["SINV-RANIA"]);
    expect(await search("777000111")).toEqual(["SINV-RANIA"]);
    expect(await search("SINV-OTH")).toEqual(["SINV-OTHER"]);
    expect(await search("nobody")).toEqual([]);
  });
});

describeDb("invoice batch history", () => {
  test("names each run's fee structure", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await financeOf(fixture);
    await asAdmin(fixture.schoolId, async (tx) => {
      await tx`
        INSERT INTO app.fee_structure_cache
          (school_id, currency_id, erpnext_docname, erpnext_status, title, total_amount_minor,
           last_synced_at)
        VALUES (${fixture.schoolId}::uuid, (SELECT id FROM app.currencies WHERE code = 'JOD'),
                'FS-2026-00001', 'submitted', 'Grade 5 tuition 2026', 1000000, now())
      `;
      await tx`
        INSERT INTO app.invoice_batches
          (school_id, created_by, status, fee_structure_erpnext_name, period_title)
        VALUES
          (${fixture.schoolId}::uuid, ${finance.userId}::uuid, 'completed', 'FS-2026-00001',
           'Term 1'),
          (${fixture.schoolId}::uuid, ${finance.userId}::uuid, 'completed', 'FS-GONE', 'Term 2')
      `;
    });

    const list = await getJson<{
      invoice_batches: { fee_structure_erpnext_name: string; fee_structure_title: string | null }[];
    }>(finance, "/api/finance/invoices/batches");
    const titles = Object.fromEntries(
      list.invoice_batches.map((b) => [b.fee_structure_erpnext_name, b.fee_structure_title]),
    );
    expect(titles).toEqual({ "FS-2026-00001": "Grade 5 tuition 2026", "FS-GONE": null });
  });
});
