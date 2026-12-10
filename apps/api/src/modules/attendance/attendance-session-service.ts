import { DOMAIN_EVENTS, ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { emit } from "../../lib/events/emitter";
import { emitAuditLog } from "../../middleware/auditEmitter";

import { assertRegisterDay } from "./attendance-calendar";

import type { AttendanceSessionStatus, AttendanceStatus } from "./schemas";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A register of either kind (000280): a class register has class_id (and section_id null); a
 * section's daily register has section_id (and class_id and period null). The class-register
 * endpoints only ever return the former, as ClassAttendanceSessionRow.
 */
export interface AttendanceSessionRow {
  id: string;
  school_id: string;
  class_id: string | null;
  section_id: string | null;
  session_date: string;
  period: number | null;
  status: AttendanceSessionStatus;
  taken_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface OpenSessionParams {
  class_id: string;
  session_date: string;
  period?: number;
}

export interface ListSessionsParams {
  limit: number;
  offset: number;
  class_id?: string;
  session_date?: string;
}

export interface UpdateSessionStatusParams {
  status: AttendanceSessionStatus;
}

// ---------------------------------------------------------------------------
// Valid status transitions
// ---------------------------------------------------------------------------

const VALID_TRANSITIONS: Record<string, ReadonlySet<string>> = {
  draft: new Set(["open", "cancelled"]),
  open: new Set(["submitted", "cancelled"]),
  submitted: new Set(["locked"]),
  locked: new Set(),
  cancelled: new Set(),
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const SESSION_COLUMNS = `
  id, school_id, class_id, section_id, session_date::text AS session_date, period,
  status::text AS status, taken_by_user_id, created_at, updated_at
`;

/** A class register as the class-register endpoints return it: their response shape, unchanged. */
export type ClassAttendanceSessionRow = Omit<AttendanceSessionRow, "section_id" | "class_id"> & {
  class_id: string;
};

function classSession(session: AttendanceSessionRow): ClassAttendanceSessionRow {
  const { section_id: _sectionId, class_id: classId, ...rest } = session;
  return { ...rest, class_id: classId as string };
}

export function parseSessionRow(row: Record<string, unknown>): AttendanceSessionRow {
  return {
    id: row.id as string,
    school_id: row.school_id as string,
    class_id: (row.class_id as string | null) ?? null,
    section_id: (row.section_id as string | null) ?? null,
    session_date: row.session_date as string,
    period: row.period as number | null,
    status: row.status as AttendanceSessionStatus,
    taken_by_user_id: row.taken_by_user_id as string | null,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
  };
}

async function findExistingSession(
  tx: TransactionSql,
  schoolId: string,
  classId: string,
  sessionDate: string,
  period: number | null,
): Promise<AttendanceSessionRow | undefined> {
  const [row] = await tx`
    SELECT k.attendance_session_id, k.session_created_at
    FROM app.attendance_session_keys k
    WHERE k.school_id = ${schoolId}
      AND k.class_id = ${classId}
      AND k.session_date = ${sessionDate}::date
      AND k.period IS NOT DISTINCT FROM ${period}::smallint
  `;

  if (!row) return undefined;

  const [session] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(SESSION_COLUMNS)}
    FROM app.attendance_sessions
    WHERE id = ${row.attendance_session_id}
      AND school_id = ${schoolId}
      AND created_at = ${row.session_created_at}
  `;

  return session ? parseSessionRow(session) : undefined;
}

async function validateTimetableSlot(
  tx: TransactionSql,
  schoolId: string,
  classId: string,
  sessionDate: string,
  period: number,
): Promise<boolean> {
  const [match] = await tx<{ exists: number }[]>`
    SELECT 1 AS exists
    FROM app.timetable_slots ts
    JOIN app.timetable_versions tv
      ON tv.id = ts.timetable_version_id AND tv.school_id = ts.school_id
    WHERE ts.school_id = ${schoolId}
      AND ts.class_id = ${classId}
      AND ts.weekday = EXTRACT(ISODOW FROM ${sessionDate}::date)::smallint
      AND ts.period = ${period}::smallint
      AND tv.status = 'approved'
    LIMIT 1
  `;

  return Boolean(match);
}

// ---------------------------------------------------------------------------
// Service functions
// ---------------------------------------------------------------------------

/**
 * Open an attendance session for a class on a given date and period.
 *
 * Idempotent: if a session already exists for (school_id, class_id, session_date, period),
 * the existing session is returned instead of creating a duplicate.
 *
 * When period is provided, validates that a matching approved timetable slot exists.
 * When period is null (daily attendance mode), timetable validation is skipped.
 */
/**
 * Whether the caller may open or change a session for this class: a school admin, the class's
 * teacher, or the attendance officer (QA-087). The same rule `recordAttendanceBatch` applies.
 * Readability alone is not enough: a teacher who is also a parent can read their child's class.
 */
async function assertCanManageClassSessions(tx: TransactionSql, classId: string): Promise<void> {
  const [auth] = await tx<{ allowed: boolean }[]>`
    SELECT (
      app.current_user_is_school_admin()
      OR app.teaches_class(${classId}::uuid)
      OR app.current_user_is_attendance_officer()
    ) AS allowed
  `;
  if (!auth?.allowed) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.ATTENDANCE_RECORD_FORBIDDEN,
      "You are not assigned to this class",
    );
  }
}

export async function openAttendanceSession(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  params: OpenSessionParams,
): Promise<{ session: ClassAttendanceSessionRow; created: boolean }> {
  const period = params.period ?? null;

  // Validate class exists within this school (and is readable: RLS hides other classes, which read
  // as not found), then that the caller may run its register (QA-087) -- before an existing session
  // is handed back.
  const [classRow] = await tx<{ id: string }[]>`
    SELECT id FROM app.classes
    WHERE id = ${params.class_id} AND school_id = ${schoolId}
  `;
  if (!classRow) {
    throw new HTTPException(404, { message: "Class not found" });
  }
  await assertCanManageClassSessions(tx, params.class_id);

  // Idempotent: return existing if one already covers this class/date/period.
  const existing = await findExistingSession(
    tx,
    schoolId,
    params.class_id,
    params.session_date,
    period,
  );
  if (existing) {
    return { session: classSession(existing), created: false };
  }

  // A new register only on a school day, and only while the school takes attendance per subject
  // that day (000280). An existing one is handed back above whatever the calendar now says.
  await assertRegisterDay(tx, params.session_date, "per_subject", { classId: params.class_id });

  // Validate timetable slot exists for this class, weekday, and period.
  if (period != null) {
    const hasSlot = await validateTimetableSlot(
      tx,
      schoolId,
      params.class_id,
      params.session_date,
      period,
    );
    if (!hasSlot) {
      throw new CodedHttpException(
        404,
        ERROR_CODES.ATTENDANCE_NO_TIMETABLE_SLOT,
        "No approved timetable slot found for this class, date, and period",
      );
    }
  }

  const [row] = await tx<Record<string, unknown>[]>`
    INSERT INTO app.attendance_sessions
      (school_id, class_id, session_date, period, status, taken_by_user_id)
    VALUES
      (${schoolId}, ${params.class_id}, ${params.session_date}::date,
       ${period}::smallint, 'open', ${userId}::uuid)
    RETURNING ${tx.unsafe(SESSION_COLUMNS)}
  `;

  if (!row) {
    throw new HTTPException(500, { message: "Failed to create attendance session" });
  }

  const session = parseSessionRow(row);

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "attendance_sessions",
    targetId: session.id,
    newValues: {
      class_id: params.class_id,
      session_date: params.session_date,
      period: params.period ?? null,
      status: "open",
    },
  });

  return { session: classSession(session), created: true };
}

/**
 * List attendance sessions for the school, optionally filtered by class and/or date.
 */
export async function listAttendanceSessions(
  tx: TransactionSql,
  schoolId: string,
  params: ListSessionsParams,
): Promise<{ rows: ClassAttendanceSessionRow[]; total: number }> {
  const classFilter = params.class_id ? tx` AND s.class_id = ${params.class_id}` : tx``;

  const dateFilter = params.session_date
    ? tx` AND s.session_date = ${params.session_date}::date`
    : tx``;

  const [rows, countResult] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(SESSION_COLUMNS)}
      FROM app.attendance_sessions s
      WHERE s.school_id = ${schoolId}
        AND s.class_id IS NOT NULL
        ${classFilter}
        ${dateFilter}
      ORDER BY s.session_date DESC, s.id DESC
      LIMIT ${params.limit}
      OFFSET ${params.offset}
    `,
    tx<{ count: string }[]>`
      SELECT count(*)::int AS count
      FROM app.attendance_sessions s
      WHERE s.school_id = ${schoolId}
        AND s.class_id IS NOT NULL
        ${classFilter}
        ${dateFilter}
    `,
  ]);

  return {
    rows: rows.map((row) => classSession(parseSessionRow(row))),
    total: Number(countResult[0]?.count ?? 0),
  };
}

