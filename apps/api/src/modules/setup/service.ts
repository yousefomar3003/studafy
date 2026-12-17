/**
 * The guided setup (000274, @studafy/setup-guide): each school role's checklist, computed from the
 * school's real data, plus skips and the reminder-email switches.
 *
 * Every function runs in a tenant transaction as the caller (withTenantTx). What is done comes from
 * app.school_setup_done_steps(), a SECURITY DEFINER function, so it does not depend on what the
 * caller's role scopes let them read; skips are school-wide rows; the reminder row is the caller's
 * own (setup_reminders_owner).
 */

import { ERROR_CODES } from "@studafy/constants";
import { findSetupStep, summarize } from "@studafy/setup-guide";

import { CodedHttpException } from "../../coded-http-exception";
import { withAppTx } from "../../db/tenant-tx";
import { emitAuditLog } from "../../middleware/auditEmitter";

import type { SetupProgressResponse } from "./schemas";
import type { Database } from "../../db/client";
import type { TransactionSql } from "postgres";

export interface SetupCaller {
  schoolId: string;
  userId: string;
  roles: readonly string[];
}

/** The caller's checklists and both reminder switches. */
export async function getSetupProgress(
  tx: TransactionSql,
  caller: SetupCaller,
): Promise<SetupProgressResponse> {
  const [state] = await tx<
    {
      done: string[];
      not_applicable: string[];
      school_enabled: boolean | null;
      unsubscribed: boolean | null;
    }[]
  >`
    SELECT
      app.school_setup_done_steps() AS done,
      app.school_setup_not_applicable_steps() AS not_applicable,
      (SELECT settings.setup_reminders_enabled FROM app.school_settings AS settings
       WHERE settings.school_id = ${caller.schoolId}::uuid) AS school_enabled,
      (SELECT reminder.unsubscribed_at IS NOT NULL FROM app.setup_reminders AS reminder
       WHERE reminder.school_id = ${caller.schoolId}::uuid
         AND reminder.user_id = ${caller.userId}::uuid) AS unsubscribed
  `;
  const skips = await tx<{ step_id: string }[]>`
    SELECT step_id FROM app.school_setup_skips WHERE school_id = ${caller.schoolId}::uuid
  `;
  // "212 of 300" for the steps measured over people (app.school_setup_step_counts, 000277).
  const counts = new Map(
    (
      await tx<{ step_id: string; done_count: number; total_count: number }[]>`
        SELECT step_id, done_count, total_count FROM app.school_setup_step_counts()
      `
    ).map((row) => [row.step_id, { done: row.done_count, total: row.total_count }]),
  );

  const sections = summarize(
    state?.done ?? [],
    skips.map((row) => row.step_id),
    caller.roles,
    { notApplicableIds: state?.not_applicable ?? [] },
  );

  return {
    sections: sections.map((section) => ({
      role: section.role,
      done: section.done,
      skipped: section.skipped,
      total: section.total,
      complete: section.complete,
      next_step_id: section.nextStep?.id ?? null,
      steps: section.steps.map((step) => ({
        id: step.id,
        order: step.order,
        path: step.path,
        skippable: step.skippable,
        status: step.status,
        title: { en: step.title.en, ar: step.title.ar },
        why: { en: step.why.en, ar: step.why.ar },
        waiting_on: step.waitingOn.map((required) => ({
          id: required.id,
          role: required.role,
          path: required.path,
          title: { en: required.title.en, ar: required.title.ar },
        })),
        counts: counts.get(step.id) ?? null,
      })),
    })),
    // No settings row yet: the column's default.
    reminders_enabled: state?.school_enabled ?? true,
    my_reminders_enabled: !(state?.unsubscribed ?? false),
  };
}

/**
 * Mark a skippable step of one of the caller's roles as not needed, or put it back. Unknown and
 * unskippable steps are 404 (there is nothing to skip); a step of a role the caller does not hold
 * is 403. Idempotent: skipping a skipped step changes nothing and writes no audit row.
 */
export async function setSetupStepSkipped(
  tx: TransactionSql,
  caller: SetupCaller,
  stepId: string,
  skipped: boolean,
): Promise<void> {
  const step = findSetupStep(stepId);
  if (!step || !step.skippable) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.RESOURCE_NOT_FOUND,
      "No skippable step with that id",
    );
  }
  if (!caller.roles.includes(step.role)) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.AUTHZ_FORBIDDEN,
      "This step is on another role's checklist",
    );
  }

  const changed = skipped
    ? await tx`
        INSERT INTO app.school_setup_skips (school_id, step_id, skipped_by)
        VALUES (${caller.schoolId}::uuid, ${stepId}, ${caller.userId}::uuid)
        ON CONFLICT (school_id, step_id) DO NOTHING
        RETURNING step_id
      `
    : await tx`
        DELETE FROM app.school_setup_skips
        WHERE school_id = ${caller.schoolId}::uuid AND step_id = ${stepId}
        RETURNING step_id
      `;
  if (changed.length === 0) return;

  await emitAuditLog(tx, {
    action: skipped ? "insert" : "delete",
    targetTable: "school_setup_skips",
    // The row's key is (school, step); the step rides in the values.
    targetId: caller.schoolId,
    oldValues: skipped ? null : { step_id: stepId, skipped: true },
    newValues: skipped ? { step_id: stepId, skipped: true } : null,
  });
}

