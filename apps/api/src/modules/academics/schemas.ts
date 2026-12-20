import { z } from "@hono/zod-openapi";
import { uuidSchema, dateTimeSchema, dateSchema } from "@studafy/shared-schemas";

import { copyYearSummarySchema } from "../grading/schemas";

import { GRADE_STAGES } from "./grade-stage";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/** An optional Arabic name on a write (000264): omitted keeps it, null or blank clears it. */
const nameArInput = {
  name_ar: z.string().trim().max(200).nullable().optional().openapi({
    description: "Arabic name (000264). Omitted: unchanged. null or blank: cleared.",
  }),
};

export const academicYearStatusSchema = z
  .enum(["planned", "active", "closed", "archived"])
  .openapi({ description: "Lifecycle state of an academic year." });

export type AcademicYearStatus = z.infer<typeof academicYearStatusSchema>;

// ---------------------------------------------------------------------------
// Academic Year
// ---------------------------------------------------------------------------

export const academicYearSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the school.", example: "2025-2026" }),
    name: z
      .string()
      .openapi({ description: "Human-readable name.", example: "Academic Year 2025-2026" }),
    name_ar: z.string().nullable().optional().openapi({
      description: "Arabic name (000264); null when there is none, and readers use `name`.",
    }),
    starts_on: dateSchema.openapi({ description: "First day of the academic year." }),
    ends_on: dateSchema.openapi({ description: "Last day of the academic year." }),
    status: academicYearStatusSchema,
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("AcademicYear");

export type AcademicYear = z.infer<typeof academicYearSchema>;

export const createAcademicYearBodySchema = z
  .object({
    code: z
      .string()
      .min(1)
      .max(50)
      .openapi({ description: "Short unique code.", example: "2025-2026" }),
    name: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable name.", example: "Academic Year 2025-2026" }),
    ...nameArInput,
    starts_on: z.string().date().openapi({ description: "First day (YYYY-MM-DD)." }),
    ends_on: z
      .string()
      .date()
      .openapi({ description: "Last day (YYYY-MM-DD). Must be after starts_on." }),
    status: academicYearStatusSchema.default("planned"),
  })
  .openapi("CreateAcademicYearBody");

export type CreateAcademicYearBody = z.infer<typeof createAcademicYearBodySchema>;

export const updateAcademicYearBodySchema = z
  .object({
    code: z.string().min(1).max(50).optional().openapi({ description: "Short unique code." }),
    name: z.string().min(1).max(200).optional().openapi({ description: "Human-readable name." }),
    ...nameArInput,
    starts_on: z.string().date().optional().openapi({ description: "First day (YYYY-MM-DD)." }),
    ends_on: z.string().date().optional().openapi({ description: "Last day (YYYY-MM-DD)." }),
    status: academicYearStatusSchema.optional(),
  })
  .openapi("UpdateAcademicYearBody");

export type UpdateAcademicYearBody = z.infer<typeof updateAcademicYearBodySchema>;

export const academicYearListSchema = z
  .object({
    academic_years: z.array(academicYearSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("AcademicYearList");

// ---------------------------------------------------------------------------
// Terms
// ---------------------------------------------------------------------------

export const termSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the academic year.", example: "T1" }),
    name: z.string().openapi({ description: "Human-readable name.", example: "Term 1" }),
    name_ar: z.string().nullable().optional().openapi({
      description: "Arabic name (000264); null when there is none, and readers use `name`.",
    }),
    sequence_number: z
      .number()
      .int()
      .openapi({ description: "Ordinal position within the year.", example: 1 }),
    starts_on: dateSchema.openapi({ description: "First day of the term." }),
    ends_on: dateSchema.openapi({ description: "Last day of the term." }),
    status: academicYearStatusSchema,
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Term");

export type Term = z.infer<typeof termSchema>;

export const createTermBodySchema = z
  .object({
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    code: z.string().min(1).max(50).openapi({ description: "Short unique code.", example: "T1" }),
    name: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable name.", example: "Term 1" }),
    ...nameArInput,
    sequence_number: z
      .number()
      .int()
      .min(1)
      .openapi({ description: "Ordinal position (1-based)." }),
    starts_on: z.string().date().openapi({ description: "First day (YYYY-MM-DD)." }),
    ends_on: z.string().date().openapi({ description: "Last day (YYYY-MM-DD)." }),
    status: academicYearStatusSchema.default("planned"),
  })
  .openapi("CreateTermBody");

export type CreateTermBody = z.infer<typeof createTermBodySchema>;

export const updateTermBodySchema = z
  .object({
    code: z.string().min(1).max(50).optional().openapi({ description: "Short unique code." }),
    name: z.string().min(1).max(200).optional().openapi({ description: "Human-readable name." }),
    ...nameArInput,
    sequence_number: z
      .number()
      .int()
      .min(1)
      .optional()
      .openapi({ description: "Ordinal position." }),
    starts_on: z.string().date().optional().openapi({ description: "First day (YYYY-MM-DD)." }),
    ends_on: z.string().date().optional().openapi({ description: "Last day (YYYY-MM-DD)." }),
    status: academicYearStatusSchema.optional(),
  })
  .openapi("UpdateTermBody");

export type UpdateTermBody = z.infer<typeof updateTermBodySchema>;

export const termListSchema = z
  .object({
    terms: z.array(termSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("TermList");

// ---------------------------------------------------------------------------
// Rollover
// ---------------------------------------------------------------------------

export const rolloverResponseSchema = z
  .object({
    prior_year_id: uuidSchema.nullable().openapi({
      description: "ID of the previously active year, or null if none existed.",
    }),
    prior_year_status: academicYearStatusSchema.nullable().openapi({
      description: "Status the prior year was set to, or null.",
    }),
    new_year_id: uuidSchema.openapi({ description: "ID of the newly activated year." }),
    new_year_status: z.literal("active").openapi({ description: "The target year is now active." }),
    enrollments_archived: z.number().int().openapi({
      description: "Number of enrollments transitioned to completed.",
    }),
  })
  .openapi("RolloverResult");

// ---------------------------------------------------------------------------
// Copy set-up from another year
// ---------------------------------------------------------------------------

export const copyYearSetupBodySchema = z
  .object({
    source_year_id: uuidSchema.openapi({ description: "The year whose set-up is copied." }),
    include_teacher_assignments: z.boolean().default(true).openapi({
      description: "Also copy which teacher teaches each subject in each section. Default true.",
    }),
    dry_run: z.boolean().default(false).openapi({
      description: "Work out what would be copied and write nothing.",
    }),
  })
  .openapi("CopyYearSetupBody");

export const copyYearSetupResultSchema = z
  .object({
    source_year_id: uuidSchema,
    target_year_id: uuidSchema,
    dry_run: z.boolean().openapi({ description: "True when nothing was written (preview)." }),
    terms: z
      .object({
        created: z.number().int().openapi({ description: "Terms created from the source year." }),
        kept: z.number().int().openapi({ description: "Terms the target year already had." }),
      })
      .openapi("CopyYearSetupTerms"),
    grading: copyYearSummarySchema,
    carried_over: z
      .object({
        grade_levels: z.number().int(),
        record_templates: z.number().int(),
      })
      .openapi("CopyYearSetupCarriedOver", {
        description: "School-wide set-up every year already shares; reported, never copied.",
      }),
    warnings: z.array(z.string()),
  })
  .openapi("CopyYearSetupResult");

// ---------------------------------------------------------------------------
// Path params
// ---------------------------------------------------------------------------

export const yearIdParamSchema = z
  .object({
    yearId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "yearId", in: "path" },
        description: "Academic year UUID.",
      }),
  })
  .openapi("YearIdParam");

export const termIdParamSchema = z
  .object({
    termId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "termId", in: "path" },
        description: "Term UUID.",
      }),
  })
  .openapi("TermIdParam");

