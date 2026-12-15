/**
 * Students, as finance sees them: one row per student with their class this year, their family and
 * its contact guardians, and what they owe (`GET /api/finance/student-accounts`).
 *
 * FINANCE holds no `student:read`; every read here runs through `withStudentIdentityTx` and selects
 * identity columns only (names, admission number, status, class placement, family, guardians' names
 * and contact details), plus money from the local finance read models.
 *
 * Money is per currency and never summed across currencies. Invoices in `draft` or `cancelled` state
 * are not debt and are ignored, the same rule the family accounts follow.
 */

import { previousYearSql, yearScopeFilter } from "../carry-over/scope";
import { formatMinorUnits } from "../currency";
import { phoneSearchPattern } from "../family-accounts/service";

import { studentGuardians } from "./service";

import type { StudentGuardian } from "./service";
import type { TransactionSql } from "postgres";

export type StudentAccountStatus =
  "applicant" | "enrolled" | "suspended" | "graduated" | "withdrawn" | "archived";

export interface StudentAccountQuery {
  search?: string;
  grade_level_id?: string;
  section_id?: string;
  balance?: "outstanding" | "overdue";
  year_scope?: "previous_years" | "current_year";
  status?: StudentAccountStatus;
  sort: "name" | "outstanding";
  limit: number;
  offset: number;
}

export interface StudentAccountBalance {
  currency: string;
  currency_minor_unit: number;
  outstanding: string;
  outstanding_minor: number;
  overdue: string;
  overdue_minor: number;
  previous_years_outstanding: string;
  previous_years_outstanding_minor: number;
}

export interface StudentAccount {
  id: string;
  name: string;
  admission_number: string;
  status: string;
  grade_level_id: string | null;
  grade_level_name: string | null;
  section_id: string | null;
  section_name: string | null;
  family_id: string | null;
  family_name: string | null;
  guardians: StudentGuardian[];
  balances: StudentAccountBalance[];
  last_payment_date: string | null;
}

export interface StudentAccountOptions {
  academic_year: { id: string; name: string } | null;
  grade_levels: { id: string; name: string; sections: { id: string; name: string }[] }[];
}

/** An invoice counts toward what a student owes unless it never became one. */
const LIVE_INVOICE = "lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')";

function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * The school's current academic year: the active one, else one not yet over (earliest first), else
 * the latest. Class placements are read for this year.
 */
function currentYear(tx: TransactionSql, schoolId: string) {
  return tx`
    SELECT id, name
    FROM app.academic_years
    WHERE school_id = ${schoolId}::uuid
    ORDER BY (status = 'active') DESC,
             (ends_on >= app.school_today()) DESC,
             CASE WHEN ends_on >= app.school_today() THEN starts_on END ASC,
             starts_on DESC
    LIMIT 1
  `;
}

/** The grades and sections of the current year, for the list's filters. */
export async function studentAccountOptions(
  tx: TransactionSql,
  schoolId: string,
): Promise<StudentAccountOptions> {
  const [year] = await tx<{ id: string; name: string }[]>`${currentYear(tx, schoolId)}`;
  const grades = await tx<{ id: string; name: string }[]>`
    SELECT id, name FROM app.grade_levels
    WHERE school_id = ${schoolId}::uuid AND archived_at IS NULL
    ORDER BY sort_order, name, id
  `;
  const sections = year
    ? await tx<{ id: string; name: string; grade_level_id: string }[]>`
        SELECT id, name, grade_level_id FROM app.sections
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${year.id}::uuid
        ORDER BY name, id
      `
    : [];
  return {
    academic_year: year ? { id: year.id, name: year.name } : null,
    grade_levels: grades.map((grade) => ({
      id: grade.id,
      name: grade.name,
      sections: sections
        .filter((section) => section.grade_level_id === grade.id)
        .map(({ id, name }) => ({ id, name })),
    })),
  };
}

/** Students matching the query, one page, with the total before paging. */
export async function listStudentAccounts(
  tx: TransactionSql,
  schoolId: string,
  query: StudentAccountQuery,
): Promise<{ students: StudentAccount[]; total: number }> {
  const rows = await studentPage(tx, schoolId, query, query.limit, query.offset);
  if (rows.length === 0) {
    // count(*) OVER () has no row to ride on past the last page; ask the first page for the total.
    const [first] = query.offset > 0 ? await studentPage(tx, schoolId, query, 1, 0) : [];
    return { students: [], total: first?.total ?? 0 };
  }
  return {
    students: await hydrateStudentAccounts(
      tx,
      schoolId,
      rows.map((row) => row.id),
    ),
    total: rows[0]!.total,
  };
}