/**
 * Any register by id -- a class register or a section's daily register -- under the caller's row
 * scope. Undefined when it does not exist or the caller cannot see it.
 */
export async function findSession(
  tx: TransactionSql,
  schoolId: string,
  sessionId: string,
): Promise<AttendanceSessionRow | undefined> {
  const [row] = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(SESSION_COLUMNS)}
    FROM app.attendance_sessions
    WHERE id = ${sessionId} AND school_id = ${schoolId}
  `;

  return row ? parseSessionRow(row) : undefined;
}

/**
 * Get a single class register by ID. A daily register is not one: the class-register endpoints
 * answer 404 for it, so their response shape (a non-null class_id) never changes.
 */
export async function getAttendanceSession(
  tx: TransactionSql,
  schoolId: string,
  sessionId: string,
): Promise<ClassAttendanceSessionRow | undefined> {
  const session = await findSession(tx, schoolId, sessionId);
  return session && session.class_id !== null ? classSession(session) : undefined;
}

/**
 * Whether the caller may take a section's daily register (000280): a school admin or principal,
 * the attendance officer, or the section's homeroom teacher. With `date`, also whether they may
 * write the register for that date: the homeroom teacher only on the school's own today
 * (ATTENDANCE_EDIT_WINDOW_CLOSED otherwise), the others on any date. The RLS write policies on
 * sessions and records enforce the same rule.
 */
export async function assertCanTakeSectionRegister(
  tx: TransactionSql,
  sectionId: string,
  date?: string,
): Promise<void> {
  const [auth] = await tx<{ allowed: boolean; on_date: boolean }[]>`
    SELECT app.can_access_section_register(${sectionId}::uuid) AS allowed,
           ${date ?? null}::date IS NULL
             OR app.can_take_section_register(${sectionId}::uuid, ${date ?? null}::date) AS on_date
  `;
  if (!auth?.allowed) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.ATTENDANCE_RECORD_FORBIDDEN,
      "You may not take this section's register",
    );
  }
  if (!auth.on_date) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ATTENDANCE_EDIT_WINDOW_CLOSED,
      "A homeroom teacher takes and changes a daily register only on its own school day",
      { localized: true },
    );
  }
}

/** The register-taking check for either kind of register. */
async function assertCanManageSession(
  tx: TransactionSql,
  session: Pick<AttendanceSessionRow, "class_id" | "section_id" | "session_date">,
): Promise<void> {
  if (session.section_id !== null) {
    await assertCanTakeSectionRegister(tx, session.section_id, session.session_date);
  } else {
    await assertCanManageClassSessions(tx, session.class_id as string);
  }
}

/**
 * Update an attendance session's status.
 *
 * Enforces valid state transitions:
 *   draft → open | cancelled
 *   open → submitted | cancelled
 *   submitted → locked
 *   locked → (terminal)
 *   cancelled → (terminal)
 */
export async function updateAttendanceSessionStatus(
  tx: TransactionSql,
  schoolId: string,
  sessionId: string,
  params: UpdateSessionStatusParams,
): Promise<ClassAttendanceSessionRow> {
  const existing = await findSession(tx, schoolId, sessionId);
  if (!existing || existing.class_id === null) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.ATTENDANCE_SESSION_NOT_FOUND,
      "Attendance session not found",
    );
  }
  return classSession(await transitionSession(tx, schoolId, existing, params));
}

/**
 * Moves a register of either kind to a new status, after the register-taking check. Shared by the
 * class-register and daily-register endpoints.
 */
export async function transitionSession(
  tx: TransactionSql,
  schoolId: string,
  existing: AttendanceSessionRow,
  params: UpdateSessionStatusParams,
): Promise<AttendanceSessionRow> {
  const sessionId = existing.id;
  await assertCanManageSession(tx, existing);

  const allowed = VALID_TRANSITIONS[existing.status];
  if (!allowed || !allowed.has(params.status)) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ATTENDANCE_INVALID_STATUS_TRANSITION,
      `Cannot transition attendance session from '${existing.status}' to '${params.status}'`,
    );
  }

  const [row] = await tx<Record<string, unknown>[]>`
    UPDATE app.attendance_sessions
    SET status = ${params.status}::app.attendance_session_status,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${sessionId} AND school_id = ${schoolId}
    RETURNING ${tx.unsafe(SESSION_COLUMNS)}
  `;

  if (!row) {
    throw new HTTPException(404, { message: "Attendance session not found" });
  }

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "attendance_sessions",
    targetId: sessionId,
    oldValues: { status: existing.status },
    newValues: { status: params.status },
  });

  // Submitting the register is what makes its absences and lates official, so that is the moment
  // parents are told (ATTENDANCE_MARKED, via the workers' outbox notify consumer). In the same
  // transaction as the status change, so a rolled-back submit tells nobody.
  if (params.status === "submitted") {
    const session = parseSessionRow(row);
    await emit(
      tx,
      DOMAIN_EVENTS.ATTENDANCE_SESSION_SUBMITTED,
      session.section_id !== null
        ? { sessionId, sectionId: session.section_id }
        : { sessionId, classId: session.class_id as string },
    );
    return session;
  }

  return parseSessionRow(row);
}

// ---------------------------------------------------------------------------
// Attendance Records (batch)
// ---------------------------------------------------------------------------

export interface BatchRecordItem {
  student_id: string;
  status: AttendanceStatus;
  minutes_late?: number;
  reason?: string;
}

export interface BatchRecordAttendanceParams {
  attendance_session_id: string;
  records: BatchRecordItem[];
}

export interface AttendanceRecordRow {
  id: string;
  school_id: string;
  attendance_session_id: string;
  student_id: string;
  status: AttendanceStatus;
  minutes_late: number | null;
  reason: string | null;
  recorded_by_user_id: string | null;
  created_at: Date;
}

export interface BatchRecordAttendanceResult {
  records: AttendanceRecordRow[];
  created_count: number;
  /** Records of a daily register changed by this call (a re-post on the register's own day). */
  updated_count: number;
  /**
   * The session's business date. Returned so the route can enqueue the ST-110 alert job without a
   * second round trip — the session is already loaded here to validate the batch.
   */
  session_date: string;
}

const RECORD_COLUMNS = `
  id, school_id, attendance_session_id, student_id,
  status::text AS status, minutes_late, reason,
  recorded_by_user_id, created_at
