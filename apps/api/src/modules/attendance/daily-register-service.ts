/**
 * Daily registers (migration 000280): one register per section per school day, taken by the
 * attendance office or the section's homeroom teacher when the school takes attendance once a day.
 *
 * A daily register is an app.attendance_sessions row with section_id set (and class_id and period
 * NULL), so its records, the business-key registry, corrections and the record history are the same
 * ones a class register uses. Writes reuse the class register's lifecycle and batch code
 * (attendance-session-service), which branch on the register's kind for the permission check and
 * the roster.
 */

import { ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";

import { assertRegisterDay, getSchoolCalendarDay } from "./attendance-calendar";
import {
  assertCanTakeSectionRegister,
  findSession,
  parseSessionRow,
  recordAttendanceBatch,
  transitionSession,
} from "./attendance-session-service";

import type { AttendanceMode } from "./attendance-calendar";
import type {
  AttendanceSessionRow,
  BatchRecordAttendanceResult,
  BatchRecordItem,
  UpdateSessionStatusParams,
} from "./attendance-session-service";
import type { AttendanceSessionStatus, AttendanceStatus } from "./schemas";
import type { TransactionSql } from "postgres";

export interface DailyRegisterRow {
  id: string;
  school_id: string;
  section_id: string;
  session_date: string;
  status: AttendanceSessionStatus;
  taken_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface DailySectionRow {
  section_id: string;
  /** The mode the section's grade takes attendance in on the date: 'daily' unless `allModes`. */
  effective_attendance_mode: AttendanceMode;
  name: string;
  name_ar: string | null;
  grade_level_id: string;
  grade_level_name: string;
  grade_level_name_ar: string | null;
  student_count: number;
  homeroom_teacher_id: string | null;
  homeroom_teacher_name: string | null;
  register: DailyRegisterRow | null;
}

const REGISTER_COLUMNS = `
  id, school_id, class_id, section_id, session_date::text AS session_date, period,
  status::text AS status, taken_by_user_id, created_at, updated_at
`;

function toDailyRegister(session: AttendanceSessionRow): DailyRegisterRow {
  return {
    id: session.id,
    school_id: session.school_id,
    section_id: session.section_id as string,
    session_date: session.session_date,
    status: session.status,
    taken_by_user_id: session.taken_by_user_id,
    created_at: session.created_at,
    updated_at: session.updated_at,
  };
}

/** A daily register by id, or undefined when it does not exist, is a class register, or is hidden. */
export async function getDailyRegister(
  tx: TransactionSql,
  schoolId: string,
  registerId: string,
): Promise<DailyRegisterRow | undefined> {
  const session = await findSession(tx, schoolId, registerId);
  return session && session.section_id !== null ? toDailyRegister(session) : undefined;
}

async function requireDailyRegister(
  tx: TransactionSql,
  schoolId: string,
  registerId: string,
): Promise<AttendanceSessionRow> {
  const session = await findSession(tx, schoolId, registerId);
  if (!session || session.section_id === null) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.ATTENDANCE_SESSION_NOT_FOUND,
      "Daily register not found",
    );
  }
  return session;
}

/** The section exists in this school and is not archived; 404 otherwise. */
async function requireOpenSection(
  tx: TransactionSql,
  schoolId: string,
  sectionId: string,
): Promise<void> {
  const [section] = await tx<{ archived: boolean }[]>`
    SELECT archived_at IS NOT NULL AS archived FROM app.sections
    WHERE id = ${sectionId}::uuid AND school_id = ${schoolId}::uuid
  `;
  if (!section || section.archived) {
    throw new HTTPException(404, { message: "Section not found" });
  }
}

/**
 * Opens the section's daily register for a date. Idempotent: an existing register for the
 * section and date is returned instead (created: false). A new one needs a school day on which the
 * school takes attendance once a day.
 */