/** Turn the caller's own setup reminder emails on or off (their app.setup_reminders row). */
export async function setMySetupReminders(
  tx: TransactionSql,
  caller: SetupCaller,
  enabled: boolean,
): Promise<void> {
  const [before] = await tx<{ unsubscribed: boolean }[]>`
    SELECT unsubscribed_at IS NOT NULL AS unsubscribed FROM app.setup_reminders
    WHERE school_id = ${caller.schoolId}::uuid AND user_id = ${caller.userId}::uuid
  `;
  const wasEnabled = !(before?.unsubscribed ?? false);
  if (before && wasEnabled === enabled) return;

  // A new row starts from where the person is now, as the reminder job's own rows do: otherwise
  // the job would count every step already finished as fresh progress and hold the first
  // reminder back 48 hours.
  const progress = before ? null : await getSetupProgress(tx, caller);
  const doneCount =
    progress?.sections.reduce((sum, section) => sum + section.done + section.skipped, 0) ?? 0;

  await tx`
    INSERT INTO app.setup_reminders (school_id, user_id, unsubscribed_at, last_done_count)
    VALUES (
      ${caller.schoolId}::uuid,
      ${caller.userId}::uuid,
      ${enabled ? null : tx`CURRENT_TIMESTAMP`},
      ${doneCount}
    )
    ON CONFLICT (school_id, user_id) DO UPDATE
    SET unsubscribed_at = EXCLUDED.unsubscribed_at,
        updated_at = GREATEST(CURRENT_TIMESTAMP, app.setup_reminders.updated_at)
  `;

  if (wasEnabled === enabled) return;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "setup_reminders",
    targetId: caller.userId,
    oldValues: { enabled: wasEnabled },
    newValues: { enabled, source: "app" },
  });
}

/** The school admin's switch for the whole school's setup reminder emails. */
export async function setSchoolSetupReminders(
  tx: TransactionSql,
  schoolId: string,
  enabled: boolean,
): Promise<void> {
  const [before] = await tx<{ enabled: boolean }[]>`
    SELECT setup_reminders_enabled AS enabled FROM app.school_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  const wasEnabled = before?.enabled ?? true;
  if (before && wasEnabled === enabled) return;

  // updated_at is left alone on purpose: the guided setup reads "the settings were saved"
  // (school_profile) from it, and this switch is not the school profile.
  await tx`
    INSERT INTO app.school_settings (school_id, setup_reminders_enabled)
    VALUES (${schoolId}::uuid, ${enabled})
    ON CONFLICT (school_id) DO UPDATE SET setup_reminders_enabled = EXCLUDED.setup_reminders_enabled
  `;

  if (wasEnabled === enabled) return;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_settings",
    targetId: schoolId,
    oldValues: { setup_reminders_enabled: wasEnabled },
    newValues: { setup_reminders_enabled: enabled },
  });
}

/**
 * Whose reminders an unsubscribe token turns off, across schools (app.resolve_setup_reminder_token,
 * a SECURITY DEFINER lookup run as studafy_app with no school armed). Null for an unknown token.
 */
export async function resolveSetupReminderToken(
  database: Database,
  token: string,
): Promise<{ schoolId: string; userId: string } | null> {
  const [row] = await withAppTx(
    database,
    (tx) => tx<{ school_id: string; user_id: string }[]>`
      SELECT school_id::text, user_id::text FROM app.resolve_setup_reminder_token(${token})
    `,
  );
  return row ? { schoolId: row.school_id, userId: row.user_id } : null;
}

/**
 * Turn reminders off from the email link, in a transaction armed as the person the token belongs
 * to (so the audit row names them). Idempotent: a second click changes nothing.
 */
export async function unsubscribeSetupReminders(
  tx: TransactionSql,
  owner: { schoolId: string; userId: string },
): Promise<void> {
  const changed = await tx`
    UPDATE app.setup_reminders
    SET unsubscribed_at = CURRENT_TIMESTAMP,
        updated_at = GREATEST(CURRENT_TIMESTAMP, updated_at)
    WHERE school_id = ${owner.schoolId}::uuid AND user_id = ${owner.userId}::uuid
      AND unsubscribed_at IS NULL
    RETURNING user_id
  `;
  if (changed.length === 0) return;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "setup_reminders",
    targetId: owner.userId,
    oldValues: { enabled: true },
    newValues: { enabled: false, source: "email_link" },
  });
}