// ---------------------------------------------------------------------------
// Query params
// ---------------------------------------------------------------------------

export const academicYearQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: academicYearStatusSchema.optional(),
  })
  .openapi("AcademicYearQuery");

export const termQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: academicYearStatusSchema.optional(),
  })
  .openapi("TermQuery");

// ---------------------------------------------------------------------------
// Catalog status (shared by subjects and courses)
// ---------------------------------------------------------------------------

export const catalogStatusSchema = z
  .enum(["draft", "active", "inactive", "archived"])
  .openapi({ description: "Lifecycle state of a catalog entity (subject or course)." });

export type CatalogStatus = z.infer<typeof catalogStatusSchema>;

// ---------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------

export const subjectSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the school.", example: "MATH" }),
    name: z.string().openapi({ description: "Human-readable name.", example: "Mathematics" }),
    name_ar: z.string().nullable().optional().openapi({
      description: "Arabic name (000264); null when there is none, and readers use `name`.",
    }),
    description: z
      .string()
      .nullable()
      .openapi({ description: "Optional description.", example: "Core mathematics curriculum" }),
    status: catalogStatusSchema,
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Subject");

export type Subject = z.infer<typeof subjectSchema>;

export const createSubjectBodySchema = z
  .object({
    code: z.string().min(1).max(50).openapi({ description: "Short unique code.", example: "MATH" }),
    name: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable name.", example: "Mathematics" }),
    ...nameArInput,
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    status: catalogStatusSchema.default("draft"),
  })
  .openapi("CreateSubjectBody");

export type CreateSubjectBody = z.infer<typeof createSubjectBodySchema>;

export const updateSubjectBodySchema = z
  .object({
    code: z.string().min(1).max(50).optional().openapi({ description: "Short unique code." }),
    name: z.string().min(1).max(200).optional().openapi({ description: "Human-readable name." }),
    ...nameArInput,
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    status: catalogStatusSchema.optional(),
  })
  .openapi("UpdateSubjectBody");

export type UpdateSubjectBody = z.infer<typeof updateSubjectBodySchema>;

export const subjectListSchema = z
  .object({
    subjects: z.array(subjectSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("SubjectList");

export const subjectQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: catalogStatusSchema.optional(),
  })
  .openapi("SubjectQuery");

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

export const courseSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    subject_id: uuidSchema.openapi({ description: "Parent subject." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the school.", example: "CALC101" }),
    name: z.string().openapi({ description: "Human-readable name.", example: "Calculus I" }),
    name_ar: z.string().nullable().optional().openapi({
      description:
        "The course's own Arabic name (000306); null when it has none, and readers fall back to `subject_name_ar`, then `name`.",
    }),
    subject_name_ar: z.string().nullable().optional().openapi({
      description:
        "The subject's Arabic name (000264), on list and get: the fallback when the course has no Arabic name. Null when the subject has none.",
    }),
    description: z.string().nullable().openapi({ description: "Optional description." }),
    credit_hours: z.number().positive().openapi({
      description: "Academic credits used to weight term and cumulative GPA.",
      example: 3,
    }),
    status: catalogStatusSchema,
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Course");

export type Course = z.infer<typeof courseSchema>;

export const createCourseBodySchema = z
  .object({
    subject_id: uuidSchema.openapi({ description: "Parent subject." }),
    code: z
      .string()
      .min(1)
      .max(50)
      .openapi({ description: "Short unique code.", example: "CALC101" }),
    name: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable name.", example: "Calculus I" }),
    ...nameArInput,
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    credit_hours: z.number().positive().default(1).openapi({
      description: "Academic credits used to weight term and cumulative GPA.",
      example: 3,
    }),
    status: catalogStatusSchema.default("draft"),
  })
  .openapi("CreateCourseBody");

export type CreateCourseBody = z.infer<typeof createCourseBodySchema>;

export const updateCourseBodySchema = z
  .object({
    code: z.string().min(1).max(50).optional().openapi({ description: "Short unique code." }),
    name: z.string().min(1).max(200).optional().openapi({ description: "Human-readable name." }),
    ...nameArInput,
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    credit_hours: z.number().positive().optional().openapi({
      description: "Academic credits; immutable after a course has published grades.",
      example: 3,
    }),
    status: catalogStatusSchema.optional(),
  })
  .openapi("UpdateCourseBody");

export type UpdateCourseBody = z.infer<typeof updateCourseBodySchema>;

export const courseListSchema = z
  .object({
    courses: z.array(courseSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("CourseList");

export const courseQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: catalogStatusSchema.optional(),
  })
  .openapi("CourseQuery");

// ---------------------------------------------------------------------------
// Path params (subjects & courses)
// ---------------------------------------------------------------------------

export const subjectIdParamSchema = z
  .object({
    subjectId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "subjectId", in: "path" },
        description: "Subject UUID.",
      }),
  })
  .openapi("SubjectIdParam");

export const courseIdParamSchema = z
  .object({
    courseId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "courseId", in: "path" },
        description: "Course UUID.",
      }),
  })
  .openapi("CourseIdParam");

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const classStatusSchema = z
  .enum(["planned", "active", "completed", "cancelled"])
  .openapi({ description: "Lifecycle state of a class." });

export type ClassStatus = z.infer<typeof classStatusSchema>;

export const enrollmentStatusSchema = z
  .enum(["active", "waitlisted", "withdrawn", "completed", "cancelled"])
  .openapi({ description: "Lifecycle state of an enrollment." });

export type EnrollmentStatus = z.infer<typeof enrollmentStatusSchema>;

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

export const classSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    course_id: uuidSchema.openapi({ description: "Parent course." }),
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    term_id: uuidSchema.openapi({ description: "Parent term." }),
    lead_teacher_id: uuidSchema.openapi({ description: "Lead teacher." }),
    room_id: uuidSchema
      .nullable()
      .openapi({ description: "Assigned room, if any (optional since rooms left the timetable)." }),
    section_id: uuidSchema
      .nullable()
      .openapi({ description: "The grade section this class is taught to, if any." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the school.", example: "CLASS-MATH-101" }),
    capacity: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "Maximum enrollment count, or null for unlimited." }),
    status: classStatusSchema,
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Class");

export type Class = z.infer<typeof classSchema>;

export const createClassBodySchema = z
  .object({
    course_id: uuidSchema.openapi({ description: "Parent course." }),
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    term_id: uuidSchema.openapi({ description: "Parent term." }),
    lead_teacher_id: uuidSchema.openapi({ description: "Lead teacher." }),
    room_id: uuidSchema.nullable().optional().openapi({ description: "Optional room." }),
    section_id: uuidSchema.nullable().optional().openapi({
      description: "Grade section the class is taught to; must belong to the same academic year.",
    }),
    code: z
      .string()
      .min(1)
      .max(50)
      .openapi({ description: "Short unique code.", example: "CLASS-MATH-101" }),
    capacity: z
      .number()
      .int()
      .min(1)
      .nullable()
      .optional()
      .openapi({ description: "Maximum enrollment count, or null for unlimited." }),
    status: classStatusSchema.default("planned"),
  })
  .openapi("CreateClassBody");

