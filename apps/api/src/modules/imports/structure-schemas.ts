import { z } from "@hono/zod-openapi";

import { STRUCTURE_ISSUES, STRUCTURE_SHEETS } from "./structure-plan";

/** One sheet's CSV text: generous for 5,000 rows of short names, far below the body limit. */
const MAX_SHEET_CSV_LENGTH = 1_000_000;

const sheetCsv = z.string().max(MAX_SHEET_CSV_LENGTH).optional();

export const structureSheetSchema = z.enum(STRUCTURE_SHEETS).openapi("StructureImportSheet");

export const uploadStructureImportBodySchema = z
  .object({
    file_name: z.string().trim().min(1).max(255).openapi({ example: "school-structure.xlsx" }),
    academic_year_id: z
      .string()
      .uuid()
      .optional()
      .openapi({
        description:
          "The year sections, subjects and teacher assignments go into: an active or planned " +
          "year. The school's active year when omitted.",
      }),
    sheets: z
      .object({
        grades: sheetCsv,
        sections: sheetCsv,
        subjects: sheetCsv,
        teaching: sheetCsv,
      })
      .openapi({
        description:
          "Each sheet of the template as CSV text (the browser converts the workbook). The first " +
          "non-blank line is the header row.",
      }),
  })
  .openapi("UploadStructureImportBody");

export const confirmStructureImportBodySchema = z
  .object({
    idempotency_key: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .openapi({
        description:
          "Makes the confirm safe to retry: a second request with the same key returns the " +
          "confirmed import unchanged.",
      }),
  })
  .openapi("ConfirmStructureImportBody");

export const structureImportListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(100).optional(),
  })
  .openapi("StructureImportListQuery");

export const structureImportRowSchema = z
  .object({
    sheet: structureSheetSchema,
    line_number: z.number().int().openapi({ description: "The row in the uploaded sheet." }),
    source: z.record(z.string(), z.string()).openapi({ description: "The cells as uploaded." }),
    parsed: z.record(z.string(), z.unknown()).openapi({
      description: "The values as read, and what they resolved to (ids, teacher name, code).",
    }),
    action: z.enum(["create", "exists", "error"]).openapi({
      description:
        "create: would be created. exists: already there, kept unchanged. error: see issue.",
    }),
    issue: z.enum(STRUCTURE_ISSUES).nullable(),
    outcome: z.enum(["created", "skipped", "failed"]).nullable().openapi({
      description:
        "After confirming, for create rows: created, skipped (it existed by then) or failed.",
    }),
    outcome_issue: z.string().nullable(),
  })
  .openapi("StructureImportRow");

const structureImportFields = {
  id: z.string().uuid(),
  academic_year_id: z.string().uuid(),
  academic_year_name: z.string(),
  uploaded_by: z.string().uuid(),
  uploaded_by_name: z.string().nullable(),
  confirmed_by: z.string().uuid().nullable(),
  status: z.enum(["validated", "completed"]),
  file_name: z.string(),
  row_count: z.number().int(),
  create_rows: z.number().int(),
  exists_rows: z.number().int(),
  error_rows: z.number().int(),
  created_rows: z.number().int().nullable(),
  skipped_rows: z.number().int().nullable(),
  failed_rows: z.number().int().nullable(),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
  confirmed_at: z.string().datetime().nullable(),
};

export const structureImportSummarySchema = z
  .object(structureImportFields)
  .openapi("StructureImportSummary");

export const structureImportSchema = z
  .object({ ...structureImportFields, rows: z.array(structureImportRowSchema) })
  .openapi("StructureImport");

export const structureImportListSchema = z
  .object({
    imports: z.array(structureImportSummarySchema),
    next_cursor: z.string().nullable(),
  })
  .openapi("StructureImportList");
