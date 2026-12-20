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
import {
  loadOwnPayslipDocument,
  loadRunPayslips,
} from "../../src/modules/finance/payroll/payslips";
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

interface PayslipSettingsBody {
  staff_visibility: "paid" | "approved" | "hidden";
  show_employer_contributions: boolean;
  show_bank_details: boolean;
  show_year_to_date: boolean;
  language: "reader" | "en" | "ar" | "bilingual";
  footer_note: string | null;
}

const DEFAULT_PAYSLIP_SETTINGS: PayslipSettingsBody = {
  staff_visibility: "paid",
  show_employer_contributions: true,
  show_bank_details: true,
  show_year_to_date: false,
  language: "reader",
  footer_note: null,
};

async function savePayslipSettings(actor: Actor, patch: Partial<PayslipSettingsBody>) {
  const response = await send(actor, "PUT", "/api/finance/payroll/payslip-settings", {
    ...DEFAULT_PAYSLIP_SETTINGS,
    ...patch,
  });
  expect(response.status).toBe(200);
  return (await response.json()) as PayslipSettingsBody & { configured: boolean };
}

/** Moves a run straight to approved or paid: the ERPNext side is covered with a fake below. */
async function setRunStatus(
  schoolId: string,
  runId: string,
  userId: string,
  status: "approved" | "paid",
) {
  await database!.sql.begin(async (tx) => {
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx`
      UPDATE app.payroll_runs
      SET status = ${status}, erpnext_accrual_entry = 'ACC-JV-TEST', approved_by = ${userId}::uuid,
          approved_at = CURRENT_TIMESTAMP,
          erpnext_payment_entry = CASE WHEN ${status} = 'paid' THEN 'ACC-JV-PAY' END,
          paid_by = CASE WHEN ${status} = 'paid' THEN ${userId}::uuid END,
          paid_at = CASE WHEN ${status} = 'paid' THEN CURRENT_TIMESTAMP END,
          paid_on = CASE WHEN ${status} = 'paid' THEN DATE '2026-11-30' END,
          payment_account = CASE WHEN ${status} = 'paid' THEN 'Bank - TC' END
      WHERE id = ${runId}::uuid
    `;
  });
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

  test("staff see only their own payslips, and only when the payslip settings allow", async () => {
    const { fixture, finance, teacher, officer } = await payrollSchool();
    const run = (await (
      await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })
    ).json()) as RunBody;
    const own = run.lines.find((line) => line.user_id === teacher.userId)!;
    const other = run.lines.find((line) => line.user_id === officer.userId)!;
    const listed = async () =>
      (await (await send(teacher, "GET", "/api/me/payslips")).json()) as {
        payslips: { id: string; period: string; status: string }[];
        visibility: string;
      };

    // A draft is never shown.
    const draftList = await send(teacher, "GET", "/api/me/payslips");
    expect(draftList.status).toBe(200);
    expect((await draftList.json()) as unknown).toEqual({ payslips: [], visibility: "paid" });

    // Approval is ERPNext's to confirm (covered below with a fake); mark it here directly.
    await setRunStatus(fixture.schoolId, run.id, finance.userId, "approved");

    // By default staff wait for the month to be paid: the server refuses the line too.
    expect(await listed()).toEqual({ payslips: [], visibility: "paid" });
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}`)).status).toBe(404);
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}/pdf`)).status).toBe(404);

    // The school chooses to show payslips once approved.
    await savePayslipSettings(finance, { staff_visibility: "approved" });
    const list = await listed();
    expect(list.visibility).toBe("approved");
    expect(list.payslips.map((slip) => [slip.id, slip.period, slip.status])).toEqual([
      [own.id, "2026-11", "approved"],
    ]);
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}`)).status).toBe(200);
    expect((await send(teacher, "GET", `/api/me/payslips/${other.id}`)).status).toBe(404);
    const pdf = await send(teacher, "GET", `/api/me/payslips/${own.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect((await pdf.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    // Back to the default: paid months show; then a school that never shows them in Studafy.
    await savePayslipSettings(finance, { staff_visibility: "paid" });
    await setRunStatus(fixture.schoolId, run.id, finance.userId, "paid");
    expect((await listed()).payslips.map((slip) => slip.status)).toEqual(["paid"]);
    await savePayslipSettings(finance, { staff_visibility: "hidden" });
    expect(await listed()).toEqual({ payslips: [], visibility: "hidden" });
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}`)).status).toBe(404);
    expect((await send(teacher, "GET", `/api/me/payslips/${own.id}/pdf`)).status).toBe(404);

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

describeDb("payslip settings", () => {
  test("defaults until saved; only finance and the school admin read or change them", async () => {
    const fixture = await createFullTenant(database!.sql);
    const finance = await actorWith(fixture, ROLES.FINANCE);
    const admin = fixtureActor(fixture, ROLES.ORG_ADMIN);
    const path = "/api/finance/payroll/payslip-settings";

    const initial = await send(admin, "GET", path);
    expect(initial.status).toBe(200);
    expect((await initial.json()) as unknown).toEqual({
      configured: false,
      ...DEFAULT_PAYSLIP_SETTINGS,
      updated_at: null,
    });

    for (const actor of [
      await actorWith(fixture, ROLES.PRINCIPAL),
      fixtureActor(fixture, ROLES.INSTRUCTOR),
      fixtureActor(fixture, ROLES.PARENT),
    ]) {
      expect((await send(actor, "GET", path)).status).toBe(403);
      expect((await send(actor, "PUT", path, DEFAULT_PAYSLIP_SETTINGS)).status).toBe(403);
    }

    const saved = await savePayslipSettings(finance, {
      staff_visibility: "approved",
      show_year_to_date: true,
      language: "bilingual",
      footer_note: "  Questions? Contact HR.  ",
    });
    expect(saved).toMatchObject({
      configured: true,
      staff_visibility: "approved",
      show_year_to_date: true,
      language: "bilingual",
      footer_note: "Questions? Contact HR.",
    });
    // The school admin changes them too; an empty note is no note.
    expect((await savePayslipSettings(admin, { footer_note: "" })).footer_note).toBeNull();

    // Refused: an unknown rule, a note too long for the foot of a page.
    for (const body of [
      { ...DEFAULT_PAYSLIP_SETTINGS, staff_visibility: "always" },
      { ...DEFAULT_PAYSLIP_SETTINGS, footer_note: "x".repeat(301) },
      { ...DEFAULT_PAYSLIP_SETTINGS, language: "fr" },
    ]) {
      expect((await send(finance, "PUT", path, body)).status).toBe(400);
    }

    // Audited like the payroll settings: what changed, from and to.
    const rows = await database!.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      return tx<{ action: string; old_values: unknown; new_values: unknown }[]>`
        SELECT action, old_values, new_values FROM app.audit_logs
        WHERE school_id = ${fixture.schoolId}::uuid
          AND target_table = 'payroll_payslip_settings'
        ORDER BY created_at
      `;
    });
    expect(rows.map((row) => row.action)).toEqual(["insert", "update"]);
    expect(rows[1]!.old_values).toMatchObject({ language: "bilingual" });
    expect(rows[1]!.new_values).toMatchObject({ footer_note: null });
  });

  test("social security has an Arabic name: offered by the presets, saved, and on each payslip", async () => {
    const { finance } = await payrollSchool();
    const settings = (await (
      await send(finance, "GET", "/api/finance/payroll/settings")
    ).json()) as {
      rules: { name: string; name_ar: string | null }[];
      presets: { key: string; rules: { name_ar: string | null }[] }[];
    };
    // Saved before the Arabic name existed (payrollSchool sends none): kept, with none.
    expect(settings.rules.map((rule) => [rule.name, rule.name_ar])).toEqual([
      ["Social Security", null],
    ]);
    expect(settings.presets.map((preset) => preset.rules.map((rule) => rule.name_ar))).toEqual([
      [],
      ["الضمان الاجتماعي"],
      ["التأمينات الاجتماعية للسعوديين", "التأمينات الاجتماعية لغير السعوديين"],
    ]);

    const saved = await send(finance, "PUT", "/api/finance/payroll/settings", {
      currency: "JOD",
      statutory_preset: "jo_ssc",
      rules: [{ ...JO_SSC, name_ar: " الضمان الاجتماعي " }],
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as typeof settings).rules[0]!.name_ar).toBe("الضمان الاجتماعي");

    const run = (await (
      await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })
    ).json()) as {
      lines: {
        deductions: { code: string; label: string | null; label_ar?: string | null }[];
        employer_contributions: { label: string | null; label_ar?: string | null }[];
      }[];
    };
    const line = run.lines.find((entry) => entry.employer_contributions.length > 0)!;
    expect(line.employer_contributions[0]).toMatchObject({
      label: "Social Security",
      label_ar: "الضمان الاجتماعي",
    });
    expect(line.deductions.find((item) => item.code === "statutory")).toMatchObject({
      label_ar: "الضمان الاجتماعي",
    });
  });

  test("staff read the rule through row security, but only payroll managers write it", async () => {
    const { fixture, finance, teacher } = await payrollSchool();
    await savePayslipSettings(finance, { staff_visibility: "approved" });
    const asTeacher = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
      withTenantTx(
        appDatabaseFor(database!.sql),
        { schoolId: fixture.schoolId, userId: teacher.userId },
        fn,
      );

    const visible = await asTeacher(
      (tx) => tx<{ staff_visibility: string }[]>`
        SELECT staff_visibility FROM app.payroll_payslip_settings
      `,
    );
    expect(visible.map((row) => row.staff_visibility)).toEqual(["approved"]);
    const updated = await asTeacher(
      (tx) => tx`UPDATE app.payroll_payslip_settings SET staff_visibility = 'paid'`,
    );
    expect(updated.count).toBe(0);
    let refused = false;
    try {
      await withTenantTx(
        appDatabaseFor(database!.sql),
        { schoolId: fixture.schoolId, userId: teacher.userId },
        (tx) => tx`
          INSERT INTO app.payroll_payslip_settings (school_id, updated_by)
          VALUES (${fixture.schoolId}::uuid, ${teacher.userId}::uuid)
          ON CONFLICT (school_id) DO UPDATE SET staff_visibility = 'hidden'
        `,
      );
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });

  test("the printed payslip follows the settings: language, year to date and what is shown", async () => {
    const { fixture, finance, teacher } = await payrollSchool();
    const october = (await (
      await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-10" })
    ).json()) as RunBody;
    await setRunStatus(fixture.schoolId, october.id, finance.userId, "paid");
    const november = (await (
      await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" })
    ).json()) as RunBody;
    const octLine = october.lines.find((line) => line.user_id === teacher.userId)!;
    const novLine = november.lines.find((line) => line.user_id === teacher.userId)!;

    await savePayslipSettings(finance, {
      staff_visibility: "approved",
      show_year_to_date: true,
      show_bank_details: false,
      show_employer_contributions: false,
      language: "ar",
      footer_note: "Contact HR with questions.",
    });

    // Finance prints the draft November: year to date is October's paid month plus this one.
    const asFinance = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
      withTenantTx(
        appDatabaseFor(database!.sql),
        { schoolId: fixture.schoolId, userId: finance.userId },
        fn,
      );
    const runDocument = await asFinance((tx) =>
      loadRunPayslips(tx, fixture.schoolId, november.id, [novLine.id], "en"),
    );
    expect(runDocument.locale).toBe("ar");
    expect(runDocument.options).toEqual({
      showEmployerContributions: false,
      showBankDetails: false,
      showYearToDate: true,
      footerNote: "Contact HR with questions.",
    });
    expect(runDocument.pages[0]!.yearToDate).toEqual({
      grossMinor: octLine.gross_minor + novLine.gross_minor,
      deductionsMinor:
        octLine.gross_minor - octLine.net_minor + (novLine.gross_minor - novLine.net_minor),
      netMinor: octLine.net_minor + novLine.net_minor,
    });

    // The teacher's own November, once approved, adds up the same from what they can see.
    await setRunStatus(fixture.schoolId, november.id, finance.userId, "approved");
    const own = await withTenantTx(
      appDatabaseFor(database!.sql),
      { schoolId: fixture.schoolId, userId: teacher.userId },
      (tx) => loadOwnPayslipDocument(tx, fixture.schoolId, teacher.userId, novLine.id, "en"),
    );
    expect(own.pages[0]!.yearToDate!.netMinor).toBe(octLine.net_minor + novLine.net_minor);

    // Turned off again, and back to the reader's own language.
    await savePayslipSettings(finance, { show_year_to_date: false, language: "reader" });
    const plain = await asFinance((tx) =>
      loadRunPayslips(tx, fixture.schoolId, november.id, undefined, "en"),
    );
    expect(plain.locale).toBe("en");
    expect(plain.pages.every((page) => page.yearToDate === null)).toBe(true);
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

// ---------------------------------------------------------------------------
// Staff with no Studafy account (000309)
// ---------------------------------------------------------------------------

describeDb("staff with no Studafy account", () => {
  const DRIVER = {
    full_name: "Khaled Haddad",
    full_name_ar: "خالد حداد",
    national_id: "9871234567",
    job_title: "Bus driver",
    phone: "+962 79 123 4567",
    employee_number: "DRV-01",
    start_date: "2025-09-01",
    salary: { basic_minor: 350_000, allowances: [{ code: "transport", amount_minor: 20_000 }] },
  };

  async function withDriver() {
    const school = await payrollSchool();
    const created = await send(school.finance, "POST", "/api/finance/payroll/staff", DRIVER);
    expect(created.status).toBe(201);
    const driver = (await created.json()) as Record<string, unknown> & { id: string };
    return { ...school, driver };
  }

  test("finance puts a driver on payroll by name; the list shows they have no account", async () => {
    const { finance, driver } = await withDriver();
    expect(driver).toMatchObject({
      user_id: null,
      has_account: false,
      staff_name: "Khaled Haddad",
      full_name: "Khaled Haddad",
      full_name_ar: "خالد حداد",
      national_id: "9871234567",
      job_title: "Bus driver",
      phone: "+962 79 123 4567",
      email: null,
    });

    const list = (await (await send(finance, "GET", "/api/finance/payroll/staff")).json()) as {
      profiles: { id: string; has_account: boolean }[];
    };
    expect(list.profiles.find((profile) => profile.id === driver.id)?.has_account).toBe(false);
    expect(list.profiles.filter((profile) => profile.has_account)).toHaveLength(2);

    // An Arabic name alone is enough; it is then the name shown everywhere.
    const nanny = await send(finance, "POST", "/api/finance/payroll/staff", {
      full_name_ar: "مريم علي",
      job_title: "مربية",
      employee_number: "NAN-01",
      start_date: "2026-01-01",
      salary: { basic_minor: 300_000 },
    });
    expect(nanny.status).toBe(201);
    expect((await nanny.json()) as unknown).toMatchObject({ staff_name: "مريم علي" });

    // Renamed and given a contact email later; clearing both names is refused.
    const renamed = await send(finance, "PATCH", `/api/finance/payroll/staff/${driver.id}`, {
      full_name: "Khaled M. Haddad",
      contact_email: "khaled@example.com",
    });
    expect(renamed.status).toBe(200);
    expect((await renamed.json()) as unknown).toMatchObject({
      staff_name: "Khaled M. Haddad",
      email: "khaled@example.com",
    });
    expect(
      (
        await send(finance, "PATCH", `/api/finance/payroll/staff/${driver.id}`, {
          full_name: null,
          full_name_ar: null,
        })
      ).status,
    ).toBe(400);
  });

  test("a name is required without an account, refused with one; national IDs are unique", async () => {
    const { fixture, finance, teacher, teacherProfile } = await withDriver();
    const base = { start_date: "2025-01-01", salary: { basic_minor: 100_000 } };
    // Neither an account nor a name.
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          employee_number: "X-1",
        })
      ).status,
    ).toBe(400);
    // An account and a name.
    const another = await actorWith(fixture, ROLES.INSTRUCTOR);
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          user_id: another.userId,
          full_name: "Someone Else",
          employee_number: "X-2",
        })
      ).status,
    ).toBe(400);
    // A staff account cannot be renamed through payroll.
    expect(
      (
        await send(finance, "PATCH", `/api/finance/payroll/staff/${teacherProfile.id}`, {
          full_name: "New name",
        })
      ).status,
    ).toBe(400);
    // The same person twice.
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          full_name: "Khaled Again",
          national_id: DRIVER.national_id,
          employee_number: "X-3",
        })
      ).status,
    ).toBe(409);
    // A bad phone number.
    expect(
      (
        await send(finance, "POST", "/api/finance/payroll/staff", {
          ...base,
          full_name: "Guard",
          phone: "call me",
          employee_number: "X-4",
        })
      ).status,
    ).toBe(400);
    // The teacher's own profile still reads as before.
    const teacherDetail = (await (
      await send(finance, "GET", `/api/finance/payroll/staff/${teacherProfile.id}`)
    ).json()) as { user_id: string; has_account: boolean; full_name: string | null };
    expect(teacherDetail).toMatchObject({
      user_id: teacher.userId,
      has_account: true,
      full_name: null,
    });
  });

  test("a run pays them like anyone else; finance prints their payslip, in Arabic by their Arabic name", async () => {
    const { fixture, finance, teacher, driver } = await withDriver();
    const created = await send(finance, "POST", "/api/finance/payroll/runs", { period: "2026-11" });
    expect(created.status).toBe(201);
    const run = (await created.json()) as Omit<RunBody, "lines"> & {
      lines: (RunBody["lines"][number] & {
        user_id: string | null;
        profile_id: string;
        staff_name: string;
        staff_name_ar: string | null;
      })[];
    };
    expect(run.employee_count).toBe(3);
    const line = run.lines.find((candidate) => candidate.profile_id === driver.id)!;
    expect(line).toMatchObject({
      user_id: null,
      staff_name: "Khaled Haddad",
      staff_name_ar: "خالد حداد",
      // 350 + 20 transport; SSC 7.5% of 370 = 27.750.
      gross_minor: 370_000,
      net_minor: 342_250,
    });

    // A one-off amount works the same.
    const updated = await send(
      finance,
      "PATCH",
      `/api/finance/payroll/runs/${run.id}/lines/${line.id}`,
      { adjustments: [{ kind: "overtime", label: "School trip", amount_minor: 15_000 }] },
    );
    expect(updated.status).toBe(200);

    const asFinance = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
      withTenantTx(
        appDatabaseFor(database!.sql),
        { schoolId: fixture.schoolId, userId: finance.userId },
        fn,
      );
    const arabic = await asFinance((tx) =>
      loadRunPayslips(tx, fixture.schoolId, run.id, [line.id], "ar"),
    );
    expect(arabic.pages[0]!.staffName).toBe("خالد حداد");
    const english = await asFinance((tx) =>
      loadRunPayslips(tx, fixture.schoolId, run.id, [line.id], "en"),
    );
    expect(english.pages[0]!.staffName).toBe("Khaled Haddad");
    await savePayslipSettings(finance, { language: "bilingual" });
    const both = await asFinance((tx) =>
      loadRunPayslips(tx, fixture.schoolId, run.id, [line.id], "en"),
    );
    expect(both.pages[0]!.staffName).toBe("Khaled Haddad / خالد حداد");
    const pdf = await send(
      finance,
      "GET",
      `/api/finance/payroll/runs/${run.id}/payslips?line_id=${line.id}`,
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");

    // Approval posts the journal with their pay in it.
    const fake = fakeErpNext({});
    const approved = await asFinance((tx) =>
      approveRun(tx, fake.erpnext, fixture.schoolId, finance.userId, run.id),
    );
    expect(approved.status).toBe("approved");

    // Nobody signs in as them: staff still see only their own line.
    await savePayslipSettings(finance, { staff_visibility: "approved" });
    const own = (await (await send(teacher, "GET", "/api/me/payslips")).json()) as {
      payslips: { id: string }[];
    };
    expect(own.payslips.map((slip) => slip.id)).not.toContain(line.id);
    expect((await send(teacher, "GET", `/api/me/payslips/${line.id}`)).status).toBe(404);
  });
});
