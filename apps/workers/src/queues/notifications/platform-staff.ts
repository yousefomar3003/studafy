/**
 * In-app notices for Studafy's own staff (000278): every active SUPER_ADMIN, who live in the
 * platform schools (`app.schools.is_platform_tenant`; 000185 refuses the role anywhere else).
 *
 * Written inside the caller's transaction, so the notices commit with whatever claims the event (an
 * outbox row's `notify_dispatched_at`, an application's `staff_alerted_at`): a rollback writes none
 * and the retry writes them once. A super admin's notice belongs to their own school, so each
 * platform school's scope is armed for its reads and inserts and the caller's scope restored after,
 * the way the licence reminders write theirs (billing/license-reminders.ts). The push consumer
 * then sends each row to their phones like any other notice.
 *
 * A super admin who turned the type off for the in-app channel is skipped. The notice is in the
 * person's own language (theirs, then their school's, then English, 000273).
 */

import { NOTIFICATION_CHANNELS, renderNotification } from "@studafy/notification-templates";

import { recipientLocale } from "./templates/renderer";

import type { NotificationType } from "@studafy/constants";
import type { TransactionSql } from "postgres";

export interface PlatformStaffNotice {
  type: NotificationType;
  vars: Record<string, string>;
  metadata: Record<string, string>;
}

/** The longest a school's free text runs inside a notice before it is cut with an ellipsis. */
const EXCERPT_LENGTH = 140;

/** One line of someone's free text, short enough for a notice. */
export function excerpt(text: string, max = EXCERPT_LENGTH): string {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Write `notice` to every active super admin. Returns how many notices were written. Leaves
 * `app.school_id` as it found it.
 */
export async function notifyPlatformStaff(
  tx: TransactionSql,
  notice: PlatformStaffNotice,
): Promise<number> {
  const [scope] = await tx<{ school_id: string | null }[]>`
    SELECT current_setting('app.school_id', true) AS school_id
  `;
  const previous = scope?.school_id ?? "";
  // app.schools is global (no RLS): the platform schools are read in one statement.
  const schools = await tx<{ id: string }[]>`
    SELECT id::text AS id FROM app.schools WHERE is_platform_tenant ORDER BY id
  `;

  let written = 0;
  for (const school of schools) {
    await tx`SELECT set_config('app.school_id', ${school.id}, true)`;
    const admins = await tx<{ user_id: string }[]>`
      SELECT DISTINCT ur.user_id::text AS user_id
      FROM app.user_roles AS ur
      JOIN app.users AS u ON u.id = ur.user_id AND u.school_id = ur.school_id
      WHERE ur.school_id = current_setting('app.school_id')::uuid
        AND ur.role = 'SUPER_ADMIN'::app.user_role
        AND u.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM app.notification_preferences AS p
          WHERE p.user_id = u.id
            AND p.notification_type = ${notice.type}::app.notification_type
            AND p.channel = 'in_app'
            AND NOT p.enabled
        )
      ORDER BY user_id
    `;
    for (const admin of admins) {
      const locale = await recipientLocale(tx, admin.user_id);
      // The short push line heads the inbox row and the full in-app sentence is its body, as
      // the other super admin notices do (license-reminders.ts).
      const title = renderNotification(
        notice.type as never,
        NOTIFICATION_CHANNELS.PUSH,
        locale,
        notice.vars,
      ).trim();
      const body = renderNotification(
        notice.type as never,
        NOTIFICATION_CHANNELS.IN_APP,
        locale,
        notice.vars,
      ).trim();
      // tx.json(), not JSON.stringify() + ::jsonb -- see the note in dispatcher.worker.ts.
      await tx`
        INSERT INTO app.notifications (school_id, user_id, notification_type, title, body, metadata)
        VALUES (
          current_setting('app.school_id')::uuid,
          ${admin.user_id}::uuid,
          ${notice.type}::app.notification_type,
          ${title},
          ${body},
          ${tx.json(notice.metadata)}
        )
      `;
      written += 1;
    }
  }
  // A failure above aborts the transaction (or its savepoint), which reverts this scope with it.
  await tx`SELECT set_config('app.school_id', ${previous}, true)`;
  return written;
}
