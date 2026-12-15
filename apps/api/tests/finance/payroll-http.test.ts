/**
 * Payroll (000296): who may see salary data, staff profiles and salary history, a month's run and
 * its one-off amounts, each member of staff's own payslips, and the journals approval and payment
 * post (against a fake ERPNext that records what it is sent). Requires a live PostgreSQL instance,
 * gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/finance/payroll-http.test.ts
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withTenantTx } from "../../src/db/tenant-tx";
import { approveRun, markRunPaid, unapproveRun } from "../../src/modules/finance/payroll/runs";
import {
  appDatabaseFor,
  assignRole,
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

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

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
}

/** A valid IBAN for a BBAN: the ISO 13616 check digits worked out. */
function iban(country: string, bban: string): string {
  const digits = (bban + country + "00").replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return country + String(98 - remainder).padStart(2, "0") + bban;
}

async function actorWith(fixture: TenantFixture, role: Role): Promise<Actor> {
  const user = await createUser(database!.sql, fixture.schoolId, {
    email: `${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@test.local`,
    displayName: `${role} ${crypto.randomUUID().slice(0, 4)}`,
  });
  await assignRole(database!.sql, fixture.schoolId, user.id, role);
  return { schoolId: fixture.schoolId, userId: user.id, roles: [role] };
}

function fixtureActor(fixture: TenantFixture, role: Role): Actor {
  return { schoolId: fixture.schoolId, userId: fixture.users[role]!.id, roles: [role] };
}

