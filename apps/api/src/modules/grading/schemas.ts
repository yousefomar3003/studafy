import { z } from "@hono/zod-openapi";
import { dateSchema, dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { diplomaConfigSchema, diplomaResultSchema } from "./diploma-schemas";

// ---------------------------------------------------------------------------
// Params and shared enums
// ---------------------------------------------------------------------------

const pathUuid = (name: string, description: string) =>
  z
    .string()
    .uuid()
    .openapi({ param: { name, in: "path" }, description });

export const yearIdParamSchema = z
  .object({ yearId: pathUuid("yearId", "Academic year UUID.") })
  .openapi("GradingYearIdParam");
export const scaleIdParamSchema = z
  .object({ scaleId: pathUuid("scaleId", "Grading scale UUID.") })
  .openapi("GradeScaleIdParam");
export const programParamSchema = z
  .object({
    yearId: pathUuid("yearId", "Academic year UUID."),
    gradeLevelId: pathUuid("gradeLevelId", "Grade level UUID."),
  })
  .openapi("GradeProgramParam");
export const configIdParamSchema = z
  .object({ configId: pathUuid("configId", "Subject configuration UUID.") })
  .openapi("SubjectConfigIdParam");
export const gradingSectionParamSchema = z
  .object({ sectionId: pathUuid("sectionId", "Section UUID.") })
  .openapi("GradingSectionIdParam");
export const sectionSubjectParamSchema = z
  .object({
    sectionId: pathUuid("sectionId", "Section UUID."),
    subjectId: pathUuid("subjectId", "Subject UUID."),
  })
  .openapi("SectionSubjectParam");
export const assignmentIdParamSchema = z
  .object({ assignmentId: pathUuid("assignmentId", "Teacher assignment UUID.") })
  .openapi("TeacherAssignmentIdParam");
export const sheetIdParamSchema = z
  .object({ sheetId: pathUuid("sheetId", "Mark sheet UUID.") })
  .openapi("MarkSheetIdParam");
export const releaseIdParamSchema = z
  .object({ releaseId: pathUuid("releaseId", "Assessment release UUID.") })
  .openapi("AssessmentReleaseIdParam");
export const sectionSubjectAssessmentParamSchema = z
  .object({
    sectionId: pathUuid("sectionId", "Section UUID."),
    subjectId: pathUuid("subjectId", "Subject UUID."),
    assessmentId: pathUuid("assessmentId", "Assessment UUID."),
  })
  .openapi("SectionSubjectAssessmentParam");
export const assessmentIdParamSchema = z
  .object({ assessmentId: pathUuid("assessmentId", "Assessment UUID.") })
  .openapi("GradingAssessmentIdParam");
export const finalizationIdParamSchema = z
  .object({ finalizationId: pathUuid("finalizationId", "Result finalization UUID.") })
  .openapi("FinalizationIdParam");
export const certificateIdParamSchema = z
  .object({ certificateId: pathUuid("certificateId", "Certificate UUID.") })
  .openapi("CertificateIdParam");
export const gradingStudentParamSchema = z
  .object({ studentId: pathUuid("studentId", "Student UUID.") })
  .openapi("GradingStudentIdParam");

export const gradingConfigStatusSchema = z
  .enum(["draft", "active", "finalized", "archived"])
  .openapi({ description: "Lifecycle of a year's grading configuration." });
const roundingModeSchema = z.enum(["half_up", "half_even", "floor", "ceil"]);
const requirementSchema = z.enum(["mandatory", "optional", "elective"]);
export const categoryKindSchema = z.enum([
  "homework",
  "quiz",
  "classwork",
  "project",
  "practical",
  "participation",
  "exam",
  "first_period",
  "second_period",
  "third_period",
  "midterm",
  "final_exam",
  "other",
]);
const categoryScopeSchema = z.enum(["term", "annual"]);
export const resultFormatSchema = z
  .enum(["percentage", "out_of", "gpa", "points_total"])
  .openapi("ResultFormat", {
    description:
      "How a grade shows its final result: percentage (out of 100), out_of (rescaled to result_scale_max), gpa (weighted GPA points out of result_scale_max) or points_total (the IB Diploma total: the best subjects' points plus TOK/EE core points, out of result_scale_max, 45).",
  });
export const resultDisplaySchema = z
  .object({
    format: resultFormatSchema,
    value: z.number().nullable(),
    max: z.number(),
  })
  .openapi("ResultDisplay", {
    description:
      "The final result in the grade's format. value is null when it can't be worked out (a GPA with a subject that has no GPA points).",
  });
/**
 * Use it as a field only as `gradeDisplaySchema` or `gradeDisplaySchema.optional()`, with the
 * field's description in a code comment, never `.openapi({ description })` or `.nullable()` on it.
 * Either makes the OpenAPI document wrap the reference in an allOf (the description even leaks
 * onto other fields' references), and the mobile client generator turns each wrapped reference
 * into its own model, non-null even where the field may be absent, which does not compile.
 * Fields added to an existing response are optional (absent rather than null), so Dart models
 * and fixtures built from the older contract keep parsing.
 */
export const gradeDisplaySchema = z
  .object({
    format: z.enum(["percentage", "out_of", "gpa", "points_total", "marks", "descriptor"]).openapi({
      description:
        "The scale value and max are on: a raw mark out of its assessment (marks), the grade's result format (percentage, out_of, gpa, points_total; one subject of a points_total grade is gpa: its points out of the scale's highest), or a descriptor with no number.",
    }),
    value: z.number().nullable().openapi({
      description:
        "The number on that scale, rounded by the school's rule; null when there is none.",
    }),
    max: z
      .number()
      .nullable()
      .openapi({ description: "The scale's maximum; null for a descriptor." }),
    percentage: z.number().nullable().openapi({
      description: "The percentage behind the value, rounded by the same rule.",
    }),
    decimals: z.number().int().openapi({
      description: "Decimal places the school keeps for this number (0-4).",
    }),
    text: z.string().nullable().openapi({
      description:
        'What to print: "16.5 / 20", "82.5%", "3.3 / 4", "Excellent". At most `decimals` decimals, trailing zeros dropped, ASCII digits. Null when there is nothing to show.',
    }),
    percentage_text: z
      .string()
      .nullable()
      .openapi({ description: 'The percentage as text: "82.5%".' }),
    label: z.string().nullable().openapi({
      description: "The academic setup's grade scale letter (or band name) or descriptor label.",
    }),
    gpa_points: z.number().nullable(),
    status: z
      .enum([
        "pass",
        "fail",
        "supplementary",
        "incomplete",
        "absent",
        "excused",
        "not_applicable",
        "pending",
        "exempt",
        "none",
      ])
      .openapi({
        description:
          "pass/fail against the subject's pass mark (or final exam pass mark); supplementary for an overall result within the supplementary allowance; incomplete while required marks are missing; absent (a zero only under a zero absence policy); excused, not_applicable, pending (no mark), exempt; none for a value with no pass/fail of its own.",
      }),
    passed: z.boolean().nullable(),
    provisional: z.boolean().openapi({
      description: "True for a preview over the marks so far, not a final result.",
    }),
    tone: z.enum(["success", "warning", "danger", "neutral"]).openapi({
      description:
        "How to colour it: success (passed), danger (failed), warning (incomplete or supplementary), neutral otherwise. Use this instead of fixed percentage thresholds.",
    }),
  })
  .openapi("GradeDisplay", {
    description:
      "A mark or result ready to show, worked out from the academic setup (format, rounding, grade scale, pass marks, absence policy) by @studafy/grading-engine. For an overall result, format, value and max mean what they mean in ResultDisplay.",
  });
/**
 * An issued document's overall result: a ResultDisplay that, from plan item 12, also carries the
 * GradeDisplay fields (text, letter, status...). Older documents have only format, value and max.
 */
export const documentResultDisplaySchema = z
  .object({
    ...resultDisplaySchema.shape,
    percentage: z.number().nullable().optional(),
    decimals: z.number().int().optional(),
    text: z.string().nullable().optional(),
    percentage_text: z.string().nullable().optional(),
    label: z.string().nullable().optional(),
    gpa_points: z.number().nullable().optional(),
    status: gradeDisplaySchema.shape.status.optional(),
    passed: z.boolean().nullable().optional(),
    provisional: z.boolean().optional(),
    tone: gradeDisplaySchema.shape.tone.optional(),
  })
  .openapi("DocumentResultDisplay", {
    description:
      "The final result in the grade's format. Documents issued from plan item 12 also carry the GradeDisplay fields (text, percentage_text, label, status, tone...); older ones only format, value and max.",
  });

export const rankBasisSchema = z
  .enum(["average", "gpa", "weighted_gpa", "points_total"])
  .openapi("RankBasis", {
    description:
      "What students are ranked by: average (the overall average percentage), gpa, weighted_gpa (the plain GPA for a student without boosted subjects) or points_total (the IB Diploma total; a pending total is not ranked). gpa and weighted_gpa need a grade whose result is a GPA, points_total one whose result is the points total.",
  });
export const rankScopeSchema = z.enum(["section", "grade_level"]).openapi("RankScope", {
  description:
    "Who a student is ranked against: their section, or every section of their grade level (pending until every section is finalized for the period).",
});
const rankVisibilitySchema = z.enum(["staff", "students_and_parents"]).openapi("RankVisibility", {
  description:
    "Who sees the rank: staff only, or also students and their parents (in the app and on the report cards, certificates and transcripts issued to them).",
});
export const classRankSchema = z
  .object({
    status: z.enum(["ranked", "not_ranked", "pending"]).openapi({
      description:
        "ranked: rank, cohort_size and percentile are set. not_ranked: this result is incomplete (or has no value on the basis), so it takes no place; cohort_size is still given. pending: a grade-level rank waits for every section of the grade to be finalized for the period.",
    }),
    basis: rankBasisSchema,
    scope: rankScopeSchema,
    rank: z.number().int().positive().nullable().openapi({
      description:
        "1 for the best; tied students share a rank and the next one skips (1, 2, 2, 4).",
    }),
    cohort_size: z.number().int().nonnegative().nullable().openapi({
      description:
        'How many students were ranked (complete results only): the 120 of "3rd of 120".',
    }),
    percentile: z.number().int().min(0).max(100).nullable().openapi({
      description: "The whole-number share of ranked students with a lower value (rounded down).",
    }),
  })
  .openapi("ClassRank", {
    description:
      "Where the result places the student among their section or grade level for the period, computed from current finalized results.",
  });
export const documentClassRankSchema = z
  .object({
    rank: z.number().int().positive(),
    cohort_size: z.number().int().positive(),
    percentile: z.number().int().min(0).max(100),
    basis: rankBasisSchema,
    scope: rankScopeSchema,
  })
  .openapi("DocumentClassRank", {
    description:
      "The class rank when the document was issued. Present only when the grade ranked, showed the rank to students and parents, and the student was ranked; absent on documents issued before class ranks existed.",
  });
const classRankField = {
  class_rank: classRankSchema.nullable().openapi({
    description:
      "Null when the grade does not rank, the caller may not see it (a student or parent while the rank is for staff only), or these results were superseded by a correction.",
  }),
};

/** A student's weighted GPA and credit totals, beside the result display. */
const creditFields = {
  weighted_gpa: z.number().nullable().openapi({
    description:
      "The GPA with each boosted subject's (Honors, AP, HL) weighted points, on the same scale as result_display. Null unless the result is a GPA and a counted subject has a boost.",
  }),
  credits_attempted: z.number().nullable().openapi({
    description:
      "Credits of the subjects counted in the average that are complete; null when none carries credits.",
  }),
  credits_earned: z.number().nullable().openapi({
    description: "Credits of those subjects that were passed; null when none carries credits.",
  }),
};
/** The IB Diploma outcome beside a points_total result (000263). */
const diplomaField = {
  diploma: diplomaResultSchema.nullable().openapi({
    description:
      "points_total results only: the diploma total, core points and award status. Null for every other format and on results finalized before 000263.",
  }),
};
export const aggregationSchema = z.enum(["weighted_average", "total_points"]);
const markStatusSchema = z.enum(["graded", "absent", "excused", "not_applicable"]);
export const gradingMethodSchema = z.enum(["weighted", "total_points", "descriptive"]).openapi({
  description:
    "weighted / total_points: marked out of numbers. descriptive: no marks; each skill gets a descriptor from the grade's descriptor scale, and the subject never counts in the numeric average.",
});
const percentage = z.number().min(0).max(100);

export const validationIssueSchema = z
  .object({
    code: z.string(),
    severity: z.enum(["error", "warning"]),
    message: z.string(),
    ref: z.string().optional(),
  })
  .openapi("GradingValidationIssue");

const weightSummarySchema = z
  .object({ termCategoryTotal: z.number(), annualTotal: z.number(), valid: z.boolean() })
  .openapi("GradingWeightSummary");

// ---------------------------------------------------------------------------
// Year status, overview, copy
// ---------------------------------------------------------------------------

export const publishIssueSchema = z
  .object({
    severity: z.enum(["error", "warning"]),
    code: z.string(),
    message: z.string(),
    grade_level_id: uuidSchema.optional(),
    section_id: uuidSchema.optional(),
    subject_id: uuidSchema.optional(),
    config_id: uuidSchema.optional(),
  })
  .openapi("GradingPublishIssue");

export const setYearStatusBodySchema = z
  .object({ status: gradingConfigStatusSchema })
  .openapi("SetGradingStatusBody");

export const yearStatusResultSchema = z
  .object({ status: gradingConfigStatusSchema, issues: z.array(publishIssueSchema) })
  .openapi("GradingStatusResult");

export const publishCheckSchema = z
  .object({ ready: z.boolean(), issues: z.array(publishIssueSchema) })
  .openapi("GradingPublishCheck");

export const copyYearBodySchema = z
  .object({
    source_year_id: uuidSchema,
    include_teacher_assignments: z.boolean().default(false),
  })
  .openapi("CopyGradingYearBody");

export const copyYearSummarySchema = z
  .object({
    source_year_id: uuidSchema,
    target_year_id: uuidSchema,
    scales: z.number().int(),
    grade_programs: z.number().int(),
    sections_created: z.number().int(),
    sections_reused: z.number().int(),
    subject_configs: z.number().int(),
    categories: z.number().int(),
    assessments: z.number().int(),
    teacher_assignments: z.number().int(),
    warnings: z.array(z.string()),
  })
  .openapi("CopyGradingYearSummary");

export const gradingOverviewSchema = z
  .object({
    year: z
      .object({
        id: uuidSchema,
        code: z.string(),
        name: z.string(),
        grading_config_status: gradingConfigStatusSchema,
      })
      .openapi("GradingOverviewYearInfo"),
    grades: z.array(
      z
        .object({
          grade_level_id: uuidSchema,
          grade_level_name: z.string(),
          grade_scale_id: uuidSchema.nullable(),
          mark_approval_required: z.boolean(),
          subjects: z.array(
            z
              .object({
                config_id: uuidSchema,
                subject_id: uuidSchema,
                subject_name: z.string(),
                requirement: requirementSchema,
                valid: z.boolean(),
                error_count: z.number().int(),
                warning_count: z.number().int(),
                term_category_total: z.number(),
                annual_total: z.number(),
                revision: z.number().int(),
              })
              .openapi("GradingOverviewSubject"),
          ),
          sections: z.array(
            z
              .object({
                section_id: uuidSchema,
                name: z.string(),
                student_count: z.number().int(),
                subjects: z.array(
                  z
                    .object({
                      subject_id: uuidSchema,
                      subject_name: z.string(),
                      source: z.enum(["inherited", "override", "section_only", "excluded"]),
                      config_id: uuidSchema.nullable(),
                      outdated: z.boolean(),
                      teacher_names: z.array(z.string()),
                    })
                    .openapi("GradingOverviewSectionSubject"),
                ),
                students_incomplete: z.number().int().nullable(),
                annual_finalization_id: uuidSchema.nullable(),
                term_finalization_ids: z.array(uuidSchema),
                certificates: z
                  .object({
                    ready: z.number().int(),
                    issued: z.number().int(),
                    needs_reissue: z.number().int(),
                    blocked: z.number().int(),
                  })
                  .nullable(),
              })
              .openapi("GradingOverviewSection"),
          ),
        })
        .openapi("GradingOverviewGrade"),
    ),
    counts: z
      .object({
        grades: z.number().int(),
        subjects_invalid: z.number().int(),
        sections: z.number().int(),
        sections_with_overrides: z.number().int(),
        outdated_overrides: z.number().int(),
        missing_teacher_assignments: z.number().int(),
        students_with_incomplete_marks: z.number().int(),
        mark_sheets_awaiting_approval: z.number().int(),
        assessment_releases_awaiting_approval: z.number().int(),
        proposed_assessments: z.number().int(),
        certificates_ready: z.number().int(),
        certificates_blocked: z.number().int(),
        certificates_needing_reissue: z.number().int(),
      })
      .openapi("GradingOverviewCounts"),
    issues: z.array(publishIssueSchema),
  })
  .openapi("GradingOverview");

// ---------------------------------------------------------------------------
// Scales and programs
// ---------------------------------------------------------------------------

const bandSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    min_percentage: percentage,
    gpa_points: z.number().min(0).max(100).nullable(),
  })
  .openapi("GradeScaleBand");

