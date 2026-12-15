// Family financial view aggregation (ST-127).
//
// Split in two on purpose:
//
//   * The unit suite needs no database and always runs. It covers pay-online URL composition.
//   * The integration suite covers the aggregation itself — household totals, per-student
//     sections, currency grouping, freshness, and the pay_online_url gate — and needs a real
//     PostgreSQL with migrations applied. Gated on TEST_DATABASE_URL.
//
// The integration suite runs the aggregation as the *parent* user (app.user_id set), which is
// the real production shape: withTenantTx configures the authenticated user, and app.students is
// role-scope-gated (migration 000037), so the admission-number lookup only succeeds for children
// the caller is actually related to.

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test, beforeAll, afterAll } from "bun:test";

import {
  createSchool,
  createStudent,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
  type TestDatabase,
} from "../../../../tests/harness";

import { aggregateFamilyFinancialView, buildPayOnlineUrl } from "./service";

import type { Sql, TransactionSql } from "postgres";

const PAY_BASE = "https://pay.studafy.example/checkout";

const describeDb = integrationEnabled ? describe : describe.skip;

let db: TestDatabase;

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
});

afterAll(async () => {
  if (db?.cleanup) await db.cleanup();
});

/** Runs as studafy_app with tenant + authenticated-user GUCs set — the context withTenantTx establishes. */
async function withTx<T>(
  schoolId: string,
  userId: string,
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  let result: T | undefined;
  await db.sql.begin(async (tx) => {
    await tx`
      SELECT set_config('role', 'studafy_app', true),
             set_config('app.school_id', ${schoolId}, true),
             set_config('app.user_id', ${userId}, true)
    `;
    result = await fn(tx);
  });
  return result as T;
}

