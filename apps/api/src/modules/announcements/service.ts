import { publishAnnouncement } from "@studafy/announcements";
import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../coded-http-exception";
import { decodeKeysetCursor, encodeKeysetCursor } from "../../lib/keyset-cursor";
import { emitAuditLog } from "../../middleware/auditEmitter";

import type { CreateAnnouncementBody, UpdateAnnouncementBody } from "./schemas";
import type { AnnouncementStatus } from "@studafy/announcements";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AnnouncementListRow {
  id: string;
  school_id: string;
  created_by: string;
  created_by_name: string | null;
  title: string;
  body: string;
  mandatory: boolean;
  audience_type: "school" | "role" | "class";
  audience_role: string | null;
  audience_class_id: string | null;
  audience_class_code: string | null;
  status: AnnouncementStatus;
  scheduled_at: Date;
  published_at: Date | null;
  cancelled_at: Date | null;
  withdrawn_at: Date | null;
  recipient_count: number;
  notified_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface ListAnnouncementsParams {
  limit: number;
  cursor?: string;
  status?: AnnouncementStatus;
}

export interface CreateAnnouncementOptions {
  /**
   * Set for the scoped teacher path (ST-238): a caller holding `notification:send` but not
   * `notification:manage`. It narrows the compose surface to "a non-mandatory notice to one of
   * my own classes" — the class audience is the only one whose reach a teacher can already
   * address, and `mandatory` is withheld so a teacher cannot send the platform's
   * un-optoutable ADMIN_ANNOUNCEMENT type. An admin holding `notification:manage` composes with
   * this unset and keeps the full school/role/class + mandatory surface.
   */
  restrictToTaughtClass?: boolean;
}

// ---------------------------------------------------------------------------
// Shared row shape
// ---------------------------------------------------------------------------

/**
 * Joins the admin's display name, the targeted class's code (both nullable — a class join is
 * naturally absent for school/role audiences), and each row's reach stats off
 * app.announcement_recipients in one lateral subquery. `LEFT JOIN LATERAL` rather than a `GROUP BY`
 * because it stays correct — and zero, not absent — for a still-scheduled announcement with no
 * recipient rows yet.
 */
const ANNOUNCEMENT_SELECT = `
  a.id, a.school_id, a.created_by, u.display_name AS created_by_name,
  a.title, a.body, a.mandatory, a.audience_type, a.audience_role,
  a.audience_class_id, c.code AS audience_class_code,
  a.status, a.scheduled_at, a.published_at, a.cancelled_at, a.withdrawn_at,
  coalesce(reach.recipient_count, 0) AS recipient_count,
  coalesce(reach.notified_count, 0) AS notified_count,
  a.created_at, a.updated_at
`;

async function selectAnnouncementById(
  tx: TransactionSql,
  schoolId: string,
  announcementId: string,
): Promise<AnnouncementListRow | null> {
  const rows = await tx<AnnouncementListRow[]>`
    SELECT ${tx.unsafe(ANNOUNCEMENT_SELECT)}
    FROM app.announcements AS a
    LEFT JOIN app.users AS u ON u.id = a.created_by AND u.school_id = a.school_id
    LEFT JOIN app.classes AS c ON c.id = a.audience_class_id AND c.school_id = a.school_id
    LEFT JOIN LATERAL (
      SELECT
        count(*)::int AS recipient_count,
        count(*) FILTER (WHERE ar.notified_at IS NOT NULL)::int AS notified_count
      FROM app.announcement_recipients AS ar
      WHERE ar.announcement_id = a.id AND ar.school_id = a.school_id
    ) AS reach ON true
    WHERE a.id = ${announcementId}::uuid AND a.school_id = ${schoolId}::uuid
  `;
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Create + publish
// ---------------------------------------------------------------------------

/**
 * The rules a composed (or edited) announcement must meet beyond its schema: the scoped teacher
 * path's narrower surface, and a class audience that exists in this school.
 */
async function assertComposable(
  tx: TransactionSql,
  schoolId: string,
  input: CreateAnnouncementBody,
  options: CreateAnnouncementOptions,
): Promise<void> {
  if (options.restrictToTaughtClass) {
    if (input.audience_type !== "class") {
      throw new CodedHttpException(
        403,
        ERROR_CODES.ANNOUNCEMENT_SCOPE_FORBIDDEN,
        "A class announcement must target one of your classes",
      );
    }
    if (input.mandatory) {
      throw new CodedHttpException(
        403,
        ERROR_CODES.ANNOUNCEMENT_SCOPE_FORBIDDEN,
        "A class announcement cannot be sent as a mandatory notice",
      );
    }
  }

  if (input.audience_type === "class") {
    // createAnnouncementBodySchema's superRefine already guarantees this at the HTTP boundary; the
    // check here is what lets TypeScript narrow audience_class_id past `string | undefined` rather
    // than trusting a fact proven three modules away.
    if (input.audience_class_id === undefined) {
      throw new Error("audience_class_id missing for audience_type 'class' past validation");
    }
    if (options.restrictToTaughtClass) {
      // Same SECURITY DEFINER predicate the role_scope_visibility RLS policies call, so "teaches
      // this class" has one definition system-wide: the lead teacher, or a co-teacher/substitute
      // holding a timetable slot for it.
      //
      // Checked before the class lookup below: app.classes is RLS-scoped, so a class the teacher
      // does not teach is invisible to that lookup and would surface as a 404 rather than this
      // 403. teaches_class is false for a nonexistent class too, so the answer is uniform and
      // discloses nothing about which class ids exist.
      const [row] = await tx<{ allowed: boolean }[]>`
        SELECT app.teaches_class(${input.audience_class_id}::uuid) AS allowed
      `;
      if (!row?.allowed) {
        throw new CodedHttpException(
          403,
          ERROR_CODES.ANNOUNCEMENT_SCOPE_FORBIDDEN,
          "You do not teach this class",
        );
      }
    }

    const [klass] = await tx<{ id: string }[]>`
      SELECT id FROM app.classes
      WHERE id = ${input.audience_class_id}::uuid AND school_id = ${schoolId}::uuid
    `;
    if (!klass) {
      throw new CodedHttpException(
        404,
        ERROR_CODES.ANNOUNCEMENT_CLASS_NOT_FOUND,
        "Class not found",
      );
    }
  }
}

/** The instant to publish at: a future scheduled_at, or now when it is omitted or already due. */
function publishInstant(input: CreateAnnouncementBody, now: Date): Date {
  return input.scheduled_at !== undefined && new Date(input.scheduled_at) > now
    ? new Date(input.scheduled_at)
    : now;
}

/**
 * Creates an announcement and, when its instant is already due, publishes it in the same
 * transaction — so "compose and send now" is one atomic commit rather than a create that then
 * depends on a best-effort follow-up step (the cost SAD_21 documents for enqueueing after commit).
 * A future `scheduled_at` instead leaves the row for the workers' publish sweep
 * (apps/workers/src/queues/announcements) to claim later.
 */
export async function createAnnouncement(
  tx: TransactionSql,
  schoolId: string,
  createdBy: string,
  input: CreateAnnouncementBody,
  now: Date,
  options: CreateAnnouncementOptions = {},
): Promise<AnnouncementListRow> {
  await assertComposable(tx, schoolId, input, options);

  const scheduledAt = publishInstant(input, now);

  const [created] = await tx<{ id: string }[]>`
    INSERT INTO app.announcements
      (school_id, created_by, title, body, mandatory, audience_type, audience_role,
       audience_class_id, status, scheduled_at)
    VALUES (
      ${schoolId}::uuid, ${createdBy}::uuid, ${input.title}, ${input.body}, ${input.mandatory},
      ${input.audience_type}, ${input.audience_role ?? null}::app.user_role,
      ${input.audience_class_id ?? null}::uuid, 'scheduled', ${scheduledAt}::timestamptz
    )
    RETURNING id
  `;
  const announcementId = created!.id;

  // Written inside the same transaction as the insert (and publish, when due), so the compose is
  // audited atomically with what it created — the `auditAction("insert", "announcements")` route
  // declaration only records intent. `restrict_to_taught_class` marks the scoped teacher path.
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "announcements",
    targetId: announcementId,
    newValues: {
      title: input.title,
      mandatory: input.mandatory,
      audience_type: input.audience_type,
      audience_role: input.audience_role ?? null,
      audience_class_id: input.audience_class_id ?? null,
      scheduled_at: scheduledAt.toISOString(),
      restrict_to_taught_class: options.restrictToTaughtClass === true,
    },
  });

  if (scheduledAt <= now) {
    await publishAnnouncement(tx, schoolId, announcementId, now);
  }

  const row = await selectAnnouncementById(tx, schoolId, announcementId);
  if (!row) throw new Error("Announcement vanished within its own creating transaction");
  return row;
}

