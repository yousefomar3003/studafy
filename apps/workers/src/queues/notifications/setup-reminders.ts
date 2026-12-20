/**
 * Guided-setup reminder emails (000274). Daily, per school:
 *
 *   1. Skip the school when it switched the reminders off (school_settings.setup_reminders_enabled;
 *      no settings row means on), when it is older than SETUP_REMINDER_MAX_SCHOOL_AGE_DAYS, when it
 *      is suspended or archived, or when it is the platform or an app-review tenant.
 *   2. Read once which steps the school's data shows done (app.school_setup_done_steps()), which do
 *      not apply (app.school_setup_not_applicable_steps()) and which it skipped. Steps added to the
 *      checklist after the school was created (@studafy/setup-guide `stepsAddedAfter`) are left
 *      out too: a school that finished the checklist it started with is not emailed again because
 *      a step was added. They still show in the app's setup guide.
 *   3. For every active, not archived person with an email holding ORG_ADMIN, PRINCIPAL or FINANCE:
 *      their progress across all their checklists (@studafy/setup-guide `summarize` + `totals`), so
 *      a person with two roles gets one email covering both. A school admin who chose to do the
 *      principal's or the finance part themselves is reminded about those lists too (guide v2,
 *      `effectiveRoles`), except at a school created before guide v2 shipped (GUIDE_V2_ADDED_ON):
 *      there, skipping the finance step under the old guide only meant "not needed", and it must
 *      not suddenly bring a list of finance steps into the emails. Extra (optional) steps are never
 *      counted.
 *   4. Keep their app.setup_reminders row (created here, INSERT ... ON CONFLICT DO NOTHING, the first
 *      time their checklist is unfinished): when done + skipped went up since the last look,
 *      progress_at is now.
 *   5. Stop for good once their checklist is complete, they unsubscribed, or 8 reminders went out.
 *      Otherwise send when setupReminderPace says one is due (setup-reminder-pace.ts): day 1, 3 and
 *      7 after first_eligible_at, then weekly; never within 2 days of the last one or 48 hours of
 *      progress.
 *
 * Sending is writing one `setupGuide.reminderEmail` outbox event; the email dispatcher renders it
 * (templates.ts renderSetupReminderEmail), checks the suppression list and sends it once. The row is
 * locked (FOR UPDATE) and its emails_sent / last_sent_at advanced in the transaction that writes the
 * event, so a re-run the same day, or two workers at once, send nothing twice. Each school runs in
 * its own system tenant transaction: one school's failure is logged and does not stop the others.
 */

import { DOMAIN_EVENTS } from "@studafy/constants";
import {
  GUIDE_V2_ADDED_ON,
  SETUP_ROLES,
  stepsAddedAfter,
  summarize,
  totals,
} from "@studafy/setup-guide";

import { withSystemTenantTx } from "../../db/tenant-tx";

import { setupReminderPace } from "./setup-reminder-pace";
import { recipientLocale } from "./templates/renderer";

import type { Sql, TransactionSql } from "postgres";

const DAY_MS = 86_400_000;

/**
 * Only schools created within this many days get setup reminders. The reminders are for a school
 * being set up; a school that has run on Studafy for months has long finished whatever it intends
 * to, and must not get a burst of "finish setting up" emails the day this feature ships.
 */
export const SETUP_REMINDER_MAX_SCHOOL_AGE_DAYS = 90;

/** Schools created from this moment on get guide v2's covered roles in their emails. */
const GUIDE_V2_SHIPPED_AT = Date.parse(`${GUIDE_V2_ADDED_ON}T00:00:00Z`);

export interface SetupRemindersLogger {
  info(fields: Record<string, unknown>, msg: string): void;
  warn(fields: Record<string, unknown>, msg: string): void;
}

export interface SetupRemindersResult {
  /** Schools looked at (after the age and status filters). */
  schools: number;
  /** Schools not looked at, by reason. */
  skippedSchools: { disabled: number; tooOld: number; inactive: number };
  /** People with a setup role and an email in the schools looked at. */
  eligible: number;
  /** Reminder emails queued for the email dispatcher. */
  sent: number;
  /** People not emailed this run, by reason. */
  skipped: {
    complete: number;
    unsubscribed: number;
    maxSent: number;
    recentProgress: number;
    notDue: number;
  };
  failedSchools: number;
}

interface Candidate {
  user_id: string;
  email: string;
  roles: string[];
}

