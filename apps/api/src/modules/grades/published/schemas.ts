import { z } from "@hono/zod-openapi";
import { dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { gradeDisplaySchema } from "../../grading/schemas";

export const gradeSourceSchema = z.enum(["academic_setup", "gradebook"]).openapi("GradeSource", {
  description:
    "Where a letter or average comes from: the principal's academic setup (grade scale, finalized results), or -- only for a student whose grade has no academic setup for the year -- the older gradebook.",
});

export const publishedGradeParamsSchema = z
  .object({
    studentId: uuidSchema.openapi({
      param: { name: "studentId", in: "path" },
      description: "Student whose published grades are requested.",
    }),
    termId: uuidSchema.openapi({
      param: { name: "termId", in: "path" },
      description: "Academic term to render.",
    }),
  })
  .openapi("PublishedGradeParams");

export const publishedGradeSchema = z
  .object({
    id: uuidSchema,
    grade_submission_id: uuidSchema,
    gradebook_id: uuidSchema,
    class: z.object({
      id: uuidSchema,
      code: z.string(),
    }),
    course: z.object({
      id: uuidSchema,
      code: z.string(),
      name: z.string(),
      credit_hours: z.number().positive(),
      subject_name_ar: z.string().optional().openapi({
        description:
          "The subject's Arabic name (000264), when it has one: apps in Arabic show it for the course.",
      }),
    }),
    label: z.string(),
    score: z.number().nullable(),
    max_score: z.number().positive(),
    weight: z.number().positive(),
    percentage: z.number().min(0).max(100).nullable(),
    grade_label: z.string().nullable().openapi({
      description:
        "The letter from the academic setup's grade scale for the student's grade and the course's subject (see grade_source).",
    }),
    gpa_points: z.number().nullable(),
    published_at: dateTimeSchema,
    // grade_source and display are always sent. They are optional in the contract so the Dart models
    // generated from these schemas (which the mobile grades screens and their tests build) stay
    // constructible without the new fields.
    grade_source: gradeSourceSchema.optional(),
    /**
     * This classwork grade ready to show: score out of max, percentage, the setup's letter and
     * pass/fail against the subject's pass mark.
     */
    display: gradeDisplaySchema.optional(),
  })
  .openapi("PublishedGrade");

export const setupSubjectResultSchema = z
  .object({
    subject_id: uuidSchema,
    subject_code: z.string(),
    subject_name: z.string(),
    status: z.enum(["complete", "incomplete", "exempt"]),
    percentage: z.number().nullable(),
    grade_label: z.string().nullable(),
    gpa_points: z.number().nullable(),
    passed: z.boolean().nullable(),
    display: gradeDisplaySchema,
  })
  .openapi("SetupSubjectTermResult", {
    description: "One subject of the student's finalized term result (academic setup).",
  });

export const publishedTermSummarySchema = z
  .object({
    term_average_percentage: z.number().min(0).max(100).nullable().openapi({
      description:
        "academic_setup: the finalized term result's average; before leadership finalizes the term, the provisional average so far over released marks (display.provisional is true), null while nothing is released. gradebook: the older materialized summary.",
    }),
    term_gpa: z.number().nullable().openapi({
      description:
        "academic_setup: the finalized GPA when the grade shows its result as a GPA, null for any other format. gradebook: the older summary.",
    }),
    total_credits: z.number().min(0),
    calculated_at: dateTimeSchema.nullable().openapi({
      description: "academic_setup: when the term was finalized.",
    }),
    /** Always sent; optional in the contract for the generated Dart models (see PublishedGrade). */
    source: gradeSourceSchema.optional(),
    /**
     * academic_setup: the finalized term result ready to show, in the grade's format (16.5 / 20,
     * 3.25 / 4, 82.5%) with its academic status. Before the term is finalized, the result so far
     * over released marks with `provisional` true. Always absent for gradebook.
     */
    display: gradeDisplaySchema.optional(),
  })
  .openapi("PublishedTermSummary");

export const cumulativeGradeSummarySchema = z
  .object({
    cumulative_gpa: z.number().nullable().openapi({
      description:
        "academic_setup: the grading engine's cumulative GPA over the finalized terms so far, only when they were shown as a GPA on one scale.",
    }),
    total_credits: z.number().min(0),
    through_term_id: uuidSchema,
    /** Always sent; optional in the contract for the generated Dart models (see PublishedGrade). */
    source: gradeSourceSchema.optional(),
  })
  .openapi("CumulativeGradeSummary");

export const publishedGradeSnapshotSchema = z
  .object({
    student_id: uuidSchema,
    term_id: uuidSchema,
    grades: z.array(publishedGradeSchema),
    term_summary: publishedTermSummarySchema,
    cumulative_summary: cumulativeGradeSummarySchema,
    subject_results: z.array(setupSubjectResultSchema).optional().openapi({
      description:
        "The academic setup's term result per subject: finalized, or before that the provisional result so far over released marks (display.provisional is true). Empty for gradebook. Show these instead of averaging the classwork grades on the device. Always sent.",
    }),
  })
  .openapi("PublishedGradeSnapshot");

export type PublishedGradeSnapshot = z.infer<typeof publishedGradeSnapshotSchema>;
