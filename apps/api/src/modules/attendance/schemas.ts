import { z } from "@hono/zod-openapi";
import { uuidSchema, dateTimeSchema, dateSchema } from "@studafy/shared-schemas";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const attendanceSessionStatusSchema = z
  .enum(["draft", "open", "submitted", "locked", "cancelled"])
  .openapi({ description: "Lifecycle state of an attendance session." });

export type AttendanceSessionStatus = z.infer<typeof attendanceSessionStatusSchema>;

// ---------------------------------------------------------------------------
// Attendance Session
// ---------------------------------------------------------------------------

export const attendanceSessionSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    session_date: dateSchema.openapi({ description: "Educational business date." }),
    period: z
      .number()
      .int()
      .positive()
      .nullable()
      .openapi({ description: "Timetable period (1-based), or null for daily attendance." }),
    status: attendanceSessionStatusSchema,
    taken_by_user_id: uuidSchema
      .nullable()
      .openapi({ description: "User who opened the session." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("AttendanceSession");

export type AttendanceSession = z.infer<typeof attendanceSessionSchema>;

export const createAttendanceSessionBodySchema = z
  .object({
    class_id: uuidSchema.openapi({ description: "Class to take attendance for." }),
    session_date: z
      .string()
      .date()
      .openapi({ description: "Educational business date (YYYY-MM-DD)." }),
    period: z
      .number()
      .int()
      .positive()
      .optional()
      .openapi({ description: "Timetable period (1-based). Omit for daily attendance." }),
  })
  .openapi("CreateAttendanceSessionBody");

export type CreateAttendanceSessionBody = z.infer<typeof createAttendanceSessionBodySchema>;

export const updateAttendanceSessionBodySchema = z
  .object({
    status: attendanceSessionStatusSchema.openapi({ description: "New session status." }),
  })
  .openapi("UpdateAttendanceSessionBody");

export type UpdateAttendanceSessionBody = z.infer<typeof updateAttendanceSessionBodySchema>;

export const attendanceSessionListSchema = z
  .object({
    attendance_sessions: z.array(attendanceSessionSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("AttendanceSessionList");

export const attendanceSessionQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    class_id: uuidSchema.optional().openapi({ description: "Filter by class." }),
    session_date: z.string().date().optional().openapi({ description: "Filter by session date." }),
  })
  .openapi("AttendanceSessionQuery");

// ---------------------------------------------------------------------------
// Path params
// ---------------------------------------------------------------------------

export const sessionIdParamSchema = z
  .object({
    sessionId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "sessionId", in: "path" },
        description: "Attendance session UUID.",
      }),
  })
  .openapi("SessionIdParam");

// ---------------------------------------------------------------------------
// Attendance Records
// ---------------------------------------------------------------------------

export const attendanceStatusSchema = z
  .enum(["present", "absent", "late", "excused", "remote"])
  .openapi({ description: "Attendance status for a single student record." });

export type AttendanceStatus = z.infer<typeof attendanceStatusSchema>;

export const attendanceRecordSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    attendance_session_id: uuidSchema.openapi({ description: "Parent attendance session." }),
    student_id: uuidSchema.openapi({ description: "Student this record belongs to." }),
    status: attendanceStatusSchema,
    minutes_late: z
      .number()
      .int()
      .positive()
      .nullable()
      .openapi({ description: "Minutes late; non-null only when status is 'late'." }),
    reason: z.string().nullable().openapi({ description: "Optional free-text reason." }),
    recorded_by_user_id: uuidSchema
      .nullable()
      .openapi({ description: "User who recorded this entry." }),
    created_at: dateTimeSchema,
  })
  .openapi("AttendanceRecord");

export type AttendanceRecord = z.infer<typeof attendanceRecordSchema>;

export const classIdParamSchema = z
  .object({
    classId: z
      .string()
      .uuid()
      .openapi({ param: { name: "classId", in: "path" } }),
  })
  .openapi("AttendanceClassIdParam");

export const attendanceRosterSchema = z
  .object({
    class_id: uuidSchema,
    students: z
      .array(
        z.object({
          id: uuidSchema,
          name: z.string().openapi({ description: "Preferred (else first) name and last name." }),
        }),
      )
      .openapi({ description: "Actively enrolled students, ordered by name." }),
  })
  .openapi("AttendanceRoster");

export const studentIdParamSchema = z
  .object({
    studentId: z
      .string()
      .uuid()
      .openapi({ param: { name: "studentId", in: "path" }, description: "Student UUID." }),
  })
  .openapi("AttendanceStudentIdParam");

