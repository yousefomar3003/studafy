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
import {
  effectiveRoles,
  findSetupGroup,
  findSetupStep,
  phaseProgress,
  stepsOfGroup,
  summarize,
  totals,
} from "@studafy/setup-guide";

import { CodedHttpException } from "../../coded-http-exception";
import { withAppTx } from "../../db/tenant-tx";
import { emitAuditLog } from "../../middleware/auditEmitter";

import { SETUP_COUNT_KEYS } from "./schemas";

import type { SetupProgressResponse } from "./schemas";
import type { Database } from "../../db/client";
import type { LocalizedText } from "@studafy/setup-guide";
import type { TransactionSql } from "postgres";

export interface SetupCaller {
  schoolId: string;
  userId: string;
  roles: readonly string[];
}

type CountKey = (typeof SETUP_COUNT_KEYS)[number];

/** Which app.school_setup_step_counts() rows each step shows, in order. */
const STEP_COUNT_KEYS: ReadonlyMap<string, readonly CountKey[]> = new Map([
  ["students_parents", ["students_parents", "students_placed"]],
  ["classes", ["classes"]],
]);

const text = (value: LocalizedText) => ({ en: value.en, ar: value.ar });

/** What the school's data shows done, what does not apply, and what it skipped. */
async function guideState(
  tx: TransactionSql,
  schoolId: string,
): Promise<{ done: string[]; notApplicable: string[]; skips: string[] }> {
  const [state] = await tx<{ done: string[]; not_applicable: string[] }[]>`
    SELECT app.school_setup_done_steps() AS done,
           app.school_setup_not_applicable_steps() AS not_applicable
  `;
  const skips = await tx<{ step_id: string }[]>`
    SELECT step_id FROM app.school_setup_skips WHERE school_id = ${schoolId}::uuid
  `;
  return {
    done: state?.done ?? [],
    notApplicable: state?.not_applicable ?? [],
    skips: skips.map((row) => row.step_id),
  };
}

/** The setup roles on the caller's guide: theirs, plus the ones a school admin covers. */
async function rolesOnGuide(tx: TransactionSql, caller: SetupCaller): Promise<Set<string>> {
  const state = await guideState(tx, caller.schoolId);
  return new Set(effectiveRoles(caller.roles, state.done, state.skips).map((entry) => entry.role));
}