// ---------------------------------------------------------------------------
// Edit / cancel / withdraw
// ---------------------------------------------------------------------------

interface LockedAnnouncement {
  id: string;
  created_by: string;
  title: string;
  body: string;
  mandatory: boolean;
  audience_type: "school" | "role" | "class";
  audience_role: string | null;
  audience_class_id: string | null;
  status: AnnouncementStatus;
  scheduled_at: Date;
}

/**
 * Locks the announcement row for the rest of the transaction and checks the caller may change it
 * and that it is in `expected` status.
 *
 * The lock is what makes edit/cancel safe against the publish sweep and the immediate-publish path:
 * both claim a row with `UPDATE ... WHERE status = 'scheduled'` (packages/announcements), which
 * takes the same row lock. If a publish holds it first, this waits for that commit and then reads
 * the row as 'published' — and refuses with 409. If this holds it first, the publisher's UPDATE
 * waits, re-reads the row as 'cancelled' (or with a later scheduled_at) and claims nothing.
 *
 * The scoped teacher path (`restrictToTaughtClass`) may only change announcements it composed.
 */
async function lockAnnouncement(
  tx: TransactionSql,
  schoolId: string,
  actorId: string,
  announcementId: string,
  expected: AnnouncementStatus,
  options: CreateAnnouncementOptions,
): Promise<LockedAnnouncement> {
  const [row] = await tx<LockedAnnouncement[]>`
    SELECT id, created_by, title, body, mandatory, audience_type, audience_role,
           audience_class_id, status, scheduled_at
    FROM app.announcements
    WHERE id = ${announcementId}::uuid AND school_id = ${schoolId}::uuid
    FOR UPDATE
  `;
  if (!row) {
    throw new CodedHttpException(404, ERROR_CODES.ANNOUNCEMENT_NOT_FOUND, "Announcement not found");
  }
  if (options.restrictToTaughtClass && row.created_by !== actorId) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.ANNOUNCEMENT_SCOPE_FORBIDDEN,
      "You can only change announcements you sent",
    );
  }
  if (row.status !== expected) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ANNOUNCEMENT_STATUS_CONFLICT,
      expected === "scheduled"
        ? `Only a scheduled announcement can be changed; this one is ${row.status}`
        : `Only a published announcement can be withdrawn; this one is ${row.status}`,
    );
  }
  return row;
}