export const studentAttendanceQuerySchema = z
  .object({
    start_date: dateSchema.openapi({ description: "First session date to include (inclusive)." }),
    end_date: dateSchema.openapi({ description: "Last session date to include (inclusive)." }),
  })
  .superRefine((value, context) => {
    const start = Date.parse(`${value.start_date}T00:00:00Z`);
    const end = Date.parse(`${value.end_date}T00:00:00Z`);
    const inclusiveDays = Math.floor((end - start) / 86_400_000) + 1;
    if (end < start || inclusiveDays > 366) {
      context.issues.push({
        code: "custom",
        input: value,
        message: "Date range must be ordered and no longer than 366 inclusive days.",
      });
    }
  })
  .openapi("StudentAttendanceQuery");

export const studentAttendanceEntrySchema = z
  .object({
    id: uuidSchema.openapi({ description: "Attendance record id." }),
    attendance_session_id: uuidSchema,
    session_date: dateSchema,
    period: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "Period, or null for a daily register." }),
    class_id: uuidSchema,
    class_code: z.string(),
    status: attendanceStatusSchema,
    minutes_late: z.number().int().positive().nullable(),
    reason: z.string().nullable(),
  })
  .openapi("StudentAttendanceEntry");

export const studentAttendanceRecordsSchema = z
  .object({
    student_id: uuidSchema,
    records: z.array(studentAttendanceEntrySchema).openapi({
      description: "The student's records in the range, newest session first.",
    }),
  })
  .openapi("StudentAttendanceRecords");

export const attendanceSessionRecordsSchema = z
  .object({
    attendance_session_id: uuidSchema,
    records: z.array(attendanceRecordSchema).openapi({
      description: "Every record already taken in the session, ordered by student.",
    }),
  })
  .openapi("AttendanceSessionRecords");

export const batchRecordItemSchema = z
  .object({
    student_id: uuidSchema.openapi({ description: "Student to record attendance for." }),
    status: attendanceStatusSchema,
    minutes_late: z
      .number()
      .int()
      .positive()
      .optional()
      .openapi({ description: "Required when status is 'late'." }),
    reason: z.string().max(500).optional().openapi({ description: "Optional reason text." }),
  })
  .openapi("BatchRecordItem");

export type BatchRecordItem = z.infer<typeof batchRecordItemSchema>;

export const batchRecordAttendanceBodySchema = z
  .object({
    attendance_session_id: uuidSchema.openapi({ description: "Target attendance session." }),
    records: z
      .array(batchRecordItemSchema)
      .min(1)
      .max(50)
      .openapi({ description: "Student attendance states (1–50 entries)." }),
  })
  .openapi("BatchRecordAttendanceBody");

export type BatchRecordAttendanceBody = z.infer<typeof batchRecordAttendanceBodySchema>;

export const batchRecordAttendanceResponseSchema = z
  .object({
    attendance_session_id: uuidSchema,
    records: z.array(attendanceRecordSchema),
    created_count: z
      .number()
      .int()
      .openapi({ description: "Number of records inserted in this call." }),
    total_count: z
      .number()
      .int()
      .openapi({ description: "Total records for this session after this call." }),
  })
  .openapi("BatchRecordAttendanceResponse");

export type BatchRecordAttendanceResponse = z.infer<typeof batchRecordAttendanceResponseSchema>;

// ---------------------------------------------------------------------------
// Attendance mode, school days and daily registers (migration 000280)
// ---------------------------------------------------------------------------

export const attendanceModeSchema = z.enum(["per_subject", "daily"]).openapi({
  description:
    "How the school takes attendance: per_subject (one register per subject class, per lesson or " +
    "per day) or daily (one register per section per day).",
});

const schoolDaysSchema = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, { message: "Days must be unique." })
  .openapi({
    description:
      "Weekdays the school is open, 1=Monday..7=Sunday, in display order. The same list as the " +
      "timetable's school week.",
  });

export const gradeLevelModeSchema = z
  .object({
    grade_level_id: uuidSchema,
    attendance_mode: attendanceModeSchema,
  })
  .openapi("AttendanceGradeLevelMode", {
    description:
      "A grade level that takes attendance differently from the school (e.g. KG daily while the " +
      "school is per subject). A grade not listed follows the school's attendance_mode.",
  });

const gradeLevelModesSchema = z.array(gradeLevelModeSchema).max(200);