`;

function parseRecordRow(row: Record<string, unknown>): AttendanceRecordRow {
  return {
    id: row.id as string,
    school_id: row.school_id as string,
    attendance_session_id: row.attendance_session_id as string,
    student_id: row.student_id as string,
    status: row.status as AttendanceStatus,
    minutes_late: row.minutes_late as number | null,
    reason: row.reason as string | null,
    recorded_by_user_id: row.recorded_by_user_id as string | null,
    created_at: row.created_at as Date,
  };
}

/**
 * The register roster for a class: its actively enrolled students with display names only --
 * what taking attendance needs, nothing of the student profile (`/api/students` stays web-only for
 * that reason). Null when the class does not exist or the caller cannot see it. RLS narrows both
 * reads to the caller's own classes and students, or the whole school for an admin or attendance
 * officer (migration 000133).
 */
export async function listClassRoster(
  tx: TransactionSql,
  schoolId: string,
  classId: string,
): Promise<{ id: string; name: string }[] | null> {
  const [klass] = await tx<{ id: string }[]>`
    SELECT id FROM app.classes WHERE id = ${classId}::uuid AND school_id = ${schoolId}::uuid
  `;
  if (!klass) return null;

  return tx<{ id: string; name: string }[]>`
    SELECT s.id,
           concat_ws(' ', coalesce(s.preferred_name, s.first_name), s.last_name) AS name
    FROM app.enrollments AS e
    JOIN app.students AS s ON s.id = e.student_id AND s.school_id = e.school_id
    WHERE e.school_id = ${schoolId}::uuid
      AND e.class_id = ${classId}::uuid
      AND e.status = 'active'
    ORDER BY lower(coalesce(s.preferred_name, s.first_name)), lower(s.last_name), s.id
  `;
}

/**
 * Every record already taken in one session, ordered by student. Null when the session does not
 * exist or the caller cannot see it -- RLS (role_scope_visibility on attendance_sessions/_records)
 * narrows both reads to the caller's classes, or the whole school for an admin or attendance officer.
 */
export async function listSessionRecords(
  tx: TransactionSql,
  schoolId: string,
  sessionId: string,
): Promise<AttendanceRecordRow[] | null> {
  const session = await findSession(tx, schoolId, sessionId);
  if (!session) return null;

  const rows = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(RECORD_COLUMNS)}
    FROM app.attendance_records
    WHERE attendance_session_id = ${sessionId}::uuid
      AND school_id = ${schoolId}::uuid
    ORDER BY student_id
  `;
  return rows.map(parseRecordRow);
}

