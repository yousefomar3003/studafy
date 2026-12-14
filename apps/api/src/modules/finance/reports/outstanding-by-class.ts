/**
 * What is still owed, grouped by grade and section: which classes carry the school's receivables.
 * Read from app.invoice_cache (issued invoices only; drafts and cancelled ones are not debt) with
 * each student's section in the year the school is running (`class-scope.ts`). A student in no
 * section that year is grouped under a null grade and section, so nothing owed drops out of the
 * totals. Money stays per currency.
 *
 * Also the AR aging report's names: ERPNext knows a student only as a Customer named by their
 * admission number, so `partyLabels` turns those back into students, families and classes.
 */

import { createRoute, z } from "@hono/zod-openapi";
import { uuidSchema } from "@studafy/shared-schemas";

import { standardResponses } from "../../../openapi/responses";
import { placementYearSql } from "../class-scope";
import { formatMinorUnits } from "../currency";

import type { TransactionSql } from "postgres";

const LIVE_INVOICE = "lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')";

export const outstandingByClassRowSchema = z
  .object({
    grade_level_id: uuidSchema.nullable().openapi({
      description: "Null for students placed in no section this school year.",
    }),
    grade_name: z.string().nullable(),
    grade_name_ar: z.string().nullable(),
    section_id: uuidSchema.nullable(),
    section_name: z.string().nullable(),
    section_name_ar: z.string().nullable(),
    currency: z.string().length(3),
    currency_minor_unit: z.number().int(),
    students: z.number().int().openapi({ description: "Students owing money." }),
    invoices: z.number().int().openapi({ description: "Invoices with money still owed." }),
    outstanding: z.string().openapi({ description: "Decimal string at the currency's precision." }),
    outstanding_minor: z.number().int(),
    overdue: z.string().openapi({ description: "The part of `outstanding` past its due date." }),
    overdue_minor: z.number().int(),
  })
  .openapi("OutstandingByClassRow");

export const outstandingByClassReportSchema = z
  .object({
    rows: z.array(outstandingByClassRowSchema).openapi({
      description:
        "One row per section and currency with money owed, in the school's grade order; students " +
        "in no section last.",
    }),
  })
  .openapi("OutstandingByClassReport");

export const outstandingByClassRoute = createRoute({
  method: "get",
  path: "/api/finance/reports/outstanding-by-class",
  tags: ["Finance"],
  operationId: "getFinanceOutstandingByClass",
  summary: "Money owed per grade and section",
  description:
    "What issued invoices still owe, grouped by each student's section this school year, with the " +
    "part past due. Read from Studafy's invoice records, so it answers while ERPNext is unavailable.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "Outstanding by class.", schema: outstandingByClassReportSchema } },
    [401, 403, 500],
  ),
});

interface RawRow {
  grade_level_id: string | null;
  grade_name: string | null;
  grade_name_ar: string | null;
  section_id: string | null;
  section_name: string | null;
  section_name_ar: string | null;
  currency: string;
  minor_unit: number;
  students: number;
  invoices: number;
  outstanding_minor: string;
  overdue_minor: string;
}