export const attendanceSettingsSchema = z
  .object({
    attendance_mode: attendanceModeSchema.openapi({
      description: "The school-wide mode in force today.",
    }),
    school_days: schoolDaysSchema.openapi({ description: "The school days in force today." }),
    grade_level_modes: gradeLevelModesSchema.openapi({
      description:
        "Grade levels whose mode differs from the school's today. Absent grades follow the " +
        "school-wide attendance_mode.",
    }),
    today: dateSchema.openapi({ description: "The school's local date." }),
    is_school_day_today: z.boolean(),
    school_days_enforced: z.boolean().openapi({
      description:
        "Whether the school has saved its attendance settings. Until it has, school days are not " +
        "enforced: registers open on any day and reports count every day. They are enforced from " +
        "the school-local day after the first save.",
    }),
    suggested_school_days: schoolDaysSchema.nullable().openapi({
      description:
        "A school week to offer before the first save, from the school's country (Monday–Friday " +
        "in AE, LB, MA and TN; Sunday–Thursday elsewhere). Null once saved, or when the school " +
        "already set its own week in the timetable.",
    }),
    pending: z
      .object({
        attendance_mode: attendanceModeSchema,
        school_days: schoolDaysSchema,
        grade_level_modes: gradeLevelModesSchema,
        effective_from: dateSchema.openapi({ description: "The first day the change applies." }),
      })
      .nullable()
      .openapi({
        description:
          "A saved change that applies from a later day (a change always applies from the " +
          "school's next day), or null.",
      }),
    saved_at: dateTimeSchema
      .nullable()
      .openapi({ description: "When the school first saved its attendance settings." }),
  })
  .openapi("AttendanceSettings");

export const updateAttendanceSettingsBodySchema = z
  .object({
    attendance_mode: attendanceModeSchema,
    school_days: schoolDaysSchema,
    grade_level_modes: gradeLevelModesSchema.optional().openapi({
      description:
        "The complete list of grade-level overrides; a grade left out follows the school. Omit " +
        "the field to leave the overrides as they are.",
    }),
  })
  .openapi("UpdateAttendanceSettingsBody");

export const attendanceCalendarQuerySchema = z
  .object({
    start_date: dateSchema.openapi({ description: "First date (inclusive)." }),
    end_date: dateSchema.openapi({ description: "Last date (inclusive); at most 366 days." }),
  })
  .superRefine((value, context) => {
    const start = Date.parse(`${value.start_date}T00:00:00Z`);
    const end = Date.parse(`${value.end_date}T00:00:00Z`);
    const inclusiveDays = Math.floor((end - start) / 86_400_000) + 1;
    if (end < start || inclusiveDays > 366) {
      context.issues.push({
        code: "custom",
        input: value,
        message: "Date range must be ordered and no longer than 366 inclusive days.",
      });
    }
  })
  .openapi("AttendanceCalendarQuery");

export const attendanceCalendarSchema = z
  .object({
    days: z.array(
      z.object({
        date: dateSchema,
        attendance_mode: attendanceModeSchema,
        is_school_day: z.boolean(),
      }),
    ),
  })
  .openapi("AttendanceCalendar");

export const dailyRegisterSchema = z
  .object({
    id: uuidSchema.openapi({
      description:
        "The register's id. It is an attendance session id, so the correction and record-history " +
        "endpoints accept its records as they do any other.",
    }),
    school_id: uuidSchema,
    section_id: uuidSchema.openapi({ description: "The section the register is for." }),
    session_date: dateSchema.openapi({ description: "Educational business date." }),
    status: attendanceSessionStatusSchema,
    taken_by_user_id: uuidSchema.nullable(),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("DailyAttendanceRegister");

export const openDailyRegisterBodySchema = z
  .object({
    section_id: uuidSchema.openapi({ description: "Section to take the daily register for." }),
    session_date: z
      .string()
      .date()
      .openapi({ description: "Educational business date (YYYY-MM-DD)." }),
  })
  .openapi("OpenDailyAttendanceRegisterBody");

export const dailyRegisterQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    section_id: uuidSchema.optional().openapi({ description: "Filter by section." }),
    session_date: z.string().date().optional().openapi({ description: "Filter by date." }),
  })
  .openapi("DailyAttendanceRegisterQuery");

export const dailyRegisterListSchema = z
  .object({
    registers: z.array(dailyRegisterSchema),
    total: z.number().int(),
  })
  .openapi("DailyAttendanceRegisterList");

export const registerIdParamSchema = z
  .object({
    registerId: z
      .string()
      .uuid()
      .openapi({ param: { name: "registerId", in: "path" }, description: "Daily register UUID." }),
  })
  .openapi("DailyRegisterIdParam");