export type CreateClassBody = z.infer<typeof createClassBodySchema>;

export const updateClassBodySchema = z
  .object({
    lead_teacher_id: uuidSchema.optional().openapi({ description: "Lead teacher." }),
    room_id: uuidSchema
      .nullable()
      .optional()
      .openapi({ description: "Optional room, or null to clear it." }),
    section_id: uuidSchema.nullable().optional().openapi({
      description: "Grade section the class is taught to, or null to detach it from one.",
    }),
    code: z.string().min(1).max(50).optional().openapi({ description: "Short unique code." }),
    capacity: z
      .number()
      .int()
      .min(1)
      .nullable()
      .optional()
      .openapi({ description: "Maximum enrollment count, or null for unlimited." }),
    status: classStatusSchema.optional(),
  })
  .openapi("UpdateClassBody");

export type UpdateClassBody = z.infer<typeof updateClassBodySchema>;

export const classListSchema = z
  .object({
    classes: z.array(classSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("ClassList");

export const classQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: classStatusSchema.optional(),
    course_id: uuidSchema.optional(),
    term_id: uuidSchema.optional(),
    lead_teacher_id: uuidSchema.optional(),
    section_id: uuidSchema.optional(),
  })
  .openapi("ClassQuery");

// ---------------------------------------------------------------------------
// Bulk class set-up: generate from teacher assignments, copy from another term
// ---------------------------------------------------------------------------

const nameLocaleSchema = z
  .enum(["en", "ar"])
  .default("en")
  .openapi({
    description:
      "Language of the grade, section, subject and course names in the new class codes and in the " +
      "response; a name with no Arabic version keeps its English one. Default en.",
  });

const dryRunSchema = z.boolean().default(false).openapi({
  description: "Work out what would be created and write nothing.",
});

export const generateClassesBodySchema = z
  .object({
    term_id: uuidSchema.openapi({ description: "The term to create classes in." }),
    dry_run: dryRunSchema,
    locale: nameLocaleSchema,
  })
  .openapi("GenerateClassesBody");

const sectionSubjectLabelShape = {
  section_id: uuidSchema,
  grade_level_id: uuidSchema,
  grade_level_name: z.string(),
  section_name: z.string(),
  subject_id: uuidSchema,
  subject_name: z.string(),
};

export const generateClassesResultSchema = z
  .object({
    dry_run: z.boolean().openapi({ description: "True when nothing was written (preview)." }),
    academic_year_id: uuidSchema,
    term_id: uuidSchema,
    counts: z
      .object({
        to_create: z.number().int(),
        already_exist: z.number().int(),
        no_teacher: z.number().int(),
        new_courses: z.number().int(),
        enrollments: z.number().int().openapi({
          description: "Students enrolled into the new classes from their sections.",
        }),
      })
      .openapi("GenerateClassesCounts"),
    to_create: z
      .array(
        z
          .object({
            ...sectionSubjectLabelShape,
            code: z.string().openapi({ example: "Grade 5 A — Mathematics (T1)" }),
            course_id: uuidSchema.nullable().openapi({
              description: "null in a dry run when the course is one that will be created.",
            }),
            course_code: z.string(),
            new_course: z.boolean(),
            lead_teacher_id: uuidSchema,
            class_id: uuidSchema.nullable().openapi({ description: "null in a dry run." }),
          })
          .openapi("GeneratedClass"),
      )
      .openapi({ description: "Classes created (or, for a dry run, that would be)." }),
    already_exist: z
      .array(
        z
          .object({ ...sectionSubjectLabelShape, class_id: uuidSchema, code: z.string() })
          .openapi("GenerateClassesExisting"),
      )
      .openapi({
        description: "Section subjects that already have a planned or active class in the term.",
      }),
    no_teacher: z
      .array(z.object(sectionSubjectLabelShape).openapi("GenerateClassesNoTeacher"))
      .openapi({
        description: "Section subjects with no teacher assigned; no class can be made for them.",
      }),
    new_courses: z
      .array(
        z
          .object({
            subject_id: uuidSchema,
            subject_name: z.string(),
            code: z.string(),
            name: z.string(),
            course_id: uuidSchema.nullable().openapi({ description: "null in a dry run." }),
          })
          .openapi("GenerateClassesNewCourse"),
      )
      .openapi({ description: "Courses created for subjects that had none." }),
  })
  .openapi("GenerateClassesResult");

export const copyClassesFromTermBodySchema = z
  .object({
    source_term_id: uuidSchema.openapi({ description: "The term whose classes are copied." }),
    target_term_id: uuidSchema.openapi({ description: "The term to copy them into." }),
    dry_run: dryRunSchema,
    locale: nameLocaleSchema,
  })
  .openapi("CopyClassesFromTermBody");

const copyClassLabelShape = {
  source_class_id: uuidSchema,
  source_code: z.string(),
  course_id: uuidSchema,
  course_name: z.string(),
  subject_id: uuidSchema,
  subject_name: z.string(),
  section_id: uuidSchema.nullable().openapi({
    description: "The section in the target term's year; null for a class with no section.",
  }),
  grade_level_name: z.string().nullable(),
  section_name: z.string().nullable(),
};

export const copyClassesFromTermResultSchema = z
  .object({
    dry_run: z.boolean().openapi({ description: "True when nothing was written (preview)." }),
    source_term_id: uuidSchema,
    target_term_id: uuidSchema,
    counts: z
      .object({
        to_create: z.number().int(),
        already_exist: z.number().int(),
        skipped: z.number().int(),
        enrollments: z.number().int(),
      })
      .openapi("CopyClassesCounts"),
    to_create: z.array(
      z
        .object({
          ...copyClassLabelShape,
          code: z.string(),
          lead_teacher_id: uuidSchema,
          class_id: uuidSchema.nullable().openapi({ description: "null in a dry run." }),
        })
        .openapi("CopiedClass"),
    ),
    already_exist: z.array(
      z
        .object({ ...copyClassLabelShape, class_id: uuidSchema, code: z.string() })
        .openapi("CopyClassesExisting"),
    ),
    skipped: z.array(
      z
        .object({
          ...copyClassLabelShape,
          reason: z.enum(["no_matching_section", "teacher_left", "duplicate"]).openapi({
            description:
              "no_matching_section: no section of the same grade and name in the target year. " +
              "teacher_left: the lead teacher is terminated or archived. duplicate: another " +
              "source class for the same section and subject was copied.",
          }),
        })
        .openapi("CopyClassesSkipped"),
    ),
  })
  .openapi("CopyClassesFromTermResult");

// ---------------------------------------------------------------------------
// Path params (classes & enrollments)
// ---------------------------------------------------------------------------

export const classIdParamSchema = z
  .object({
    classId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "classId", in: "path" },
        description: "Class UUID.",
      }),
  })
  .openapi("ClassIdParam");

// ---------------------------------------------------------------------------
// Grade levels & sections
// ---------------------------------------------------------------------------

