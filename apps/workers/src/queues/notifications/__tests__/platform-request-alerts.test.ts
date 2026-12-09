/**
 * Alerts to Studafy's staff when a school asks to take part (000277), against a real database:
 *
 *   - a new sign-up application: an in-app notice to every active super admin (the email
 *     dispatcher's `staff` stream) and the onboarding inbox email (its `team` stream);
 *   - a licence change request (`licenseChangeRequest.created`): an in-app notice to every active
 *     super admin (the outbox notify consumer) and the onboarding inbox email (the email dispatcher).
 *
 * Each happens once: re-running a consumer, or retrying after a failed send, writes no second
 * notice and sends no second email. Needs a migrated TEST_DATABASE_URL. The database is shared with
 * other suites, so every assertion is about the schools, people and rows this file seeded.
 */

import { DOMAIN_EVENTS, NOTIFICATION_TYPES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import { processSchool } from "../email/dispatcher";
import { loadPlatformInbox } from "../email/resolve";
import { processSchoolApplications } from "../email/school-applications";
import { notifySchoolEvents } from "../school-events";

import type { EmailDispatcherContext } from "../email/dispatcher";
import type { EmailSender, OutboundEmail } from "../email/sender";
import type { Sql, TransactionSql } from "postgres";

const databaseUrl = process.env.TEST_DATABASE_URL;
const dbTest = test.skipIf(!databaseUrl);

const silentLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

let db: Sql | undefined;
let jo = "";
let usd = "";
let inbox = "";
/** The platform school, its active super admin, and a suspended one who must hear nothing. */
let hq = { schoolId: "", superAdmin: "", suspendedAdmin: "" };
/** A customer school and the admin who asks for the change. */
let customer = { schoolId: "", admin: "" };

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

async function school(name: string): Promise<string> {
  const slug = `alerts-${crypto.randomUUID().slice(0, 8)}`;
  return admin(null, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.schools (slug, name, email, normalized_email, country_id, default_currency_id)
      VALUES (${slug}, ${name}, ${`${slug}@admin.local`}, ${`${slug}@admin.local`}, ${jo}::uuid, ${usd}::uuid)
      RETURNING id::text AS id
    `;
    return row!.id;
  });
}

async function user(schoolId: string, role: string, status = "active"): Promise<string> {
  return admin(schoolId, async (tx) => {
    const email = `${crypto.randomUUID().slice(0, 8)}@alerts.local`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.users (school_id, email, normalized_email, display_name, status)
      VALUES (${schoolId}::uuid, ${email}, ${email}, 'Alerts User', ${status})
      RETURNING id::text AS id
    `;
    await tx`
      INSERT INTO app.user_roles (school_id, user_id, role)
      VALUES (${schoolId}::uuid, ${row!.id}::uuid, ${role}::app.user_role)
    `;
    return row!.id;
  });
}

beforeAll(async () => {
  if (!databaseUrl) return;
  db = postgres(databaseUrl, { max: 4, ssl: false, prepare: false });
  const [ref] = await db<{ usd: string; jo: string }[]>`
    SELECT (SELECT id::text FROM app.currencies WHERE code = 'USD') AS usd,
           (SELECT id::text FROM app.countries WHERE alpha2_code = 'JO') AS jo
  `;
  usd = ref!.usd;
  jo = ref!.jo;
  inbox = (await admin(null, (tx) => loadPlatformInbox(tx))) ?? "";

  const home = await school("Studafy HQ (alerts)");
  // Only a platform school may hold SUPER_ADMIN (000185).
  await admin(
    null,
    (tx) => tx`UPDATE app.schools SET is_platform_tenant = true WHERE id = ${home}::uuid`,
  );
  hq = {
    schoolId: home,
    superAdmin: await user(home, "SUPER_ADMIN"),
    suspendedAdmin: await user(home, "SUPER_ADMIN", "suspended"),
  };
  const asking = await school("Amman Academy (alerts)");
  customer = { schoolId: asking, admin: await user(asking, "ORG_ADMIN") };
});

afterAll(async () => {
  await db?.end({ timeout: 5 });
});

/** A sender that fails the onboarding inbox while `failing` is set; records every attempt. */
function stubSender() {
  const attempts: OutboundEmail[] = [];
  const state = { failing: false };
  const sender: EmailSender = {
    send: async (email) => {
      attempts.push(email);
      if (state.failing) {
        const err = new Error("connect ETIMEDOUT");
        err.name = "ETIMEDOUT";
        throw err;
      }
      return { messageId: `msg-${crypto.randomUUID()}`, dryRun: false };
    },
  };
  return { sender, attempts, state };
}

function context(sender: EmailSender): EmailDispatcherContext {
  return {
    db: db!,
    sender,
    limiter: { wait: async () => undefined },
    config: { batchSize: 100, pollIntervalMs: 1_000, ratePerSecond: 100, frontendUrl: "http://x" },
    logger: silentLogger,
  };
}

