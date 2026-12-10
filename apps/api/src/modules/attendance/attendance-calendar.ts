/**
 * The school's attendance calendar (migration 000280): which attendance mode is in force on a date
 * (school-wide, and per grade level where the school overrides it) and whether that date is a
 * school day, plus the attendance settings that drive both.
 *
 * The database is the source of truth. `app.school_settings` holds the school's mode and school
 * days as last saved, `app.grade_levels.attendance_mode` each grade's override; triggers copy every
 * change into history tables effective from the school's next local day, and `app.school_calendar()`
 * / `app.attendance_mode_for()` answer per date from that history. The school days are the
 * timetable's school week (`school_days`, migration 000122), so saving them here or from the
 * timetable's school-week dialog is the same write.
 *
 * School days are enforced only from the day after the school first saves its attendance settings.
 * Until then every date is a school day (registers open on any day, reports count every day), which
 * is how every school behaved before 000280.
 */

import { defaultSchoolDaysForCountry, ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";

import type { TransactionSql } from "postgres";

export type AttendanceMode = "per_subject" | "daily";

export interface SchoolCalendarDay {
  date: string;
  attendance_mode: AttendanceMode;
  is_school_day: boolean;
}

/** A grade level that takes attendance differently from the school. */
export interface GradeLevelMode {
  grade_level_id: string;
  attendance_mode: AttendanceMode;
}

export interface AttendanceSettings {
  /** The school-wide mode in force today (school-local). */
  attendance_mode: AttendanceMode;
  /** The school days in force today, 1=Mon..7=Sun, in the school's display order. */
  school_days: number[];
  /** Grade levels whose mode differs from the school's today; any other grade follows the school. */
  grade_level_modes: GradeLevelMode[];
  /** The school's local date the fields above describe. */
  today: string;
  is_school_day_today: boolean;
  /** The settings as they will be from a later day, or null when today's settings are the latest. */
  pending: {
    attendance_mode: AttendanceMode;
    school_days: number[];
    grade_level_modes: GradeLevelMode[];
    effective_from: string;
  } | null;
  /** When the school first saved its attendance settings; null until it has. */
  saved_at: Date | null;
  /**
   * Whether the school has saved its attendance settings, which is what turns on its school days:
   * from the school-local day after the first save, registers are refused on other days and
   * reports, alerts and notices count only school days. Until then every day is open.
   */
  school_days_enforced: boolean;
  /**
   * A school week to offer the school before its first save, from its country. Null once saved, or
   * when the school already set its own week in the timetable.
   */
  suggested_school_days: number[] | null;
}

/** Mirrors the column defaults (000122, 000280) for a school whose settings row doesn't exist yet. */
const DEFAULT_SCHOOL_DAYS = [7, 1, 2, 3, 4];

/** The mode and school-day status of one date, for the armed school (school-wide mode). */
export async function getSchoolCalendarDay(
  tx: TransactionSql,
  date: string,
): Promise<SchoolCalendarDay> {
  const [row] = await tx<{ attendance_mode: AttendanceMode; is_school_day: boolean }[]>`
    SELECT attendance_mode::text AS attendance_mode, is_school_day
    FROM app.school_calendar(${date}::date, ${date}::date)
  `;
  return {
    date,
    attendance_mode: row?.attendance_mode ?? "per_subject",
    is_school_day: row?.is_school_day ?? true,
  };
}

/** Which register is being opened or recorded: a subject class's, or a section's daily one. */
export type RegisterTarget = { classId: string } | { sectionId: string };

/**
 * Refuses a register on `date` unless it is a school day and the register's grade level (else the
 * school) takes attendance the `expected` way on that day. Opening and recording a register both
 * call this.
 */
export async function assertRegisterDay(
  tx: TransactionSql,
  date: string,
  expected: AttendanceMode,
  target: RegisterTarget,
): Promise<void> {
  const classId = "classId" in target ? target.classId : null;
  const sectionId = "sectionId" in target ? target.sectionId : null;
  const [day] = await tx<{ is_school_day: boolean; attendance_mode: AttendanceMode }[]>`
    SELECT calendar.is_school_day,
           app.attendance_mode_for(${date}::date, ${classId}::uuid, ${sectionId}::uuid)::text
             AS attendance_mode
    FROM app.school_calendar(${date}::date, ${date}::date) AS calendar
  `;
  if (day && !day.is_school_day) {
    throw new CodedHttpException(
      422,
      ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY,
      `${date} is not a school day`,
      { localized: true },
    );
  }
  if ((day?.attendance_mode ?? "per_subject") !== expected) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ATTENDANCE_MODE_MISMATCH,
      expected === "daily"
        ? `This section's grade takes attendance per subject on ${date}; open a class register instead`
        : `This class's grade takes attendance once a day on ${date}; open the section's daily register instead`,
      { localized: true },
    );
  }
}