/** The caller's checklists, the school's phases, and both reminder switches. */
export async function getSetupProgress(
  tx: TransactionSql,
  caller: SetupCaller,
): Promise<SetupProgressResponse> {
  const state = await guideState(tx, caller.schoolId);
  const [switches] = await tx<
    {
      school_enabled: boolean | null;
      unsubscribed: boolean | null;
      finance_ready: boolean | null;
    }[]
  >`
    SELECT
      (SELECT settings.setup_reminders_enabled FROM app.school_settings AS settings
       WHERE settings.school_id = ${caller.schoolId}::uuid) AS school_enabled,
      (SELECT reminder.unsubscribed_at IS NOT NULL FROM app.setup_reminders AS reminder
       WHERE reminder.school_id = ${caller.schoolId}::uuid
         AND reminder.user_id = ${caller.userId}::uuid) AS unsubscribed,
      -- The finance books are ready once the school's ERPNext site is (the credential resolver
      -- marks it completed the first time the site answers).
      (SELECT site.status = 'completed' FROM app.erpnext_site_configs AS site
       WHERE site.school_id = ${caller.schoolId}::uuid) AS finance_ready
  `;
  // "212 of 300" for the steps measured over people or subjects (app.school_setup_step_counts).
  const counts = new Map(
    (
      await tx<{ step_id: string; done_count: number; total_count: number }[]>`
        SELECT step_id, done_count, total_count FROM app.school_setup_step_counts()
      `
    ).map((row) => [row.step_id, { done: row.done_count, total: row.total_count }]),
  );
  const countsFor = (stepId: string) =>
    (STEP_COUNT_KEYS.get(stepId) ?? []).flatMap((key) => {
      const row = counts.get(key);
      return row ? [{ key, done: row.done, total: row.total }] : [];
    });

  const options = { notApplicableIds: state.notApplicable };
  const sections = summarize(state.done, state.skips, caller.roles, options);
  const { phases, currentPhase } = phaseProgress(state.done, state.skips, options);

  return {
    sections: sections.map((section) => ({
      role: section.role,
      covered_by: section.coveredBy,
      done: section.done,
      skipped: section.skipped,
      total: section.total,
      complete: section.complete,
      next_step_id: section.nextStep?.id ?? null,
      groups: section.groups.map((group) => ({
        id: group.id,
        phase: group.phase,
        title: text(group.title),
        extra: group.extra,
        done: group.done,
        skipped: group.skipped,
        total: group.total,
        complete: group.complete,
        step_ids: group.steps.map((step) => step.id),
        shortcut: group.shortcut
          ? {
              path: group.shortcut.path,
              label: text(group.shortcut.label),
              after_step_id: group.shortcut.afterStep,
            }
          : null,
        group_skip_label: group.groupSkip ? text(group.groupSkip) : null,
      })),
      steps: section.steps.map((step) => ({
        id: step.id,
        order: step.order,
        group_id: step.group,
        phase: step.phase,
        extra: step.extra,
        path: step.path,
        skippable: step.skippable,
        skip_label: step.skipLabel ? text(step.skipLabel) : null,
        status: step.status,
        title: text(step.title),
        why: text(step.why),
        waiting_on: step.waitingOn.map((required) => ({
          id: required.id,
          role: required.role,
          path: required.path,
          title: text(required.title),
        })),
        counts: countsFor(step.id),
      })),
    })),
    phases: phases.map((phase) => ({
      id: phase.id,
      title: text(phase.title),
      summary: text(phase.summary),
      complete: phase.complete,
      roles: phase.roles.map((role) => ({
        role: role.role,
        done: role.done,
        skipped: role.skipped,
        total: role.total,
        complete: role.complete,
      })),
    })),
    current_phase: currentPhase,
    next_step_id: totals(sections).nextStep?.id ?? null,
    finance_ready: switches?.finance_ready ?? false,
    // No settings row yet: the column's default.
    reminders_enabled: switches?.school_enabled ?? true,
    my_reminders_enabled: !(switches?.unsubscribed ?? false),
  };
}

/** Write (or remove) one skip row and audit it. Returns whether anything changed. */
async function writeSkip(
  tx: TransactionSql,
  caller: SetupCaller,
  stepId: string,
  skipped: boolean,
): Promise<boolean> {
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
  if (changed.length === 0) return false;

  await emitAuditLog(tx, {
    action: skipped ? "insert" : "delete",
    targetTable: "school_setup_skips",
    // The row's key is (school, step); the step rides in the values.
    targetId: caller.schoolId,
    oldValues: skipped ? null : { step_id: stepId, skipped: true },
    newValues: skipped ? { step_id: stepId, skipped: true } : null,
  });
  return true;
}

/**
 * Mark a skippable step on the caller's guide as not needed, or put it back. Unknown and
 * unskippable steps are 404 (there is nothing to skip); a step of a role that is not on the
 * caller's guide (held, or covered by a school admin) is 403. Idempotent: skipping a skipped step
 * changes nothing and writes no audit row.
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
  if (!(await rolesOnGuide(tx, caller)).has(step.role)) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.AUTHZ_FORBIDDEN,
      "This step is on another role's checklist",
    );
  }
  await writeSkip(tx, caller, stepId, skipped);
}

/**
 * The group's one-click "none of this applies" (e.g. "We don't teach secondary"): marks every
 * skippable step of the group not needed, or puts them all back. Only a group that offers it
 * (`groupSkip`); others and unknown ids are 404, a group of a role not on the caller's guide is
 * 403. Idempotent; each step that changes is audited on its own.
 */
export async function setSetupGroupSkipped(
  tx: TransactionSql,
  caller: SetupCaller,
  groupId: string,
  skipped: boolean,
): Promise<void> {
  const group = findSetupGroup(groupId);
  if (!group?.groupSkip) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.RESOURCE_NOT_FOUND,
      "No group with that id can be skipped",
    );
  }
  if (!(await rolesOnGuide(tx, caller)).has(group.role)) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.AUTHZ_FORBIDDEN,
      "This group is on another role's checklist",
    );
  }
  for (const step of stepsOfGroup(group.id)) {
    if (step.skippable) await writeSkip(tx, caller, step.id, skipped);
  }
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

  // updated_at is left alone on purpose: this switch is not a settings card the school saved.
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