interface NoticeRow {
  user_id: string;
  notification_type: string;
  title: string;
  body: string;
  metadata: Record<string, string>;
}

/** Every notice of `type` in the platform school whose metadata names `key` = `value`. */
async function notices(type: string, key: string, value: string): Promise<NoticeRow[]> {
  return admin(
    hq.schoolId,
    (tx) => tx<NoticeRow[]>`
      SELECT user_id::text AS user_id, notification_type::text AS notification_type, title, body,
             metadata
      FROM app.notifications
      WHERE school_id = ${hq.schoolId}::uuid
        AND notification_type = ${type}::app.notification_type
        AND metadata ->> ${key} = ${value}
    `,
  );
}

async function seedApplication(schoolName: string): Promise<string> {
  return admin(null, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.school_applications (
        provider, provider_subject, applicant_email, applicant_name, applicant_phone, school_name,
        country_id, default_currency_id, city, address, proof_storage_key, proof_file_name,
        proof_content_type, proof_size_bytes
      ) VALUES (
        'google', ${crypto.randomUUID()}, ${`${crypto.randomUUID().slice(0, 8)}@owner.local`},
        'Lina Haddad', '+962700000000', ${schoolName}, ${jo}::uuid, ${usd}::uuid, 'Amman',
        '1 Rainbow St', ${`permanent/school-applications/${crypto.randomUUID()}.pdf`}, 'deed.pdf',
        'application/pdf', 1024
      )
      RETURNING id::text AS id
    `;
    return row!.id;
  });
}

async function application(id: string) {
  const [row] = await admin(
    null,
    (tx) => tx<
      {
        staff_alerted_at: Date | null;
        team_notified_at: Date | null;
        staff_alert_attempts: number;
      }[]
    >`
      SELECT staff_alerted_at, team_notified_at, staff_alert_attempts
      FROM app.school_applications WHERE id = ${id}::uuid
    `,
  );
  return row!;
}

/** The outbox row createChangeRequest writes (apps/api/src/modules/licensing/service.ts). */
async function seedChangeRequestEvent(): Promise<{ eventId: string; requestId: string }> {
  const requestId = crypto.randomUUID();
  const eventId = await admin(customer.schoolId, async (tx) => {
    const payload = {
      schoolId: customer.schoolId,
      requestId,
      requestedByUserId: customer.admin,
      note: "We need 40 more student seats\nfrom January",
      studentSeats: 240,
      teacherSeats: null,
      parentSeats: null,
      includeFamilyPlus: null,
      studentTier: null,
      teacherTier: null,
      parentTier: null,
      months: 12,
      startsOn: null,
      paymentPlan: "yearly",
    };
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.outbox_events (school_id, event_name, payload)
      VALUES (${customer.schoolId}::uuid, ${DOMAIN_EVENTS.LICENSE_CHANGE_REQUEST_CREATED},
              ${tx.json(payload)})
      RETURNING id::text AS id
    `;
    return row!.id;
  });
  return { eventId, requestId };
}

async function outboxRow(eventId: string) {
  const [row] = await admin(
    customer.schoolId,
    (tx) => tx<
      {
        notify_dispatched_at: Date | null;
        email_dispatched_at: Date | null;
        email_attempts: number;
      }[]
    >`
      SELECT notify_dispatched_at, email_dispatched_at, email_attempts
      FROM app.outbox_events WHERE id = ${eventId}
    `,
  );
  return row!;
}

async function deliveries(
  eventId: string,
): Promise<{ recipient: string; template: string; status: string }[]> {
  return admin(
    customer.schoolId,
    (tx) => tx<{ recipient: string; template: string; status: string }[]>`
      SELECT recipient, template::text AS template, status::text AS status
      FROM app.email_deliveries WHERE outbox_event_id = ${eventId}
    `,
  ).then((rows) => [...rows]);
}

