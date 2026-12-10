import { loadSetupTermResults, studentHasSetup } from "../setup";

import { overallDisplay, snapshotOverallRules, storedSubjectDisplay } from "./display";
import { requireSectionRow } from "./engine-config";
import { releasedMarkKeys } from "./released-marks";
import { computeLoadedSection, loadSectionsGradingData } from "./section-results";

import type { SetupSubjectResult, SetupTermResult } from "../setup";
import type { GradeDisplay } from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/**
 * A family's term result "so far", before leadership finalizes the term: the grading engine over
 * the academic setup, counting only the student's released marks (an approved sheet or release,
 * whatever the grade's approval setting; never a draft or a mark awaiting approval). Every display
 * is marked `provisional`. Replaced by the official result once the term is finalized.
 */
export interface ProvisionalTermResult {
  term_id: string;
  term_name: string;
  /** The average over the subjects with released marks so far; null when none has any. */
  average_percentage: number | null;
  /** The GPA so far when the grade shows its result as a GPA; null for every other format. */
  gpa: number | null;
  credits_attempted: number | null;
  display: GradeDisplay;
  subjects: SetupSubjectResult[];
}

const provisional = (display: GradeDisplay): GradeDisplay => ({ ...display, provisional: true });

/**
 * The student's provisional term result, or null when they have no section in the term's year (the
 * caller checks first that the student's grade has an academic setup for it).
 */
export async function provisionalTermResult(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<ProvisionalTermResult | null> {
  const [placement] = await tx<
    { section_id: string; academic_year_id: string; term_name: string }[]
  >`
    SELECT placement.section_id, placement.academic_year_id, term.name AS term_name
    FROM app.student_sections AS placement
    JOIN app.terms AS term
      ON term.academic_year_id = placement.academic_year_id AND term.school_id = placement.school_id
    WHERE placement.school_id = ${schoolId}::uuid
      AND placement.student_id = ${studentId}::uuid
      AND term.id = ${termId}::uuid
    LIMIT 1
  `;
  if (!placement) return null;
  const section = await requireSectionRow(tx, schoolId, placement.section_id);
  const [data, released] = await Promise.all([
    loadSectionsGradingData(
      tx,
      schoolId,
      placement.academic_year_id,
      [section],
      undefined,
      studentId,
    ),
    releasedMarkKeys(tx, schoolId, studentId, placement.academic_year_id),
  ]);
  // Only released marks count, whoever asks (staff can read the others).
  data.marksByStudent.set(
    studentId,
    (data.marksByStudent.get(studentId) ?? []).filter((mark) =>
      released.has(`${mark.assessment_id}:${mark.attempt}`),
    ),
  );
  const computation = computeLoadedSection(data, section, termId, { soFar: true });
  const student = computation.students.find((row) => row.student.id === studentId);
  if (!student) return null;

  const overall = student.overall;
  const counted = student.subjects.some(
    (subject) => !subject.exempt && subject.result?.status === "complete",
  );
  const display = provisional(
    overallDisplay(
      {
        status: counted ? overall.status : "incomplete",
        average_percentage: counted ? overall.averagePercentage : null,
        result_display: counted ? overall.display : null,
        grade_label: counted ? overall.gradeLabel : null,
        academic_status: counted ? overall.academicStatus : "incomplete",
      },
      snapshotOverallRules(student.subjects[0]?.snapshot),
    ),
  );
  return {
    term_id: termId,
    term_name: placement.term_name,
    average_percentage: counted ? overall.averagePercentage : null,
    gpa: counted && overall.display?.format === "gpa" ? overall.display.value : null,
    credits_attempted: counted ? overall.creditsAttempted : null,
    display,
    // Subjects with nothing released yet are left out: a family cannot see their assessments (RLS),
    // and staff reading the same endpoint must see what the family sees.
    subjects: student.subjects
      .filter(
        (subject) =>
          subject.exempt ||
          subject.result?.status === "complete" ||
          subject.result?.provisionalPercentage != null,
      )
      .map((subject) => {
        const result = subject.result;
        const status = subject.exempt ? ("exempt" as const) : (result?.status ?? "incomplete");
        const descriptive = subject.snapshot.engine.method === "descriptive";
        return {
          subject_id: subject.subject_id,
          subject_code: subject.subject_code,
          subject_name: subject.subject_name,
          status,
          percentage: result?.percentage ?? null,
          grade_label: result?.gradeLabel ?? result?.descriptor?.label ?? null,
          gpa_points: result?.gpaPoints ?? null,
          passed: result?.passed ?? null,
          display: provisional(
            storedSubjectDisplay(
              subject.snapshot,
              {
                status,
                percentage: result?.percentage ?? null,
                grade_label: result?.gradeLabel ?? result?.descriptor?.label ?? null,
                gpa_points: result?.gpaPoints ?? null,
                passed: result?.passed ?? null,
                is_descriptive: descriptive,
              },
              result?.provisionalPercentage ?? null,
            ),
          ),
        };
      }),
  };
}

/** A family's term result: the official one once finalized, otherwise the provisional one. */
export interface FamilyTermResult extends ProvisionalTermResult {
  /** When the term was finalized; null for a provisional result. */
  finalized_at: Date | null;
}

/**
 * The finalized term result when there is one, otherwise the provisional result so far (null only
 * when the student has no section in the term's year). Families never see a blank term.
 */
export async function familyTermResult(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
  finalized: SetupTermResult | null | undefined,
): Promise<FamilyTermResult | null> {
  if (finalized) {
    return {
      term_id: finalized.term_id,
      term_name: finalized.term_name,
      average_percentage: finalized.average_percentage,
      gpa: finalized.gpa,
      credits_attempted: finalized.credits_attempted,
      display: finalized.display,
      subjects: finalized.subjects,
      finalized_at: finalized.finalized_at,
    };
  }
  const soFar = await provisionalTermResult(tx, schoolId, studentId, termId);
  return soFar ? { ...soFar, finalized_at: null } : null;
}

/**
 * The family term result a document prints for a student and term: the same result the published
 * grades and the parent reports return. Undefined when the student's grade has no academic setup
 * for the term's year (the gradebook summary applies); null when the student has no section in it.
 */
export async function familyTermResultFor(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<FamilyTermResult | null | undefined> {
  if (!(await studentHasSetup(tx, schoolId, studentId, termId))) return undefined;
  const results = await loadSetupTermResults(tx, schoolId, studentId, termId);
  return familyTermResult(
    tx,
    schoolId,
    studentId,
    termId,
    results.find((result) => result.term_id === termId),
  );
}