function studentPage(
  tx: TransactionSql,
  schoolId: string,
  query: StudentAccountQuery,
  limit: number,
  offset: number,
): Promise<{ id: string; total: number }[]> {
  const term = query.search?.trim() ?? "";
  const pattern = likePattern(term);
  const phonePattern = phoneSearchPattern(term);
  const searchFilter = term
    ? tx`AND (
        student.first_name || ' ' || student.last_name ILIKE ${pattern}
        OR coalesce(student.preferred_name, '') || ' ' || student.last_name ILIKE ${pattern}
        OR student.search_name LIKE '%' || app.search_normalize(${term}) || '%'
        OR concat_ws(' ', student.first_name_ar, student.middle_name_ar, student.last_name_ar)
             ILIKE ${pattern}
        OR student.admission_number ILIKE ${pattern}
        OR EXISTS (
          SELECT 1
          FROM app.parent_child_links AS link
          JOIN app.users AS guardian
            ON guardian.id = link.parent_user_id AND guardian.school_id = link.school_id
          WHERE link.school_id = student.school_id AND link.student_id = student.id
            AND (coalesce(guardian.display_name, '') ILIKE ${pattern}
              ${phonePattern ? tx`OR regexp_replace(coalesce(guardian.phone, ''), '[^0-9]', '', 'g') LIKE ${phonePattern}` : tx``})
        )
      )`
    : tx``;
  const statusFilter = query.status
    ? tx`AND student.status = ${query.status}::app.student_status`
    : tx``;
  const gradeFilter = query.grade_level_id
    ? tx`AND placement.grade_level_id = ${query.grade_level_id}::uuid`
    : tx``;
  const sectionFilter = query.section_id
    ? tx`AND placement.section_id = ${query.section_id}::uuid`
    : tx``;
  const balanceFilter =
    query.balance === "overdue"
      ? tx`AND coalesce(money.overdue_major, 0) > 0`
      : query.balance === "outstanding"
        ? tx`AND coalesce(money.outstanding_major, 0) > 0`
        : tx``;
  // "Largest balance first" compares major units across currencies to order the list; it never
  // adds two currencies into a figure anyone sees.
  const order =
    query.sort === "outstanding"
      ? tx`ORDER BY coalesce(money.outstanding_major, 0) DESC,
                    lower(coalesce(student.preferred_name, student.first_name)),
                    lower(student.last_name), student.id`
      : tx`ORDER BY lower(coalesce(student.preferred_name, student.first_name)),
                    lower(student.last_name), student.id`;

  return tx<{ id: string; total: number }[]>`
    WITH year AS (${currentYear(tx, schoolId)}),
    placement AS (
      SELECT ss.student_id, sec.id AS section_id, sec.grade_level_id
      FROM app.student_sections AS ss
      JOIN year ON year.id = ss.academic_year_id
      JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
      WHERE ss.school_id = ${schoolId}::uuid
    ),
    money AS (
      SELECT ic.student_id,
             sum(ic.outstanding_amount_minor::numeric / power(10, c.minor_unit)) AS outstanding_major,
             sum(ic.outstanding_amount_minor::numeric / power(10, c.minor_unit))
               FILTER (WHERE ic.due_date < app.school_today()) AS overdue_major
      FROM app.invoice_cache AS ic
      JOIN app.currencies AS c ON c.id = ic.currency_id
      WHERE ic.school_id = ${schoolId}::uuid
        AND ${tx.unsafe(LIVE_INVOICE)} AND ic.outstanding_amount_minor > 0
        ${yearScopeFilter(tx, query.year_scope)}
      GROUP BY ic.student_id
    )
    SELECT student.id, count(*) OVER ()::int AS total
    FROM app.students AS student
    LEFT JOIN placement ON placement.student_id = student.id
    LEFT JOIN money ON money.student_id = student.id
    WHERE student.school_id = ${schoolId}::uuid
      ${statusFilter}
      ${gradeFilter}
      ${sectionFilter}
      ${balanceFilter}
      ${searchFilter}
    ${order}
    LIMIT ${limit} OFFSET ${offset}
  `;
}