describe("a new school application", () => {
  dbTest("alerts every active super admin in-app and emails the onboarding inbox", async () => {
    expect(inbox).not.toBe("");
    const schoolName = `Rainbow School ${crypto.randomUUID().slice(0, 6)}`;
    const id = await seedApplication(schoolName);
    const { sender, attempts } = stubSender();

    await processSchoolApplications(context(sender));

    const alerts = await notices(
      NOTIFICATION_TYPES.SCHOOL_APPLICATION_SUBMITTED,
      "application_id",
      id,
    );
    expect(alerts.map((row) => row.user_id)).toEqual([hq.superAdmin]);
    expect(alerts[0]!.title).toBe(`New school application: ${schoolName}`);
    expect(alerts[0]!.body).toContain("Lina Haddad");
    expect(alerts[0]!.body).toContain("(Amman, Jordan)");
    expect(alerts[0]!.metadata.route).toBe(`/portal/platform/applications/${id}`);

    const emails = attempts.filter((email) => email.subject.includes(schoolName));
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe(inbox);

    const row = await application(id);
    expect(row.staff_alerted_at).not.toBeNull();
    expect(row.team_notified_at).not.toBeNull();
  });

  dbTest("a retry after the inbox send failed writes no second alert or email", async () => {
    const schoolName = `Cedar School ${crypto.randomUUID().slice(0, 6)}`;
    const id = await seedApplication(schoolName);
    const { sender, attempts, state } = stubSender();

    // The mail provider is down: the email stream throws to be retried next cycle, but the in-app
    // alert, which needs no provider, has already gone out and been stamped.
    state.failing = true;
    await expect(processSchoolApplications(context(sender))).rejects.toThrow("ETIMEDOUT");
    expect(
      await notices(NOTIFICATION_TYPES.SCHOOL_APPLICATION_SUBMITTED, "application_id", id),
    ).toHaveLength(1);
    expect((await application(id)).team_notified_at).toBeNull();

    // Next cycle, twice over: the email goes once and the alert is not repeated.
    state.failing = false;
    await processSchoolApplications(context(sender));
    await processSchoolApplications(context(sender));

    expect(
      await notices(NOTIFICATION_TYPES.SCHOOL_APPLICATION_SUBMITTED, "application_id", id),
    ).toHaveLength(1);
    const sent = attempts.filter((email) => email.subject.includes(schoolName));
    // One failed attempt, one successful send, nothing after.
    expect(sent).toHaveLength(2);
    const row = await application(id);
    expect(row.team_notified_at).not.toBeNull();
    expect(row.staff_alert_attempts).toBe(0);
  });
});

describe("a licence change request", () => {
  dbTest("alerts every active super admin in-app, once", async () => {
    const { eventId, requestId } = await seedChangeRequestEvent();

    const first = await notifySchoolEvents(db!, customer.schoolId, 50);
    expect(first.events).toBeGreaterThanOrEqual(1);
    // Re-running the consumer finds the event already stamped.
    await notifySchoolEvents(db!, customer.schoolId, 50);

    const alerts = await notices(
      NOTIFICATION_TYPES.LICENSE_CHANGE_REQUESTED,
      "request_id",
      requestId,
    );
    expect(alerts.map((row) => row.user_id)).toEqual([hq.superAdmin]);
    expect(alerts[0]!.title).toBe("Amman Academy (alerts) asked for a licence change");
    // The note is flattened to one line for the notice.
    expect(alerts[0]!.body).toContain("“We need 40 more student seats from January”");
    expect(alerts[0]!.metadata).toMatchObject({
      kind: "license_change_request",
      school_id: customer.schoolId,
      route: "/portal/platform/licenses",
    });
    // Nobody in the asking school is told: the notice is for Studafy's staff.
    const [inSchool] = await admin(
      customer.schoolId,
      (tx) => tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM app.notifications
        WHERE school_id = ${customer.schoolId}::uuid
          AND notification_type = 'LICENSE_CHANGE_REQUESTED'::app.notification_type
      `,
    );
    expect(inSchool!.n).toBe(0);
    expect((await outboxRow(eventId)).notify_dispatched_at).not.toBeNull();
  });

  dbTest("emails the onboarding inbox once, even when the first send fails", async () => {
    const { eventId } = await seedChangeRequestEvent();
    const { sender, attempts, state } = stubSender();
    const mine = () =>
      attempts.filter((email) => email.idempotencyKey === `outbox-event-${eventId}`);

    state.failing = true;
    await processSchool(context(sender), customer.schoolId);
    expect(mine()).toHaveLength(1);
    let row = await outboxRow(eventId);
    expect(row.email_dispatched_at).toBeNull();
    expect(row.email_attempts).toBe(1);
    expect(await deliveries(eventId)).toEqual([]);

    // The backoff has passed; the provider is back. Two cycles: one send.
    await admin(
      customer.schoolId,
      (tx) => tx`
        UPDATE app.outbox_events SET email_next_attempt_at = CURRENT_TIMESTAMP - interval '1 second'
        WHERE id = ${eventId}
      `,
    );
    state.failing = false;
    await processSchool(context(sender), customer.schoolId);
    await processSchool(context(sender), customer.schoolId);

    expect(mine()).toHaveLength(2);
    expect(mine()[1]!.to).toBe(inbox);
    expect(mine()[1]!.subject).toBe("Licence change request: Amman Academy (alerts)");
    row = await outboxRow(eventId);
    expect(row.email_dispatched_at).not.toBeNull();
    expect(await deliveries(eventId)).toEqual([
      { recipient: inbox, template: "license-change-request", status: "sent" },
    ]);
  });
});