/** The school's mode, school days and grade overrides in force on `date`. */
async function settingsOn(
  tx: TransactionSql,
  schoolId: string,
  date: string,
): Promise<{
  attendance_mode: AttendanceMode;
  school_days: number[];
  grade_level_modes: GradeLevelMode[];
}> {
  // By the date column, never by a text rendering of it: as text, '-infinity' sorts after real
  // dates under a linguistic collation (en_US ignores the hyphen).
  const [school] = await tx<{ attendance_mode: AttendanceMode; school_days: number[] }[]>`
    SELECT history.attendance_mode::text AS attendance_mode,
           history.school_days::int[] AS school_days
    FROM app.attendance_settings_history AS history
    WHERE history.school_id = ${schoolId}::uuid
      AND history.effective_from <= ${date}::date
    ORDER BY history.effective_from DESC
    LIMIT 1
  `;
  const grades = await tx<{ grade_level_id: string; attendance_mode: AttendanceMode | null }[]>`
    SELECT override.grade_level_id, override.attendance_mode::text AS attendance_mode
    FROM (
      SELECT DISTINCT ON (history.grade_level_id)
             history.grade_level_id, history.attendance_mode
      FROM app.grade_level_attendance_mode_history AS history
      WHERE history.school_id = ${schoolId}::uuid
        AND history.effective_from <= ${date}::date
      ORDER BY history.grade_level_id, history.effective_from DESC
    ) AS override
    JOIN app.grade_levels AS grade
      ON grade.id = override.grade_level_id AND grade.school_id = ${schoolId}::uuid
    WHERE override.attendance_mode IS NOT NULL
    ORDER BY grade.sort_order, grade.name, grade.id
  `;
  return {
    attendance_mode: school?.attendance_mode ?? "per_subject",
    school_days: school?.school_days ?? DEFAULT_SCHOOL_DAYS,
    grade_level_modes: grades.map((row) => ({
      grade_level_id: row.grade_level_id,
      attendance_mode: row.attendance_mode as AttendanceMode,
    })),
  };
}