async function getCurrencyId(sql: Sql | TransactionSql, code: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    SELECT id FROM app.currencies WHERE code = ${code}
  `;
  return row!.id;
}

// ---------------------------------------------------------------------------
// Unit: pay-online URL composition
// ---------------------------------------------------------------------------

describe("buildPayOnlineUrl", () => {
  test("returns null when no redirect base is configured", () => {
    expect(buildPayOnlineUrl(undefined, "INV-1", "student-1")).toBeNull();
  });

  test("composes the invoice and student identity onto the base URL", () => {
    const url = buildPayOnlineUrl(PAY_BASE, "INV-1", "student-1");
    expect(url).toBe("https://pay.studafy.example/checkout?invoice=INV-1&student=student-1");
  });

  test("preserves query parameters already present on the base URL", () => {
    const url = buildPayOnlineUrl("https://pay.studafy.example/checkout?lang=ar", "INV-1", "s1");
    expect(url).toBe("https://pay.studafy.example/checkout?lang=ar&invoice=INV-1&student=s1");
  });
});

// ---------------------------------------------------------------------------
// Integration: database-backed aggregation
// ---------------------------------------------------------------------------

describeDb("family financial view aggregation", () => {
  test("aggregates a household's finance records into the view", async () => {
    const school = await createSchool(db.sql);
    const parent = await createUser(db.sql, school.id, { displayName: "Household Parent" });
    const studentA = await createStudent(db.sql, school.id, {
      admissionNumber: "ADM-1001",
      firstName: "Ali",
      lastName: "A",
    });
    const studentB = await createStudent(db.sql, school.id, {
      admissionNumber: "ADM-1002",
      firstName: "Noor",
      lastName: "B",
    });

    const { familyId } = await seedFinanceFixture(
      db,
      school.id,
      parent.id,
      studentA.id,
      studentB.id,
    );

    const view = await withTx(school.id, parent.id, (tx) =>
      aggregateFamilyFinancialView(
        tx,
        school.id,
        familyId,
        [studentA.id, studentB.id],
        "en",
        PAY_BASE,
      ),
    );

    expect(view.family_id).toBe(familyId);
    expect(view.presentation).toEqual({
      locale: "en",
      direction: "ltr",
      currency: "JOD",
      currency_precision: 3,
    });
    expect(view.reconciled_at).toBe("2026-07-23T10:00:00.000Z");
    expect(view.data_as_of).toBe("2026-07-22T10:00:00.000Z");

    // Sections follow the caller-supplied student order, and each carries its own ERPNext customer.
    expect(view.students).toHaveLength(2);
    expect(view.students[0]!.student_id).toBe(studentA.id);
    expect(view.students[0]!.customer_ids).toEqual(["ADM-1001"]);
    expect(view.students[1]!.student_id).toBe(studentB.id);
    expect(view.students[1]!.customer_ids).toEqual(["ADM-1002"]);

    const sectionA = view.students[0]!;
    expect(sectionA.invoices).toHaveLength(1);
    expect(sectionA.invoices[0]).toMatchObject({
      erpnext_docname: "INV-1",
      total_amount: "1000.000",
      outstanding_amount: "400.000",
      pay_online_url: `${PAY_BASE}?invoice=INV-1&student=${studentA.id}`,
    });
    expect(sectionA.installments[0]).toMatchObject({
      erpnext_fee_schedule_id: "FS-1",
      status: "paid",
      paid_amount: "600.000",
      outstanding_amount: "0.000",
    });
    expect(sectionA.payments[0]).toMatchObject({
      erpnext_payment_entry_id: "PAY-1",
      amount: "600.000",
      status: "confirmed",
      payment_mode: "bank_transfer",
    });
    expect(sectionA.totals).toEqual([
      {
        currency: "JOD",
        currency_minor_unit: 3,
        total_amount: "1000.000",
        total_amount_minor: 1000000,
        paid_amount: "600.000",
        paid_amount_minor: 600000,
        outstanding_amount: "400.000",
        outstanding_amount_minor: 400000,
        previous_years_outstanding: "0.000",
        previous_years_outstanding_minor: 0,
      },
    ]);

    const sectionB = view.students[1]!;
    expect(sectionB.invoices[0]!.pay_online_url).toBeNull();
    // Still owed after its due date (2026-06-01): overdue, even though the cached row still says
    // pending (the daily reconciliation marks it; the parent should not wait for that).
    expect(sectionB.installments[0]).toMatchObject({
      erpnext_fee_schedule_id: "FS-2",
      status: "overdue",
      outstanding_amount: "500.000",
      invoice_docname: null,
      sequence: null,
    });

    expect(view.household_totals).toEqual([
      {
        currency: "JOD",
        currency_minor_unit: 3,
        total_amount: "1500.000",
        total_amount_minor: 1500000,
        paid_amount: "1100.000",
        paid_amount_minor: 1100000,
        outstanding_amount: "400.000",
        outstanding_amount_minor: 400000,
        previous_years_outstanding: "0.000",
        previous_years_outstanding_minor: 0,
      },
    ]);
  });

  test("never emits a pay-online URL when the redirect base is unconfigured", async () => {
    const school = await createSchool(db.sql);
    const parent = await createUser(db.sql, school.id);
    const studentA = await createStudent(db.sql, school.id);
    const studentB = await createStudent(db.sql, school.id);

    const { familyId } = await seedFinanceFixture(
      db,
      school.id,
      parent.id,
      studentA.id,
      studentB.id,
    );

    const view = await withTx(school.id, parent.id, (tx) =>
      aggregateFamilyFinancialView(
        tx,
        school.id,
        familyId,
        [studentA.id, studentB.id],
        "ar",
        undefined,
      ),
    );

    expect(view.presentation).toEqual({
      locale: "ar",
      direction: "rtl",
      currency: "JOD",
      currency_precision: 3,
    });
    for (const section of view.students) {
      for (const invoice of section.invoices) {
        expect(invoice.pay_online_url).toBeNull();
      }
    }
  });

  test("returns an empty view for a family with no linked children or finance data", async () => {
    const school = await createSchool(db.sql);
    const parent = await createUser(db.sql, school.id);

    const [family] = await db.sql<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${school.id}, 'Empty Family', ${parent.id})
      RETURNING id
    `;

    const view = await withTx(school.id, parent.id, (tx) =>
      aggregateFamilyFinancialView(tx, school.id, family!.id, [], "en", PAY_BASE),
    );

    expect(view.students).toEqual([]);
    expect(view.household_totals).toEqual([]);
    expect(view.data_as_of).toBeNull();
    expect(view.reconciled_at).toBeNull();
  });
});