interface ReminderRow {
  first_eligible_at: Date;
  emails_sent: number;
  last_sent_at: Date | null;
  last_done_count: number;
  progress_at: Date | null;
  unsubscribe_token: string;
  unsubscribed_at: Date | null;
}

/** The armed school's switch; a school that never saved its settings has the default (on). */
async function remindersEnabled(tx: TransactionSql): Promise<boolean> {
  const [row] = await tx<{ enabled: boolean | null }[]>`
    SELECT setup_reminders_enabled AS enabled FROM app.school_settings
    WHERE school_id = current_setting('app.school_id')::uuid
  `;
  return row?.enabled ?? true;
}

/** Everyone in the armed school who has a setup checklist and can be emailed. */
async function candidates(tx: TransactionSql): Promise<Candidate[]> {
  return tx<Candidate[]>`
    SELECT u.id::text AS user_id, u.normalized_email AS email,
           array_agg(DISTINCT ur.role::text ORDER BY ur.role::text) AS roles
    FROM app.users AS u
    JOIN app.user_roles AS ur ON ur.user_id = u.id AND ur.school_id = u.school_id
    WHERE u.school_id = current_setting('app.school_id')::uuid
      AND u.status = 'active'
      AND u.archived_at IS NULL
      AND u.deletion_requested_at IS NULL
      AND u.normalized_email IS NOT NULL
      AND ur.role::text = ANY(${[...SETUP_ROLES]}::text[])
    GROUP BY u.id, u.normalized_email
    ORDER BY u.id
  `;
}

/**
 * One person's reminder: keep their row, then send if due. Returns what happened, for the summary.
 */
async function remindPerson(
  tx: TransactionSql,
  schoolId: string,
  person: Candidate,
  school: { done: string[]; skips: string[]; notApplicable: string[]; coverRoles: boolean },
  now: Date,
): Promise<"sent" | keyof SetupRemindersResult["skipped"]> {
  const progress = totals(
    summarize(school.done, school.skips, person.roles, {
      notApplicableIds: school.notApplicable,
      coverRoles: school.coverRoles,
    }),
  );
  const doneCount = progress.done + progress.skipped;
  const complete = progress.complete || progress.total === 0;

  // The row is created the first time the person's checklist is unfinished; that is when their
  // reminder schedule starts. Its count starts at what is done now, so this is not "progress".
  if (!complete) {
    await tx`
      INSERT INTO app.setup_reminders (school_id, user_id, first_eligible_at, last_done_count)
      VALUES (${schoolId}::uuid, ${person.user_id}::uuid, ${now}, ${doneCount})
      ON CONFLICT ON CONSTRAINT pk_setup_reminders DO NOTHING
    `;
  }

  // Locked so a second run at the same time waits here and then sees this run's update.
  const [row] = await tx<ReminderRow[]>`
    SELECT first_eligible_at, emails_sent, last_sent_at, last_done_count, progress_at,
           unsubscribe_token, unsubscribed_at
    FROM app.setup_reminders
    WHERE school_id = ${schoolId}::uuid AND user_id = ${person.user_id}::uuid
    FOR UPDATE
  `;
  if (!row) return "complete";

  let progressAt = row.progress_at;
  if (doneCount !== row.last_done_count) {
    // Only a rise is progress; a fall (a step's data removed) just keeps the count true.
    const rose = doneCount > row.last_done_count;
    if (rose) progressAt = now;
    await tx`
      UPDATE app.setup_reminders
      SET last_done_count = ${doneCount},
          progress_at = ${rose ? now : row.progress_at},
          updated_at = GREATEST(CURRENT_TIMESTAMP, updated_at)
      WHERE school_id = ${schoolId}::uuid AND user_id = ${person.user_id}::uuid
    `;
  }

  if (complete) return "complete";
  if (row.unsubscribed_at) return "unsubscribed";

  const decision = setupReminderPace(
    {
      firstEligibleAt: row.first_eligible_at,
      emailsSent: row.emails_sent,
      lastSentAt: row.last_sent_at,
      progressAt,
    },
    now,
  );
  if (!decision.send) {
    if (decision.reason === "max_sent") return "maxSent";
    if (decision.reason === "recent_progress") return "recentProgress";
    return "notDue";
  }

  const locale = (await recipientLocale(tx, person.user_id)) === "ar" ? "ar" : "en";
  // Exactly the apps/api schema for this event (lib/events/schemas.ts).
  const payload = {
    schoolId,
    userId: person.user_id,
    email: person.email,
    locale,
    doneCount,
    totalCount: progress.total,
    nextStepId: progress.nextStep?.id ?? null,
    unsubscribeToken: row.unsubscribe_token,
  };
  await tx`
    INSERT INTO app.outbox_events (school_id, event_name, payload)
    VALUES (${schoolId}::uuid, ${DOMAIN_EVENTS.SETUP_REMINDER_EMAIL}, ${tx.json(payload)})
  `;
  await tx`
    UPDATE app.setup_reminders
    SET emails_sent = emails_sent + 1, last_sent_at = ${now},
        updated_at = GREATEST(CURRENT_TIMESTAMP, updated_at)
    WHERE school_id = ${schoolId}::uuid AND user_id = ${person.user_id}::uuid
  `;
  return "sent";
}