export const gradeLevelSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    name: z.string().openapi({ description: "Display name.", example: "Grade 10" }),
    name_ar: z.string().nullable().optional().openapi({
      description: "Arabic name (000264); null when there is none, and readers use `name`.",
    }),
    sort_order: z
      .number()
      .int()
      .openapi({ description: "Position in the school's list of grades, lowest first." }),
    stage: z
      .enum(GRADE_STAGES)
      .nullable()
      .openapi({
        description:
          "School stage (000307): kg, primary or secondary; null when not said. The setup guide's " +
          "secondary-school steps apply when a grade in use is secondary.",
      }),
    archived_at: dateTimeSchema
      .nullable()
      .openapi({ description: "When the grade was archived; null while it is in use." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("GradeLevel");

export type GradeLevel = z.infer<typeof gradeLevelSchema>;

export const createGradeLevelBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100).openapi({ example: "Grade 10" }),
    ...nameArInput,
    sort_order: z.number().int().min(0).max(32767),
    stage: z
      .enum(GRADE_STAGES)
      .nullable()
      .optional()
      .openapi({
        description:
          "School stage: kg, primary or secondary; null: not said. Omitted: guessed from the name " +
          "(Grade 11, الثاني عشر, IGCSE… are secondary; KG, روضة… kindergarten; other grades primary).",
      }),
  })
  .openapi("CreateGradeLevelBody");

export const updateGradeLevelBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    ...nameArInput,
    sort_order: z.number().int().min(0).max(32767).optional(),
    stage: z
      .enum(GRADE_STAGES)
      .nullable()
      .optional()
      .openapi({ description: "School stage: kg, primary or secondary; null clears it." }),
    archived: z
      .boolean()
      .optional()
      .openapi({ description: "Archive (true) or restore (false) the grade. History is kept." }),
  })
  .openapi("UpdateGradeLevelBody");

export const gradeLevelListSchema = z
  .object({
    grade_levels: z.array(gradeLevelSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("GradeLevelList");

export const gradeLevelIdParamSchema = z
  .object({
    gradeLevelId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "gradeLevelId", in: "path" },
        description: "Grade level UUID.",
      }),
  })
  .openapi("GradeLevelIdParam");

export const sectionSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    academic_year_id: uuidSchema.openapi({ description: "Academic year the section runs in." }),
    grade_level_id: uuidSchema.openapi({ description: "Grade the section belongs to." }),
    grade_level_name: z.string().openapi({ description: "The grade's name.", example: "Grade 10" }),
    grade_level_name_ar: z
      .string()
      .nullable()
      .optional()
      .openapi({ description: "The grade's Arabic name, if any (000264)." }),
    name: z.string().openapi({ description: "Section name within the grade.", example: "C" }),
    name_ar: z.string().nullable().optional().openapi({
      description: "Arabic name (000264); null when there is none, and readers use `name`.",
    }),
    student_count: z.number().int().openapi({ description: "Students placed in this section." }),
    homeroom_teacher_id: uuidSchema
      .nullable()
      .optional()
      .openapi({
        description:
          "The section's homeroom teacher (a teacher profile id), or null (000280). They may take " +
          "the section's daily attendance register.",
      }),
    homeroom_teacher_name: z
      .string()
      .nullable()
      .optional()
      .openapi({ description: "The homeroom teacher's display name, when there is one." }),
    archived_at: dateTimeSchema
      .nullable()
      .openapi({ description: "When the section was archived; null while it is in use." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Section");

export type Section = z.infer<typeof sectionSchema>;

export const setSectionHomeroomTeacherBodySchema = z
  .object({
    teacher_id: uuidSchema.nullable().openapi({
      description: "The teacher profile id to make homeroom teacher, or null to clear it.",
    }),
  })
  .openapi("SetSectionHomeroomTeacherBody");

export const createSectionBodySchema = z
  .object({
    academic_year_id: uuidSchema,
    grade_level_id: uuidSchema,
    name: z.string().trim().min(1).max(50).openapi({ example: "C" }),
    ...nameArInput,
  })
  .openapi("CreateSectionBody");

export const updateSectionBodySchema = z
  .object({
    name: z.string().trim().min(1).max(50).optional(),
    ...nameArInput,
    archived: z
      .boolean()
      .optional()
      .openapi({ description: "Archive (true) or restore (false) the section. History is kept." }),
  })
  .refine(
    (body) => body.name !== undefined || body.name_ar !== undefined || body.archived !== undefined,
    { message: "Provide a name, an Arabic name or an archived flag" },
  )
  .openapi("UpdateSectionBody");

export const sectionListSchema = z
  .object({
    sections: z.array(sectionSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("SectionList");

export const sectionQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(100),
    offset: z.coerce.number().int().min(0).default(0),
    academic_year_id: uuidSchema.optional(),
    grade_level_id: uuidSchema.optional(),
  })
  .openapi("SectionQuery");

export const sectionIdParamSchema = z
  .object({
    sectionId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "sectionId", in: "path" },
        description: "Section UUID.",
      }),
  })
  .openapi("SectionIdParam");

export const sectionStudentSchema = z
  .object({
    student_id: uuidSchema,
    section_id: uuidSchema,
    academic_year_id: uuidSchema,
    first_name: z.string(),
    last_name: z.string(),
    admission_number: z.string(),
  })
  .openapi("SectionStudent");

export const sectionStudentListSchema = z
  .object({
    students: z.array(sectionStudentSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("SectionStudentList");

export const placeSectionStudentBodySchema = z
  .object({
    student_id: uuidSchema.openapi({ description: "Student to place in the section." }),
  })
  .openapi("PlaceSectionStudentBody");

export const sectionPlacementResultSchema = z
  .object({
    student: sectionStudentSchema,
    enrolled_class_ids: z
      .array(uuidSchema)
      .openapi({ description: "Section classes the student was enrolled into by this call." }),
    skipped_class_ids: z.array(uuidSchema).openapi({
      description: "Section classes the student could not be enrolled into (class at capacity).",
    }),
  })
  .openapi("SectionPlacementResult");

// ---------------------------------------------------------------------------
// Moving students to the next year
// ---------------------------------------------------------------------------

const promotionActionSchema = z.enum(["place", "graduate", "skip"]).openapi("PromotionAction", {
  description: "place: into a target-year section; graduate: mark as graduated; skip: no change.",
});

const promotionReasonSchema = z
  .enum([
    "promoted",
    "retained",
    "final_grade",
    "awaiting_resit",
    "incomplete_result",
    "no_result",
    "no_matching_section",
    "already_placed",
    "already_graduated",
    "inactive_student",
  ])
  .openapi("PromotionReason", { description: "Why the destination was proposed." });

const promotionYearSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    status: z.string().openapi({ description: "planned, active, closed or archived." }),
  })
  .openapi("PromotionYear");

export const promotionQuerySchema = z
  .object({
    source_year_id: uuidSchema.openapi({ description: "The year students are moving from." }),
    target_year_id: uuidSchema.openapi({ description: "The year students are moving into." }),
  })
  .openapi("PromotionQuery");

export const promotionPreviewSchema = z
  .object({
    source_year: promotionYearSchema,
    target_year: promotionYearSchema,
    target_sections: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          grade_level_id: uuidSchema,
          grade_level_name: z.string(),
          grade_sort_order: z.number().int(),
          student_count: z.number().int(),
        })
        .openapi("PromotionTargetSection"),
    ),
    students: z.array(
      z
        .object({
          student_id: uuidSchema,
          first_name: z.string(),
          last_name: z.string(),
          admission_number: z
            .string()
            .nullable()
            .openapi({ description: "Shown only to users who can read billing." }),
          student_status: z.string(),
          source_section_id: uuidSchema,
          source_section_name: z.string(),
          source_grade_level_id: uuidSchema,
          source_grade_level_name: z.string(),
          academic_status: z
            .enum(["promoted", "supplementary", "retained", "incomplete"])
            .nullable()
            .openapi({ description: "From the current annual result; null when there is none." }),
          average_percentage: z.number().nullable(),
          proposed_action: promotionActionSchema,
          proposed_section_id: uuidSchema.nullable(),
          reason: promotionReasonSchema,
          needs_decision: z.boolean().openapi({
            description: "No destination could be proposed; the principal must choose or skip.",
          }),
          done: z
            .enum(["placed", "graduated"])
            .nullable()
            .openapi({ description: "Already placed in the target year, or already graduated." }),
          placed_section_id: uuidSchema.nullable(),
          financial_hold: z.boolean().openapi({
            description:
              "The school's financial hold stops this student's placement in the next year until " +
              "the fees are settled or finance overrides it; applying a placement fails with " +
              "`financial_hold`.",
          }),
        })
        .openapi("PromotionPreviewStudent"),
    ),
  })
  .openapi("PromotionPreview");