/** Run through `withStudentIdentityTx`: it reads students' placements. */
export async function outstandingByClass(
  tx: TransactionSql,
  schoolId: string,
): Promise<z.infer<typeof outstandingByClassReportSchema>> {
  const rows = await tx<RawRow[]>`
    WITH placement AS (
      SELECT ss.student_id, sec.id AS section_id, sec.name AS section_name,
             sec.name_ar AS section_name_ar, g.id AS grade_level_id, g.name AS grade_name,
             g.name_ar AS grade_name_ar, g.sort_order
      FROM app.student_sections AS ss
      JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
      JOIN app.grade_levels AS g ON g.id = sec.grade_level_id AND g.school_id = sec.school_id
      WHERE ss.school_id = ${schoolId}::uuid
        AND ss.academic_year_id = ${placementYearSql(tx, schoolId)}
    )
    SELECT p.grade_level_id, p.grade_name, p.grade_name_ar,
           p.section_id, p.section_name, p.section_name_ar,
           c.code AS currency, c.minor_unit,
           count(DISTINCT ic.student_id)::int AS students,
           count(*)::int AS invoices,
           sum(ic.outstanding_amount_minor)::text AS outstanding_minor,
           coalesce(sum(ic.outstanding_amount_minor)
             FILTER (WHERE ic.due_date < app.school_today()), 0)::text AS overdue_minor
    FROM app.invoice_cache AS ic
    JOIN app.currencies AS c ON c.id = ic.currency_id
    LEFT JOIN placement AS p ON p.student_id = ic.student_id
    WHERE ic.school_id = ${schoolId}::uuid
      AND ${tx.unsafe(LIVE_INVOICE)}
      AND ic.outstanding_amount_minor > 0
    GROUP BY p.grade_level_id, p.grade_name, p.grade_name_ar, p.sort_order,
             p.section_id, p.section_name, p.section_name_ar, c.code, c.minor_unit
    ORDER BY p.sort_order NULLS LAST, p.grade_name NULLS LAST, p.section_name NULLS LAST, c.code
  `;
  return {
    rows: rows.map((row) => {
      const outstanding = BigInt(row.outstanding_minor);
      const overdue = BigInt(row.overdue_minor);
      return {
        grade_level_id: row.grade_level_id,
        grade_name: row.grade_name,
        grade_name_ar: row.grade_name_ar,
        section_id: row.section_id,
        section_name: row.section_name,
        section_name_ar: row.section_name_ar,
        currency: row.currency,
        currency_minor_unit: row.minor_unit,
        students: row.students,
        invoices: row.invoices,
        outstanding: formatMinorUnits(outstanding, row.minor_unit),
        outstanding_minor: Number(outstanding),
        overdue: formatMinorUnits(overdue, row.minor_unit),
        overdue_minor: Number(overdue),
      };
    }),
  };
}

export const partyLabelSchema = z
  .object({
    student_id: uuidSchema,
    student_name: z.string(),
    family_id: uuidSchema.nullable(),
    family_name: z.string().nullable(),
    class_label: z.string().nullable().openapi({
      description: "Grade and section this school year, e.g. 'Grade 5 – A'; null when unplaced.",
    }),
  })
  .openapi("FinancePartyLabel");

export type PartyLabel = z.infer<typeof partyLabelSchema>;

/**
 * Students behind ERPNext Customer names (their admission numbers), keyed by that name. Names that
 * are no student's are left out. Run through `withStudentIdentityTx`.
 */
export async function partyLabels(
  tx: TransactionSql,
  schoolId: string,
  parties: readonly string[],
): Promise<Record<string, PartyLabel>> {
  const names = [...new Set(parties.filter((party) => party.trim() !== ""))];
  if (names.length === 0) return {};
  const rows = await tx<({ party: string } & PartyLabel)[]>`
    SELECT student.admission_number AS party, student.id AS student_id,
           coalesce(student.preferred_name, student.first_name) || ' ' || student.last_name
             AS student_name,
           family.id AS family_id, family.display_name AS family_name,
           placement.label AS class_label
    FROM app.students AS student
    LEFT JOIN LATERAL (
      SELECT family.id, family.display_name
      FROM app.parent_child_links AS link
      JOIN app.families AS family
        ON family.id = link.family_id AND family.school_id = link.school_id
      WHERE link.school_id = student.school_id AND link.student_id = student.id
      ORDER BY family.created_at, family.id
      LIMIT 1
    ) AS family ON true
    LEFT JOIN LATERAL (
      SELECT g.name || ' – ' || sec.name AS label
      FROM app.student_sections AS ss
      JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
      JOIN app.grade_levels AS g ON g.id = sec.grade_level_id AND g.school_id = sec.school_id
      WHERE ss.school_id = student.school_id AND ss.student_id = student.id
        AND ss.academic_year_id = ${placementYearSql(tx, schoolId)}
      LIMIT 1
    ) AS placement ON true
    WHERE student.school_id = ${schoolId}::uuid
      AND student.admission_number = ANY(${names}::text[])
  `;
  return Object.fromEntries(rows.map(({ party, ...label }) => [party, label]));
}

/** The `party` values of a report's rows (ERPNext returns rows as objects or as arrays). */
export function reportParties(columns: readonly unknown[], rows: readonly unknown[]): string[] {
  const index = columns.findIndex(
    (column) =>
      column !== null &&
      typeof column === "object" &&
      (column as { fieldname?: unknown }).fieldname === "party",
  );
  if (index < 0) return [];
  return rows.flatMap((row) => {
    const value = Array.isArray(row)
      ? row[index]
      : row !== null && typeof row === "object"
        ? (row as Record<string, unknown>).party
        : undefined;
    return typeof value === "string" && value !== "" ? [value] : [];
  });
}
