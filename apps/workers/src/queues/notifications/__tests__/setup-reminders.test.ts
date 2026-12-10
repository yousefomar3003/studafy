/**
 * Guided-setup reminder emails (000274) against a real database: the first email a day after a
 * person becomes eligible, nothing twice on a rerun, nothing while they are making progress, and
 * nothing once their checklist is complete, they unsubscribed, the school switched reminders off,
 * or the school is older than SETUP_REMINDER_MAX_SCHOOL_AGE_DAYS. Needs TEST_DATABASE_URL pointing
 * at a fully migrated database, like the billing job tests.
 */

import { DOMAIN_EVENTS } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import { resolveEmail } from "../email/resolve";
import { runSetupReminders } from "../setup-reminders";

import type { Sql, TransactionSql } from "postgres";

const databaseUrl = process.env.TEST_DATABASE_URL;
const enabled = Boolean(databaseUrl);
const jobTest = test.skipIf(!enabled);

const silentLogger = { info: () => undefined, warn: () => undefined };
const DAY = 86_400_000;

let db: Sql | undefined;
let usd = "";
let jo = "";

beforeAll(async () => {
  if (!enabled) return;
  db = postgres(databaseUrl!, { max: 4, ssl: false, prepare: false });
  const [ref] = await db<{ usd: string; jo: string }[]>`
    SELECT (SELECT id::text FROM app.currencies WHERE code = 'USD') AS usd,
           (SELECT id::text FROM app.countries WHERE alpha2_code = 'JO') AS jo
  `;
  usd = ref!.usd;
  jo = ref!.jo;
});

afterAll(async () => {
  await db?.end({ timeout: 5 });
});

async function admin<T>(
  schoolId: string | null,
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  let result: T | undefined;
  await db!.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    if (schoolId) await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    result = await fn(tx);
  });
  return result as T;
}

/** A new school; `ageDays` back-dates its creation. */
async function school(ageDays = 0): Promise<string> {
  const slug = `setup-${crypto.randomUUID().slice(0, 8)}`;
  return admin(null, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.schools (
        slug, name, email, normalized_email, country_id, default_currency_id, created_at, updated_at
      ) VALUES (
        ${slug}, 'Setup School', ${`${slug}@admin.local`}, ${`${slug}@admin.local`},
        ${jo}::uuid, ${usd}::uuid, now() - make_interval(days => ${ageDays}),
        now() - make_interval(days => ${ageDays})
      )
      RETURNING id::text AS id
    `;
    return row!.id;
  });
}

async function person(schoolId: string, roles: string[]): Promise<{ id: string; email: string }> {
  return admin(schoolId, async (tx) => {
    const email = `${crypto.randomUUID().slice(0, 8)}@setup.local`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.users (school_id, email, normalized_email, display_name, status)
      VALUES (${schoolId}::uuid, ${email}, ${email}, 'Setup Person', 'active')
      RETURNING id::text AS id
    `;
    for (const role of roles) {
      await tx`
        INSERT INTO app.user_roles (school_id, user_id, role)
        VALUES (${schoolId}::uuid, ${row!.id}::uuid, ${role}::app.user_role)
      `;
    }
    return { id: row!.id, email };
  });
}

interface ReminderEvent {
  schoolId: string;
  userId: string;
  email: string;
  locale: string;
  doneCount: number;
  totalCount: number;
  nextStepId: string | null;
  unsubscribeToken: string;
}

async function events(schoolId: string): Promise<ReminderEvent[]> {
  return admin(schoolId, async (tx) => {
    const rows = await tx<{ payload: ReminderEvent }[]>`
      SELECT payload FROM app.outbox_events
      WHERE school_id = ${schoolId}::uuid AND event_name = ${DOMAIN_EVENTS.SETUP_REMINDER_EMAIL}
      ORDER BY id
    `;
    return rows.map((row) => row.payload);
  });
}