export const applyPromotionBodySchema = z
  .object({
    source_year_id: uuidSchema,
    target_year_id: uuidSchema,
    decisions: z
      .array(
        z
          .object({
            student_id: uuidSchema,
            action: promotionActionSchema,
            target_section_id: uuidSchema.nullable().optional(),
          })
          .openapi("PromotionDecision"),
      )
      .min(1)
      .max(100),
  })
  .openapi("ApplyPromotionBody");

export const promotionResultSchema = z
  .object({
    outcomes: z.array(
      z
        .object({
          student_id: uuidSchema,
          outcome: z.enum([
            "moved_up",
            "retained",
            "moved",
            "already_placed",
            "graduated",
            "already_graduated",
            "skipped",
            "failed",
          ]),
          section_id: uuidSchema.nullable(),
          error: z
            .string()
            .nullable()
            .openapi({
              description:
                "Why it failed: not_in_source_year, student_inactive, placed_in_target_year, " +
                "section_not_in_target_year or financial_hold (the student owes more than the " +
                "school's financial hold allows; finance can override it).",
            }),
        })
        .openapi("PromotionOutcome"),
    ),
  })
  .openapi("PromotionResult");

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

export const roomTypeSchema = z
  .enum(["physical", "virtual"])
  .openapi({ description: "Whether the room is a physical space or a virtual meeting link." });

export type RoomType = z.infer<typeof roomTypeSchema>;