export const scaleBodySchema = z
  .object({ name: z.string().trim().min(1).max(100), bands: z.array(bandSchema).min(1).max(30) })
  .openapi("GradeScaleBody");

export const scaleSchema = z
  .object({
    id: uuidSchema,
    academic_year_id: uuidSchema,
    name: z.string(),
    bands: z.array(bandSchema),
    issues: z.array(validationIssueSchema),
  })
  .openapi("GradeScale");

export const scaleListSchema = z.object({ scales: z.array(scaleSchema) }).openapi("GradeScaleList");

export const descriptorSchema = z
  .object({
    id: uuidSchema,
    position: z.number().int().openapi({ description: "1 is the highest descriptor." }),
    label: z.string(),
    points: z.number().nullable(),
    not_achieved: z.boolean(),
  })
  .openapi("GradeDescriptor");

const descriptorBodySchema = z
  .object({
    id: uuidSchema.optional().openapi({
      description: "An existing descriptor to keep (and rename); omit for a new one.",
    }),
    label: z.string().trim().min(1).max(60),
    points: z.number().min(0).max(1000).nullable().default(null),
    not_achieved: z.boolean().default(false),
  })
  .openapi("GradeDescriptorBody");

export const predictedGradesVisibilitySchema = z
  .enum(["staff", "students_and_parents"])
  .openapi("PredictedGradesVisibility", {
    description:
      "Who reads predicted grades: staff only, or the student and their linked parents as well.",
  });