/** Everything a row shows, for the given students, in the given order. */
async function hydrateStudentAccounts(
  tx: TransactionSql,
  schoolId: string,
  studentIds: string[],
): Promise<StudentAccount[]> {
  const [students, guardians, balances, lastPayments] = await Promise.all([
    tx<
      {
        id: string;
        name: string;
        admission_number: string;
        status: string;
        grade_level_id: string | null;
        grade_level_name: string | null;
        section_id: string | null;
        section_name: string | null;
        family_id: string | null;
        family_name: string | null;
      }[]
    >`
      WITH year AS (${currentYear(tx, schoolId)})
      SELECT student.id,
             coalesce(student.preferred_name, student.first_name) || ' ' || student.last_name AS name,
             student.admission_number, student.status::text AS status,
             grade.id AS grade_level_id, grade.name AS grade_level_name,
             sec.id AS section_id, sec.name AS section_name,
             family.id AS family_id, family.display_name AS family_name
      FROM app.students AS student
      LEFT JOIN year ON true
      LEFT JOIN app.student_sections AS ss
        ON ss.school_id = student.school_id AND ss.student_id = student.id
       AND ss.academic_year_id = year.id
      LEFT JOIN app.sections AS sec ON sec.id = ss.section_id AND sec.school_id = ss.school_id
      LEFT JOIN app.grade_levels AS grade
        ON grade.id = sec.grade_level_id AND grade.school_id = sec.school_id
      LEFT JOIN LATERAL (
        SELECT family.id, family.display_name
        FROM app.parent_child_links AS link
        JOIN app.families AS family
          ON family.id = link.family_id AND family.school_id = link.school_id
        WHERE link.school_id = student.school_id AND link.student_id = student.id
        ORDER BY family.created_at, family.id
        LIMIT 1
      ) AS family ON true
      WHERE student.school_id = ${schoolId}::uuid AND student.id = ANY(${studentIds}::uuid[])
    `,
    studentGuardians(tx, schoolId, studentIds),
    tx<
      {
        student_id: string;
        currency: string;
        minor_unit: number;
        outstanding: string;
        overdue: string;
        previous_years: string;
      }[]
    >`
      SELECT ic.student_id, c.code AS currency, c.minor_unit,
             sum(ic.outstanding_amount_minor)::text AS outstanding,
             coalesce(sum(ic.outstanding_amount_minor)
               FILTER (WHERE ic.due_date < app.school_today()), 0)::text AS overdue,
             coalesce(sum(ic.outstanding_amount_minor)
               FILTER (WHERE ${previousYearSql(tx)}), 0)::text AS previous_years
      FROM app.invoice_cache AS ic
      JOIN app.currencies AS c ON c.id = ic.currency_id
      WHERE ic.school_id = ${schoolId}::uuid AND ic.student_id = ANY(${studentIds}::uuid[])
        AND ${tx.unsafe(LIVE_INVOICE)}
      GROUP BY ic.student_id, c.code, c.minor_unit
      ORDER BY ic.student_id, c.code
    `,
    tx<{ student_id: string; last_payment_date: string }[]>`
      SELECT student_id, max(payment_date)::text AS last_payment_date
      FROM app.payment_cache
      WHERE school_id = ${schoolId}::uuid AND student_id = ANY(${studentIds}::uuid[])
        AND status <> 'failed'
      GROUP BY student_id
    `,
  ]);

  const byId = new Map(students.map((student) => [student.id, student]));
  const paymentById = new Map(lastPayments.map((row) => [row.student_id, row.last_payment_date]));
  return studentIds.flatMap((id): StudentAccount[] => {
    const student = byId.get(id);
    if (!student) return [];
    return [
      {
        ...student,
        guardians: guardians.get(id) ?? [],
        balances: balances
          .filter((row) => row.student_id === id)
          .map((row) => ({
            currency: row.currency,
            currency_minor_unit: row.minor_unit,
            outstanding: formatMinorUnits(BigInt(row.outstanding), row.minor_unit),
            outstanding_minor: Number(row.outstanding),
            overdue: formatMinorUnits(BigInt(row.overdue), row.minor_unit),
            overdue_minor: Number(row.overdue),
            previous_years_outstanding: formatMinorUnits(
              BigInt(row.previous_years),
              row.minor_unit,
            ),
            previous_years_outstanding_minor: Number(row.previous_years),
          })),
        last_payment_date: paymentById.get(id) ?? null,
      },
    ];
  });
}