function sameDays(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

export async function getAttendanceSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<AttendanceSettings> {
  const [today] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
  const todayDate = today!.today;

  const [current, calendarToday, [stored], [latest]] = await Promise.all([
    settingsOn(tx, schoolId, todayDate),
    getSchoolCalendarDay(tx, todayDate),
    tx<{ saved_at: Date | null; school_days: number[] | null; country: string | null }[]>`
      SELECT settings.attendance_settings_saved_at AS saved_at,
             settings.school_days::int[] AS school_days,
             (SELECT country.alpha2_code
              FROM app.schools AS school
              JOIN app.countries AS country ON country.id = school.country_id
              WHERE school.id = ${schoolId}::uuid) AS country
      FROM (SELECT 1) AS one
      LEFT JOIN app.school_settings AS settings ON settings.school_id = ${schoolId}::uuid
    `,
    // The last date any saved change takes effect, if it is still ahead.
    tx<{ effective_from: string | null }[]>`
      SELECT latest.effective_from::text AS effective_from
      FROM (
        SELECT GREATEST(
          (SELECT max(history.effective_from) FROM app.attendance_settings_history AS history
           WHERE history.school_id = ${schoolId}::uuid),
          (SELECT max(history.effective_from)
           FROM app.grade_level_attendance_mode_history AS history
           WHERE history.school_id = ${schoolId}::uuid)
        ) AS effective_from
      ) AS latest
      WHERE latest.effective_from > ${todayDate}::date
    `,
  ]);

  const pendingFrom = latest?.effective_from ?? null;
  const pending = pendingFrom
    ? { ...(await settingsOn(tx, schoolId, pendingFrom)), effective_from: pendingFrom }
    : null;

  const savedAt = stored?.saved_at ?? null;
  // Offer the country's week only to a school that never saved and still has the column default
  // week, so a week the school set itself in the timetable is never replaced.
  const storedDays = stored?.school_days ?? DEFAULT_SCHOOL_DAYS;
  const suggested =
    savedAt === null && sameDays(storedDays, DEFAULT_SCHOOL_DAYS)
      ? defaultSchoolDaysForCountry(stored?.country ?? null)
      : null;

  return {
    attendance_mode: current.attendance_mode,
    school_days: current.school_days,
    grade_level_modes: current.grade_level_modes,
    today: todayDate,
    is_school_day_today: calendarToday.is_school_day,
    pending,
    saved_at: savedAt,
    school_days_enforced: savedAt !== null,
    suggested_school_days: suggested,
  };
}

/**
 * Saves the attendance mode, the school days and, when given, the grade-level overrides (the full
 * list: a grade left out follows the school). Every change takes effect from the school's next day
 * (the database triggers date it); saving the same values again changes nothing but still records
 * that the school reviewed them, which turns its school days on and ticks the setup guide step.
 */
export async function updateAttendanceSettings(
  tx: TransactionSql,
  schoolId: string,
  input: {
    attendance_mode: AttendanceMode;
    school_days: number[];
    grade_level_modes?: GradeLevelMode[] | undefined;
  },
): Promise<AttendanceSettings> {
  const [before] = await tx<{ attendance_mode: AttendanceMode; school_days: number[] }[]>`
    SELECT attendance_mode::text AS attendance_mode, school_days::int[] AS school_days
    FROM app.school_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  await tx`
    INSERT INTO app.school_settings (school_id)
    VALUES (${schoolId}::uuid)
    ON CONFLICT (school_id) DO NOTHING
  `;
  const updated = await tx`
    UPDATE app.school_settings
    SET attendance_mode = ${input.attendance_mode}::app.attendance_mode,
        school_days = ${input.school_days}::smallint[],
        -- updated_at is left alone on purpose: the setup guide reads updated_at > created_at as
        -- "the school profile was set up", which saving attendance settings is not.
        attendance_settings_saved_at = COALESCE(attendance_settings_saved_at, CURRENT_TIMESTAMP)
    WHERE school_id = ${schoolId}::uuid
    RETURNING school_id
  `;
  if (updated.length === 0) {
    throw new HTTPException(500, { message: "Failed to update attendance settings." });
  }

  let gradeChange: { before: GradeLevelMode[]; after: GradeLevelMode[] } | null = null;
  if (input.grade_level_modes !== undefined) {
    gradeChange = await replaceGradeLevelModes(tx, schoolId, input.grade_level_modes);
  }

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_settings",
    targetId: schoolId,
    oldValues: {
      ...(before
        ? { attendance_mode: before.attendance_mode, school_days: before.school_days }
        : {}),
      ...(gradeChange ? { grade_level_modes: gradeChange.before } : {}),
    },
    newValues: {
      attendance_mode: input.attendance_mode,
      school_days: input.school_days,
      ...(gradeChange ? { grade_level_modes: gradeChange.after } : {}),
    },
  });

  return getAttendanceSettings(tx, schoolId);
}

/** Makes `modes` the school's complete set of grade-level overrides. */
async function replaceGradeLevelModes(
  tx: TransactionSql,
  schoolId: string,
  modes: GradeLevelMode[],
): Promise<{ before: GradeLevelMode[]; after: GradeLevelMode[] }> {
  const ids = modes.map((mode) => mode.grade_level_id);
  if (new Set(ids).size !== ids.length) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Each grade level may appear once in grade_level_modes",
    );
  }
  if (ids.length > 0) {
    const found = await tx<{ id: string }[]>`
      SELECT id FROM app.grade_levels
      WHERE school_id = ${schoolId}::uuid AND id = ANY (${ids}::uuid[])
    `;
    if (found.length !== ids.length) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.VALIDATION_FAILED,
        "grade_level_modes names a grade level that is not in this school",
      );
    }
  }

  const before = await tx<GradeLevelMode[]>`
    SELECT id AS grade_level_id, attendance_mode::text AS attendance_mode
    FROM app.grade_levels
    WHERE school_id = ${schoolId}::uuid AND attendance_mode IS NOT NULL
    ORDER BY sort_order, name, id
  `;

  // Clear the grades no longer listed, then set the listed ones. Only rows whose value changes are
  // touched, so the history trigger records exactly the changes.
  await tx`
    UPDATE app.grade_levels
    SET attendance_mode = NULL
    WHERE school_id = ${schoolId}::uuid
      AND attendance_mode IS NOT NULL
      AND id <> ALL (${ids}::uuid[])
  `;
  if (modes.length > 0) {
    await tx`
      UPDATE app.grade_levels AS grade
      SET attendance_mode = wanted.attendance_mode::app.attendance_mode
      FROM jsonb_to_recordset(${tx.json(modes as unknown as Parameters<typeof tx.json>[0])}::jsonb)
        AS wanted (grade_level_id uuid, attendance_mode text)
      WHERE grade.school_id = ${schoolId}::uuid
        AND grade.id = wanted.grade_level_id
        AND grade.attendance_mode IS DISTINCT FROM wanted.attendance_mode::app.attendance_mode
    `;
  }

  return { before: [...before], after: modes };
}