export const sectionIdParamSchema = z
  .object({
    sectionId: z
      .string()
      .uuid()
      .openapi({ param: { name: "sectionId", in: "path" }, description: "Section UUID." }),
  })
  .openapi("AttendanceSectionIdParam");

export const dailySectionsQuerySchema = z
  .object({
    date: z.string().date().openapi({ description: "The day to list registers for." }),
    all_modes: z
      .enum(["true", "false"])
      .optional()
      .openapi({
        description:
          "When true, also lists the sections whose grade takes subject registers that day, each " +
          "with its real mode and no daily register: the whole school's sections, for a view of " +
          "every student. Who sees which section is unchanged.",
      }),
  })
  .openapi("DailyAttendanceSectionsQuery");

export const dailySectionSchema = z
  .object({
    section_id: uuidSchema,
    effective_attendance_mode: attendanceModeSchema.openapi({
      description:
        "The mode the section's grade takes attendance in that day: always daily unless " +
        "all_modes was asked for.",
    }),
    name: z.string(),
    name_ar: z.string().nullable(),
    grade_level_id: uuidSchema,
    grade_level_name: z.string(),
    grade_level_name_ar: z.string().nullable(),
    student_count: z.number().int().nonnegative(),
    homeroom_teacher_id: uuidSchema.nullable(),
    homeroom_teacher_name: z.string().nullable(),
    register: dailyRegisterSchema
      .nullable()
      .openapi({ description: "The day's register, or null when none was opened yet." }),
  })
  .openapi("DailyAttendanceSection");

export const dailySectionsSchema = z
  .object({
    date: dateSchema,
    attendance_mode: attendanceModeSchema.openapi({ description: "The mode in force that day." }),
    is_school_day: z.boolean(),
    sections: z.array(dailySectionSchema).openapi({
      description:
        "Sections whose grade takes attendance once a day that day (with all_modes, every " +
        "section) and whose daily register the caller may take, in grade then name order: every " +
        "such section of the day's academic year for a school admin, principal or the attendance " +
        "officer; only their own sections for a homeroom teacher.",
    }),
    class_modes: z
      .array(
        z.object({
          class_id: uuidSchema,
          effective_attendance_mode: attendanceModeSchema,
        }),
      )
      .openapi({
        description:
          "Each class of the day's academic year the caller can see, with the mode its grade " +
          "(through its section; the school's when it has none) takes attendance in that day. " +
          "Classes in daily mode take no subject register.",
      }),
  })
  .openapi("DailyAttendanceSections");

export const dailyRegisterRecordsResponseSchema = batchRecordAttendanceResponseSchema
  .extend({
    updated_count: z
      .number()
      .int()
      .openapi({
        description:
          "Records changed by this call: re-posting a student replaces their mark, while the " +
          "register is open and on its own school day after it was submitted.",
      }),
  })
  .openapi("DailyAttendanceRegisterRecordsResponse");

export const sectionRosterSchema = z
  .object({
    section_id: uuidSchema,
    students: z
      .array(z.object({ id: uuidSchema, name: z.string() }))
      .openapi({ description: "The section's enrolled students, ordered by name." }),
  })
  .openapi("AttendanceSectionRoster");

export const dailyRegisterRecordsBodySchema = z
  .object({
    records: z
      .array(batchRecordItemSchema)
      .min(1)
      .max(50)
      .openapi({ description: "Student attendance states (1–50 entries)." }),
  })
  .openapi("DailyRegisterRecordsBody");

export const studentAttendanceDaySchema = z
  .object({
    date: dateSchema,
    status: attendanceStatusSchema.openapi({
      description:
        "The student's attendance that day. From the daily register when there is one; otherwise " +
        "folded from that day's subject registers: attended any (present, remote or late) is " +
        "present or late, otherwise absent if absent from any, else excused.",
    }),
    source: z.enum(["daily", "per_subject"]),
    absent_from_any: z
      .boolean()
      .openapi({ description: "Absent from at least one register that day (the alert rule)." }),
    section_id: uuidSchema.nullable().openapi({ description: "The daily register's section." }),
    registers: z.number().int().positive(),
  })
  .openapi("StudentAttendanceDay");

export const studentAttendanceDaysSchema = z
  .object({
    student_id: uuidSchema,
    days: z.array(studentAttendanceDaySchema).openapi({
      description: "Submitted or locked attendance on school days only, newest first.",
    }),
  })
  .openapi("StudentAttendanceDays");