export interface StudentAttendanceEntry {
  id: string;
  attendance_session_id: string;
  session_date: string;
  period: number | null;
  class_id: string;
  class_code: string;
  status: AttendanceStatus;
  minutes_late: number | null;
  reason: string | null;
}

/**
 * One student's attendance records for sessions dated within [startDate, endDate], newest first.
 *
 * Read under the caller's row scope: records scope by student and sessions by class, so a teacher
 * sees only the sessions of classes they teach, while the attendance officer, principal and school
 * admin see every class. A student the caller cannot see yields an empty list, not an error.
 */
export async function listStudentAttendance(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  startDate: string,
  endDate: string,
): Promise<StudentAttendanceEntry[]> {
  const rows = await tx<Record<string, unknown>[]>`
    SELECT r.id, r.attendance_session_id, s.session_date::text AS session_date, s.period,
           s.class_id, c.code AS class_code, r.status::text AS status, r.minutes_late, r.reason
    FROM app.attendance_records r
    JOIN app.attendance_sessions s
      ON s.id = r.attendance_session_id AND s.school_id = r.school_id
    JOIN app.classes c ON c.id = s.class_id AND c.school_id = s.school_id
    WHERE r.school_id = ${schoolId}::uuid
      AND r.student_id = ${studentId}::uuid
      AND s.session_date BETWEEN ${startDate}::date AND ${endDate}::date
      AND s.status <> 'cancelled'
    ORDER BY s.session_date DESC, s.period NULLS FIRST, c.code
  `;
  return rows.map((row) => ({
    id: row.id as string,
    attendance_session_id: row.attendance_session_id as string,
    session_date: row.session_date as string,
    period: row.period === null ? null : Number(row.period),
    class_id: row.class_id as string,
    class_code: row.class_code as string,
    status: row.status as AttendanceStatus,
    minutes_late: row.minutes_late === null ? null : Number(row.minutes_late),
    reason: (row.reason as string | null) ?? null,
  }));
}