export async function openDailyRegister(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  params: { section_id: string; session_date: string },
): Promise<{ register: DailyRegisterRow; created: boolean }> {
  await requireOpenSection(tx, schoolId, params.section_id);
  await assertCanTakeSectionRegister(tx, params.section_id, params.session_date);

  const [key] = await tx<{ attendance_session_id: string; session_created_at: Date }[]>`
    SELECT attendance_session_id, session_created_at
    FROM app.attendance_session_keys
    WHERE school_id = ${schoolId}::uuid
      AND section_id = ${params.section_id}::uuid
      AND session_date = ${params.session_date}::date
  `;
  if (key) {
    const [row] = await tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(REGISTER_COLUMNS)}
      FROM app.attendance_sessions
      WHERE id = ${key.attendance_session_id}::uuid
        AND school_id = ${schoolId}::uuid
        AND created_at = ${key.session_created_at}
    `;
    if (row) return { register: toDailyRegister(parseSessionRow(row)), created: false };
  }

  await assertRegisterDay(tx, params.session_date, "daily", { sectionId: params.section_id });

  const [row] = await tx<Record<string, unknown>[]>`
    INSERT INTO app.attendance_sessions
      (school_id, section_id, session_date, period, status, taken_by_user_id)
    VALUES
      (${schoolId}::uuid, ${params.section_id}::uuid, ${params.session_date}::date, NULL,
       'open', ${userId}::uuid)
    RETURNING ${tx.unsafe(REGISTER_COLUMNS)}
  `;
  if (!row) {
    throw new HTTPException(500, { message: "Failed to open the daily register" });
  }
  const register = toDailyRegister(parseSessionRow(row));

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "attendance_sessions",
    targetId: register.id,
    newValues: {
      section_id: params.section_id,
      session_date: params.session_date,
      status: "open",
    },
  });

  return { register, created: true };
}

/** Daily registers the caller can see (row scope), newest first. */
export async function listDailyRegisters(
  tx: TransactionSql,
  schoolId: string,
  params: { limit: number; offset: number; section_id?: string; session_date?: string },
): Promise<{ rows: DailyRegisterRow[]; total: number }> {
  const sectionFilter = params.section_id ? tx` AND s.section_id = ${params.section_id}` : tx``;
  const dateFilter = params.session_date
    ? tx` AND s.session_date = ${params.session_date}::date`
    : tx``;

  const [rows, countResult] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(REGISTER_COLUMNS)}
      FROM app.attendance_sessions s
      WHERE s.school_id = ${schoolId}
        AND s.section_id IS NOT NULL
        ${sectionFilter}
        ${dateFilter}
      ORDER BY s.session_date DESC, s.id DESC
      LIMIT ${params.limit}
      OFFSET ${params.offset}
    `,
    tx<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM app.attendance_sessions s
      WHERE s.school_id = ${schoolId}
        AND s.section_id IS NOT NULL
        ${sectionFilter}
        ${dateFilter}
    `,
  ]);

  return {
    rows: rows.map((row) => toDailyRegister(parseSessionRow(row))),
    total: Number(countResult[0]?.count ?? 0),
  };
}

export async function updateDailyRegisterStatus(
  tx: TransactionSql,
  schoolId: string,
  registerId: string,
  params: UpdateSessionStatusParams,
): Promise<DailyRegisterRow> {
  const session = await requireDailyRegister(tx, schoolId, registerId);
  return toDailyRegister(await transitionSession(tx, schoolId, session, params));
}

export async function recordDailyRegister(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  registerId: string,
  records: BatchRecordItem[],
): Promise<BatchRecordAttendanceResult> {
  await requireDailyRegister(tx, schoolId, registerId);
  return recordAttendanceBatch(tx, schoolId, userId, {
    attendance_session_id: registerId,
    records,
  });
}

/**
 * The section's daily roster (enrolled students, display names only). Null when the section does
 * not exist; a caller who may not take its register gets 403.
 */
export async function listSectionRoster(
  tx: TransactionSql,
  schoolId: string,
  sectionId: string,
): Promise<{ id: string; name: string }[] | null> {
  const [section] = await tx<{ id: string }[]>`
    SELECT id FROM app.sections WHERE id = ${sectionId}::uuid AND school_id = ${schoolId}::uuid
  `;
  if (!section) return null;
  await assertCanTakeSectionRegister(tx, sectionId);
  return tx<{ id: string; name: string }[]>`
    SELECT student_id AS id, name FROM app.section_register_roster(${sectionId}::uuid)
  `;
}

/**
 * The sections whose daily register the caller may take on `date` -- those whose grade level takes
 * attendance once a day on that date (its override, else the school's mode) -- each with that day's
 * register if one was opened. Sections are those of the academic year that contains the date (else
 * the active year), not archived. Also each class of that year the caller can see, with the mode
 * its grade takes attendance in that day, so a client can tell which classes take subject
 * registers without working the modes out itself.
 *
 * With `allModes`, the sections of the per-subject grades are listed too, each with its real mode
 * (and no daily register): the whole school's sections and rosters, for the principal's view of
 * every student. Row scope is the same either way.
 */
export async function listDailySections(
  tx: TransactionSql,
  schoolId: string,
  date: string,
  allModes = false,
): Promise<{
  date: string;
  attendance_mode: AttendanceMode;
  is_school_day: boolean;
  sections: DailySectionRow[];
  class_modes: { class_id: string; effective_attendance_mode: AttendanceMode }[];
}> {
  const day = await getSchoolCalendarDay(tx, date);
  const rows = await tx<Record<string, unknown>[]>`
    WITH year AS (
      SELECT id FROM app.academic_years
      WHERE school_id = ${schoolId}::uuid
      ORDER BY (${date}::date BETWEEN starts_on AND ends_on) DESC,
               (status = 'active') DESC,
               starts_on DESC
      LIMIT 1
    )
    SELECT section.id AS section_id, section.name, section.name_ar,
           grade.id AS grade_level_id, grade.name AS grade_level_name,
           grade.name_ar AS grade_level_name_ar,
           (SELECT count(*)::int FROM app.section_register_roster(section.id)) AS student_count,
           section.homeroom_teacher_id,
           homeroom_user.display_name AS homeroom_teacher_name,
           register.attendance_session_id AS register_id,
           section_mode.mode::text AS effective_attendance_mode
    FROM app.sections AS section
    CROSS JOIN LATERAL (
      SELECT app.attendance_mode_for(${date}::date, NULL, section.id) AS mode
    ) AS section_mode
    JOIN year ON year.id = section.academic_year_id
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    LEFT JOIN app.teachers AS homeroom
      ON homeroom.id = section.homeroom_teacher_id AND homeroom.school_id = section.school_id
    LEFT JOIN app.users AS homeroom_user
      ON homeroom_user.id = homeroom.user_id AND homeroom_user.school_id = homeroom.school_id
    LEFT JOIN app.attendance_session_keys AS register
      ON register.school_id = section.school_id
     AND register.section_id = section.id
     AND register.session_date = ${date}::date
    WHERE section.school_id = ${schoolId}::uuid
      AND section.archived_at IS NULL
      AND app.can_access_section_register(section.id)
      AND (${allModes} OR section_mode.mode = 'daily')
    ORDER BY grade.sort_order, grade.name, section.name, section.id
  `;
  const classModes = await tx<{ class_id: string; effective_attendance_mode: AttendanceMode }[]>`
    WITH year AS (
      SELECT id FROM app.academic_years
      WHERE school_id = ${schoolId}::uuid
      ORDER BY (${date}::date BETWEEN starts_on AND ends_on) DESC,
               (status = 'active') DESC,
               starts_on DESC
      LIMIT 1
    )
    SELECT class.id AS class_id,
           app.attendance_mode_for(${date}::date, class.id, NULL)::text
             AS effective_attendance_mode
    FROM app.classes AS class
    JOIN year ON year.id = class.academic_year_id
    WHERE class.school_id = ${schoolId}::uuid
      AND class.status <> 'cancelled'
    ORDER BY class.code, class.id
  `;

  const registerIds = rows
    .map((row) => row.register_id as string | null)
    .filter((id): id is string => id !== null);
  const registers = new Map<string, DailyRegisterRow>();
  if (registerIds.length > 0) {
    const found = await tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(REGISTER_COLUMNS)}
      FROM app.attendance_sessions
      WHERE school_id = ${schoolId}::uuid
        AND id = ANY (${registerIds}::uuid[])
        AND session_date = ${date}::date
    `;
    for (const row of found) {
      const register = toDailyRegister(parseSessionRow(row));
      registers.set(register.id, register);
    }
  }

  return {
    date,
    attendance_mode: day.attendance_mode,
    is_school_day: day.is_school_day,
    class_modes: [...classModes],
    sections: rows.map((row) => ({
      section_id: row.section_id as string,
      effective_attendance_mode: row.effective_attendance_mode as AttendanceMode,
      name: row.name as string,
      name_ar: (row.name_ar as string | null) ?? null,
      grade_level_id: row.grade_level_id as string,
      grade_level_name: row.grade_level_name as string,
      grade_level_name_ar: (row.grade_level_name_ar as string | null) ?? null,
      student_count: Number(row.student_count ?? 0),
      homeroom_teacher_id: (row.homeroom_teacher_id as string | null) ?? null,
      homeroom_teacher_name: (row.homeroom_teacher_name as string | null) ?? null,
      register: row.register_id ? (registers.get(row.register_id as string) ?? null) : null,
    })),
  };
}