export const programBodySchema = z
  .object({
    grade_scale_id: uuidSchema.nullable().optional(),
    max_failed_subjects_for_supplementary: z.number().int().min(0).max(50).optional(),
    mark_approval_required: z.boolean().optional(),
    average_rounding_decimals: z.number().int().min(0).max(4).optional(),
    average_rounding_mode: roundingModeSchema.optional(),
    result_format: resultFormatSchema.optional(),
    result_scale_max: z.number().positive().max(1000).nullable().optional().openapi({
      description:
        "The maximum for out_of (e.g. 20), gpa (4 or 5, up to 10) or points_total (45); ignored for percentage.",
    }),
    diploma_config: diplomaConfigSchema.nullable().optional().openapi({
      description:
        "points_total only: the diploma rules. Omitted keeps the saved rules (the IB defaults for a grade switching to points_total); null resets them to the IB defaults. Cleared when the format is not points_total.",
    }),
    predicted_grades_enabled: z.boolean().optional().openapi({
      description: "Whether teachers record predicted grades for this grade and year.",
    }),
    predicted_grades_visibility: predictedGradesVisibilitySchema.optional(),
    rank_enabled: z.boolean().optional().openapi({
      description: "Give the grade's students a class rank and percentile. Off by default.",
    }),
    rank_basis: rankBasisSchema.optional(),
    rank_scope: rankScopeSchema.optional(),
    rank_visibility: rankVisibilitySchema.optional(),
    descriptors: z.array(descriptorBodySchema).max(20).optional().openapi({
      description:
        "Replaces the grade's descriptor scale (descriptive subjects), highest first. Descriptors left out are removed; one that marks use cannot be removed.",
    }),
  })
  .openapi("GradeProgramBody");

export const programSchema = z
  .object({
    id: uuidSchema,
    academic_year_id: uuidSchema,
    grade_level_id: uuidSchema,
    grade_level_name: z.string(),
    grade_scale_id: uuidSchema.nullable(),
    max_failed_subjects_for_supplementary: z.number().int(),
    mark_approval_required: z.boolean(),
    average_rounding_decimals: z.number().int(),
    average_rounding_mode: roundingModeSchema,
    result_format: resultFormatSchema,
    result_scale_max: z.number().nullable(),
    predicted_grades_enabled: z.boolean(),
    predicted_grades_visibility: predictedGradesVisibilitySchema,
    rank_enabled: z.boolean(),
    rank_basis: rankBasisSchema,
    rank_scope: rankScopeSchema,
    rank_visibility: rankVisibilitySchema,
    diploma_config: diplomaConfigSchema.nullable().openapi({
      description: "The diploma rules of a points_total grade; null for every other format.",
    }),
    descriptors: z.array(descriptorSchema),
    updated_at: dateTimeSchema,
  })
  .openapi("GradeProgram");

export const programListSchema = z
  .object({ programs: z.array(programSchema) })
  .openapi("GradeProgramList");

// ---------------------------------------------------------------------------
// Subject configs
// ---------------------------------------------------------------------------

const configFields = {
  requirement: requirementSchema.default("mandatory"),
  include_in_average: z.boolean().default(true),
  include_on_certificate: z.boolean().default(true),
  average_weight: z.number().positive().max(100).default(1),
  credits: z.number().min(0).max(100).multipleOf(0.01).nullable().default(null).openapi({
    description:
      "Credit hours the subject is worth (American and IB schools); null when credits are not used. Reported as credits attempted and earned; average_weight still weights the average and GPA.",
  }),
  course_level: z.string().trim().min(1).max(40).nullable().default(null).openapi({
    description: 'A short course level shown with the subject, e.g. "Honors", "AP", "HL".',
  }),
  gpa_boost: z.number().min(0).max(5).multipleOf(0.01).default(0).openapi({
    description:
      "Added to a passed subject's GPA points for the weighted GPA (Honors 0.5, AP 1). 0 for none.",
  }),
  grading_method: gradingMethodSchema.default("weighted"),
  max_marks: z.number().positive().max(100000).default(100),
  pass_percentage: percentage.default(50),
  final_exam_pass_percentage: percentage.nullable().default(null),
  grade_scale_id: uuidSchema.nullable().default(null),
  rounding_decimals: z.number().int().min(0).max(4).default(2),
  rounding_mode: roundingModeSchema.default("half_up"),
  missing_mark_policy: z.enum(["incomplete", "zero"]).default("incomplete"),
  absent_policy: z.enum(["incomplete", "zero"]).default("incomplete"),
  retake_policy: z.enum(["none", "replace", "highest", "capped"]).default("none"),
  retake_cap_percentage: z.number().gt(0).max(100).nullable().default(null),
  teachers_can_add_assessments: z.boolean().default(false),
  teacher_assessments_require_approval: z.boolean().default(true),
  instructions: z.string().trim().min(1).max(4000).nullable().default(null),
  term_weights: z
    .array(
      z
        .object({ term_id: uuidSchema, weight: percentage })
        .openapi("GradingConfigFieldsTermWeight"),
    )
    .max(12)
    .default([]),
  categories: z
    .array(
      z
        .object({
          ref: z.string().min(1).max(64).openapi({
            description: "An existing category id to keep, or any client key for a new category.",
          }),
          name: z.string().trim().min(1).max(100),
          kind: categoryKindSchema.default("other"),
          scope: categoryScopeSchema.default("annual"),
          weight: percentage.nullable(),
          aggregation: aggregationSchema.default("weighted_average"),
          drop_lowest: z.number().int().min(0).max(20).default(0),
          sort_order: z.number().int().min(0).max(32767).default(0),
        })
        .openapi("GradingConfigFieldsCategory"),
    )
    .max(30),
  assessments: z
    .array(
      z
        .object({
          id: uuidSchema
            .optional()
            .openapi({ description: "Keep an existing assessment (and its marks)." }),
          category_ref: z.string().min(1).max(64),
          term_id: uuidSchema.nullable().default(null),
          name: z.string().trim().min(1).max(120),
          max_marks: z.number().positive().max(100000),
          weight: z.number().positive().max(1000).default(1),
          is_mandatory: z.boolean().default(true),
          assessment_date: dateSchema.nullable().default(null),
          due_date: dateSchema.nullable().default(null),
          sort_order: z.number().int().min(0).max(32767).default(0),
        })
        .openapi("GradingConfigFieldsAssessment"),
    )
    .max(200),
};

export const createSubjectConfigBodySchema = z
  .object({
    subject_id: uuidSchema,
    section_id: uuidSchema.nullable().default(null).openapi({
      description: "Set only for a subject taught in one section and not in the grade as a whole.",
    }),
    ...configFields,
  })
  .openapi("CreateSubjectConfigBody");

export const updateSubjectConfigBodySchema = z
  .object({
    ...configFields,
    confirm_impact: z.boolean().default(false).openapi({
      description: "Required when the change recalculates marks that are already recorded.",
    }),
    expected_updated_at: dateTimeSchema.optional(),
  })
  .openapi("UpdateSubjectConfigBody");

export const subjectConfigSchema = z
  .object({
    id: uuidSchema,
    academic_year_id: uuidSchema,
    grade_level_id: uuidSchema,
    section_id: uuidSchema.nullable(),
    subject: z
      .object({ id: uuidSchema, code: z.string(), name: z.string() })
      .openapi("SubjectConfigSubject"),
    requirement: requirementSchema,
    include_in_average: z.boolean(),
    include_on_certificate: z.boolean(),
    average_weight: z.number(),
    credits: z.number().nullable(),
    course_level: z.string().nullable(),
    gpa_boost: z.number(),
    grading_method: gradingMethodSchema,
    max_marks: z.number(),
    pass_percentage: z.number(),
    final_exam_pass_percentage: z.number().nullable(),
    grade_scale_id: uuidSchema.nullable(),
    effective_scale_name: z.string().nullable(),
    rounding_decimals: z.number().int(),
    rounding_mode: roundingModeSchema,
    missing_mark_policy: z.enum(["incomplete", "zero"]),
    absent_policy: z.enum(["incomplete", "zero"]),
    retake_policy: z.enum(["none", "replace", "highest", "capped"]),
    retake_cap_percentage: z.number().nullable(),
    teachers_can_add_assessments: z.boolean(),
    teacher_assessments_require_approval: z.boolean(),
    instructions: z.string().nullable(),
    is_excluded: z.boolean(),
    revision: z.number().int(),
    based_on_revision: z.number().int().nullable(),
    term_weights: z.array(
      z
        .object({
          term_id: uuidSchema,
          term_name: z.string(),
          sequence_number: z.number().int(),
          weight: z.number(),
        })
        .openapi("SubjectConfigTermWeight"),
    ),
    categories: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          kind: categoryKindSchema,
          scope: categoryScopeSchema,
          weight: z.number().nullable(),
          aggregation: aggregationSchema,
          drop_lowest: z.number().int(),
          sort_order: z.number().int(),
        })
        .openapi("SubjectConfigCategory"),
    ),
    assessments: z.array(
      z
        .object({
          id: uuidSchema,
          category_id: uuidSchema,
          term_id: uuidSchema.nullable(),
          section_id: uuidSchema.nullable(),
          name: z.string(),
          max_marks: z.number(),
          weight: z.number(),
          is_mandatory: z.boolean(),
          assessment_date: z.string().nullable(),
          due_date: z.string().nullable(),
          status: z.enum(["active", "proposed", "rejected"]),
          sort_order: z.number().int(),
          mark_count: z.number().int(),
        })
        .openapi("SubjectConfigAssessment"),
    ),
    weight_summary: weightSummarySchema,
    issues: z.array(validationIssueSchema),
    valid: z.boolean(),
    mark_count: z.number().int(),
    updated_at: dateTimeSchema,
  })
  .openapi("SubjectConfig");

