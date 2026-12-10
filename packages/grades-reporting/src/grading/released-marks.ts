import type { TransactionSql } from "postgres";

/**
 * The student's released marks in one year, as `${assessment_id}:${attempt}` keys: the same rule
 * as listReleasedStudentMarks in the API (an approved period sheet for the student's section, or an
 * approved release of the assessment), applied for every caller. When a grade does not require
 * approval a sheet is approved on submission, so the rule holds either way; a mark still in a
 * draft or submitted sheet is never released.
 */
export async function releasedMarkKeys(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  yearId: string,
): Promise<Set<string>> {
  const rows = await tx<{ assessment_id: string; attempt: number }[]>`
    SELECT mark.assessment_id, mark.attempt
    FROM app.student_marks AS mark
    JOIN app.subject_config_assessments AS assessment
      ON assessment.id = mark.assessment_id AND assessment.school_id = mark.school_id
    JOIN app.subject_configs AS config
      ON config.id = assessment.subject_config_id AND config.school_id = assessment.school_id
    JOIN app.student_sections AS placement
      ON placement.student_id = mark.student_id
     AND placement.academic_year_id = assessment.academic_year_id
     AND placement.school_id = mark.school_id
    WHERE mark.school_id = ${schoolId}::uuid
      AND mark.student_id = ${studentId}::uuid
      AND assessment.academic_year_id = ${yearId}::uuid
      AND assessment.status = 'active'
      AND (assessment.section_id IS NULL OR assessment.section_id = placement.section_id)
      AND (
        EXISTS (
          SELECT 1 FROM app.mark_sheets AS sheet
          WHERE sheet.school_id = mark.school_id
            AND sheet.academic_year_id = assessment.academic_year_id
            AND sheet.section_id = placement.section_id
            AND sheet.subject_id = config.subject_id
            AND sheet.term_id IS NOT DISTINCT FROM assessment.term_id
            AND sheet.status = 'approved'
        )
        OR EXISTS (
          SELECT 1 FROM app.assessment_mark_releases AS release_row
          WHERE release_row.school_id = mark.school_id
            AND release_row.section_id = placement.section_id
            AND release_row.assessment_id = assessment.id
            AND release_row.status = 'approved'
        )
      )
  `;
  return new Set(rows.map((row) => `${row.assessment_id}:${row.attempt}`));
}