async function selectAfterChange(
  tx: TransactionSql,
  schoolId: string,
  announcementId: string,
): Promise<AnnouncementListRow> {
  const row = await selectAnnouncementById(tx, schoolId, announcementId);
  if (!row) throw new Error("Announcement vanished within its own changing transaction");
  return row;
}

/**
 * Edits a scheduled announcement: everything compose accepts, validated the same way. A
 * scheduled_at that is omitted or already due publishes it now, in this transaction, as compose
 * does; a future one reschedules it.
 */
export async function updateAnnouncement(
  tx: TransactionSql,
  schoolId: string,
  actorId: string,
  announcementId: string,
  input: UpdateAnnouncementBody,
  now: Date,
  options: CreateAnnouncementOptions = {},
): Promise<AnnouncementListRow> {
  const before = await lockAnnouncement(
    tx,
    schoolId,
    actorId,
    announcementId,
    "scheduled",
    options,
  );
  await assertComposable(tx, schoolId, input, options);

  const scheduledAt = publishInstant(input, now);

  await tx`
    UPDATE app.announcements
    SET title = ${input.title},
        body = ${input.body},
        mandatory = ${input.mandatory},
        audience_type = ${input.audience_type},
        audience_role = ${input.audience_role ?? null}::app.user_role,
        audience_class_id = ${input.audience_class_id ?? null}::uuid,
        scheduled_at = ${scheduledAt}::timestamptz,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${announcementId}::uuid AND school_id = ${schoolId}::uuid AND status = 'scheduled'
  `;

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "announcements",
    targetId: announcementId,
    oldValues: {
      title: before.title,
      mandatory: before.mandatory,
      audience_type: before.audience_type,
      audience_role: before.audience_role,
      audience_class_id: before.audience_class_id,
      scheduled_at: before.scheduled_at.toISOString(),
    },
    newValues: {
      title: input.title,
      mandatory: input.mandatory,
      audience_type: input.audience_type,
      audience_role: input.audience_role ?? null,
      audience_class_id: input.audience_class_id ?? null,
      scheduled_at: scheduledAt.toISOString(),
      restrict_to_taught_class: options.restrictToTaughtClass === true,
    },
  });

  if (scheduledAt <= now) {
    await publishAnnouncement(tx, schoolId, announcementId, now);
  }

  return selectAfterChange(tx, schoolId, announcementId);
}