export const roomSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    code: z
      .string()
      .openapi({ description: "Short unique code within the school.", example: "RM-101" }),
    name: z.string().openapi({ description: "Human-readable name.", example: "Room 101" }),
    room_type: roomTypeSchema,
    capacity: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "Maximum occupancy, or null if not tracked." }),
    exam_capacity: z.number().int().nullable().openapi({
      description:
        "Candidates the room seats in an exam (spaced seating); null: its capacity (000266).",
    }),
    building: z
      .string()
      .nullable()
      .openapi({ description: "Building name, set only for physical rooms." }),
    floor: z.string().nullable().openapi({ description: "Floor, set only for physical rooms." }),
    virtual_url: z
      .string()
      .nullable()
      .openapi({ description: "Meeting URL, set only for virtual rooms." }),
    is_active: z.boolean().openapi({ description: "Whether the room can still be scheduled." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Room");

export type Room = z.infer<typeof roomSchema>;

export const roomListSchema = z
  .object({
    rooms: z.array(roomSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("RoomList");

export const roomQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    is_active: z.coerce.boolean().optional(),
    room_type: roomTypeSchema.optional(),
  })
  .openapi("RoomQuery");

const roomCapacityInput = z.number().int().min(1).max(10000).nullable().optional();

/** A physical room added by leadership (exam weeks, 000266); virtual rooms stay provisioned. */
export const roomCreateBodySchema = z
  .object({
    code: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(120),
    building: z.string().trim().min(1).max(120),
    floor: z.string().trim().min(1).max(40).nullable().optional(),
    capacity: roomCapacityInput,
    exam_capacity: roomCapacityInput,
  })
  .openapi("RoomCreateInput");

export const roomUpdateBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    building: z.string().trim().min(1).max(120).optional(),
    floor: z.string().trim().min(1).max(40).nullable().optional(),
    capacity: roomCapacityInput,
    exam_capacity: roomCapacityInput,
    is_active: z.boolean().optional(),
  })
  .openapi("RoomUpdateInput");

export const roomIdParamSchema = z
  .object({
    roomId: z
      .string()
      .uuid()
      .openapi({ param: { name: "roomId", in: "path" }, description: "Room UUID." }),
  })
  .openapi("RoomIdParam");

// ---------------------------------------------------------------------------
// Enrollments
// ---------------------------------------------------------------------------

export const enrollmentSchema = z
  .object({
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    student_id: uuidSchema.openapi({ description: "Enrolled student." }),
    status: enrollmentStatusSchema,
    enrolled_at: dateTimeSchema,
    withdrawn_at: dateTimeSchema.nullable().openapi({ description: "When the student withdrew." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Enrollment");

export type Enrollment = z.infer<typeof enrollmentSchema>;

export const enrollmentListSchema = z
  .object({
    enrollments: z.array(enrollmentSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("EnrollmentList");

export const enrollmentQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    status: enrollmentStatusSchema.optional(),
  })
  .openapi("EnrollmentQuery");

export const createEnrollmentBodySchema = z
  .object({
    student_id: uuidSchema.openapi({ description: "Student to enroll." }),
  })
  .openapi("CreateEnrollmentBody");

export type CreateEnrollmentBody = z.infer<typeof createEnrollmentBodySchema>;

export const transferEnrollmentBodySchema = z
  .object({
    student_id: uuidSchema.openapi({ description: "Student to transfer." }),
    to_class_id: uuidSchema.openapi({ description: "Destination class." }),
  })
  .openapi("TransferEnrollmentBody");

export type TransferEnrollmentBody = z.infer<typeof transferEnrollmentBodySchema>;

export const studentIdParamSchema = z
  .object({
    studentId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "studentId", in: "path" },
        description: "Student UUID.",
      }),
  })
  .openapi("StudentIdParam");

// ---------------------------------------------------------------------------
// Timetable
// ---------------------------------------------------------------------------

export const timetableVersionStatusSchema = z
  .enum(["draft", "pending", "approved", "archived"])
  .openapi({
    description:
      "Lifecycle state of a timetable version. `approved` is the term's live timetable (at most one " +
      "per term); `archived` is a previously live version superseded by a newer approval.",
  });

export type TimetableVersionStatus = z.infer<typeof timetableVersionStatusSchema>;

export const timetableVersionSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    term_id: uuidSchema.openapi({ description: "Parent term." }),
    name: z
      .string()
      .openapi({ description: "Human-readable name.", example: "Term 1 Weekly Schedule" }),
    status: timetableVersionStatusSchema,
    submitted_at: dateTimeSchema.nullable().openapi({ description: "When submitted for review." }),
    submitted_by_user_id: uuidSchema.nullable().openapi({ description: "Who submitted." }),
    approved_at: dateTimeSchema.nullable().openapi({ description: "When approved." }),
    approved_by_user_id: uuidSchema.nullable().openapi({ description: "Who approved." }),
    rejected_reason: z
      .string()
      .nullable()
      .openapi({ description: "Rejection reason, set when rejected back to draft." }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("TimetableVersion");

export type TimetableVersion = z.infer<typeof timetableVersionSchema>;

export const createTimetableVersionBodySchema = z
  .object({
    term_id: uuidSchema.openapi({ description: "Target term." }),
    academic_year_id: uuidSchema.openapi({ description: "Parent academic year." }),
    name: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Human-readable name.", example: "Term 1 Weekly Schedule" }),
  })
  .openapi("CreateTimetableVersionBody");

export type CreateTimetableVersionBody = z.infer<typeof createTimetableVersionBodySchema>;

export const updateTimetableVersionBodySchema = z
  .object({
    name: z.string().min(1).max(200).optional().openapi({ description: "Human-readable name." }),
  })
  .openapi("UpdateTimetableVersionBody");

export type UpdateTimetableVersionBody = z.infer<typeof updateTimetableVersionBodySchema>;

export const timetableVersionListSchema = z
  .object({
    timetable_versions: z.array(timetableVersionSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("TimetableVersionList");

export const timetableVersionQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    term_id: uuidSchema.openapi({ description: "Filter by term." }),
    status: timetableVersionStatusSchema.optional(),
  })
  .openapi("TimetableVersionQuery");

// ---------------------------------------------------------------------------
// Timetable Slots
// ---------------------------------------------------------------------------

export const timetableSlotSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    timetable_version_id: uuidSchema.openapi({ description: "Parent timetable version." }),
    class_id: uuidSchema.openapi({ description: "Scheduled class." }),
    teacher_id: uuidSchema.openapi({ description: "Assigned teacher." }),
    room_id: uuidSchema
      .nullable()
      .openapi({ description: "Assigned room, if any (optional since rooms left the timetable)." }),
    section_id: uuidSchema
      .nullable()
      .openapi({ description: "The class's grade section, or null when it has none." }),
    section_name: z
      .string()
      .nullable()
      .openapi({ description: "The section's name.", example: "C" }),
    grade_level_name: z
      .string()
      .nullable()
      .openapi({ description: "The section's grade name.", example: "Grade 10" }),
    weekday: z
      .number()
      .int()
      .min(1)
      .max(7)
      .openapi({ description: "Day of week (1=Mon, 7=Sun).", example: 1 }),
    period: z
      .number()
      .int()
      .min(1)
      .openapi({ description: "Period number (1-based).", example: 2 }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("TimetableSlot");

export type TimetableSlot = z.infer<typeof timetableSlotSchema>;

export const createTimetableSlotBodySchema = z
  .object({
    class_id: uuidSchema.openapi({ description: "Class to schedule." }),
    teacher_id: uuidSchema.openapi({ description: "Teacher to assign." }),
    room_id: uuidSchema.nullable().optional().openapi({ description: "Optional room." }),
    weekday: z
      .number()
      .int()
      .min(1)
      .max(7)
      .openapi({ description: "Day of week (1=Mon, 7=Sun).", example: 1 }),
    period: z
      .number()
      .int()
      .min(1)
      .openapi({ description: "Period number (1-based).", example: 2 }),
  })
  .openapi("CreateTimetableSlotBody");

export type CreateTimetableSlotBody = z.infer<typeof createTimetableSlotBodySchema>;

export const updateTimetableSlotBodySchema = z
  .object({
    class_id: uuidSchema.optional().openapi({ description: "Class to schedule." }),
    teacher_id: uuidSchema.optional().openapi({ description: "Teacher to assign." }),
    room_id: uuidSchema
      .nullable()
      .optional()
      .openapi({ description: "Optional room, or null to clear it." }),
    weekday: z
      .number()
      .int()
      .min(1)
      .max(7)
      .optional()
      .openapi({ description: "Day of week (1=Mon, 7=Sun)." }),
    period: z.number().int().min(1).optional().openapi({ description: "Period number (1-based)." }),
  })
  .openapi("UpdateTimetableSlotBody");

export type UpdateTimetableSlotBody = z.infer<typeof updateTimetableSlotBodySchema>;

export const timetableSlotListSchema = z
  .object({
    timetable_slots: z.array(timetableSlotSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("TimetableSlotList");

export const timetableSlotQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    section_id: uuidSchema.optional().openapi({
      description: "Only slots of classes taught to this grade section.",
    }),
  })
  .openapi("TimetableSlotQuery");

// ---------------------------------------------------------------------------
// Timetable: Copy from previous term
// ---------------------------------------------------------------------------

export const copyTimetableBodySchema = z
  .object({
    source_version_id: uuidSchema.openapi({ description: "Version to copy slots from." }),
    name: z.string().min(1).max(200).openapi({
      description: "Name for the new draft version.",
      example: "Term 2 Weekly Schedule",
    }),
    term_id: uuidSchema.openapi({ description: "Target term." }),
    academic_year_id: uuidSchema.openapi({ description: "Target academic year." }),
  })
  .openapi("CopyTimetableBody");

export type CopyTimetableBody = z.infer<typeof copyTimetableBodySchema>;

export const copyTimetableResponseSchema = z
  .object({
    timetable_version: timetableVersionSchema,
    slots_copied: z.number().int().openapi({ description: "Number of slots successfully copied." }),
    slots_skipped: z
      .number()
      .int()
      .openapi({ description: "Number of slots skipped (class not in target term)." }),
  })
  .openapi("CopyTimetableResponse");

// ---------------------------------------------------------------------------
// Timetable: Reject body
// ---------------------------------------------------------------------------

export const rejectTimetableBodySchema = z
  .object({
    reason: z.string().min(1).max(2000).optional().openapi({
      description: "Rejection reason explaining why the version is sent back to draft.",
    }),
  })
  .openapi("RejectTimetableBody");

export type RejectTimetableBody = z.infer<typeof rejectTimetableBodySchema>;

export const deleteTimetableVersionQuerySchema = z
  .object({
    discard_slots: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true")
      .openapi({
        description:
          "Also delete the draft's slots (discarding unpublished edits). Without it a draft that " +
          "still has slots is refused with 409.",
        example: "true",
      }),
  })
  .openapi("DeleteTimetableVersionQuery");

// ---------------------------------------------------------------------------
// Timetable: School week settings
// ---------------------------------------------------------------------------

const schoolDaysSchema = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, { message: "Days must be unique." })
  .openapi({
    description: "Teaching weekdays in display order, 1=Mon..7=Sun (same numbering as slots).",
    example: [7, 1, 2, 3, 4],
  });

export const timetableSettingsSchema = z
  .object({
    school_days: schoolDaysSchema,
    periods_per_day: z
      .number()
      .int()
      .min(1)
      .max(16)
      .openapi({ description: "Number of periods in a teaching day.", example: 8 }),
  })
  .openapi("TimetableSettings");

export type TimetableSettings = z.infer<typeof timetableSettingsSchema>;

export const updateTimetableSettingsBodySchema = timetableSettingsSchema.openapi(
  "UpdateTimetableSettingsBody",
);

// ---------------------------------------------------------------------------
// Timetable: Conflict payload (extension of ProblemDetails for 409)
// ---------------------------------------------------------------------------

export const timetableConflictDetailSchema = z
  .object({
    conflict_type: z
      .enum(["teacher", "room"])
      .openapi({ description: "What resource is double-booked." }),
    existing_slot_id: uuidSchema.openapi({ description: "ID of the conflicting slot." }),
    existing_class_code: z.string().openapi({ description: "Class code of the existing booking." }),
    entity_id: uuidSchema.openapi({ description: "Teacher or room ID that conflicts." }),
    entity_name: z
      .string()
      .openapi({ description: "Display name of the conflicting teacher or room." }),
    weekday: z.number().int().min(1).max(7).openapi({ description: "Day of week." }),
    period: z.number().int().min(1).openapi({ description: "Period number." }),
  })
  .openapi("TimetableConflictDetail");

// ---------------------------------------------------------------------------
// Path params (timetable)
// ---------------------------------------------------------------------------

export const versionIdParamSchema = z
  .object({
    versionId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "versionId", in: "path" },
        description: "Timetable version UUID.",
      }),
  })
  .openapi("VersionIdParam");

export const slotIdParamSchema = z
  .object({
    slotId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "slotId", in: "path" },
        description: "Timetable slot UUID.",
      }),
  })
  .openapi("SlotIdParam");

