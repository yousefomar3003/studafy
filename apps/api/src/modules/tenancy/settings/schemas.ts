import { z } from "@hono/zod-openapi";

import { examWeightsProblem } from "../../grading/exam-structure";
import { examStructureSchema, examWeightsSchema } from "../../grading/schemas";

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

export const localeEnum = z.enum(["en", "fr", "ar", "es", "pt", "de"]).openapi({
  description: "ISO 639-1 locale code for the school's default language.",
  example: "en",
});

export const timezoneSchema = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[A-Za-z]+\/[A-Za-z_]+$/, "Must be a valid IANA timezone (e.g. Africa/Casablanca).")
  .openapi({
    description: "IANA timezone identifier used for timetable rendering and scheduling.",
    example: "Africa/Casablanca",
  });

/**
 * Retired by owner's decision 8 (plan item 12): letters, averages, GPA and pass/fail all come from
 * the academic setup (grade programs, subject configurations, grade scales). The value is still
 * accepted and returned so older clients keep working, but nothing reads it any more. The column
 * stays until the settings screen is gone everywhere.
 */
const gradingSchemeEnum = z.enum(["letter", "percentage", "gpa", "numeric", "pass_fail"]).openapi({
  description:
    "Deprecated and ignored: grades follow the academic setup's grade scales. Still accepted and returned for older clients; it no longer affects any letter, average or GPA.",
  example: "letter",
  deprecated: true,
});

const invitationExpiryDaysSchema = z.number().int().min(1).max(365).openapi({
  description: "Number of days before an unused invitation expires.",
  example: 7,
});

const attendanceThresholdSchema = z.number().min(0).max(100).openapi({
  description: "Percentage threshold (0-100).",
  example: 75,
});

const attendanceCorrectionWindowHoursSchema = z
  .number()
  .int()
  .min(1)
  .max(8760)
  .openapi({
    description:
      "Hours after a session's business date during which a teacher may still correct its " +
      "attendance records. Past it, only a principal may correct, as an out-of-window override.",
    example: 48,
  });

// ---------------------------------------------------------------------------
// Request (PATCH body)
// ---------------------------------------------------------------------------

export const updateSchoolSettingsBodySchema = z
  .object({
    locale: localeEnum.optional().openapi({ description: "Default locale for the school." }),
    timezone: timezoneSchema.optional().openapi({ description: "IANA timezone." }),
    grading_scheme: gradingSchemeEnum.optional().openapi({
      description: "Deprecated and ignored (accepted for older clients).",
      deprecated: true,
    }),
    invitation_expiry_days: invitationExpiryDaysSchema.optional().openapi({
      description: "Invitation validity in days.",
    }),
    attendance_alert_threshold: attendanceThresholdSchema.optional().openapi({
      description: "Attendance percentage at which an alert fires.",
    }),
    absence_alert_threshold: attendanceThresholdSchema.optional().openapi({
      description: "Absence percentage at which an alert fires.",
    }),
    parent_discipline_visibility: z.boolean().optional().openapi({
      description: "When true, parents can view their own child's resolved discipline incidents.",
      example: false,
    }),
    allow_parent_device_signin: z
      .boolean()
      .optional()
      .openapi({
        description:
          "When true, a linked parent can put their child's own account on their phone from the " +
          "parent app, without the child's member ID and password.",
        example: true,
      }),
    allow_voice_notes: z
      .boolean()
      .optional()
      .openapi({
        description:
          "When true, parents and teachers can send voice notes in chats. Notes already sent stay " +
          "playable when it is turned off.",
        example: true,
      }),
    attendance_correction_window_hours: attendanceCorrectionWindowHoursSchema.optional().openapi({
      description: "Attendance correction window, in hours.",
    }),
    exam_structure: examStructureSchema.optional().openapi({
      description: "Exam system subjects are set up with. Send together with exam_weights.",
    }),
    exam_weights: examWeightsSchema.optional().openapi({
      description: "Share of a term per part of exam_structure; totals 100.",
    }),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.exam_structure === undefined && body.exam_weights === undefined) return;
    if (body.exam_structure === undefined || body.exam_weights === undefined) {
      ctx.addIssue({
        code: "custom",
        path: [body.exam_structure === undefined ? "exam_structure" : "exam_weights"],
        message: "Send exam_structure and exam_weights together.",
      });
      return;
    }
    const problem = examWeightsProblem(body.exam_structure, body.exam_weights);
    if (problem) ctx.addIssue({ code: "custom", path: ["exam_weights"], message: problem });
  })
  .openapi("UpdateSchoolSettings");

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

export const schoolSettingsResponseSchema = z
  .object({
    locale: localeEnum.openapi({ description: "School locale." }),
    timezone: timezoneSchema.openapi({ description: "IANA timezone." }),
    grading_scheme: gradingSchemeEnum.openapi({
      description: "Deprecated and ignored: the last value saved, returned for older clients.",
      deprecated: true,
    }),
    invitation_expiry_days: z.number().int().openapi({ description: "Invitation expiry (days)." }),
    attendance_alert_threshold: z.number().openapi({
      description: "Attendance alert threshold (%).",
    }),
    absence_alert_threshold: z.number().openapi({ description: "Absence alert threshold (%)." }),
    parent_discipline_visibility: z.boolean().openapi({
      description: "When true, parents can view their own child's resolved discipline incidents.",
      example: false,
    }),
    allow_parent_device_signin: z.boolean().openapi({
      description:
        "When true, a linked parent can put their child's own account on their phone from the " +
        "parent app, without the child's member ID and password.",
      example: true,
    }),
    allow_voice_notes: z.boolean().openapi({
      description:
        "When true, parents and teachers can send voice notes in chats. Notes already sent stay " +
        "playable when it is turned off.",
      example: true,
    }),
    attendance_correction_window_hours: attendanceCorrectionWindowHoursSchema.openapi({
      description: "Attendance correction window, in hours.",
    }),
    exam_structure: examStructureSchema,
    exam_weights: examWeightsSchema,
    created_at: z
      .string()
      .datetime()
      .openapi({ description: "Row creation timestamp (ISO 8601)." }),
    updated_at: z
      .string()
      .datetime()
      .openapi({ description: "Last modification timestamp (ISO 8601)." }),
  })
  .openapi("SchoolSettings");