export const subjectConfigListSchema = z
  .object({ configs: z.array(subjectConfigSchema) })
  .openapi("SubjectConfigList");

export const saveSubjectConfigResultSchema = z
  .object({ config: subjectConfigSchema, affected_section_ids: z.array(uuidSchema) })
  .openapi("SaveSubjectConfigResult");

export const configImpactSchema = z
  .object({
    config_id: uuidSchema,
    is_grade_default: z.boolean(),
    revision: z.number().int(),
    mark_count: z.number().int(),
    inheriting_sections: z.array(
      z
        .object({ section_id: uuidSchema, name: z.string(), mark_count: z.number().int() })
        .openapi("GradingConfigImpactInheritingSection"),
    ),
    overriding_sections: z.array(
      z
        .object({
          section_id: uuidSchema,
          name: z.string(),
          config_id: uuidSchema,
          excluded: z.boolean(),
          based_on_revision: z.number().int().nullable(),
          outdated: z.boolean(),
        })
        .openapi("GradingConfigImpactOverridingSection"),
    ),
    finalized_sections: z.array(
      z
        .object({ section_id: uuidSchema, name: z.string(), term_id: uuidSchema.nullable() })
        .openapi("GradingConfigImpactFinalizedSection"),
    ),
  })
  .openapi("SubjectConfigImpact");

export const sectionSubjectsSchema = z
  .object({
    section: z
      .object({
        id: uuidSchema,
        name: z.string(),
        academic_year_id: uuidSchema,
        grade_level_id: uuidSchema,
        grade_level_name: z.string(),
      })
      .openapi("SectionSubjectsSection"),
    subjects: z.array(
      z
        .object({
          subject_id: uuidSchema,
          subject_code: z.string(),
          subject_name: z.string(),
          source: z.enum(["inherited", "override", "section_only", "excluded"]),
          config_id: uuidSchema.nullable(),
          grade_config_id: uuidSchema.nullable(),
          override_config_id: uuidSchema.nullable(),
          requirement: requirementSchema,
          outdated: z.boolean(),
          grade_revision: z.number().int().nullable(),
          based_on_revision: z.number().int().nullable(),
          teachers: z.array(
            z
              .object({
                teacher_id: uuidSchema,
                name: z.string(),
                assignment_id: uuidSchema.nullable(),
              })
              .openapi("SectionSubjectsTeacher"),
          ),
        })
        .openapi("SectionSubjectsSubject"),
    ),
  })
  .openapi("SectionGradingSubjects");

export const sectionOverrideBodySchema = z
  .object({
    mode: z.enum(["customize", "exclude"]).openapi({
      description:
        "customize: copy the grade default into an editable section configuration (marks move with it). exclude: the section does not offer the subject.",
    }),
  })
  .openapi("SectionOverrideBody");

// ---------------------------------------------------------------------------
// Teachers and electives
// ---------------------------------------------------------------------------

export const teacherAssignmentBodySchema = z
  .object({ section_id: uuidSchema, subject_id: uuidSchema, teacher_id: uuidSchema })
  .openapi("TeacherAssignmentBody");

export const teacherAssignmentSchema = z
  .object({
    id: uuidSchema,
    academic_year_id: uuidSchema,
    section_id: uuidSchema,
    section_name: z.string(),
    grade_level_name: z.string(),
    subject_id: uuidSchema,
    subject_name: z.string(),
    teacher_id: uuidSchema,
    teacher_name: z.string(),
  })
  .openapi("TeacherAssignment");

export const teacherAssignmentListSchema = z
  .object({ assignments: z.array(teacherAssignmentSchema) })
  .openapi("TeacherAssignmentList");

export const subjectEnrollmentBodySchema = z
  .object({
    student_id: uuidSchema,
    subject_id: uuidSchema,
    status: z.enum(["enrolled", "exempt", "none"]),
    reason: z.string().trim().min(1).max(1000).nullable().default(null),
  })
  .openapi("SubjectEnrollmentBody");

export const subjectEnrollmentListSchema = z
  .object({
    enrollments: z.array(
      z
        .object({
          student_id: uuidSchema,
          subject_id: uuidSchema,
          status: z.enum(["enrolled", "exempt"]),
          reason: z.string().nullable(),
          updated_at: dateTimeSchema,
        })
        .openapi("SubjectEnrollmentListEnrollment"),
    ),
  })
  .openapi("SubjectEnrollmentList");

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

export const myAssignmentsQuerySchema = z
  .object({ academic_year_id: uuidSchema.optional() })
  .openapi("MyGradingAssignmentsQuery");

export const sheetStatusSchema = z.enum(["draft", "submitted", "approved", "returned"]);
export const sectionSubjectAccessSchema = z
  .enum(["leadership", "teacher", "coordinator"])
  .openapi("SectionSubjectAccess", {
    description:
      "How the caller reads a section's subject: school leadership, one of its teachers, or the subject's coordinator (read-only, 000261).",
  });
const assessmentReleaseStatusSchema = z
  .enum(["draft", "submitted", "approved", "returned"])
  .openapi("AssessmentReleaseStatus", {
    description:
      "One assessment's own release: draft (never sent), submitted (awaiting leadership), approved (visible to students and parents) or returned (sent back or withdrawn, with a reason).",
  });
/** A stored release is never a draft (no row means draft). */
const storedReleaseStatusSchema = z
  .enum(["submitted", "approved", "returned"])
  .openapi("AssessmentReleaseStoredStatus");

export const myAssignmentsSchema = z
  .object({
    assignments: z.array(
      z
        .object({
          academic_year_id: uuidSchema,
          section_id: uuidSchema,
          section_name: z.string(),
          grade_level_name: z.string(),
          subject_id: uuidSchema,
          subject_name: z.string(),
          config_id: uuidSchema,
          sheets: z.array(
            z
              .object({ term_id: uuidSchema.nullable(), status: sheetStatusSchema })
              .openapi("MyAssignmentsSheet"),
          ),
        })
        .openapi("MyAssignmentsAssignment"),
    ),
  })
  .openapi("MyGradingAssignments");

const previewSchema = z
  .object({
    status: z.enum(["complete", "incomplete"]),
    percentage: z.number().nullable(),
    provisional_percentage: z.number().nullable(),
    grade_label: z.string().nullable(),
    passed: z.boolean().nullable(),
    missing_assessment_ids: z.array(uuidSchema),
    terms: z.array(
      z
        .object({
          term_id: uuidSchema.nullable(),
          percentage: z.number().nullable(),
          incomplete: z.boolean(),
          /** This term's grade ready to show, in the grade's result format. */
          display: gradeDisplaySchema.optional(),
        })
        .openapi("GradingPreviewTerm"),
    ),
    /** The subject preview ready to show, in the grade's result format: provisional (no pass/fail) while incomplete. */
    display: gradeDisplaySchema.optional(),
  })
  .openapi("MarkPreview");