// ---------------------------------------------------------------------------
// Exams
// ---------------------------------------------------------------------------

export const examStatusSchema = z
  .enum(["draft", "scheduled", "open", "closed", "cancelled", "archived"])
  .openapi({ description: "Lifecycle state of an exam." });

export type ExamStatus = z.infer<typeof examStatusSchema>;

export const examSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    created_by_user_id: uuidSchema.openapi({ description: "User who created the exam." }),
    last_edited_by_user_id: uuidSchema.openapi({ description: "User who last edited the exam." }),
    title: z.string().openapi({ description: "Exam title.", example: "Midterm Mathematics" }),
    description: z
      .string()
      .nullable()
      .openapi({ description: "Optional description.", example: "Covers chapters 1-5" }),
    status: examStatusSchema,
    starts_at: dateTimeSchema.openapi({ description: "Exam start timestamp." }),
    ends_at: dateTimeSchema.openapi({ description: "Exam end timestamp." }),
    max_score: z.number().openapi({ description: "Maximum possible score.", example: 100 }),
    room_id: uuidSchema
      .nullable()
      .openapi({ description: "Assigned room, or null if unassigned." }),
    weight: z.number().openapi({ description: "Weight in gradebook calculation.", example: 1 }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Exam");

export type Exam = z.infer<typeof examSchema>;

export const createExamBodySchema = z
  .object({
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    title: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Exam title.", example: "Midterm Mathematics" }),
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    starts_at: z.string().datetime().openapi({ description: "Exam start (ISO 8601)." }),
    ends_at: z
      .string()
      .datetime()
      .openapi({ description: "Exam end (ISO 8601). Must be after starts_at." }),
    max_score: z
      .number()
      .positive()
      .openapi({ description: "Maximum possible score.", example: 100 }),
    room_id: uuidSchema
      .nullable()
      .optional()
      .openapi({ description: "Assigned room, or null to leave unassigned." }),
    weight: z
      .number()
      .positive()
      .default(1)
      .openapi({ description: "Weight in gradebook calculation.", example: 1 }),
    status: examStatusSchema.default("draft"),
  })
  .openapi("CreateExamBody");

export type CreateExamBody = z.infer<typeof createExamBodySchema>;

export const updateExamBodySchema = z
  .object({
    title: z.string().min(1).max(200).optional().openapi({ description: "Exam title." }),
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    starts_at: z.string().datetime().optional().openapi({ description: "Exam start (ISO 8601)." }),
    ends_at: z.string().datetime().optional().openapi({ description: "Exam end (ISO 8601)." }),
    max_score: z.number().positive().optional().openapi({ description: "Maximum possible score." }),
    room_id: uuidSchema
      .nullable()
      .optional()
      .openapi({ description: "Assigned room, or null to clear." }),
    weight: z.number().positive().optional().openapi({ description: "Gradebook weight." }),
    status: examStatusSchema.optional(),
  })
  .openapi("UpdateExamBody");

export type UpdateExamBody = z.infer<typeof updateExamBodySchema>;

export const examListSchema = z
  .object({
    exams: z.array(examSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("ExamList");

export const examQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    class_id: uuidSchema.openapi({ description: "Filter by class." }),
    status: examStatusSchema.optional(),
    ends_after: z.string().datetime().optional().openapi({
      description: "Only exams ending after this instant (ISO 8601), e.g. now for upcoming ones.",
    }),
    starts_before: z.string().datetime().optional().openapi({
      description: "Only exams starting before this instant (ISO 8601).",
    }),
  })
  .openapi("ExamQuery");

// ---------------------------------------------------------------------------
// Exam: conflict warnings (timetable overlap)
// ---------------------------------------------------------------------------

export const examConflictWarningSchema = z
  .object({
    conflict_type: z
      .enum(["class_slot", "room"])
      .openapi({ description: "What resource overlaps the exam schedule." }),
    timetable_slot_id: uuidSchema.openapi({ description: "Conflicting timetable slot ID." }),
    class_code: z
      .string()
      .openapi({ description: "Class code of the conflicting timetable slot." }),
    entity_id: uuidSchema.openapi({ description: "Class or room ID involved." }),
    entity_name: z.string().openapi({ description: "Display name of the conflicting entity." }),
    weekday: z.number().int().min(1).max(7).openapi({ description: "Day of week (1=Mon, 7=Sun)." }),
  })
  .openapi("ExamConflictWarning");

// ---------------------------------------------------------------------------
// Exam: composite response (exam + warnings)
// ---------------------------------------------------------------------------

export const examWithWarningsSchema = z
  .object({
    exam: examSchema,
    warnings: z.array(examConflictWarningSchema),
  })
  .openapi("ExamWithWarnings");

// ---------------------------------------------------------------------------
// Path params (exams)
// ---------------------------------------------------------------------------

export const examIdParamSchema = z
  .object({
    examId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "examId", in: "path" },
        description: "Exam UUID.",
      }),
  })
  .openapi("ExamIdParam");

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export const materialIngestStatusSchema = z
  .enum(["uploaded", "queued", "processing", "scanning", "ready", "failed", "quarantined"])
  .openapi({ description: "Ingestion lifecycle state of a material." });

export type MaterialIngestStatus = z.infer<typeof materialIngestStatusSchema>;

/** Week of the class's term a material belongs to: 1 is the week containing the term start. */
const materialWeekNumberSchema = z.number().int().min(1).max(60);

/** ISO weekday within that week, 1 = Monday .. 7 = Sunday (the numbering timetable slots use). */
const materialDayOfWeekSchema = z.number().int().min(1).max(7);

const MATERIAL_WEEK_DAY_PAIR_MESSAGE = "week_number and day_of_week must be set together.";

