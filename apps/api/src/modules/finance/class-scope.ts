/**
 * Grades and sections as finance filters and groups by them: which section each student sits in,
 * in the year the school is running (the active one, else the one being planned — the same pick
 * `users/slip-context.ts` makes). A student placed in no section that year is in no grade here.
 *
 * Identity data: run these through `withStudentIdentityTx` (finance holds no academics read).
 */

import { z } from "@hono/zod-openapi";
import { uuidSchema } from "@studafy/shared-schemas";

import type { PendingQuery, Row, TransactionSql } from "postgres";

/** The school year class placement is read from, as a one-row `id` subquery. */
export function placementYearSql(tx: TransactionSql, schoolId: string): PendingQuery<Row[]> {
  return tx`(
    SELECT id FROM app.academic_years
    WHERE school_id = ${schoolId}::uuid AND status IN ('active', 'planned')
    ORDER BY (status = 'active') DESC,
             (app.school_today() BETWEEN starts_on AND ends_on) DESC,
             starts_on ASC
    LIMIT 1
  )`;
}

/**
 * `AND`-clause limiting `studentColumn` (a fragment such as tx`ic.student_id`) to students placed
 * in `section_id`, or anywhere in `grade_level_id`, this year. Empty when neither is given.
 */
export function classFilterSql(
  tx: TransactionSql,
  schoolId: string,
  studentColumn: PendingQuery<Row[]>,
  filter: { grade_level_id?: string; section_id?: string },
): PendingQuery<Row[]> {
  if (!filter.grade_level_id && !filter.section_id) return tx``;
  return tx`AND EXISTS (
    SELECT 1
    FROM app.student_sections AS ss
    JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
    WHERE ss.school_id = ${schoolId}::uuid
      AND ss.student_id = ${studentColumn}
      AND ss.academic_year_id = ${placementYearSql(tx, schoolId)}
      ${filter.section_id ? tx`AND sec.id = ${filter.section_id}::uuid` : tx``}
      ${filter.grade_level_id ? tx`AND sec.grade_level_id = ${filter.grade_level_id}::uuid` : tx``}
  )`;
}

export const classFilterQueryShape = {
  grade_level_id: uuidSchema.optional().openapi({
    description: "Only students placed in a section of this grade this school year.",
  }),
  section_id: uuidSchema.optional().openapi({
    description: "Only students placed in this section this school year.",
  }),
};

export const financeClassOptionsSchema = z
  .object({
    grades: z.array(
      z
        .object({
          id: uuidSchema,
          name: z.string(),
          name_ar: z.string().nullable(),
          sections: z.array(
            z
              .object({ id: uuidSchema, name: z.string(), name_ar: z.string().nullable() })
              .openapi("FinanceClassOptionSection"),
          ),
        })
        .openapi("FinanceClassOptionGrade"),
    ),
  })
  .openapi("FinanceClassOptions");

export type FinanceClassOptions = z.infer<typeof financeClassOptionsSchema>;

/** This year's grades, in the school's order, each with its sections by name. */
export async function listClassOptions(
  tx: TransactionSql,
  schoolId: string,
): Promise<FinanceClassOptions> {
  const rows = await tx<
    {
      grade_id: string;
      grade_name: string;
      grade_name_ar: string | null;
      section_id: string;
      section_name: string;
      section_name_ar: string | null;
    }[]
  >`
    SELECT g.id AS grade_id, g.name AS grade_name, g.name_ar AS grade_name_ar,
           sec.id AS section_id, sec.name AS section_name, sec.name_ar AS section_name_ar
    FROM app.sections AS sec
    JOIN app.grade_levels AS g ON g.id = sec.grade_level_id AND g.school_id = sec.school_id
    WHERE sec.school_id = ${schoolId}::uuid
      AND sec.archived_at IS NULL
      AND sec.academic_year_id = ${placementYearSql(tx, schoolId)}
    ORDER BY g.sort_order, g.name, sec.name, sec.id
  `;
  const grades = new Map<string, FinanceClassOptions["grades"][number]>();
  for (const row of rows) {
    let grade = grades.get(row.grade_id);
    if (!grade) {
      grade = { id: row.grade_id, name: row.grade_name, name_ar: row.grade_name_ar, sections: [] };
      grades.set(row.grade_id, grade);
    }
    grade.sections.push({
      id: row.section_id,
      name: row.section_name,
      name_ar: row.section_name_ar,
    });
  }
  return { grades: [...grades.values()] };
}