export const markSheetSchema = z
  .object({
    section: z
      .object({
        id: uuidSchema,
        name: z.string(),
        grade_level_name: z.string(),
        academic_year_id: uuidSchema,
      })
      .openapi("MarkSheetSection"),
    subject: z
      .object({ id: uuidSchema, code: z.string(), name: z.string() })
      .openapi("MarkSheetSubject"),
    config_id: uuidSchema,
    source: z.string(),
    year_status: gradingConfigStatusSchema,
    access: sectionSubjectAccessSchema,
    can_edit_marks: z.boolean(),
    can_add_assessments: z.boolean(),
    config: z
      .object({
        grading_method: gradingMethodSchema,
        max_marks: z.number(),
        pass_percentage: z.number(),
        final_exam_pass_percentage: z.number().nullable(),
        rounding_decimals: z.number().int(),
        missing_mark_policy: z.string(),
        absent_policy: z.string(),
        retake_policy: z.string(),
        instructions: z.string().nullable(),
        weight_summary: weightSummarySchema,
      })
      .openapi("MarkSheetConfig"),
    descriptors: z.array(descriptorSchema).openapi({
      description: "The grade's descriptor scale (descriptive subjects); empty otherwise.",
    }),
    terms: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          sequence_number: z.number().int(),
          weight: z.number(),
        })
        .openapi("MarkSheetTerm"),
    ),
    categories: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          kind: z.string(),
          scope: z.string(),
          weight: z.number().nullable(),
          aggregation: z.string(),
          drop_lowest: z.number().int(),
        })
        .openapi("MarkSheetCategory"),
    ),
    assessments: z.array(
      z
        .object({
          id: uuidSchema,
          category_id: uuidSchema,
          term_id: uuidSchema.nullable(),
          name: z.string(),
          max_marks: z.number(),
          weight: z.number(),
          is_mandatory: z.boolean(),
          assessment_date: z.string().nullable(),
          due_date: z.string().nullable(),
          status: z.string(),
          section_specific: z.boolean(),
          release_id: uuidSchema.nullable(),
          release_status: assessmentReleaseStatusSchema,
          release_submitted_at: dateTimeSchema.nullable(),
          release_decided_at: dateTimeSchema.nullable(),
          release_return_reason: z.string().nullable(),
          released: z.boolean().openapi({
            description:
              "Visible to students and parents: its own release or its period's mark sheet is approved.",
          }),
          missing_count: z.number().int().openapi({
            description:
              "Enrolled students still without a usable mark for it; 0 means it can be sent for approval on its own.",
          }),
        })
        .openapi("MarkSheetAssessment"),
    ),
    mark_sheets: z.array(
      z
        .object({
          id: uuidSchema.nullable(),
          term_id: uuidSchema.nullable(),
          status: sheetStatusSchema,
          submitted_at: dateTimeSchema.nullable(),
          decided_at: dateTimeSchema.nullable(),
          return_reason: z.string().nullable(),
        })
        .openapi("MarkSheetPeriod"),
    ),
    students: z.array(
      z
        .object({
          student_id: uuidSchema,
          first_name: z.string(),
          last_name: z.string(),
          admission_number: z.string(),
          status: z.enum(["enrolled", "exempt"]),
          marks: z.array(
            z
              .object({
                id: uuidSchema,
                assessment_id: uuidSchema,
                attempt: z.number().int(),
                status: markStatusSchema,
                score: z.number().nullable(),
                descriptor_id: uuidSchema.nullable(),
                remarks: z.string().nullable(),
                updated_at: dateTimeSchema,
                /**
                 * The mark ready to show: raw out of the assessment, percentage, the setup's letter
                 * and pass/fail against the subject's pass mark.
                 */
                display: gradeDisplaySchema.optional(),
              })
              .openapi("MarkSheetMark"),
          ),
          preview: previewSchema.nullable(),
        })
        .openapi("MarkSheetStudent"),
    ),
  })
  .openapi("MarkSheet");

export const saveMarksBodySchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            assessment_id: uuidSchema,
            student_id: uuidSchema,
            attempt: z.union([z.literal(1), z.literal(2)]).default(1),
            status: z.enum(["graded", "absent", "excused", "not_applicable", "pending"]),
            score: z.number().min(0).max(100000).nullable().default(null),
            descriptor_id: uuidSchema.nullable().default(null).openapi({
              description:
                "A graded mark in a descriptive subject: the chosen descriptor (no score).",
            }),
            remarks: z.string().trim().min(1).max(1000).nullable().default(null),
            expected_updated_at: dateTimeSchema.nullable().optional(),
          })
          .openapi("GradingSaveMarksBodyEntry"),
      )
      .min(1)
      .max(500),
  })
  .openapi("SaveMarksBody");

export const saveMarksResultSchema = z
  .object({ saved: z.number().int(), sheet: markSheetSchema })
  .openapi("SaveMarksResult");

export const addAssessmentBodySchema = z
  .object({
    category_id: uuidSchema,
    term_id: uuidSchema.nullable().default(null),
    name: z.string().trim().min(1).max(120),
    max_marks: z.number().positive().max(100000),
    weight: z.number().positive().max(1000).default(1),
    is_mandatory: z.boolean().default(true),
    assessment_date: dateSchema.nullable().default(null),
    due_date: dateSchema.nullable().default(null),
  })
  .openapi("AddSectionAssessmentBody");

export const addAssessmentResultSchema = z
  .object({ id: uuidSchema, status: z.enum(["active", "proposed"]) })
  .openapi("AddSectionAssessmentResult");

export const submitSheetBodySchema = z
  .object({ term_id: uuidSchema.nullable().default(null) })
  .openapi("SubmitMarkSheetBody");

export const markSheetRowSchema = z
  .object({
    id: uuidSchema,
    section_id: uuidSchema,
    subject_id: uuidSchema,
    term_id: uuidSchema.nullable(),
    status: sheetStatusSchema,
    submitted_by_user_id: uuidSchema.nullable(),
    submitted_at: dateTimeSchema.nullable(),
    decided_by_user_id: uuidSchema.nullable(),
    decided_at: dateTimeSchema.nullable(),
    return_reason: z.string().nullable(),
    updated_at: dateTimeSchema,
  })
  .openapi("MarkSheetStatus");

export const markSheetQuerySchema = z
  .object({ status: sheetStatusSchema.optional() })
  .openapi("MarkSheetQuery");

export const markSheetListSchema = z
  .object({
    sheets: z.array(
      markSheetRowSchema.extend({
        section_name: z.string(),
        grade_level_name: z.string(),
        subject_name: z.string(),
        term_name: z.string().nullable(),
        submitted_by_name: z.string().nullable(),
      }),
    ),
  })
  .openapi("MarkSheetList");

export const decideSheetBodySchema = z
  .object({
    action: z.enum(["approve", "return", "reopen"]),
    reason: z.string().trim().min(1).max(2000).nullable().default(null),
  })
  .openapi("DecideMarkSheetBody");

export const assessmentReleaseSchema = z
  .object({
    id: uuidSchema,
    section_id: uuidSchema,
    subject_id: uuidSchema,
    term_id: uuidSchema.nullable(),
    assessment_id: uuidSchema,
    status: storedReleaseStatusSchema,
    submitted_by_user_id: uuidSchema,
    submitted_at: dateTimeSchema,
    decided_by_user_id: uuidSchema.nullable(),
    decided_at: dateTimeSchema.nullable(),
    return_reason: z.string().nullable(),
    updated_at: dateTimeSchema,
  })
  .openapi("AssessmentRelease");

export const assessmentReleaseQuerySchema = z
  .object({ status: storedReleaseStatusSchema.optional() })
  .openapi("AssessmentReleaseQuery");

export const assessmentReleaseListSchema = z
  .object({
    releases: z.array(
      assessmentReleaseSchema
        .extend({
          section_name: z.string(),
          grade_level_name: z.string(),
          subject_name: z.string(),
          term_name: z.string().nullable(),
          assessment_name: z.string(),
          max_marks: z.number(),
          submitted_by_name: z.string().nullable(),
        })
        .openapi("AssessmentReleaseListRow"),
    ),
  })
  .openapi("AssessmentReleaseList");

export const decideAssessmentReleaseBodySchema = z
  .object({
    action: z.enum(["approve", "return", "reopen"]),
    reason: z.string().trim().min(1).max(2000).nullable().default(null),
  })
  .openapi("DecideAssessmentReleaseBody");

export const decideAssessmentBodySchema = z
  .object({ action: z.enum(["approve", "reject"]) })
  .openapi("DecideAssessmentBody");

export const proposedAssessmentListSchema = z
  .object({
    assessments: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          subject_name: z.string(),
          section_id: uuidSchema.nullable(),
          section_name: z.string().nullable(),
          max_marks: z.number(),
          created_by_name: z.string().nullable(),
          created_at: dateTimeSchema,
        })
        .openapi("ProposedAssessmentListAssessment"),
    ),
  })
  .openapi("ProposedAssessmentList");

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export const periodQuerySchema = z
  .object({ term_id: uuidSchema.optional() })
  .openapi("ResultPeriodQuery");

export const resultPreviewSchema = z
  .object({
    section_id: uuidSchema,
    term_id: uuidSchema.nullable(),
    unapproved_sheets: z.array(z.string()),
    ready: z.boolean(),
    students: z.array(
      z
        .object({
          student_id: uuidSchema,
          first_name: z.string(),
          last_name: z.string(),
          admission_number: z.string(),
          status: z.enum(["complete", "incomplete"]),
          average_percentage: z.number().nullable(),
          total_obtained: z.number().nullable(),
          total_max: z.number().nullable(),
          grade_label: z.string().nullable(),
          result_display: resultDisplaySchema.nullable(),
          /** The overall result ready to show, with its academic status. */
          display: gradeDisplaySchema.optional(),
          ...creditFields,
          ...diplomaField,
          subjects_failed: z.number().int(),
          academic_status: z.enum(["promoted", "supplementary", "retained", "incomplete"]),
          subjects: z.array(
            z
              .object({
                subject_id: uuidSchema,
                subject_name: z.string(),
                credits: z.number().nullable(),
                course_level: z.string().nullable(),
                exempt: z.boolean(),
                status: z.enum(["complete", "incomplete", "exempt"]),
                percentage: z.number().nullable(),
                provisional_percentage: z.number().nullable(),
                marks_obtained: z.number().nullable(),
                max_marks: z.number(),
                grade_label: z.string().nullable(),
                passed: z.boolean().nullable(),
                missing_assessments: z.array(z.string()),
                /**
                 * The subject ready to show, in the grade's result format (provisional while
                 * incomplete).
                 */
                display: gradeDisplaySchema.optional(),
                is_descriptive: z.boolean(),
              })
              .openapi("ResultPreviewSubject"),
          ),
        })
        .openapi("ResultPreviewStudent"),
    ),
  })
  .openapi("ResultPreview");

