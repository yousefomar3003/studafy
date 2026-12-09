/**
 * The school's attendance calendar (migration 000280): which attendance mode is in force on a date
 * and whether that date is a school day, plus the attendance settings that drive both.
 *
 * The database is the source of truth. `app.school_settings` holds the mode and the school days as
 * last saved; a trigger copies every change into `app.attendance_settings_history` effective from
 * the school's next local day, and `app.school_calendar()` answers per date from that history. The
 * school days are the timetable's school week (`school_days`, migration 000122), so saving them here
 * or from the timetable's school-week dialog is the same write.
 */

import { ERROR_CODES } from "@studafy/constants";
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

export interface AttendanceSettings {
  /** The mode in force today (school-local). */
  attendance_mode: AttendanceMode;
  /** The school days in force today, 1=Mon..7=Sun, in the school's display order. */
  school_days: number[];
  /** The school's local date the two fields above describe. */
  today: string;
  is_school_day_today: boolean;
  /** A saved change that starts on a later day, or null when today's settings are the latest. */
  pending: {
    attendance_mode: AttendanceMode;
    school_days: number[];
    effective_from: string;
  } | null;
  /** When the school first saved its attendance settings; null until it has. */
  saved_at: Date | null;
}

/** Mirrors the column defaults (000122, 000280) for a school whose settings row doesn't exist yet. */
const DEFAULT_SCHOOL_DAYS = [7, 1, 2, 3, 4];

/** The mode and school-day status of one date, for the armed school. */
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
    is_school_day: row?.is_school_day ?? false,
  };
}

/**
 * Refuses a register on `date` unless it is a school day and the school takes attendance the
 * `expected` way on that day. Opening and recording a register both call this.
 */
export async function assertRegisterDay(
  tx: TransactionSql,
  date: string,
  expected: AttendanceMode,
): Promise<void> {
  const day = await getSchoolCalendarDay(tx, date);
  if (!day.is_school_day) {
    throw new CodedHttpException(
      422,
      ERROR_CODES.ATTENDANCE_NOT_SCHOOL_DAY,
      `${date} is not a school day`,
      { localized: true },
    );
  }
  if (day.attendance_mode !== expected) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.ATTENDANCE_MODE_MISMATCH,
      expected === "daily"
        ? `The school takes attendance per subject on ${date}; open a class register instead`
        : `The school takes attendance once a day on ${date}; open the section's daily register instead`,
      { localized: true },
    );
  }
}

export async function getAttendanceSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<AttendanceSettings> {
  const [today] = await tx<{ today: string }[]>`SELECT app.school_today()::text AS today`;
  const todayDate = today!.today;

  // The settings in force today, and the latest saved change if it starts later.
  const history = await tx<
    { effective_from: string; attendance_mode: AttendanceMode; school_days: number[] }[]
  >`
    SELECT history.effective_from::text AS effective_from,
           history.attendance_mode::text AS attendance_mode,
           history.school_days::int[] AS school_days
    FROM app.attendance_settings_history AS history
    WHERE history.school_id = ${schoolId}::uuid
      AND (history.effective_from <= ${todayDate}::date
           OR history.effective_from = (
             SELECT max(h.effective_from) FROM app.attendance_settings_history AS h
             WHERE h.school_id = ${schoolId}::uuid
           ))
    -- By the date column, not the text output column of the same name: as text, '-infinity'
    -- sorts after real dates under a linguistic collation (en_US ignores the hyphen), and the
    -- pending change would be lost.
    ORDER BY history.effective_from DESC
    LIMIT 2
  `;
  const [settings] = await tx<{ saved_at: Date | null }[]>`
    SELECT attendance_settings_saved_at AS saved_at
    FROM app.school_settings
    WHERE school_id = ${schoolId}::uuid
  `;

  const latest = history[0];
  const current = history.find((row) => row.effective_from <= todayDate) ?? null;
  const inForce = current ?? {
    attendance_mode: "per_subject" as AttendanceMode,
    school_days: DEFAULT_SCHOOL_DAYS,
  };
  const isoWeekday = ((new Date(`${todayDate}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

  return {
    attendance_mode: inForce.attendance_mode,
    school_days: inForce.school_days,
    today: todayDate,
    is_school_day_today: inForce.school_days.includes(isoWeekday),
    pending:
      latest && latest.effective_from > todayDate
        ? {
            attendance_mode: latest.attendance_mode,
            school_days: latest.school_days,
            effective_from: latest.effective_from,
          }
        : null,
    saved_at: settings?.saved_at ?? null,
  };
}

/**
 * Saves the attendance mode and the school days. A change takes effect from the school's next
 * day (the database trigger dates it); saving the same values again changes nothing but still
 * records that the school reviewed them (the setup guide's done condition).
 */
export async function updateAttendanceSettings(
  tx: TransactionSql,
  schoolId: string,
  input: { attendance_mode: AttendanceMode; school_days: number[] },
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

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_settings",
    targetId: schoolId,
    oldValues: before
      ? { attendance_mode: before.attendance_mode, school_days: before.school_days }
      : null,
    newValues: { attendance_mode: input.attendance_mode, school_days: input.school_days },
  });

  return getAttendanceSettings(tx, schoolId);
}