export async function runSetupReminders(
  sql: Sql,
  now: Date,
  log: SetupRemindersLogger,
  options: { schoolIds?: readonly string[] } = {},
): Promise<SetupRemindersResult> {
  // app.schools has no tenant isolation; every per-school read below runs in that school's scope.
  const allSchools = await sql<
    {
      id: string;
      created_at: Date;
      status: string;
      is_platform_tenant: boolean;
      is_review_tenant: boolean;
    }[]
  >`
    SELECT id::text AS id, created_at, status::text AS status, is_platform_tenant, is_review_tenant
    FROM app.schools
    ORDER BY id
  `;
  const listed = options.schoolIds
    ? allSchools.filter((school) => options.schoolIds!.includes(school.id))
    : allSchools;

  const result: SetupRemindersResult = {
    schools: 0,
    skippedSchools: { disabled: 0, tooOld: 0, inactive: 0 },
    eligible: 0,
    sent: 0,
    skipped: { complete: 0, unsubscribed: 0, maxSent: 0, recentProgress: 0, notDue: 0 },
    failedSchools: 0,
  };
  const oldestCreatedAt = now.getTime() - SETUP_REMINDER_MAX_SCHOOL_AGE_DAYS * DAY_MS;

  for (const school of listed) {
    if (
      school.is_platform_tenant ||
      school.is_review_tenant ||
      school.status === "suspended" ||
      school.status === "archived"
    ) {
      result.skippedSchools.inactive += 1;
      continue;
    }
    if (school.created_at.getTime() < oldestCreatedAt) {
      result.skippedSchools.tooOld += 1;
      continue;
    }

    try {
      // Counted into the result only once the school's transaction commits.
      const outcome = await withSystemTenantTx(sql, { schoolId: school.id }, async (tx) => {
        if (!(await remindersEnabled(tx))) return null;

        const [steps] = await tx<{ done: string[]; not_applicable: string[] }[]>`
          SELECT app.school_setup_done_steps() AS done,
                 app.school_setup_not_applicable_steps() AS not_applicable
        `;
        const skips = await tx<{ step_id: string }[]>`
          SELECT step_id FROM app.school_setup_skips
          WHERE school_id = current_setting('app.school_id')::uuid
        `;
        const facts = {
          done: steps?.done ?? [],
          notApplicable: [...(steps?.not_applicable ?? []), ...stepsAddedAfter(school.created_at)],
          skips: skips.map((row) => row.step_id),
          coverRoles: school.created_at.getTime() >= GUIDE_V2_SHIPPED_AT,
        };

        const counts = {
          eligible: 0,
          sent: 0,
          skipped: { complete: 0, unsubscribed: 0, maxSent: 0, recentProgress: 0, notDue: 0 },
        };
        for (const person of await candidates(tx)) {
          counts.eligible += 1;
          const what = await remindPerson(tx, school.id, person, facts, now);
          if (what === "sent") counts.sent += 1;
          else counts.skipped[what] += 1;
        }
        return counts;
      });

      if (outcome === null) {
        result.skippedSchools.disabled += 1;
        continue;
      }
      result.schools += 1;
      result.eligible += outcome.eligible;
      result.sent += outcome.sent;
      const { skipped } = outcome;
      result.skipped = {
        complete: result.skipped.complete + skipped.complete,
        unsubscribed: result.skipped.unsubscribed + skipped.unsubscribed,
        maxSent: result.skipped.maxSent + skipped.maxSent,
        recentProgress: result.skipped.recentProgress + skipped.recentProgress,
        notDue: result.skipped.notDue + skipped.notDue,
      };
    } catch (err) {
      result.failedSchools += 1;
      log.warn({ err, school_id: school.id }, "setup reminders failed for school");
    }
  }

  log.info({ ...result }, "setup reminders complete");
  return result;
}