export const finalizeBodySchema = z
  .object({
    term_id: uuidSchema.nullable().default(null),
    allow_incomplete: z.boolean().default(false).openapi({
      description:
        "Finalize even though some students are incomplete; those are stored as incomplete and cannot receive a certificate.",
    }),
  })
  .openapi("FinalizeResultsBody");

export const finalizationSchema = z
  .object({
    id: uuidSchema,
    academic_year_id: uuidSchema,
    section_id: uuidSchema,
    term_id: uuidSchema.nullable(),
    version: z.number().int(),
    status: z.enum(["finalized", "superseded"]),
    finalized_by_user_id: uuidSchema,
    finalized_at: dateTimeSchema,
    supersedes_id: uuidSchema.nullable(),
    correction_reason: z.string().nullable(),
    superseded_at: dateTimeSchema.nullable(),
  })
  .openapi("ResultFinalization");

export const finalizationQuerySchema = z
  .object({ academic_year_id: uuidSchema.optional(), section_id: uuidSchema.optional() })
  .openapi("FinalizationQuery");

export const finalizationListSchema = z
  .object({
    finalizations: z.array(
      finalizationSchema.extend({
        section_name: z.string(),
        grade_level_name: z.string(),
        term_name: z.string().nullable(),
      }),
    ),
  })
  .openapi("ResultFinalizationList");

/** Report card notes as finalized (000209). */
export const reportAttendanceSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    days_recorded: z.number().int(),
    days_present: z.number().int(),
    days_absent: z.number().int(),
    days_late: z.number().int(),
    days_excused: z.number().int(),
  })
  .openapi("ReportCardAttendance");

export const reportConductSchema = z
  .object({ code: z.string(), label: z.string(), label_ar: z.string().nullable() })
  .openapi("ReportCardConduct");

export const reportNotesSchema = z
  .object({
    teacher_comment: z.string().nullable(),
    principal_comment: z.string().nullable(),
    conduct: reportConductSchema.nullable(),
    attendance: reportAttendanceSchema.nullable(),
  })
  .openapi("ReportCardNotes");
const descriptiveSkillSchema = z
  .object({
    assessment_id: uuidSchema,
    name: z.string(),
    category_name: z.string(),
    term_id: uuidSchema.nullable(),
    descriptor_label: z.string().nullable(),
  })
  .openapi("DescriptiveSkillResult");

/**
 * Arabic names (000264) on documents: present only when the school had one at issue, and absent on
 * documents issued before. Readers fall back to the English name.
 */
export const nameArField = {
  name_ar: z.string().optional().openapi({
    description: "The Arabic name at issue, when there was one (000264).",
  }),
};

export const documentArabicStudentNameFields = {
  first_name_ar: z.string().optional(),
  middle_name_ar: z.string().optional(),
  last_name_ar: z.string().optional(),
};

/** A student's Arabic names on live reads (000264): null when the school keeps none. */
export const arabicStudentNameFields = {
  first_name_ar: z.string().nullable().optional(),
  middle_name_ar: z.string().nullable().optional(),
  last_name_ar: z.string().nullable().optional(),
};
/** Learning outcome achievement as finalized (000268). */
const outcomeAchievementResultSchema = z
  .object({
    outcome_id: uuidSchema,
    code: z.string(),
    text: z.string(),
    text_ar: z.string().nullable(),
    strand: z.string().nullable(),
    level: z.number().int(),
    label: z.string().nullable(),
    label_ar: z.string().nullable(),
  })
  .openapi("OutcomeAchievementResult");

const storedSubjectResultSchema = z
  .object({
    subject_id: uuidSchema,
    subject_code: z.string(),
    subject_name: z.string(),
    subject_name_ar: z.string().nullable().optional().openapi({
      description:
        "The subject's Arabic name, when the school has one (absent from servers before 000264).",
    }),
    status: z.enum(["complete", "incomplete", "exempt"]),
    percentage: z.number().nullable(),
    marks_obtained: z.number().nullable(),
    max_marks: z.number(),
    grade_label: z.string().nullable(),
    gpa_points: z.number().nullable(),
    weighted_gpa_points: z.number().nullable().openapi({
      description:
        "GPA points with the subject's boost (its course level): the points plus the boost when passed, the points when not. Null when the subject has no boost.",
    }),
    credits: z.number().nullable().openapi({
      description: "Credit hours as finalized; null when the subject has none.",
    }),
    course_level: z.string().nullable().openapi({
      description: 'Course level as finalized ("Honors", "AP", "HL"); null for none.',
    }),
    passed: z.boolean().nullable(),
    include_in_average: z.boolean(),
    include_on_certificate: z.boolean(),
    requirement: z.string(),
    terms: z.array(
      z
        .object({
          term_id: uuidSchema.nullable(),
          percentage: z.number().nullable(),
          /** This term's grade ready to show, in the grade's result format. */
          display: gradeDisplaySchema.optional(),
        })
        .openapi("GradingStoredSubjectResultTerm"),
    ),
    fail_reasons: z.array(
      z
        .object({
          code: z.enum([
            "BELOW_PASS_PERCENTAGE",
            "FINAL_EXAM_BELOW_REQUIRED",
            "DESCRIPTOR_NOT_ACHIEVED",
          ]),
          categoryId: z.string().optional(),
          required: z.number().openapi({
            description: "The percentage required (0 for DESCRIPTOR_NOT_ACHIEVED).",
          }),
          actual: z.number().nullable(),
          descriptor: z.string().optional().openapi({
            description: "DESCRIPTOR_NOT_ACHIEVED: the descriptor the subject ended on.",
          }),
        })
        .openapi("GradingStoredSubjectResultFailReason"),
    ),
    comment: z.string().nullable(),
    is_descriptive: z.boolean(),
    average_points: z.number().nullable().openapi({
      description: "Descriptive subjects whose descriptors carry points: the skills' average.",
    }),
    skills: z.array(descriptiveSkillSchema).openapi({
      description: "Descriptive subjects: each skill and its descriptor. Empty otherwise.",
    }),
    outcomes: z.array(outcomeAchievementResultSchema).openapi({
      description:
        "Learning outcome achievement as finalized, in catalogue order. Empty unless the school shows outcomes on report cards (and on results finalized before 000268).",
    }),
    /**
     * The subject result ready to show, under the rules it was finalized with: in the grade's
     * result format, with the setup's letter and pass/fail.
     */
    display: gradeDisplaySchema.optional(),
  })
  .openapi("FinalizedSubjectResult");

export const storedStudentResultSchema = z
  .object({
    student_id: uuidSchema,
    first_name: z.string(),
    last_name: z.string(),
    ...arabicStudentNameFields,
    admission_number: z.string(),
    status: z.enum(["complete", "incomplete"]),
    average_percentage: z.number().nullable(),
    total_obtained: z.number().nullable(),
    total_max: z.number().nullable(),
    grade_label: z.string().nullable(),
    result_display: resultDisplaySchema.nullable(),
    ...creditFields,
    ...diplomaField,
    subjects_failed: z.number().int(),
    academic_status: z.enum(["promoted", "supplementary", "retained", "incomplete"]),
    subjects: z.array(storedSubjectResultSchema),
    report: reportNotesSchema.nullable().openapi({
      description:
        "Report card notes and attendance as finalized, minus any section the school's report card options switch off now. Null for results finalized before report card notes.",
    }),
    ...classRankField,
    /**
     * The overall result ready to show: the finalized value in the grade's format (16.5 / 20, 3.25
     * / 4, 82.5%), the average percentage, the letter and the academic status (pass = promoted,
     * supplementary, fail = retained, incomplete).
     */
    display: gradeDisplaySchema.optional(),
  })
  .openapi("FinalizedStudentResult");

export const finalizationDetailSchema = z
  .object({ finalization: finalizationSchema, results: z.array(storedStudentResultSchema) })
  .openapi("ResultFinalizationDetail");

export const correctionBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(2000),
    marks: z
      .array(
        z
          .object({
            assessment_id: uuidSchema,
            student_id: uuidSchema,
            attempt: z.union([z.literal(1), z.literal(2)]).default(1),
            status: z.enum(["graded", "absent", "excused", "not_applicable", "pending"]),
            score: z.number().min(0).nullable().default(null),
            descriptor_id: uuidSchema.nullable().default(null),
          })
          .openapi("GradingCorrectionBodyMark"),
      )
      .max(500)
      .default([]),
    allow_incomplete: z.boolean().default(false),
  })
  .openapi("CorrectResultsBody");

