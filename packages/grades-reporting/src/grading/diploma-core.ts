import type { CoreGrade, DiplomaCoreInput } from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/** A student's IB Diploma core grades (TOK, EE, CAS) per year, final and predicted (000263). */

export type DiplomaCoreKind = "final" | "predicted";

export interface CoreRow {
  student_id: string;
  kind: DiplomaCoreKind;
  tok_grade: CoreGrade | null;
  ee_grade: CoreGrade | null;
  cas_complete: boolean | null;
  updated_at: Date;
}

export interface DiplomaCoreValues {
  tok_grade: CoreGrade | null;
  ee_grade: CoreGrade | null;
  cas_complete: boolean | null;
  updated_at: string;
}

export const valuesOf = (row: CoreRow | undefined): DiplomaCoreValues | null =>
  row
    ? {
        tok_grade: row.tok_grade,
        ee_grade: row.ee_grade,
        cas_complete: row.cas_complete,
        updated_at: row.updated_at.toISOString(),
      }
    : null;

export const coreInput = (
  row: Pick<CoreRow, "tok_grade" | "ee_grade" | "cas_complete"> | undefined,
) =>
  ({
    tok: row?.tok_grade ?? null,
    ee: row?.ee_grade ?? null,
    casComplete: row?.cas_complete ?? null,
  }) satisfies DiplomaCoreInput;

export async function loadCoreRows(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
  studentIds: readonly string[],
): Promise<CoreRow[]> {
  if (studentIds.length === 0) return [];
  // RLS (app.can_read_student_diploma_core) returns only what the caller may read.
  return tx<CoreRow[]>`
    SELECT student_id, kind, tok_grade, ee_grade, cas_complete, updated_at
    FROM app.student_diploma_core_grades
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
      AND student_id = ANY (${studentIds as string[]}::uuid[])
  `;
}

/** The students' final core grades for a year, as finalization and corrections read them. */
export async function loadFinalDiplomaCore(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
  studentIds: readonly string[],
): Promise<Map<string, DiplomaCoreInput>> {
  const rows = await loadCoreRows(tx, schoolId, yearId, studentIds);
  return new Map(
    rows.filter((row) => row.kind === "final").map((row) => [row.student_id, coreInput(row)]),
  );
}