/**
 * Record attendance for multiple students in a single call.
 *
 * Idempotent: records that already exist for (session_id, student_id) are
 * silently skipped.  The response always reflects the full set of records
 * for the session regardless of how many were actually inserted.
 *
 * Scope is enforced: the caller must be a school admin, the teacher of the
 * class this session belongs to, or the school's attendance officer.
 */
export async function recordAttendanceBatch(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  params: BatchRecordAttendanceParams,
): Promise<BatchRecordAttendanceResult> {
  // 1. Fetch session and validate it exists, is open, and belongs to this school.
  const session = await findSession(tx, schoolId, params.attendance_session_id);
  if (!session) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.ATTENDANCE_SESSION_NOT_FOUND,
      "Attendance session not found",
    );
  }
  const classId = session.class_id;
  const sectionId = session.section_id;
  // A daily register can be re-posted after it was submitted, on its own school day only (000280):
  // the homeroom teacher fixes a mark the same day; after that day a change is a correction.
  const reopenable = sectionId !== null && session.status === "submitted";
  if (session.status !== "open" && !reopenable) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ATTENDANCE_SESSION_NOT_OPEN,
      `Attendance session is '${session.status}'; only 'open' sessions accept records`,
    );
  }

  // 2. Assert scope: for a class register, a school admin, the class's teacher, or the school's
  //    attendance officer (who takes attendance for every class -- migration 000133); for a daily
  //    register, a school admin, the officer or the section's homeroom teacher, the homeroom
  //    teacher on the register's own day only (000280).
  await assertCanManageSession(tx, session);
  if (reopenable) {
    const [day] = await tx<{ today: boolean }[]>`
      SELECT ${session.session_date}::date = app.school_today() AS today
    `;
    if (!day?.today) {
      throw new CodedHttpException(
        409,
        ERROR_CODES.ATTENDANCE_EDIT_WINDOW_CLOSED,
        "A submitted daily register can be changed only on its own school day; request a correction instead",
        { localized: true },
      );
    }
  }

  // 3. Only on a school day, and only the kind of register the register's grade (else the school)
  //    takes that day (000280).
  await assertRegisterDay(
    tx,
    session.session_date,
    sectionId !== null ? "daily" : "per_subject",
    sectionId !== null ? { sectionId } : { classId: classId as string },
  );

  // 4. Validate every student is on the register's roster. A class register's roster is its
  //    active enrolments (app.students has no class column -- the check this replaces filtered on
  //    one and failed every batch with an undefined-column error); a daily register's is the
  //    section's enrolled students, read through the definer roster (000280) so a homeroom
  //    teacher needs no wider read of students.
  const studentIds = params.records.map((r) => r.student_id);
  const onRoster =
    sectionId !== null
      ? await tx<{ id: string }[]>`
          SELECT student_id AS id FROM app.section_register_roster(${sectionId}::uuid)
          WHERE student_id = ANY (${studentIds}::uuid[])
        `
      : await tx<{ id: string }[]>`
          SELECT student_id AS id FROM app.enrollments
          WHERE school_id = ${schoolId}::uuid
            AND class_id = ${classId}::uuid
            AND status = 'active'
            AND student_id = ANY (${studentIds}::uuid[])
        `;
  const rosterSet = new Set(onRoster.map((r) => r.id));
  for (const sid of studentIds) {
    if (!rosterSet.has(sid)) {
      throw sectionId !== null
        ? new CodedHttpException(
            400,
            ERROR_CODES.ATTENDANCE_STUDENT_NOT_IN_SECTION,
            `Student ${sid} is not in this section`,
          )
        : new CodedHttpException(
            400,
            ERROR_CODES.ATTENDANCE_STUDENT_NOT_IN_CLASS,
            `Student ${sid} is not enrolled in this class`,
          );
    }
  }

  // 5. Validate conditional fields (minutes_late required when status is 'late').
  for (const r of params.records) {
    if (r.status === "late" && (r.minutes_late == null || r.minutes_late < 1)) {
      throw new HTTPException(400, {
        message: `minutes_late is required and must be >= 1 when status is 'late' (student: ${r.student_id})`,
      });
    }
  }

  // 6. Check attendance_record_keys for already-recorded students.
  const existing = await tx<{ student_id: string }[]>`
    SELECT student_id
    FROM app.attendance_record_keys
    WHERE school_id = ${schoolId}
      AND attendance_session_id = ${params.attendance_session_id}
      AND student_id = ANY (${studentIds}::uuid[])
  `;
  const existingSet = new Set(existing.map((r) => r.student_id));
  const newRecords = params.records.filter((r) => !existingSet.has(r.student_id));

  // 6b. A daily register is an upsert (000280): posting a student again replaces their mark, so the
  //     register's taker can fix it while it is open, and on its own day after it was submitted. A
  //     class register keeps its insert-only batch (existing records are left as they are).
  let changedRecords: { student_id: string; before: string; after: string }[] = [];
  if (sectionId !== null) {
    const repeats = params.records
      .filter((r) => existingSet.has(r.student_id))
      .map((r) => ({
        student_id: r.student_id,
        status: r.status,
        minutes_late: r.status === "late" ? (r.minutes_late ?? 0) : null,
        reason: r.reason ?? null,
      }));
    if (repeats.length > 0) {
      const changed = await tx<{ student_id: string; before: string; after: string }[]>`
        WITH wanted AS (
          SELECT x.student_id, x.status::app.attendance_status AS status,
                 x.minutes_late::smallint AS minutes_late, x.reason
          FROM jsonb_to_recordset(${tx.json(repeats)}::jsonb)
            AS x(student_id uuid, status text, minutes_late smallint, reason text)
        ),
        previous AS (
          SELECT record.id, record.created_at, record.status
          FROM app.attendance_records AS record
          JOIN wanted ON wanted.student_id = record.student_id
          WHERE record.school_id = ${schoolId}::uuid
            AND record.attendance_session_id = ${params.attendance_session_id}::uuid
            AND record.session_created_at = ${session.created_at}::timestamptz
        )
        UPDATE app.attendance_records AS record
        SET status = wanted.status,
            minutes_late = wanted.minutes_late,
            reason = wanted.reason,
            recorded_by_user_id = ${userId}::uuid,
            updated_at = CURRENT_TIMESTAMP
        FROM wanted, previous
        WHERE record.school_id = ${schoolId}::uuid
          AND record.attendance_session_id = ${params.attendance_session_id}::uuid
          AND record.session_created_at = ${session.created_at}::timestamptz
          AND record.student_id = wanted.student_id
          AND previous.id = record.id
          AND previous.created_at = record.created_at
          AND (record.status, record.minutes_late, record.reason)
              IS DISTINCT FROM (wanted.status, wanted.minutes_late, wanted.reason)
        RETURNING record.student_id, previous.status::text AS before, record.status::text AS after
      `;
      changedRecords = [...changed];
    }
  }

  // 7. Single multi-row INSERT for records that don't yet exist.
  if (newRecords.length > 0) {
    const insertable = newRecords.map((r) => ({
      student_id: r.student_id,
      status: r.status,
      minutes_late: r.status === "late" ? (r.minutes_late ?? 0) : null,
      reason: r.reason ?? null,
    }));

    const sessionCreatedAt = session.created_at;
    await tx`
      INSERT INTO app.attendance_records
        (school_id, attendance_session_id, session_created_at, student_id, status, minutes_late, reason, recorded_by_user_id)
      SELECT
        ${schoolId}::uuid,
        ${params.attendance_session_id}::uuid,
        ${sessionCreatedAt}::timestamptz,
        x.student_id,
        x.status::app.attendance_status,
        x.minutes_late::smallint,
        x.reason,
        ${userId}::uuid
      FROM jsonb_to_recordset(${tx.json(insertable)}::jsonb)
        AS x(student_id uuid, status text, minutes_late smallint, reason text)
    `;
  }

  // 8. Fetch the full set of records for the response (includes pre-existing records).
  const allRows = await tx<Record<string, unknown>[]>`
    SELECT ${tx.unsafe(RECORD_COLUMNS)}
    FROM app.attendance_records
    WHERE attendance_session_id = ${params.attendance_session_id}
      AND school_id = ${schoolId}
    ORDER BY student_id
  `;

  // 9. Emit single audit log for the batch.
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "attendance_records",
    targetId: params.attendance_session_id,
    newValues: {
      count: newRecords.length,
      session_status: session.status,
      ...(sectionId !== null ? { section_id: sectionId } : { class_id: classId }),
      records: newRecords.map((r) => ({
        student_id: r.student_id,
        status: r.status,
      })),
    },
  });
  if (changedRecords.length > 0) {
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "attendance_records",
      targetId: params.attendance_session_id,
      oldValues: {
        records: changedRecords.map((r) => ({ student_id: r.student_id, status: r.before })),
      },
      newValues: {
        session_status: session.status,
        section_id: sectionId,
        records: changedRecords.map((r) => ({ student_id: r.student_id, status: r.after })),
      },
    });
  }

  return {
    records: allRows.map(parseRecordRow),
    created_count: newRecords.length,
    updated_count: changedRecords.length,
    session_date: session.session_date,
  };
}
