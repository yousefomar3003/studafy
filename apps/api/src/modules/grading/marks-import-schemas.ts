import { z } from "@hono/zod-openapi";
import { dateTimeSchema, uuidSchema } from "@studafy/shared-schemas";

import { MARKS_IMPORT_ISSUES } from "./marks-import-plan";
import { markSheetSchema } from "./schemas";

/**
 * Marks import from Excel (000282). Kept flat for the mobile client generator: no .extend (allOf),
 * no nullable or described references, enums inline.
 */

const pathUuid = (name: string, description: string) =>
  z
    .string()
    .uuid()
    .openapi({ param: { name, in: "path" }, description });

export const marksImportParamSchema = z
  .object({
    sectionId: pathUuid("sectionId", "Section UUID."),
    subjectId: pathUuid("subjectId", "Subject UUID."),
    importId: pathUuid("importId", "Marks import UUID."),
  })
  .openapi("MarksImportParam");

export const marksTemplateQuerySchema = z
  .object({
    term_id: uuidSchema.optional().openapi({
      param: { name: "term_id", in: "query" },
      description:
        "The term whose assessments the template lists. Omitted: every assessment of the subject (each term's and the annual ones), each header naming its term.",
    }),
    lang: z
      .enum(["en", "ar"])
      .optional()
      .openapi({
        param: { name: "lang", in: "query" },
        description:
          "The template's language (Arabic templates are right-to-left). Omitted: the request's Accept-Language.",
      }),
  })
  .openapi("MarksImportTemplateQuery");

/** About 2 MB of workbook: a section's mark sheet is a few dozen kilobytes. */
export const MARKS_IMPORT_MAX_BASE64 = 2_800_000;

export const uploadMarksImportBodySchema = z
  .object({
    file_name: z.string().trim().min(1).max(255).openapi({ example: "marks-7A-math.xlsx" }),
    content_base64: z
      .string()
      .min(1)
      .max(MARKS_IMPORT_MAX_BASE64)
      .regex(/^[A-Za-z0-9+/\r\n]*={0,2}\s*$/, "Expected base64")
      .openapi({
        description:
          "The filled-in template (.xlsx), base64-encoded. At most about 2 MB of workbook.",
      }),
  })
  .openapi("UploadMarksImportBody");

const markStatus = z.enum(["graded", "absent", "excused", "not_applicable"]);

export const marksImportCountsSchema = z
  .object({
    rows: z.number().int().openapi({ description: "Data rows read (rows with anything in them)." }),
    students_with_changes: z.number().int(),
    changes: z
      .number()
      .int()
      .openapi({ description: "Cells that record a new or different mark: what confirm saves." }),
    unchanged: z
      .number()
      .int()
      .openapi({ description: "Cells equal to the mark already recorded." }),
    errors: z.number().int().openapi({ description: "Entries in issues; confirm needs 0." }),
  })
  .openapi("MarksImportCounts");

export const marksImportAssessmentSchema = z
  .object({
    id: uuidSchema,
    name: z.string(),
    term_id: uuidSchema.nullable().openapi({ description: "Null for an annual assessment." }),
    max_marks: z.number(),
    column: z.string().nullable().openapi({
      description:
        "Its column letter in the uploaded file; null when the file has no column for it.",
    }),
    locked: z.boolean().openapi({
      description:
        "Sent for approval or released, or in a submitted/approved mark sheet: its marks cannot change.",
    }),
  })
  .openapi("MarksImportAssessment");

export const marksImportChangeSchema = z
  .object({
    assessment_id: uuidSchema,
    cell: z.string().openapi({ example: "D5", description: "The cell in the uploaded file." }),
    old_status: markStatus.nullable().openapi({ description: "Null: no mark recorded yet." }),
    old_score: z.number().nullable(),
    old_descriptor_id: uuidSchema.nullable(),
    old_text: z.string().nullable().openapi({
      description:
        "The recorded mark as text: the score, the descriptor's label, or ABS / EXC / NA for a status.",
    }),
    new_status: markStatus,
    new_score: z.number().nullable(),
    new_descriptor_id: uuidSchema.nullable(),
    new_text: z.string().openapi({ description: "The new mark as text, like old_text." }),
  })
  .openapi("MarksImportChange");

export const marksImportStudentSchema = z
  .object({
    student_id: uuidSchema,
    name: z.string(),
    admission_number: z.string(),
    row: z.number().int().openapi({ description: "The student's row in the uploaded file." }),
    changes: z.array(marksImportChangeSchema),
  })
  .openapi("MarksImportStudent");

export const marksImportIssueSchema = z
  .object({
    code: z.enum(MARKS_IMPORT_ISSUES).openapi({
      description:
        "unknown_student: no student of the section matches the row. student_not_in_section: a student of another section. student_exempt: marks for a student exempt from the subject. duplicate_student: the student is on another row too. score_above_max / score_below_zero: outside 0..the assessment's maximum. too_many_decimals: more than 2 decimals. invalid_value: neither a number nor a code (nor a descriptor). assessment_locked: the assessment is sent for approval on its own or released. sheet_locked: the period's mark sheet is submitted or approved. unknown_column: a column with data whose header is no assessment of the template.",
    }),
    row: z
      .number()
      .int()
      .openapi({ description: "1-based row in the uploaded sheet (1: the header row)." }),
    column: z
      .string()
      .nullable()
      .openapi({ description: "Column letter; null for a whole-row issue." }),
    cell: z.string().nullable().openapi({ example: "D5" }),
    student_id: uuidSchema.nullable(),
    assessment_id: uuidSchema.nullable(),
    value: z.string().nullable().openapi({ description: "The cell's (or row's) content as read." }),
    message_en: z.string(),
    message_ar: z.string(),
  })
  .openapi("MarksImportIssue");

export const marksImportSchema = z
  .object({
    id: uuidSchema,
    section_id: uuidSchema,
    subject_id: uuidSchema,
    term_id: uuidSchema.nullable().openapi({
      description: "The template's term; null: every assessment of the subject.",
    }),
    status: z.enum(["previewed", "confirmed"]),
    file_name: z.string(),
    uploaded_by: uuidSchema,
    created_at: dateTimeSchema,
    expires_at: dateTimeSchema.openapi({
      description: "A preview not confirmed by then must be uploaded again.",
    }),
    confirmed_at: dateTimeSchema.nullable(),
    saved_count: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "Marks the confirm saved; null until confirmed." }),
    can_confirm: z.boolean().openapi({
      description: "Previewed, not expired, no errors and at least one change.",
    }),
    counts: marksImportCountsSchema,
    assessments: z.array(marksImportAssessmentSchema),
    students: z.array(marksImportStudentSchema).openapi({
      description:
        "Students with at least one change, in file order; blank cells are never changes.",
    }),
    issues: z.array(marksImportIssueSchema),
  })
  .openapi("MarksImport");

export const confirmMarksImportResultSchema = z
  .object({
    saved: z
      .number()
      .int()
      .openapi({ description: "Marks written (the first confirm's, on a retry)." }),
    import: marksImportSchema,
    sheet: markSheetSchema,
  })
  .openapi("ConfirmMarksImportResult");