export const topStudentsQuerySchema = z
  .object({
    term_id: uuidSchema.optional().openapi({ description: "A term; the year when omitted." }),
    limit: z.coerce.number().int().min(1).max(100).default(10).openapi({
      description: "How many places: every student ranked at most this is listed (ties included).",
    }),
  })
  .openapi("TopStudentsQuery");

const pendingSectionSchema = z
  .object({ section_id: uuidSchema, section_name: z.string() })
  .openapi("TopStudentsPendingSection");

export const topStudentsSchema = z
  .object({
    academic_year_id: uuidSchema,
    grade_level_id: uuidSchema,
    grade_level_name: z.string(),
    term_id: uuidSchema.nullable(),
    enabled: z.boolean().openapi({
      description: "Whether the grade ranks its students; groups is empty when it does not.",
    }),
    basis: rankBasisSchema,
    scope: rankScopeSchema,
    visibility: rankVisibilitySchema,
    groups: z.array(
      z
        .object({
          section_id: uuidSchema.nullable().openapi({
            description: "The section ranked (section scope); null for the whole grade level.",
          }),
          section_name: z.string().nullable(),
          status: z.enum(["ranked", "pending"]).openapi({
            description:
              "pending: sections with students have no finalized results for the period yet (listed in pending_sections); no partial rank is given.",
          }),
          pending_sections: z.array(pendingSectionSchema),
          cohort_size: z.number().int().nullable(),
          students: z.array(
            z
              .object({
                student_id: uuidSchema,
                first_name: z.string(),
                last_name: z.string(),
                admission_number: z.string(),
                section_id: uuidSchema,
                section_name: z.string(),
                rank: z.number().int(),
                percentile: z.number().int(),
                value: z.number().openapi({
                  description:
                    "The value ranked by, as compared after the grade's rounding: the average percentage, or the GPA.",
                }),
                /**
                 * The student's result in the grade's chosen format (16.5 / 20, 3.25 / 4, 38 / 45,
                 * 82.5%) with its average percentage. Status none: no pass/fail here.
                 */
                display: gradeDisplaySchema.optional(),
              })
              .openapi("TopStudent"),
          ),
        })
        .openapi("TopStudentsGroup"),
    ),
  })
  .openapi("TopStudents");

export const studentResultsSchema = z
  .object({
    results: z.array(
      z
        .object({
          finalization_id: uuidSchema,
          academic_year_id: uuidSchema,
          academic_year_name: z.string(),
          section_name: z.string(),
          grade_level_name: z.string(),
          term_id: uuidSchema.nullable(),
          term_name: z.string().nullable(),
          version: z.number().int(),
          finalized_at: dateTimeSchema,
          result: storedStudentResultSchema,
        })
        .openapi("GradingStudentResultsResult"),
    ),
  })
  .openapi("StudentFinalizedResults");

export const studentReleasedMarksSchema = z
  .object({
    periods: z.array(
      z
        .object({
          academic_year_id: uuidSchema,
          academic_year_name: z.string(),
          term_id: uuidSchema.nullable().openapi({ description: "Null: the annual period." }),
          term_name: z.string().nullable(),
          subjects: z.array(
            z
              .object({
                subject_id: uuidSchema,
                subject_code: z.string(),
                subject_name: z.string(),
                subject_name_ar: z.string().nullable().optional().openapi({
                  description: "The subject's Arabic name, if any (000264).",
                }),
                approved_at: dateTimeSchema.nullable().openapi({
                  description:
                    "When the whole period's mark sheet was approved; null while only single assessments are released.",
                }),
                period_approved: z.boolean().openapi({
                  description:
                    "False while assessments are released one at a time: more of the period's marks are still to come.",
                }),
                categories: z.array(
                  z
                    .object({
                      category_id: uuidSchema,
                      name: z.string(),
                      kind: z.string(),
                      assessments: z.array(
                        z
                          .object({
                            assessment_id: uuidSchema,
                            name: z.string(),
                            max_marks: z.number(),
                            assessment_date: z.string().nullable(),
                            released_at: dateTimeSchema.openapi({
                              description:
                                "When these marks were released: the assessment's own approval or its period sheet's.",
                            }),
                            attempts: z.array(
                              z
                                .object({
                                  attempt: z.number().int(),
                                  status: markStatusSchema,
                                  score: z.number().nullable(),
                                  descriptor_label: z.string().nullable(),
                                  /**
                                   * This attempt ready to show: the raw mark out of the assessment,
                                   * its percentage, the setup's letter and pass/fail against the
                                   * subject's pass mark.
                                   */
                                  display: gradeDisplaySchema.optional(),
                                })
                                .openapi("ReleasedMarkAttempt"),
                            ),
                            /**
                             * The attempt that counts under the subject's retake policy, ready to
                             * show (the original when there is no retake, or when retakes do not
                             * count).
                             */
                            display: gradeDisplaySchema.optional(),
                          })
                          .openapi("ReleasedAssessment"),
                      ),
                    })
                    .openapi("ReleasedMarkCategory"),
                ),
              })
              .openapi("ReleasedMarkSubject"),
          ),
        })
        .openapi("ReleasedMarkPeriod"),
    ),
  })
  .openapi("StudentReleasedMarks");

// ---------------------------------------------------------------------------
// Exam structure (School Settings exam system)
// ---------------------------------------------------------------------------

export const examStructureSchema = z.enum(["midterm", "periods", "three_periods"]).openapi({
  description:
    "midterm: midterm + final; periods: first + second period + final; three_periods: first + second + third period + final.",
});

export const examWeightsSchema = z
  .object({
    first_period: z.number().min(0).max(100).optional(),
    second_period: z.number().min(0).max(100).optional(),
    third_period: z.number().min(0).max(100).optional(),
    midterm: z.number().min(0).max(100).optional(),
    final_exam: z.number().min(0).max(100).optional(),
    quiz: z.number().min(0).max(100).optional(),
    homework: z.number().min(0).max(100).optional(),
  })
  .strict()
  .openapi("ExamWeights", { description: "Share of a term per part; totals 100." });

export const examTemplateSchema = z
  .object({
    structure: examStructureSchema,
    weights: examWeightsSchema,
    term_weights: z.array(
      z.object({ term_id: uuidSchema, weight: z.number() }).openapi("ExamTemplateTermWeight"),
    ),
    categories: z.array(
      z
        .object({
          ref: z.string(),
          name: z.string(),
          kind: categoryKindSchema,
          scope: categoryScopeSchema,
          weight: z.number().nullable(),
          aggregation: aggregationSchema,
          drop_lowest: z.number().int(),
          sort_order: z.number().int(),
        })
        .openapi("ExamTemplateCategory"),
    ),
    assessments: z.array(
      z
        .object({
          category_ref: z.string(),
          term_id: uuidSchema.nullable(),
          name: z.string(),
          max_marks: z.number(),
          weight: z.number(),
          is_mandatory: z.boolean(),
          assessment_date: z.string().nullable(),
          due_date: z.string().nullable(),
          sort_order: z.number().int(),
        })
        .openapi("ExamTemplateAssessment"),
    ),
  })
  .openapi("ExamTemplate");

const appliedConfigSchema = z.object({
  config_id: uuidSchema,
  subject_name: z.string(),
  section_id: uuidSchema.nullable(),
});

export const applyExamStructureResultSchema = z
  .object({
    academic_year_id: uuidSchema,
    academic_year_name: z.string(),
    structure: examStructureSchema,
    updated: z.array(appliedConfigSchema.openapi("ExamStructureAppliedConfig")),
    skipped: z.array(
      appliedConfigSchema
        .extend({
          reason: z.enum(["has_marks", "section_assessments", "excluded", "invalid"]),
          detail: z.string().nullable(),
        })
        .openapi("ExamStructureSkippedConfig"),
    ),
  })
  .openapi("ApplyExamStructureResult");

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------

export const readinessSchema = z
  .object({
    students: z.array(
      z
        .object({
          student_id: uuidSchema,
          first_name: z.string(),
          last_name: z.string(),
          state: z.enum(["ready", "issued", "needs_reissue", "blocked"]),
          reasons: z.array(z.string()),
          certificate_id: uuidSchema.nullable(),
        })
        .openapi("ReadinessStudent"),
    ),
  })
  .openapi("CertificateReadiness");

export const issueCertificatesBodySchema = z
  .object({ student_ids: z.array(uuidSchema).min(1).max(500).optional() })
  .openapi("IssueCertificatesBody");

export const issueCertificatesResultSchema = z
  .object({
    issued: z.array(uuidSchema),
    skipped: readinessSchema.shape.students,
  })
  .openapi("IssueCertificatesResult");