function send(actor: Actor, method: string, path: string, body?: unknown) {
  return authenticatedRequest(harness!, method, path, actor, {
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const JO_SSC = {
  name: "Social Security",
  employee_rate: "7.5",
  employer_rate: "14.25",
  base_includes_housing: true,
  base_includes_transport: true,
  base_includes_other: true,
  cap_minor: null,
  applies_to: "all",
  country_code: null,
};

/** A school with payroll set up in JOD, a finance officer, and two staff on payroll. */
async function payrollSchool() {
  const fixture = await createFullTenant(database!.sql);
  const finance = await actorWith(fixture, ROLES.FINANCE);
  const teacher = fixtureActor(fixture, ROLES.INSTRUCTOR);
  const officer = await actorWith(fixture, ROLES.ATTENDANCE_OFFICER);

  const settings = await send(finance, "PUT", "/api/finance/payroll/settings", {
    currency: "JOD",
    statutory_preset: "jo_ssc",
    rules: [JO_SSC],
  });
  expect(settings.status).toBe(200);

  const teacherProfile = await send(finance, "POST", "/api/finance/payroll/staff", {
    user_id: teacher.userId,
    employee_number: "EMP-001",
    nationality: "JO",
    bank_name: "Arab Bank",
    iban: iban("JO", "ARAB1200000000123456789012").replace(/(.{4})/g, "$1 "),
    start_date: "2024-09-01",
    salary: {
      basic_minor: 800_000,
      allowances: [
        { code: "housing", percent: "10" },
        { code: "transport", amount_minor: 50_000 },
      ],
    },
  });
  expect(teacherProfile.status).toBe(201);
  const officerProfile = await send(finance, "POST", "/api/finance/payroll/staff", {
    user_id: officer.userId,
    employee_number: "EMP-002",
    start_date: "2026-11-16",
    salary: { basic_minor: 600_000, income_tax_minor: 10_000 },
  });
  expect(officerProfile.status).toBe(201);
  return {
    fixture,
    finance,
    teacher,
    officer,
    teacherProfile: (await teacherProfile.json()) as { id: string; iban: string },
  };
}

describeDb("payroll permissions", () => {
  test("only finance and the school admin reach payroll; nobody else, not even the principal", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await actorWith(fixture, ROLES.FINANCE);
    const principal = await actorWith(fixture, ROLES.PRINCIPAL);
    const allowed = [finance, fixtureActor(fixture, ROLES.ORG_ADMIN)];
    const refused = [
      principal,
      fixtureActor(fixture, ROLES.INSTRUCTOR),
      fixtureActor(fixture, ROLES.PARENT),
      fixtureActor(fixture, ROLES.STUDENT),
      fixtureActor(fixture, ROLES.SUPPORT_AGENT),
    ];
    for (const path of [
      "/api/finance/payroll/settings",
      "/api/finance/payroll/staff",
      "/api/finance/payroll/runs",
    ]) {
      for (const actor of allowed) expect((await send(actor, "GET", path)).status).toBe(200);
      for (const actor of refused) expect((await send(actor, "GET", path)).status).toBe(403);
    }
    expect(
      (await send(principal, "POST", "/api/finance/payroll/runs", { period: "2026-11" })).status,
    ).toBe(403);
  });

  test("settings are off by default: the school's currency and no statutory rules", async () => {
    const fixture = await createFullTenant(database!.sql);
    const response = await send(
      fixtureActor(fixture, ROLES.ORG_ADMIN),
      "GET",
      "/api/finance/payroll/settings",
    );
    const body = (await response.json()) as Record<string, unknown> & {
      presets: { key: string; nationality_dependent: boolean }[];
    };
    expect(body).toMatchObject({ configured: false, statutory_preset: "none", rules: [] });
    expect(body.currency).toBe("USD");
    expect(body.presets.map((preset) => [preset.key, preset.nationality_dependent])).toEqual([
      ["none", false],
      ["jo_ssc", false],
      ["sa_gosi", true],
    ]);
  });
});

describeDb("salary profiles", () => {
  test("a staff member's profile and salary; history keeps every change", async () => {
    const { finance, teacherProfile } = await payrollSchool();
    // Stored without spaces, upper case.
    expect(teacherProfile.iban).toMatch(/^JO\d{2}ARAB/);

    const raise = await send(
      finance,
      "POST",
      `/api/finance/payroll/staff/${teacherProfile.id}/salary`,
      { effective_from: "2027-01-01", basic_minor: 900_000 },
    );
    expect(raise.status).toBe(201);
    const detail = (await raise.json()) as {
      current_salary: { basic_minor: number };
      salary_history: { effective_from: string; basic_minor: number }[];
    };
    expect(detail.salary_history.map((v) => [v.effective_from, v.basic_minor])).toEqual([
      ["2027-01-01", 900_000],
      ["2024-09-01", 800_000],
    ]);
    // A change on a date that already has one is refused.
    expect(
      (
        await send(finance, "POST", `/api/finance/payroll/staff/${teacherProfile.id}/salary`, {
          effective_from: "2027-01-01",
          basic_minor: 950_000,
        })
      ).status,
    ).toBe(409);
  });

  test("only staff go on payroll; IBAN check digits and employee numbers are checked", async () => {
    const { fixture, finance } = await payrollSchool();
    const base = { start_date: "2025-01-01", salary: { basic_minor: 100_000 } };
    const parent = fixtureActor(fixture, ROLES.PARENT);
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          user_id: parent.userId,
          employee_number: "EMP-900",
        })
      ).status,
    ).toBe(400);
    const another = await actorWith(fixture, ROLES.INSTRUCTOR);
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          user_id: another.userId,
          employee_number: "EMP-901",
          iban: "JO00ARAB1200000000123456789012",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          user_id: another.userId,
          employee_number: "EMP-001",
        })
      ).status,
    ).toBe(409);
    // A component is a fixed amount or a percent, not both.
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          user_id: another.userId,
          employee_number: "EMP-902",
          salary: { basic_minor: 1, allowances: [{ code: "other", amount_minor: 5, percent: 1 }] },
        })
      ).status,
    ).toBe(400);
  });
});

interface RunBody {
  id: string;
  status: string;
  employee_count: number;
  net_minor: number;
  lines: {
    id: string;
    user_id: string;
    days_paid: number;
    gross_minor: number;
    net_minor: number;
    employer_minor: number;
    deductions: { code: string; amount_minor: number }[];
  }[];
  journal: { key: string; debit_minor: number; credit_minor: number }[];
}