interface ReminderRow {
  emails_sent: number;
  last_done_count: number;
  progress_at: Date | null;
  unsubscribe_token: string;
}

async function reminderRow(schoolId: string, userId: string): Promise<ReminderRow | undefined> {
  return admin(schoolId, async (tx) => {
    const [row] = await tx<ReminderRow[]>`
      SELECT emails_sent, last_done_count, progress_at, unsubscribe_token
      FROM app.setup_reminders WHERE school_id = ${schoolId}::uuid AND user_id = ${userId}::uuid
    `;
    return row;
  });
}

function run(schoolId: string, at: Date) {
  return runSetupReminders(db!, at, silentLogger, { schoolIds: [schoolId] });
}

describe("setup reminders", () => {
  jobTest("the first email goes out a day after the person became eligible, once", async () => {
    const schoolId = await school();
    const principal = await person(schoolId, ["ORG_ADMIN"]);
    const now = new Date();

    const first = await run(schoolId, now);
    expect(first).toMatchObject({ schools: 1, eligible: 1, sent: 0 });
    expect(first.skipped.notDue).toBe(1);
    const row = await reminderRow(schoolId, principal.id);
    expect(row).toMatchObject({ emails_sent: 0, progress_at: null });
    expect(await events(schoolId)).toHaveLength(0);

    const dayOne = await run(schoolId, new Date(now.getTime() + DAY));
    expect(dayOne.sent).toBe(1);
    const sent = await events(schoolId);
    expect(sent).toHaveLength(1);
    // Exactly the apps/api payload schema for setupGuide.reminderEmail.
    expect(sent[0]).toEqual({
      schoolId,
      userId: principal.id,
      email: principal.email,
      locale: "en",
      doneCount: 0,
      totalCount: 11,
      nextStepId: "school_profile",
      unsubscribeToken: row!.unsubscribe_token,
    });
    expect((await reminderRow(schoolId, principal.id))!.emails_sent).toBe(1);
    // The email dispatcher renders it: straight to the step, unsubscribe token in the fragment.
    const email = resolveEmail(
      {
        id: "1",
        school_id: schoolId,
        event_name: DOMAIN_EVENTS.SETUP_REMINDER_EMAIL,
        payload: sent[0] as unknown as Record<string, unknown>,
        created_at: now.toISOString(),
      },
      { frontendUrl: "https://app.studafy.test", schoolName: "Setup School" },
    );
    expect(email.template).toBe("setup-reminder");
    expect(email.recipient).toBe(principal.email);
    expect(email.content.text).toContain("https://app.studafy.test/portal/admin/settings");
    expect(email.content.text).toContain(
      `https://app.studafy.test/setup-reminders/unsubscribe#token=${row!.unsubscribe_token}`,
    );

    // A rerun the same day, or an hour later, sends nothing twice.
    const rerun = await run(schoolId, new Date(now.getTime() + DAY + 3_600_000));
    expect(rerun.sent).toBe(0);
    expect(rerun.skipped.notDue).toBe(1);
    expect(await events(schoolId)).toHaveLength(1);
  });

  jobTest("one email per person, covering every setup role they hold", async () => {
    const schoolId = await school();
    await person(schoolId, ["ORG_ADMIN", "FINANCE", "INSTRUCTOR"]);
    await person(schoolId, ["INSTRUCTOR"]);
    const now = new Date();
    await run(schoolId, now);
    const result = await run(schoolId, new Date(now.getTime() + DAY));
    expect(result).toMatchObject({ eligible: 1, sent: 1 });
    const [event] = await events(schoolId);
    // 11 school admin steps + 4 finance steps (Student AI billing does not apply here). The
    // FINANCE role itself ticks the school admin's "finance_access" step.
    expect(event).toMatchObject({ totalCount: 15, doneCount: 1, nextStepId: "school_profile" });
  });

  jobTest("waits while the person made progress in the last 48 hours", async () => {
    const schoolId = await school();
    const principal = await person(schoolId, ["ORG_ADMIN"]);
    const now = new Date();
    await run(schoolId, now);

    // The school marks a skippable step as not needed: done + skipped goes up.
    await admin(
      schoolId,
      (tx) => tx`
        INSERT INTO app.school_setup_skips (school_id, step_id, skipped_by)
        VALUES (${schoolId}::uuid, 'finance_access', ${principal.id}::uuid)
      `,
    );
    const dayOne = await run(schoolId, new Date(now.getTime() + DAY));
    expect(dayOne.sent).toBe(0);
    expect(dayOne.skipped.recentProgress).toBe(1);
    const row = await reminderRow(schoolId, principal.id);
    expect(row!.last_done_count).toBe(1);
    expect(row!.progress_at).not.toBeNull();

    expect((await run(schoolId, new Date(now.getTime() + 2 * DAY))).skipped.recentProgress).toBe(1);
    expect(await events(schoolId)).toHaveLength(0);

    // 48 hours after the progress, the reminder goes out, counting the skipped step as finished.
    const later = await run(schoolId, new Date(now.getTime() + 3 * DAY));
    expect(later.sent).toBe(1);
    expect((await events(schoolId))[0]).toMatchObject({ doneCount: 1, totalCount: 11 });
  });

  jobTest("stops once the person's checklist is complete", async () => {
    const schoolId = await school();
    const finance = await person(schoolId, ["FINANCE"]);
    const now = new Date();
    await run(schoolId, now);
    expect((await run(schoolId, new Date(now.getTime() + DAY))).sent).toBe(1);
    expect((await events(schoolId))[0]).toMatchObject({
      totalCount: 4,
      nextStepId: "fee_structure",
    });

    // Fee structure, a fee schedule, an invoice; discounts marked not needed.
    await admin(schoolId, async (tx) => {
      const studentUser = await tx<{ id: string }[]>`
        INSERT INTO app.users (school_id, email, normalized_email, status)
        VALUES (${schoolId}::uuid, ${`${crypto.randomUUID().slice(0, 8)}@student.local`},
                ${`${crypto.randomUUID().slice(0, 8)}@student.local`}, 'active')
        RETURNING id::text AS id
      `;
      const [student] = await tx<{ id: string }[]>`
        INSERT INTO app.students (school_id, user_id, admission_number, first_name, last_name, status)
        VALUES (${schoolId}::uuid, ${studentUser[0]!.id}::uuid, 'ADM-1', 'Amina', 'Tazi', 'enrolled')
        RETURNING id::text AS id
      `;
      await tx`
        INSERT INTO app.fee_structure_cache (
          school_id, currency_id, erpnext_docname, erpnext_status, title, total_amount_minor,
          last_synced_at
        ) VALUES (${schoolId}::uuid, ${usd}::uuid, 'FS-1', 'Submitted', 'Fees', 1000, now())
      `;
      await tx`
        INSERT INTO app.fee_schedule_cache (
          school_id, currency_id, erpnext_docname, erpnext_status, title, total_amount_minor,
          last_synced_at
        ) VALUES (${schoolId}::uuid, ${usd}::uuid, 'SCH-1', 'Submitted', 'Term 1', 1000, now())
      `;
      await tx`
        INSERT INTO app.invoice_cache (
          school_id, student_id, currency_id, erpnext_docname, erpnext_status, total_amount_minor,
          outstanding_amount_minor, issued_date, last_synced_at
        ) VALUES (${schoolId}::uuid, ${student!.id}::uuid, ${usd}::uuid, 'INV-1', 'Unpaid', 1000,
                  1000, current_date, now())
      `;
      await tx`
        INSERT INTO app.school_setup_skips (school_id, step_id, skipped_by)
        VALUES (${schoolId}::uuid, 'discounts', ${finance.id}::uuid)
      `;
    });

    const later = await run(schoolId, new Date(now.getTime() + 30 * DAY));
    expect(later.sent).toBe(0);
    expect(later.skipped.complete).toBe(1);
    expect(await events(schoolId)).toHaveLength(1);
    expect((await reminderRow(schoolId, finance.id))!.last_done_count).toBe(4);
  });

  jobTest("stops once the person unsubscribed", async () => {
    const schoolId = await school();
    const principal = await person(schoolId, ["PRINCIPAL"]);
    const now = new Date();
    await run(schoolId, now);
    await admin(
      schoolId,
      (tx) => tx`
        UPDATE app.setup_reminders SET unsubscribed_at = now()
        WHERE school_id = ${schoolId}::uuid AND user_id = ${principal.id}::uuid
      `,
    );
    const result = await run(schoolId, new Date(now.getTime() + DAY));
    expect(result.sent).toBe(0);
    expect(result.skipped.unsubscribed).toBe(1);
    expect(await events(schoolId)).toHaveLength(0);
  });

  jobTest("stops after 8 reminders", async () => {
    const schoolId = await school();
    const principal = await person(schoolId, ["PRINCIPAL"]);
    const now = new Date();
    await run(schoolId, now);
    await admin(
      schoolId,
      (tx) => tx`
        UPDATE app.setup_reminders SET emails_sent = 8, last_sent_at = now()
        WHERE school_id = ${schoolId}::uuid AND user_id = ${principal.id}::uuid
      `,
    );
    const result = await run(schoolId, new Date(now.getTime() + 60 * DAY));
    expect(result.sent).toBe(0);
    expect(result.skipped.maxSent).toBe(1);
  });

  jobTest("sends nothing at a school that switched the reminders off", async () => {
    const schoolId = await school();
    const principal = await person(schoolId, ["ORG_ADMIN"]);
    await admin(
      schoolId,
      (tx) => tx`
        INSERT INTO app.school_settings (school_id, setup_reminders_enabled)
        VALUES (${schoolId}::uuid, false)
      `,
    );
    const now = new Date();
    await run(schoolId, now);
    const result = await run(schoolId, new Date(now.getTime() + DAY));
    expect(result).toMatchObject({ schools: 0, eligible: 0, sent: 0 });
    expect(result.skippedSchools.disabled).toBe(1);
    expect(await reminderRow(schoolId, principal.id)).toBeUndefined();
    expect(await events(schoolId)).toHaveLength(0);
  });

  jobTest("a person who uses the app in Arabic gets the email in Arabic", async () => {
    const schoolId = await school();
    const arabic = await person(schoolId, ["ORG_ADMIN"]);
    const english = await person(schoolId, ["PRINCIPAL"]);
    // What the app saves when this person switches it to Arabic (000273).
    await admin(
      schoolId,
      (tx) => tx`
        INSERT INTO app.user_notification_settings (user_id, school_id, locale)
        VALUES (${arabic.id}::uuid, ${schoolId}::uuid, 'ar')
      `,
    );
    const now = new Date();
    await run(schoolId, now);
    await run(schoolId, new Date(now.getTime() + DAY));
    const sent = await events(schoolId);
    expect(sent.find((event) => event.userId === arabic.id)?.locale).toBe("ar");
    expect(sent.find((event) => event.userId === english.id)?.locale).toBe("en");
  });

  jobTest("a school older than 90 days gets no reminders", async () => {
    const schoolId = await school(100);
    const principal = await person(schoolId, ["ORG_ADMIN"]);
    const now = new Date();
    await run(schoolId, now);
    const result = await run(schoolId, new Date(now.getTime() + DAY));
    expect(result).toMatchObject({ schools: 0, sent: 0 });
    expect(result.skippedSchools.tooOld).toBe(1);
    expect(await reminderRow(schoolId, principal.id)).toBeUndefined();
  });
});