/** `days` from today, as a date (UTC; the fixtures stay well clear of a day boundary). */
function dayOffset(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

describeDb("family financial view: the full tuition picture", () => {
  test("per child and household: this year, discounts, previous balance, plan, overdue", async () => {
    const school = await createSchool(db.sql);
    const parent = await createUser(db.sql, school.id, { displayName: "Tuition Parent" });
    const older = await createStudent(db.sql, school.id, {
      admissionNumber: "TUI-1",
      firstName: "Omar",
      lastName: "Haddad",
    });
    const younger = await createStudent(db.sql, school.id, {
      admissionNumber: "TUI-2",
      firstName: "Lina",
      lastName: "Haddad",
    });

    const familyId = await withTx(school.id, parent.id, async (tx) => {
      const currencyId = await getCurrencyId(tx, "JOD");
      await tx`
        INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
        VALUES
          (${school.id}, 'PREV', 'Last year', ${dayOffset(-465)}::date, ${dayOffset(-101)}::date,
           'closed'),
          (${school.id}, 'CUR', 'This year', ${dayOffset(-100)}::date, ${dayOffset(265)}::date,
           'active')
      `;
      const [family] = await tx<{ id: string }[]>`
        INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
        VALUES (${school.id}, 'Haddad', ${parent.id})
        RETURNING id
      `;
      await tx`
        INSERT INTO app.parent_child_links (school_id, parent_user_id, student_id, relationship, family_id)
        VALUES
          (${school.id}, ${parent.id}, ${older.id}, 'mother', ${family!.id}),
          (${school.id}, ${parent.id}, ${younger.id}, 'mother', ${family!.id})
      `;
      await tx`
        INSERT INTO app.sibling_discount_settings (school_id, is_enabled, fee_category, updated_by)
        VALUES (${school.id}, true, NULL, ${parent.id})
      `;
      await tx`
        INSERT INTO app.sibling_discount_tiers (school_id, child_position, percentage)
        VALUES (${school.id}, 2, 10)
      `;

      const items = (rows: [string, number][]) =>
        tx.json(
          rows.map(([code, amount]) => ({ item_code: code, item_name: code, qty: 1, amount })),
        );
      const insertInvoice = (
        studentId: string,
        docname: string,
        status: string,
        total: number,
        outstanding: number,
        issued: string,
        due: string,
        payload: unknown,
      ) => tx`
        INSERT INTO app.invoice_cache (
          school_id, student_id, currency_id, erpnext_docname, erpnext_status,
          total_amount_minor, outstanding_amount_minor, issued_date, due_date,
          erpnext_payload, last_synced_at
        ) VALUES (
          ${school.id}, ${studentId}, ${currencyId}, ${docname}, ${status},
          ${total}, ${outstanding}, ${issued}::date, ${due}::date, ${payload as never}::jsonb,
          now()
        )
      `;

      // Omar: this year's fees on a three-instalment plan, the first instalment paid and the second
      // overdue; and an opening balance carried from before Studafy.
      await insertInvoice(
        older.id,
        "INV-PLAN",
        "submitted",
        3_000_000,
        2_000_000,
        dayOffset(-60),
        dayOffset(90),
        tx.json({
          items: [
            { item_code: "Tuition", item_name: "Tuition", qty: 1, amount: 2600 },
            { item_code: "Books", item_name: "Books", qty: 1, amount: 400 },
          ],
        }),
      );
      await tx`
        INSERT INTO app.installment_cache (
          school_id, student_id, erpnext_fee_schedule_id, due_date, total_amount_minor,
          paid_amount_minor, outstanding_amount_minor, currency_id, status, erpnext_payload, synced_at
        ) VALUES
          (${school.id}, ${older.id}, 'INV-PLAN#1', ${dayOffset(-30)}::date, 1000000, 1000000, 0,
           ${currencyId}, 'paid', '{}'::jsonb, now()),
          (${school.id}, ${older.id}, 'INV-PLAN#2', ${dayOffset(-5)}::date, 1000000, 0, 1000000,
           ${currencyId}, 'pending', '{}'::jsonb, now()),
          (${school.id}, ${older.id}, 'INV-PLAN#3', ${dayOffset(90)}::date, 1000000, 0, 1000000,
           ${currencyId}, 'pending', '{}'::jsonb, now())
      `;
      await insertInvoice(
        older.id,
        "INV-OPEN",
        "submitted",
        250_000,
        250_000,
        dayOffset(-20),
        dayOffset(-10),
        tx.json({
          is_opening: "Yes",
          items: [
            { item_code: "Opening Balance", item_name: "Opening Balance", qty: 1, amount: 250 },
          ],
        }),
      );

      // Lina: this year's fees with the sibling discount, not yet due; last year's invoice still
      // partly owed; and a cancelled invoice, which must not count at all.
      await insertInvoice(
        younger.id,
        "INV-SIB",
        "submitted",
        2_700_000,
        2_700_000,
        dayOffset(-1),
        dayOffset(45),
        tx.json({
          discount_amount: 300,
          items: [
            { item_code: "Tuition", item_name: "Tuition", qty: 1, amount: 2600 },
            { item_code: "Transport", item_name: "Transport", qty: 1, amount: 400 },
          ],
        }),
      );
      await insertInvoice(
        younger.id,
        "INV-LAST-YEAR",
        "submitted",
        900_000,
        100_000,
        dayOffset(-300),
        dayOffset(-200),
        items([["Tuition", 900]]),
      );
      await insertInvoice(
        younger.id,
        "INV-CANCELLED",
        "cancelled",
        999_000,
        0,
        dayOffset(-2),
        dayOffset(30),
        items([["Tuition", 999]]),
      );
      return family!.id;
    });

    const view = await withTx(school.id, parent.id, (tx) =>
      aggregateFamilyFinancialView(tx, school.id, familyId, [older.id, younger.id], "en", PAY_BASE),
    );

    expect(view.current_academic_year).toMatchObject({ name: "This year" });
    const [omar, lina] = view.students;
    expect(omar!.student_name).toBe("Omar Haddad");
    expect(lina!.student_name).toBe("Lina Haddad");

    // Omar: 3000 this year, 1000 paid, 2000 owed; the 250 opening balance is the previous balance;
    // overdue is the second instalment and the opening balance; next is the third instalment.
    expect(omar!.tuition_summary).toEqual([
      expect.objectContaining({
        gross_amount: "3000.000",
        discount_amount: "0.000",
        net_amount: "3000.000",
        paid_amount: "1000.000",
        outstanding_amount: "2000.000",
        previous_balance_amount: "250.000",
        total_outstanding_amount: "2250.000",
        overdue_amount: "1250.000",
        next_due_date: dayOffset(90),
        next_due_amount: "1000.000",
      }),
    ]);
    const plan = omar!.invoices.find((row) => row.erpnext_docname === "INV-PLAN")!;
    expect(plan).toMatchObject({
      payment_status: "overdue",
      overdue_amount: "1000.000",
      paid_amount: "1000.000",
      is_previous_balance: false,
      academic_year_name: "This year",
      pdf_url: `/api/finance/invoices/${plan.id}/pdf`,
    });
    expect(plan.lines.map((line) => [line.category, line.amount])).toEqual([
      ["Tuition", "2600.000"],
      ["Books", "400.000"],
    ]);
    expect(plan.installments.map((row) => [row.sequence, row.status, row.invoice_docname])).toEqual(
      [
        [1, "paid", "INV-PLAN"],
        [2, "overdue", "INV-PLAN"],
        [3, "pending", "INV-PLAN"],
      ],
    );
    expect(omar!.invoices.find((row) => row.erpnext_docname === "INV-OPEN")).toMatchObject({
      is_opening: true,
      is_previous_balance: true,
      payment_status: "overdue",
    });
    // The opening balance is not one of this year's fees.
    expect(omar!.fee_breakdown.map((row) => row.category)).toEqual(["Tuition", "Books"]);
    expect(omar!.discount_sources).toEqual([]);

    // Lina: 3000 gross less the 300 sibling discount; last year's 100 is the previous balance; the
    // cancelled invoice is nowhere.
    expect(lina!.invoices.map((row) => row.erpnext_docname).sort()).toEqual([
      "INV-LAST-YEAR",
      "INV-SIB",
    ]);
    expect(lina!.tuition_summary).toEqual([
      expect.objectContaining({
        gross_amount: "3000.000",
        discount_amount: "300.000",
        net_amount: "2700.000",
        paid_amount: "0.000",
        outstanding_amount: "2700.000",
        previous_balance_amount: "100.000",
        overdue_amount: "100.000",
        next_due_date: dayOffset(45),
        next_due_amount: "2700.000",
      }),
    ]);
    expect(lina!.invoices.find((row) => row.erpnext_docname === "INV-LAST-YEAR")).toMatchObject({
      is_previous_balance: true,
      academic_year_name: "Last year",
    });
    expect(lina!.discount_sources).toEqual([
      {
        kind: "sibling",
        name: "",
        percentage: "10.00",
        amount: null,
        currency: null,
        fee_category: null,
      },
    ]);
    expect(lina!.totals[0]).toMatchObject({ total_amount: "3600.000", paid_amount: "800.000" });

    // The household: both children, per currency; the next payment is Lina's, sooner than Omar's.
    expect(view.household_tuition_summary).toEqual([
      expect.objectContaining({
        gross_amount: "6000.000",
        discount_amount: "300.000",
        net_amount: "5700.000",
        paid_amount: "1000.000",
        outstanding_amount: "4700.000",
        previous_balance_amount: "350.000",
        total_outstanding_amount: "5050.000",
        overdue_amount: "1350.000",
        next_due_date: dayOffset(45),
        next_due_amount: "2700.000",
      }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

interface FinanceFixture {
  familyId: string;
}

async function seedFinanceFixture(
  database: TestDatabase,
  schoolId: string,
  parentId: string,
  studentAId: string,
  studentBId: string,
): Promise<FinanceFixture> {
  return withTx(schoolId, parentId, async (tx) => {
    const currencyId = await getCurrencyId(tx, "JOD");

    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${schoolId}, 'Test Family', ${parentId})
      RETURNING id
    `;
    const familyId = family!.id;

    await tx`
      INSERT INTO app.parent_child_links (school_id, parent_user_id, student_id, relationship, family_id)
      VALUES
        (${schoolId}, ${parentId}, ${studentAId}, 'father', ${familyId}),
        (${schoolId}, ${parentId}, ${studentBId}, 'father', ${familyId})
    `;

    await tx`
      INSERT INTO app.invoice_cache (
        school_id, student_id, currency_id, erpnext_docname, erpnext_status,
        total_amount_minor, outstanding_amount_minor, issued_date, due_date,
        erpnext_payload, last_synced_at
      ) VALUES
        (
          ${schoolId}, ${studentAId}, ${currencyId}, 'INV-1', 'Submitted',
          1000000, 400000, '2026-01-01'::date, '2026-02-01'::date, '{}'::jsonb,
          '2026-07-20T10:00:00Z'::timestamptz
        ),
        (
          ${schoolId}, ${studentBId}, ${currencyId}, 'INV-2', 'Submitted',
          500000, 0, '2026-01-05'::date, '2026-02-05'::date, '{}'::jsonb,
          '2026-07-20T11:00:00Z'::timestamptz
        )
    `;

    await tx`
      INSERT INTO app.installment_cache (
        school_id, student_id, erpnext_fee_schedule_id, due_date,
        total_amount_minor, paid_amount_minor, outstanding_amount_minor,
        currency_id, status, erpnext_payload, synced_at
      ) VALUES
        (
          ${schoolId}, ${studentAId}, 'FS-1', '2026-01-15'::date,
          600000, 600000, 0, ${currencyId}, 'paid', '{}'::jsonb,
          '2026-07-21T10:00:00Z'::timestamptz
        ),
        (
          ${schoolId}, ${studentBId}, 'FS-2', '2026-06-01'::date,
          500000, 0, 500000, ${currencyId}, 'pending', '{}'::jsonb,
          '2026-07-21T09:00:00Z'::timestamptz
        )
    `;

    await tx`
      INSERT INTO app.payment_cache (
        school_id, student_id, currency_id, erpnext_docname, erpnext_status,
        amount_minor, payment_date, erpnext_payload, last_synced_at,
        status, payment_mode, erpnext_invoice_id, receipt_url, confirmed_at,
        created_at, updated_at
      ) VALUES (
        ${schoolId}, ${studentAId}, ${currencyId}, 'PAY-1', 'Submitted',
        600000, '2026-01-10'::date, '{}'::jsonb, '2026-07-22T10:00:00Z'::timestamptz,
        'confirmed', 'bank_transfer', 'INV-1', 'https://erp.example/receipt/PAY-1',
        '2026-07-22T10:00:00Z'::timestamptz,
        -- Pinned: ck_payment_cache_confirmed_after_created requires confirmed_at >= created_at,
        -- and the column default (CURRENT_TIMESTAMP) would put creation after the pinned
        -- confirmation once the wall clock passes it.
        '2026-07-22T09:00:00Z'::timestamptz, '2026-07-22T10:00:00Z'::timestamptz
      )
    `;

    await tx`
      INSERT INTO app.finance_reconciliation_logs (school_id, job_run_at, status)
      VALUES (${schoolId}, '2026-07-23T10:00:00Z'::timestamptz, 'success')
    `;

    return { familyId };
  });
}