export interface StudentAttendanceDayRow {
  date: string;
  status: AttendanceStatus;
  source: "daily" | "per_subject";
  absent_from_any: boolean;
  section_id: string | null;
  registers: number;
}

/**
 * One student's attendance per school day (the shared day view, app.student_attendance_days),
 * submitted or locked registers only, newest first. Row scope applies to the registers read.
 */
export async function listStudentAttendanceDays(
  tx: TransactionSql,
  studentId: string,
  startDate: string,
  endDate: string,
): Promise<StudentAttendanceDayRow[]> {
  const rows = await tx<Record<string, unknown>[]>`
    SELECT attendance_date::text AS date, status::text AS status, source, absent_any,
           section_id, registers
    FROM app.student_attendance_days(
      ${startDate}::date, ${endDate}::date, true, ${studentId}::uuid
    )
    ORDER BY attendance_date DESC
  `;
  return rows.map((row) => ({
    date: row.date as string,
    status: row.status as AttendanceStatus,
    source: row.source as "daily" | "per_subject",
    absent_from_any: row.absent_any as boolean,
    section_id: (row.section_id as string | null) ?? null,
    registers: Number(row.registers),
  }));
}

/** Per date in the range: the attendance mode in force and whether it is a school day. */
export async function listSchoolCalendar(
  tx: TransactionSql,
  startDate: string,
  endDate: string,
): Promise<{ date: string; attendance_mode: AttendanceMode; is_school_day: boolean }[]> {
  return tx<{ date: string; attendance_mode: AttendanceMode; is_school_day: boolean }[]>`
    SELECT calendar_date::text AS date, attendance_mode::text AS attendance_mode, is_school_day
    FROM app.school_calendar(${startDate}::date, ${endDate}::date)
    ORDER BY calendar_date
  `;
}