describeDb("a month's run and staff self-service", () => {
  test("a run prorates a joiner, takes one-off amounts, and stays one per month", async () => {
    const { finance, teacher, officer } = await payrollSchool();
    const created = await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" });
    expect(created.status).toBe(201);
    const run = (await created.json()) as RunBody;
    expect(run).toMatchObject({ status: "draft", employee_count: 2 });
    const teacherLine = run.lines.find((line) => line.user_id === teacher.userId)!;
    const officerLine = run.lines.find((line) => line.user_id === officer.userId)!;
    // 800 + 80 housing + 50 transport; SSC 7.5% of 930 = 69.750, employer 14.25% = 132.525.
    expect(teacherLine).toMatchObject({ gross_minor: 930_000, employer_minor: 132_525 });
    // Joined on the 16th: 15 of 30 days.
    expect(officerLine).toMatchObject({ days_paid: 15, gross_minor: 300_000 });

    const updated = await send(
      finance,
      "PATCH",
      `/api/finance/payroll/runs/${run.id}/lines/${teacherLine.id}`,
      {
        adjustments: [
          { kind: "bonus", label: "Eid", amount_minor: 100_000 },
          { kind: "absence", label: null, amount_minor: 26_667 },
        ],
      },
    );
    expect(updated.status).toBe(200);
    const after = (await updated.json()) as RunBody;
    const line = after.lines.find((candidate) => candidate.id === teacherLine.id)!;
    expect(line.gross_minor).toBe(1_030_000);
    expect(line.deductions.map((item) => item.code)).toEqual(["statutory", "absence"]);
    const debit = after.journal.reduce((sum, entry) => sum + entry.debit_minor, 0);
    const credit = after.journal.reduce((sum, entry) => sum + entry.credit_minor, 0);
    expect(debit).toBe(credit);

    expect(
      (await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })).status,
    ).toBe(409);
  });

  test("staff see only their own payslips, and only once the run is approved", async () => {
    const { fixture, finance, teacher, officer } = await payrollSchool();
    const run = (await (
      await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })
    ).json()) as RunBody;

    const draftList = await send(teacher, "GET", "/api/me/payslips");
    expect(draftList.status).toBe(200);
    expect(((await draftList.json()) as { payslips: unknown[] }).payslips).toEqual([]);

    // Approval is ERPNext's to confirm (covered below with a fake); mark it here directly.
    await database!.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      await tx`
        UPDATE app.payroll_runs
        SET status = 'approved', erpnext_accrual_entry = 'ACC-JV-TEST', approved_by = ${finance.userId}::uuid,
            approved_at = CURRENT_TIMESTAMP
        WHERE id = ${run.id}::uuid
      `;
    });

    const list = (await (await send(teacher, "GET", "/api/me/payslips")).json()) as {
      payslips: { id: string; period: string; status: string }[];
    };
    const own = run.lines.find((line) => line.user_id === teacher.userId)!;
    const other = run.lines.find((line) => line.user_id === officer.userId)!;
    expect(list.payslips.map((slip) => [slip.id, slip.period, slip.status])).toEqual([
      [own.id, "2026-11", "approved"],
    ]);
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}`)).status).toBe(200);
    expect((await send(teacher, "GET", `/api/me/payslips/${other.id}`)).status).toBe(404);
    const pdf = await send(teacher, "GET", `/api/me/payslips/${own.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect((await pdf.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    // Not on staff: no payslips at all.
    expect(
      (await send(fixtureActor(fixture, ROLES.PARENT), "GET", "/api/me/payslips")).status,
    ).toBe(403);
    // Finance prints the whole run.
    const bulk = await send(finance, "GET", `/api/finance/payroll/runs/${run.id}/payslips`);
    expect(bulk.status).toBe(200);
    expect(bulk.headers.get("Content-Type")).toBe("application/pdf");

    // The database holds the line too: as the teacher, only their own row exists.
    const visible = await withTenantTx(
      appDatabaseFor(database!.sql),
      { schoolId: fixture.schoolId, userId: teacher.userId },
      async (tx) => ({
        lines: (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM app.payroll_run_lines`)[0]!
          .n,
        profiles: (
          await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM app.payroll_staff_profiles`
        )[0]!.n,
        versions: (
          await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM app.payroll_salary_versions`
        )[0]!.n,
      }),
    );
    expect(visible).toEqual({ lines: 1, profiles: 0, versions: 0 });
  });

  test("the audit log records payroll changes without salary amounts or IBANs", async () => {
    const { fixture } = await payrollSchool();
    const rows = await database!.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      return tx<{ target_table: string; new_values: unknown }[]>`
        SELECT target_table, new_values FROM app.audit_logs
        WHERE school_id = ${fixture.schoolId}::uuid AND target_table LIKE 'payroll%'
      `;
    });
    expect(rows.map((row) => row.target_table)).toContain("payroll_staff_profiles");
    const text = JSON.stringify(rows);
    expect(text).not.toContain("800000");
    expect(text).not.toContain("ARAB1200");
  });
});

// ---------------------------------------------------------------------------
// Approval and payment against a fake ERPNext
// ---------------------------------------------------------------------------

interface Call {
  method: "GET" | "POST" | "PUT";
  path: string;
  body?: unknown;
}

const ACCOUNTS = [
  "Salaries and Wages",
  "Employer Social Security",
  "Payroll Payable",
  "Social Security Payable",
  "Payroll Deductions Payable",
  "Staff Salary Advances",
].map((name) => ({
  name: `${name} - TC`,
  account_name: name,
  account_type: "",
  account_currency: "JOD",
}));

function fakeErpNext(options: {
  currency?: string;
  existingJournal?: { name: string; total: number };
}) {
  const calls: Call[] = [];
  const journals = new Map<string, { docstatus: number }>();
  let next = 1;
  const reply = (data: unknown) => Promise.resolve({ status: 200, data: { data } });
  const client = {
    get(path: string) {
      calls.push({ method: "GET", path });
      const url = decodeURIComponent(path);
      if (url.startsWith("/api/resource/Company?")) return reply([{ name: "Test Co" }]);
      if (url.startsWith("/api/resource/Company/")) {
        return reply({
          default_currency: options.currency ?? "JOD",
          default_bank_account: "Bank - TC",
          default_cash_account: "Cash - TC",
        });
      }
      if (url.startsWith("/api/resource/Account?") && url.includes('"account_type","in"')) {
        return reply([
          {
            name: "Bank - TC",
            account_name: "Bank",
            account_type: "Bank",
            account_currency: "JOD",
          },
          {
            name: "Cash - TC",
            account_name: "Cash",
            account_type: "Cash",
            account_currency: "JOD",
          },
        ]);
      }
      if (url.startsWith("/api/resource/Account?")) return reply(ACCOUNTS);
      if (url.startsWith("/api/resource/Journal Entry?")) {
        const existing = options.existingJournal;
        return reply(
          existing ? [{ name: existing.name, docstatus: 1, total_debit: existing.total }] : [],
        );
      }
      if (url.startsWith("/api/resource/Journal Entry/")) {
        const name = url.split("/").at(-1)!;
        return reply({ name, docstatus: journals.get(name)?.docstatus ?? 1 });
      }
      throw new Error(`unexpected GET ${url}`);
    },
    post(path: string, body: unknown) {
      calls.push({ method: "POST", path, body });
      if (path === "/api/resource/Journal%20Entry") {
        const name = `ACC-JV-TEST-${next++}`;
        journals.set(name, { docstatus: 1 });
        return reply({ name, docstatus: 1 });
      }
      if (path === "/api/method/frappe.client.cancel") {
        journals.set((body as { name: string }).name, { docstatus: 2 });
        return Promise.resolve({ status: 200, data: { message: null } });
      }
      throw new Error(`unexpected POST ${path}`);
    },
    put() {
      throw new Error("unexpected PUT");
    },
  };
  return { calls, erpnext: client as unknown as TenantErpNext };
}

describeDb("approving and paying a run", () => {
  async function draft() {
    const school = await payrollSchool();
    const run = (await (
      await send(school.finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })
    ).json()) as RunBody;
    const as = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
      withTenantTx(
        appDatabaseFor(database!.sql),
        { schoolId: school.fixture.schoolId, userId: school.finance.userId },
        fn,
      );
    return { ...school, run, as };
  }

  test("approval posts one balanced journal, unapproval cancels it, payment clears the payable", async () => {
    const { run, as, fixture, finance } = await draft();
    const fake = fakeErpNext({});

    const approved = await as((tx) =>
      approveRun(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id),
    );
    expect(approved).toMatchObject({ status: "approved", erpnext_accrual_entry: "ACC-JV-TEST-1" });
    const posted = fake.calls.find((call) => call.method === "POST")!.body as {
      voucher_type: string;
      posting_date: string;
      user_remark: string;
      docstatus: number;
      accounts: {
        account: string;
        debit_in_account_currency?: number;
        credit_in_account_currency?: number;
      }[];
    };
    expect(posted).toMatchObject({
      voucher_type: "Journal Entry",
      posting_date: "2026-11-30",
      docstatus: 1,
    });
    expect(posted.user_remark).toContain(`[studafy-payroll:${run.id}:accrual]`);
    const debit = posted.accounts.reduce(
      (sum, line) => sum + (line.debit_in_account_currency ?? 0),
      0,
    );
    const credit = posted.accounts.reduce(
      (sum, line) => sum + (line.credit_in_account_currency ?? 0),
      0,
    );
    expect(Number(debit.toFixed(3))).toBe(Number(credit.toFixed(3)));
    expect(posted.accounts.map((line) => line.account)).toEqual([
      "Salaries and Wages - TC",
      "Employer Social Security - TC",
      "Payroll Payable - TC",
      "Social Security Payable - TC",
      "Payroll Deductions Payable - TC",
    ]);

    const unapproved = await as((tx) => unapproveRun(tx, fake.erpnext, fixture.schoolId, run.id));
    expect(unapproved).toMatchObject({ status: "draft", erpnext_accrual_entry: null });
    expect(fake.calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/method/frappe.client.cancel",
      body: { doctype: "Journal Entry", name: "ACC-JV-TEST-1" },
    });

    await as((tx) => approveRun(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id));
    const paid = await as((tx) =>
      markRunPaid(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id, {
        paid_on: "2026-12-01",
        reference: "TRF-123",
      }),
    );
    expect(paid).toMatchObject({
      status: "paid",
      payment_account: "Bank - TC",
      payment_reference: "TRF-123",
      paid_on: "2026-12-01",
    });
    const payment = fake.calls.filter((call) => call.method === "POST").at(-1)!.body as {
      voucher_type: string;
      cheque_no: string;
      accounts: { account: string }[];
    };
    expect(payment).toMatchObject({ voucher_type: "Bank Entry", cheque_no: "TRF-123" });
    expect(payment.accounts.map((line) => line.account)).toEqual([
      "Payroll Payable - TC",
      "Bank - TC",
    ]);

    // Paid is final here.
    await expect(
      as((tx) => unapproveRun(tx, fake.erpnext, fixture.schoolId, run.id)),
    ).rejects.toMatchObject({ status: 409 });
  });

  test("a journal ERPNext already made for the run is adopted, not posted twice", async () => {
    const { run, as, fixture, finance } = await draft();
    const total = run.journal.reduce((sum, entry) => sum + entry.debit_minor, 0) / 1000;
    const fake = fakeErpNext({ existingJournal: { name: "ACC-JV-EARLIER", total } });
    const approved = await as((tx) =>
      approveRun(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id),
    );
    expect(approved.erpnext_accrual_entry).toBe("ACC-JV-EARLIER");
    expect(fake.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("a ledger in another currency is refused before anything is posted", async () => {
    const { run, as, fixture, finance } = await draft();
    const fake = fakeErpNext({ currency: "USD" });
    await expect(
      as((tx) => approveRun(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id)),
    ).rejects.toMatchObject({ status: 409 });
    expect(fake.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("deductions larger than pay are refused", async () => {
    const { run, as, fixture, finance } = await draft();
    const line = run.lines[0]!;
    await send(finance, "PATCH", `/api/finance/payroll/runs/${run.id}/lines/${line.id}`, {
      adjustments: [{ kind: "advance_recovery", label: null, amount_minor: 5_000_000 }],
    });
    await expect(
      as((tx) => approveRun(tx, fakeErpNext({}).erpnext, fixture.schoolId, finance.userId, run.id)),
    ).rejects.toMatchObject({ status: 409 });
  });
});