export const materialSchema = z
  .object({
    id: uuidSchema.openapi({ description: "Primary key." }),
    school_id: uuidSchema.openapi({ description: "Owning school tenant." }),
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    uploaded_by_user_id: uuidSchema.openapi({ description: "User who uploaded." }),
    last_edited_by_user_id: uuidSchema.openapi({ description: "User who last edited." }),
    title: z
      .string()
      .openapi({ description: "Material title.", example: "Photosynthesis Study Guide" }),
    description: z.string().nullable().openapi({ description: "Optional description." }),
    storage_key: z.string().openapi({
      description: "Permanent object storage key.",
      example: "permanent/{schoolId}/materials/guide.pdf",
    }),
    original_file_name: z.string().openapi({
      description: "Original file name as uploaded.",
      example: "photosynthesis-guide.pdf",
    }),
    mime_type: z.string().openapi({ description: "MIME type.", example: "application/pdf" }),
    size_bytes: z.number().int().openapi({ description: "File size in bytes.", example: 204800 }),
    checksum_sha256: z
      .string()
      .nullable()
      .openapi({ description: "SHA-256 hex digest, or null if not computed." }),
    ai_visible: z
      .boolean()
      .openapi({ description: "Whether this material is exposed to AI ingestion." }),
    ingest_status: materialIngestStatusSchema,
    ingest_error: z
      .string()
      .nullable()
      .openapi({ description: "Last ingestion error message, or null." }),
    ingested_at: dateTimeSchema
      .nullable()
      .openapi({ description: "When ingestion last completed successfully." }),
    week_number: materialWeekNumberSchema.nullable().openapi({
      description:
        "Week of the class's term this material belongs to (1 = the week containing the term " +
        "start), or null when unscheduled. Always set together with day_of_week.",
      example: 3,
    }),
    day_of_week: materialDayOfWeekSchema.nullable().openapi({
      description:
        "ISO weekday within week_number (1 = Monday .. 7 = Sunday), or null when unscheduled.",
      example: 2,
    }),
    created_at: dateTimeSchema,
    updated_at: dateTimeSchema,
  })
  .openapi("Material");

export type Material = z.infer<typeof materialSchema>;

export const createMaterialBodySchema = z
  .object({
    class_id: uuidSchema.openapi({ description: "Parent class." }),
    title: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: "Material title.", example: "Photosynthesis Study Guide" }),
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    original_file_name: z
      .string()
      .min(1)
      .max(255)
      .openapi({ description: "Original file name.", example: "photosynthesis-guide.pdf" }),
    mime_type: z
      .string()
      .min(1)
      .max(127)
      .openapi({ description: "MIME type.", example: "application/pdf" }),
    size_bytes: z.number().int().min(1).openapi({ description: "File size in bytes." }),
    checksum_sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional()
      .openapi({ description: "SHA-256 hex digest." }),
    // Optional so app versions that predate week placement keep uploading (as unscheduled).
    week_number: materialWeekNumberSchema.optional().openapi({
      description:
        "Week of the class's term (1 = the week containing the term start). Send together with " +
        "day_of_week, or omit both for an unscheduled material.",
      example: 3,
    }),
    day_of_week: materialDayOfWeekSchema.optional().openapi({
      description: "ISO weekday within week_number (1 = Monday .. 7 = Sunday).",
      example: 2,
    }),
  })
  .refine((body) => (body.week_number === undefined) === (body.day_of_week === undefined), {
    message: MATERIAL_WEEK_DAY_PAIR_MESSAGE,
    path: ["day_of_week"],
  })
  .openapi("CreateMaterialBody");

export type CreateMaterialBody = z.infer<typeof createMaterialBodySchema>;

export const updateMaterialBodySchema = z
  .object({
    title: z.string().min(1).max(200).optional().openapi({ description: "Material title." }),
    description: z
      .string()
      .max(2000)
      .nullable()
      .optional()
      .openapi({ description: "Optional description." }),
    week_number: materialWeekNumberSchema
      .nullable()
      .optional()
      .openapi({
        description:
          "Move the material to this week of the term; null (with a null day_of_week) makes it " +
          "unscheduled. Send together with day_of_week, or omit both to leave the placement alone.",
      }),
    day_of_week: materialDayOfWeekSchema.nullable().optional().openapi({
      description: "ISO weekday within week_number (1 = Monday .. 7 = Sunday), or null to clear.",
    }),
  })
  // Both or neither, and both numbers or both null: a placement is never half-changed.
  .refine(
    (body) =>
      (body.week_number === undefined) === (body.day_of_week === undefined) &&
      (body.week_number === null) === (body.day_of_week === null),
    { message: MATERIAL_WEEK_DAY_PAIR_MESSAGE, path: ["day_of_week"] },
  )
  .openapi("UpdateMaterialBody");

export type UpdateMaterialBody = z.infer<typeof updateMaterialBodySchema>;

export const materialListSchema = z
  .object({
    materials: z.array(materialSchema),
    total: z.number().int().openapi({ description: "Total matching records." }),
  })
  .openapi("MaterialList");

export const materialQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    class_id: uuidSchema.optional(),
    ingest_status: materialIngestStatusSchema.optional(),
    week_number: z.coerce
      .number()
      .int()
      .min(1)
      .max(60)
      .optional()
      .openapi({ description: "Only materials placed in this week of the term." }),
    day_of_week: z.coerce
      .number()
      .int()
      .min(1)
      .max(7)
      .optional()
      .openapi({ description: "Only materials placed on this ISO weekday (1 = Mon .. 7 = Sun)." }),
  })
  .openapi("MaterialQuery");

export const materialIdParamSchema = z
  .object({
    materialId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "materialId", in: "path" },
        description: "Material UUID.",
      }),
  })
  .openapi("MaterialIdParam");

// ---------------------------------------------------------------------------
// Materials — presigned upload flow
// ---------------------------------------------------------------------------

export const presignedUploadResponseSchema = z
  .object({
    material_id: uuidSchema.openapi({
      description: "The material created for this upload; confirm it at /materials/{id}/confirm.",
    }),
    upload_url: z.string().url().openapi({ description: "Pre-signed URL for PUT upload." }),
    storage_key: z.string().openapi({
      description:
        "Staging key (temp/) the file is written to and confirmed with. On confirm the stored object " +
        "is checked and copied to the material's permanent key.",
    }),
    expires_at: dateTimeSchema.openapi({ description: "When the upload URL expires." }),
  })
  .openapi("PresignedUpload");

export const confirmUploadBodySchema = z
  .object({
    storage_key: z
      .string()
      .min(1)
      .openapi({ description: "Storage key returned by the presign step." }),
    checksum_sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional()
      .openapi({ description: "Client-computed SHA-256 hex digest." }),
  })
  .openapi("ConfirmUploadBody");

export type ConfirmUploadBody = z.infer<typeof confirmUploadBodySchema>;

export const toggleAiVisibleBodySchema = z
  .object({
    ai_visible: z.boolean().openapi({ description: "New AI visibility setting." }),
  })
  .openapi("ToggleAiVisibleBody");

export type ToggleAiVisibleBody = z.infer<typeof toggleAiVisibleBodySchema>;

// ---------------------------------------------------------------------------
// Class AI materials setting (000196)
// ---------------------------------------------------------------------------

export const classAiMaterialsSettingSchema = z
  .object({
    class_id: uuidSchema.openapi({ description: "The class this setting belongs to." }),
    enabled: z.boolean().openapi({
      description:
        "Whether this class's materials are used with the AI study assistant. When false they " +
        "are not ingested, retrieved or sent to the AI provider, and their AI chunks are deleted.",
    }),
  })
  .openapi("ClassAiMaterialsSetting");

export type ClassAiMaterialsSetting = z.infer<typeof classAiMaterialsSettingSchema>;

export const updateClassAiMaterialsBodySchema = z
  .object({
    enabled: z.boolean().openapi({
      description: "Use this class's materials with the AI study assistant (default true).",
    }),
  })
  .openapi("UpdateClassAiMaterialsBody");

export type UpdateClassAiMaterialsBody = z.infer<typeof updateClassAiMaterialsBodySchema>;