/** Cancels a scheduled announcement so it is never published. It stays in the history. */
export async function cancelAnnouncement(
  tx: TransactionSql,
  schoolId: string,
  actorId: string,
  announcementId: string,
  options: CreateAnnouncementOptions = {},
): Promise<AnnouncementListRow> {
  await lockAnnouncement(tx, schoolId, actorId, announcementId, "scheduled", options);

  await tx`
    UPDATE app.announcements
    SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, cancelled_by = ${actorId}::uuid,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${announcementId}::uuid AND school_id = ${schoolId}::uuid AND status = 'scheduled'
  `;

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "announcements",
    targetId: announcementId,
    oldValues: { status: "scheduled" },
    newValues: { status: "cancelled" },
  });

  return selectAfterChange(tx, schoolId, announcementId);
}

/**
 * Withdraws a published announcement: deletes the inbox rows it wrote (through
 * app.withdraw_announcement_notifications, 000313 — they belong to other users), so it leaves every
 * recipient's notification list, unread count and search. The recipient snapshot stays, so the
 * history keeps its reach. Pushes already delivered to devices cannot be recalled; one still pending
 * is never sent, because the push consumer only sends rows that still exist.
 */
export async function withdrawAnnouncement(
  tx: TransactionSql,
  schoolId: string,
  actorId: string,
  announcementId: string,
  options: CreateAnnouncementOptions = {},
): Promise<AnnouncementListRow> {
  await lockAnnouncement(tx, schoolId, actorId, announcementId, "published", options);

  await tx`
    UPDATE app.announcements
    SET status = 'withdrawn', withdrawn_at = CURRENT_TIMESTAMP, withdrawn_by = ${actorId}::uuid,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${announcementId}::uuid AND school_id = ${schoolId}::uuid AND status = 'published'
  `;
  const [removed] = await tx<{ count: number }[]>`
    SELECT app.withdraw_announcement_notifications(${announcementId}::uuid) AS count
  `;

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "announcements",
    targetId: announcementId,
    oldValues: { status: "published" },
    newValues: { status: "withdrawn", removed_notifications: removed?.count ?? 0 },
  });

  return selectAfterChange(tx, schoolId, announcementId);
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export async function listAnnouncements(
  tx: TransactionSql,
  schoolId: string,
  params: ListAnnouncementsParams,
): Promise<{ items: AnnouncementListRow[]; next_cursor: string | null }> {
  const position = params.cursor !== undefined ? decodeKeysetCursor(params.cursor) : null;

  const rows = await tx<AnnouncementListRow[]>`
    SELECT ${tx.unsafe(ANNOUNCEMENT_SELECT)}
    FROM app.announcements AS a
    LEFT JOIN app.users AS u ON u.id = a.created_by AND u.school_id = a.school_id
    LEFT JOIN app.classes AS c ON c.id = a.audience_class_id AND c.school_id = a.school_id
    LEFT JOIN LATERAL (
      SELECT
        count(*)::int AS recipient_count,
        count(*) FILTER (WHERE ar.notified_at IS NOT NULL)::int AS notified_count
      FROM app.announcement_recipients AS ar
      WHERE ar.announcement_id = a.id AND ar.school_id = a.school_id
    ) AS reach ON true
    WHERE a.school_id = ${schoolId}::uuid
      AND (${params.status ?? null}::text IS NULL OR a.status = ${params.status ?? null}::text)
      AND (${position?.created_at ?? null}::timestamptz IS NULL
        OR (a.created_at, a.id) < (COALESCE((SELECT k.created_at FROM app.announcements k WHERE k.id = ${position?.id ?? null}::uuid), ${position?.created_at ?? null}::timestamptz), ${position?.id ?? null}::uuid))
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${params.limit + 1}
  `;

  const hasMore = rows.length > params.limit;
  const items = hasMore ? rows.slice(0, params.limit) : rows;
  const last = items.at(-1);
  return {
    items,
    next_cursor: last ? encodeKeysetCursor(last.created_at, last.id) : null,
  };
}