export const certificateContentSchema = z
  .object({
    version: z.literal(1),
    kind: z.enum(["annual_certificate", "term_report"]),
    serial_number: z.string(),
    issued_at: dateTimeSchema,
    language: z.enum(["en", "ar", "bilingual"]).optional().openapi({
      description:
        "The language the school issued the document in (000264). Absent: the document follows each reader's language, as documents issued before did.",
    }),
    school: z
      .object({ id: uuidSchema, name: z.string(), ...nameArField })
      .openapi("CertificateContentSchool"),
    academic_year: z
      .object({ id: uuidSchema, code: z.string(), name: z.string(), ...nameArField })
      .openapi("CertificateContentAcademicYear"),
    term: z
      .object({ id: uuidSchema, name: z.string(), ...nameArField })
      .openapi("CertificateContentTerm")
      .nullable(),
    student: z
      .object({
        id: uuidSchema,
        first_name: z.string(),
        last_name: z.string(),
        ...documentArabicStudentNameFields,
        admission_number: z.string(),
      })
      .openapi("CertificateContentStudent"),
    grade_level_name: z.string(),
    grade_level_name_ar: z.string().optional(),
    section_name: z.string(),
    section_name_ar: z.string().optional(),
    subjects: z.array(
      z
        .object({
          code: z.string(),
          name: z.string(),
          ...nameArField,
          requirement: z.string(),
          marks_obtained: z.number().nullable(),
          max_marks: z.number(),
          percentage: z.number().nullable(),
          grade_label: z.string().nullable(),
          passed: z.boolean().nullable(),
          exempt: z.boolean(),
          credits: z.number().nullable().optional().openapi({
            description: "Credit hours. Absent on certificates issued before credits existed.",
          }),
          course_level: z.string().nullable().optional().openapi({
            description: "Course level (Honors, AP, HL). Absent on older certificates.",
          }),
          weighted_gpa_points: z.number().nullable().optional().openapi({
            description: "GPA points with the course level's boost. Absent on older certificates.",
          }),
          terms: z.array(
            z
              .object({
                term_id: uuidSchema.nullable(),
                term_name: z.string().nullable(),
                term_name_ar: z.string().optional(),
                percentage: z.number().nullable(),
                /** The term's grade ready to show. Absent on documents issued before plan item 12. */
                display: gradeDisplaySchema.optional(),
              })
              .openapi("CertificateContentSubjectTerm"),
          ),
          /** The subject ready to show, as issued: the grade's result format, the setup's letter and pass/fail. Absent on documents issued before plan item 12. */
          display: gradeDisplaySchema.optional(),
          comment: z.string().optional(),
          descriptive: z.boolean().optional().openapi({
            description:
              "Graded with descriptors, not marks (certificates issued after descriptive grading shipped).",
          }),
          skills: z
            .array(
              z
                .object({
                  name: z.string(),
                  category_name: z.string(),
                  term_name: z.string().nullable(),
                  descriptor_label: z.string().nullable(),
                })
                .openapi("CertificateContentSkill"),
            )
            .optional(),
          outcomes: z
            .array(
              z
                .object({
                  code: z.string(),
                  text: z.string(),
                  text_ar: z.string().nullable(),
                  strand: z.string().nullable(),
                  level: z.number().int(),
                  label: z.string().nullable(),
                  label_ar: z.string().nullable(),
                })
                .openapi("CertificateContentOutcome"),
            )
            .optional()
            .openapi({
              description:
                "Learning outcome achievement (000268). Absent when the school does not show it, and on older documents.",
            }),
        })
        .openapi("CertificateContentSubject"),
    ),
    overall: z
      .object({
        average_percentage: z.number().nullable(),
        total_obtained: z.number().nullable(),
        total_max: z.number().nullable(),
        grade_label: z.string().nullable(),
        /**
         * The final result in the grade's format (with its text, letter and status from plan item
         * 12). Absent on certificates issued before result formats existed: those show
         * average_percentage.
         */
        display: documentResultDisplaySchema.nullable().optional(),
        weighted_gpa: z.number().nullable().optional().openapi({
          description:
            "The GPA with boosted subjects' weighted points. Absent on certificates issued before credits existed.",
        }),
        credits_attempted: z.number().nullable().optional(),
        credits_earned: z.number().nullable().optional(),
        class_rank: documentClassRankSchema.nullable().optional(),
        diploma: diplomaResultSchema.nullable().optional().openapi({
          description:
            "The IB Diploma outcome when issued (points_total grades). Absent otherwise and on documents issued before 000263.",
        }),
        subjects_failed: z.number().int(),

        academic_status: z.string(),
      })
      .openapi("CertificateContentOverall"),
    report: reportNotesSchema.optional(),
    finalization: z
      .object({
        id: uuidSchema,
        version: z.number().int(),
        finalized_at: dateTimeSchema,
      })
      .openapi("CertificateContentFinalization"),
    issued_by: z
      .object({ user_id: uuidSchema, name: z.string().nullable() })
      .openapi("CertificateContentIssuedBy"),
    reissue: z
      .object({ supersedes_serial: z.string(), reason: z.string() })
      .openapi("CertificateContentReissue")
      .nullable(),
  })
  .openapi("CertificateContent");

export const certificateSchema = z
  .object({
    id: uuidSchema,
    kind: z.enum(["annual_certificate", "term_report"]),
    serial_number: z.string(),
    status: z.enum(["issued", "superseded", "revoked"]),
    academic_year_id: uuidSchema,
    student_id: uuidSchema,
    finalization_id: uuidSchema,
    issued_at: dateTimeSchema,
    supersedes_id: uuidSchema.nullable(),
    reissue_reason: z.string().nullable(),
    revoked_at: dateTimeSchema.nullable(),
    revoke_reason: z.string().nullable(),
    content_sha256: z.string(),
    needs_reissue: z.boolean(),
    content: certificateContentSchema,
  })
  .openapi("AcademicCertificate");

export const certificateListSchema = z
  .object({ certificates: z.array(certificateSchema) })
  .openapi("AcademicCertificateList");

export const certificateQuerySchema = z
  .object({
    academic_year_id: uuidSchema.optional(),
    student_id: uuidSchema.optional(),
    section_id: uuidSchema.optional(),
    finalization_id: uuidSchema.optional(),
  })
  .openapi("AcademicCertificateQuery");

export const reasonBodySchema = z
  .object({ reason: z.string().trim().min(5).max(2000) })
  .openapi("CertificateReasonBody");

// ---------------------------------------------------------------------------
// Report card notes (000209)
// ---------------------------------------------------------------------------

const conductCodeSchema = z
  .string()
  .regex(/^[a-z0-9_]{1,40}$/)
  .openapi({ description: "Lower-case letters, digits and underscores; up to 40." });

const reportCommentSchema = z.string().max(1000).nullable();

export const conductRatingSchema = z
  .object({
    code: conductCodeSchema,
    label: z.string().trim().min(1).max(60),
    label_ar: z.string().trim().min(1).max(60).nullable(),
  })
  .openapi("ReportCardConductRating");

export const reportCardSettingsSchema = z
  .object({
    show_subject_comments: z.boolean(),
    show_teacher_comment: z.boolean(),
    show_principal_comment: z.boolean(),
    show_attendance: z.boolean(),
    show_conduct: z.boolean(),
    conduct_ratings: z.array(conductRatingSchema),
    conduct_ratings_default: z.boolean(),
  })
  .openapi("ReportCardSettings");

export const updateReportCardSettingsBodySchema = z
  .object({
    show_subject_comments: z.boolean().optional(),
    show_teacher_comment: z.boolean().optional(),
    show_principal_comment: z.boolean().optional(),
    show_attendance: z.boolean().optional(),
    show_conduct: z.boolean().optional(),
    conduct_ratings: z.array(conductRatingSchema).min(1).max(12).optional(),
  })
  .openapi("UpdateReportCardSettingsBody");

export const sectionReportNotesSchema = z
  .object({
    section_id: uuidSchema,
    term_id: uuidSchema.nullable(),
    finalized: z.boolean(),
    editable: z.boolean(),
    can_edit_class_notes: z.boolean(),
    can_edit_principal_comment: z.boolean(),
    settings: reportCardSettingsSchema,
    subjects: z.array(
      z
        .object({ subject_id: uuidSchema, subject_name: z.string(), can_comment: z.boolean() })
        .openapi("SectionReportNotesSubject"),
    ),
    students: z.array(
      z
        .object({
          student_id: uuidSchema,
          first_name: z.string(),
          last_name: z.string(),
          admission_number: z.string(),
          teacher_comment: z.string().nullable(),
          principal_comment: z.string().nullable(),
          conduct_code: z.string().nullable(),
          subject_comments: z.array(
            z
              .object({ subject_id: uuidSchema, body: z.string() })
              .openapi("SectionReportNotesSubjectComment"),
          ),
        })
        .openapi("SectionReportNotesStudent"),
    ),
  })
  .openapi("SectionReportNotes");

export const saveStudentNotesBodySchema = z
  .object({
    term_id: uuidSchema.nullable(),
    students: z
      .array(
        z
          .object({
            student_id: uuidSchema,
            teacher_comment: reportCommentSchema.optional(),
            principal_comment: reportCommentSchema.optional(),
            conduct_code: conductCodeSchema.nullable().optional(),
          })
          .openapi("SaveStudentNoteItem"),
      )
      .min(1)
      .max(500),
  })
  .openapi("SaveStudentNotesBody");

export const saveSubjectCommentsBodySchema = z
  .object({
    term_id: uuidSchema.nullable(),
    comments: z
      .array(
        z
          .object({ student_id: uuidSchema, comment: reportCommentSchema })
          .openapi("SaveSubjectCommentItem"),
      )
      .min(1)
      .max(500),
  })
  .openapi("SaveSubjectCommentsBody");
