/**
 * The academic setup, as the older gradebook and the family term summaries read it (plan item 12,
 * owner's decision 8).
 *
 * The principal's academic setup (grade programs, subject configurations, grade scales) is the one
 * source of every letter, average, GPA and pass/fail. The older gradebook (app.grades) stays for
 * teachers' classwork, but:
 *  - a classwork grade's letter comes from the setup's grade scale for the student's grade level
 *    and the course's subject (the subject's own scale, else the grade's), never from the admin
 *    "Grading scheme" setting (`school_settings.grading_scheme`, now ignored everywhere);
 *  - a student's term average and GPA come from the setup's finalized term result, not from
 *    app.student_term_summaries.
 *
 * Where a student's grade has no academic setup for the year (a school that has not configured
 * it), the older behaviour is kept -- the gradebook's own scheme and the materialized summaries --
 * and every response says so with `source: "gradebook"`.
 *
 * Every table read here is readable by the student and their linked parents under RLS: config
 * tables are tenant-scoped, placements and finalized results are narrowed to the related student.
 */

import {
  calculateCumulativeResult,
  displayOverallResult,
  displaySubjectResult,
} from "@studafy/grading-engine";

import type {
  AcademicStatus,
  CumulativeYearInput,
  GradeBand,
  GradeDisplay,
  ResultFormat,
  RoundingMode,
  RoundingRule,
  SubjectGradingConfig,
} from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/** Where a figure comes from. */
export type GradeSource = "academic_setup" | "gradebook";

const DEFAULT_ROUNDING: RoundingRule = { decimals: 2, mode: "half_up" };
const PERCENTAGE: ResultFormat = { format: "percentage", max: 100 };

/** The setup that applies to one student's classwork in one subject in one term. */
export interface SetupContext {
  academicYearId: string;
  /** Null when the student has no section placement for the year. */
  gradeLevelId: string | null;
  /** True when the student's grade has an academic setup (a grade program) for the year. */
  hasProgram: boolean;
  /** The subject's effective configuration (a section override first); null when none. */
  configId: string | null;
  /** The subject's grade scale, else the grade's; empty when neither has one. */
  scale: GradeBand[];
  /** The subject's pass percentage; null without a subject configuration. */
  passPercentage: number | null;
  /** The subject's rounding rule (two decimals half up without a configuration). */
  rounding: RoundingRule;
  resultFormat: ResultFormat;
}

export interface SetupKey {
  studentId: string;
  subjectId: string;
  termId: string;
}

export const setupKey = (key: SetupKey): string =>
  `${key.studentId}|${key.subjectId}|${key.termId}`;

interface ContextRow {
  key: string;
  academic_year_id: string;
  grade_level_id: string | null;
  has_program: boolean;
  config_id: string | null;
  scale_id: string | null;
  pass_percentage: string | null;
  rounding_decimals: number | null;
  rounding_mode: RoundingMode | null;
  result_format: ResultFormat["format"] | null;
  result_scale_max: number | null;
}

/**
 * The setup contexts of the given (student, subject, term) triples, keyed by {@link setupKey}:
 * the student's grade level from their section placement in the term's year, that grade's program,
 * and the subject's effective configuration for the section (its override, else the grade default;
 * an excluded subject has none).
 */
export async function loadSetupContexts(
  tx: TransactionSql,
  schoolId: string,
  keys: readonly SetupKey[],
): Promise<Map<string, SetupContext>> {
  const unique = [...new Map(keys.map((key) => [setupKey(key), key])).values()];
  if (unique.length === 0) return new Map();
  const rows = await tx<ContextRow[]>`
    SELECT DISTINCT ON (input.student_id, input.subject_id, input.term_id)
           input.student_id::text || '|' || input.subject_id::text || '|' || input.term_id::text AS key,
           term.academic_year_id, section.grade_level_id,
           program.id IS NOT NULL AS has_program,
           config.id AS config_id,
           coalesce(config.grade_scale_id, program.grade_scale_id) AS scale_id,
           config.pass_percentage, config.rounding_decimals, config.rounding_mode,
           program.result_format, program.result_scale_max::float8 AS result_scale_max
    FROM unnest(
      ${unique.map((key) => key.studentId)}::uuid[],
      ${unique.map((key) => key.subjectId)}::uuid[],
      ${unique.map((key) => key.termId)}::uuid[]
    ) AS input(student_id, subject_id, term_id)
    JOIN app.terms AS term
      ON term.id = input.term_id AND term.school_id = ${schoolId}::uuid
    LEFT JOIN app.student_sections AS placement
      ON placement.school_id = term.school_id
     AND placement.student_id = input.student_id
     AND placement.academic_year_id = term.academic_year_id
    LEFT JOIN app.sections AS section
      ON section.id = placement.section_id AND section.school_id = placement.school_id
    LEFT JOIN app.grade_programs AS program
      ON program.school_id = term.school_id
     AND program.academic_year_id = term.academic_year_id
     AND program.grade_level_id = section.grade_level_id
    LEFT JOIN app.subject_configs AS config
      ON config.school_id = term.school_id
     AND config.academic_year_id = term.academic_year_id
     AND config.grade_level_id = section.grade_level_id
     AND config.subject_id = input.subject_id
     AND (config.section_id IS NULL OR config.section_id = section.id)
    ORDER BY input.student_id, input.subject_id, input.term_id, config.section_id NULLS LAST
  `;
  // A section's override that excludes the subject leaves it with no configuration.
  const excluded = await excludedConfigs(
    tx,
    schoolId,
    rows.flatMap((row) => (row.config_id ? [row.config_id] : [])),
  );
  const scales = await loadScales(
    tx,
    schoolId,
    rows.flatMap((row) => (row.scale_id ? [row.scale_id] : [])),
  );
  return new Map(
    rows.map((row) => {
      const configured = row.config_id !== null && !excluded.has(row.config_id);
      return [
        row.key,
        {
          academicYearId: row.academic_year_id,
          gradeLevelId: row.grade_level_id,
          hasProgram: row.has_program,
          configId: configured ? row.config_id : null,
          scale: row.has_program && row.scale_id ? (scales.get(row.scale_id) ?? []) : [],
          passPercentage:
            configured && row.pass_percentage !== null ? Number(row.pass_percentage) : null,
          rounding:
            configured && row.rounding_decimals !== null && row.rounding_mode !== null
              ? { decimals: row.rounding_decimals, mode: row.rounding_mode }
              : DEFAULT_ROUNDING,
          resultFormat:
            row.result_format === null ||
            row.result_format === "percentage" ||
            row.result_scale_max === null
              ? PERCENTAGE
              : { format: row.result_format, max: Number(row.result_scale_max) },
        },
      ];
    }),
  );
}

async function excludedConfigs(
  tx: TransactionSql,
  schoolId: string,
  configIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(configIds)];
  if (ids.length === 0) return new Set();
  const rows = await tx<{ id: string }[]>`
    SELECT id FROM app.subject_configs
    WHERE school_id = ${schoolId}::uuid AND id = ANY (${ids}::uuid[]) AND is_excluded
  `;
  return new Set(rows.map((row) => row.id));
}

/** Grade scale bands, highest first, keyed by scale id. */
export async function loadScales(
  tx: TransactionSql,
  schoolId: string,
  scaleIds: readonly string[],
): Promise<Map<string, GradeBand[]>> {
  const ids = [...new Set(scaleIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx<
    { grade_scale_id: string; label: string; min_percentage: string; gpa_points: string | null }[]
  >`
    SELECT grade_scale_id, label, min_percentage, gpa_points
    FROM app.grade_scale_bands
    WHERE school_id = ${schoolId}::uuid AND grade_scale_id = ANY (${ids}::uuid[])
    ORDER BY min_percentage DESC
  `;
  const out = new Map<string, GradeBand[]>();
  for (const row of rows) {
    const band = {
      label: row.label,
      minPercentage: Number(row.min_percentage),
      gpaPoints: row.gpa_points === null ? null : Number(row.gpa_points),
    };
    const bands = out.get(row.grade_scale_id);
    if (bands) bands.push(band);
    else out.set(row.grade_scale_id, [band]);
  }
  return out;
}

/** Whether the student's grade has an academic setup for the term's year. */
export async function studentHasSetup(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<boolean> {
  const [row] = await tx<{ has_program: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM app.terms AS term
      JOIN app.student_sections AS placement
        ON placement.school_id = term.school_id
       AND placement.academic_year_id = term.academic_year_id
       AND placement.student_id = ${studentId}::uuid
      JOIN app.sections AS section
        ON section.id = placement.section_id AND section.school_id = placement.school_id
      JOIN app.grade_programs AS program
        ON program.school_id = term.school_id
       AND program.academic_year_id = term.academic_year_id
       AND program.grade_level_id = section.grade_level_id
      WHERE term.school_id = ${schoolId}::uuid AND term.id = ${termId}::uuid
    ) AS has_program
  `;
  return row?.has_program === true;
}

// ---------------------------------------------------------------------------
// Finalized term results
// ---------------------------------------------------------------------------

/** One subject of a finalized term result, as the family summaries show it. */
export interface SetupSubjectResult {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  status: "complete" | "incomplete" | "exempt";
  percentage: number | null;
  grade_label: string | null;
  gpa_points: number | null;
  passed: boolean | null;
  /** The subject's term result ready to show, under the rules it was finalized with. */
  display: GradeDisplay;
}

/** A student's current finalized result for one term, from the academic setup. */
export interface SetupTermResult {
  finalization_id: string;
  term_id: string;
  term_name: string;
  academic_year_id: string;
  finalized_at: Date;
  status: "complete" | "incomplete";
  average_percentage: number | null;
  /** The GPA when the grade shows its result as a GPA; null for every other format. */
  gpa: number | null;
  credits_attempted: number | null;
  academic_status: AcademicStatus;
  /** The result ready to show, in the grade's format with its academic status. */
  display: GradeDisplay;
  subjects: SetupSubjectResult[];
  /** Internal: the cumulative inputs of this term. */
  cumulative: CumulativeYearInput;
}

interface TermResultRow {
  finalization_id: string;
  term_id: string;
  term_name: string;
  academic_year_id: string;
  finalized_at: Date;
  status: "complete" | "incomplete";
  average_percentage: string | null;
  grade_label: string | null;
  academic_status: AcademicStatus;
  result_format: ResultFormat["format"] | null;
  result_scale_max: string | null;
  result_value: string | null;
  credits_attempted: string | null;
  program_rounding: RoundingRule | null;
}

interface SubjectRow {
  finalization_id: string;
  subject_id: string;
  status: SetupSubjectResult["status"];
  percentage: string | null;
  grade_label: string | null;
  gpa_points: string | null;
  weighted_gpa_points: string | null;
  credits: string | null;
  passed: boolean | null;
  include_in_average: boolean;
  average_weight: string | null;
  subject_code: string | null;
  subject_name: string | null;
  descriptive: boolean | null;
  engine: Pick<SubjectGradingConfig, "rounding" | "scale"> | null;
  result_format: ResultFormat | null;
}

const num = (value: string | null): number | null => (value === null ? null : Number(value));

/**
 * The student's current finalized term results up to and including `throughTermId` (every earlier
 * year, and this year's terms up to it), oldest first. Annual results are not term results and are
 * left out. Empty until leadership finalizes a term.
 */
export async function loadSetupTermResults(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  throughTermId: string,
): Promise<SetupTermResult[]> {
  const rows = await tx<TermResultRow[]>`
    SELECT finalization.id AS finalization_id, finalization.term_id, term.name AS term_name,
           term.academic_year_id, finalization.finalized_at, overall.status, overall.average_percentage, overall.grade_label,
           overall.academic_status, overall.result_format, overall.result_scale_max,
           overall.result_value, overall.credits_attempted,
           (
             SELECT result.config_snapshot -> 'program' -> 'rounding'
             FROM app.student_subject_results AS result
             WHERE result.school_id = overall.school_id
               AND result.finalization_id = overall.finalization_id
               AND result.student_id = overall.student_id
             LIMIT 1
           ) AS program_rounding
    FROM app.student_overall_results AS overall
    JOIN app.result_finalizations AS finalization
      ON finalization.id = overall.finalization_id AND finalization.school_id = overall.school_id
    JOIN app.terms AS term
      ON term.id = finalization.term_id AND term.school_id = finalization.school_id
    JOIN app.academic_years AS year
      ON year.id = term.academic_year_id AND year.school_id = term.school_id
    JOIN app.terms AS target_term
      ON target_term.id = ${throughTermId}::uuid AND target_term.school_id = overall.school_id
    JOIN app.academic_years AS target_year
      ON target_year.id = target_term.academic_year_id
     AND target_year.school_id = target_term.school_id
    WHERE overall.school_id = ${schoolId}::uuid
      AND overall.student_id = ${studentId}::uuid
      AND finalization.status = 'finalized'
      AND (
        year.starts_on < target_year.starts_on
        OR (
          year.starts_on = target_year.starts_on
          AND term.sequence_number <= target_term.sequence_number
        )
      )
    ORDER BY year.starts_on, term.sequence_number
  `;
  if (rows.length === 0) return [];
  const subjects = await tx<SubjectRow[]>`
    SELECT result.finalization_id, result.subject_id, result.status, result.percentage,
           result.grade_label, result.gpa_points, result.weighted_gpa_points, result.credits,
           result.passed, result.include_in_average,
           result.config_snapshot ->> 'average_weight' AS average_weight,
           result.config_snapshot -> 'subject' ->> 'code' AS subject_code,
           result.config_snapshot -> 'subject' ->> 'name' AS subject_name,
           (result.breakdown ->> 'descriptive')::boolean AS descriptive,
           jsonb_build_object(
             'rounding', result.config_snapshot -> 'engine' -> 'rounding',
             'scale', result.config_snapshot -> 'engine' -> 'scale'
           ) AS engine,
           result.config_snapshot -> 'program' -> 'result_format' AS result_format
    FROM app.student_subject_results AS result
    WHERE result.school_id = ${schoolId}::uuid
      AND result.student_id = ${studentId}::uuid
      AND result.finalization_id = ANY (${rows.map((row) => row.finalization_id)}::uuid[])
    ORDER BY result.config_snapshot -> 'subject' ->> 'name', result.subject_id
  `;
  return rows.map((row) => {
    const own = subjects.filter((subject) => subject.finalization_id === row.finalization_id);
    const display =
      row.status === "complete"
        ? row.result_format === null || row.result_scale_max === null
          ? { format: "percentage" as const, value: num(row.average_percentage), max: 100 }
          : {
              format: row.result_format,
              value: num(row.result_value),
              max: Number(row.result_scale_max),
            }
        : null;
    const rounding = row.program_rounding ?? DEFAULT_ROUNDING;
    return {
      finalization_id: row.finalization_id,
      term_id: row.term_id,
      term_name: row.term_name,
      academic_year_id: row.academic_year_id,
      finalized_at: row.finalized_at,
      status: row.status,
      average_percentage: num(row.average_percentage),
      gpa: display?.format === "gpa" ? display.value : null,
      credits_attempted: num(row.credits_attempted),
      academic_status: row.academic_status,
      display: displayOverallResult(
        {
          status: row.status,
          averagePercentage: num(row.average_percentage),
          display,
          gradeLabel: row.grade_label,
          academicStatus: row.academic_status,
        },
        { rounding },
      ),
      subjects: own.map((subject) => ({
        subject_id: subject.subject_id,
        subject_code: subject.subject_code ?? "",
        subject_name: subject.subject_name ?? "",
        status: subject.status,
        percentage: num(subject.percentage),
        grade_label: subject.grade_label,
        gpa_points: num(subject.gpa_points),
        passed: subject.passed,
        display: displaySubjectResult(
          {
            status: subject.status,
            percentage: num(subject.percentage),
            gradeLabel: subject.grade_label,
            gpaPoints: num(subject.gpa_points),
            passed: subject.passed,
            descriptive: subject.descriptive === true,
          },
          {
            resultFormat: subject.result_format ?? PERCENTAGE,
            rounding: subject.engine?.rounding ?? DEFAULT_ROUNDING,
            scale: subject.engine?.scale ?? [],
          },
        ),
      })),
      cumulative: {
        label: row.term_name,
        gpaScaleMax: display?.format === "gpa" ? display.max : null,
        subjects: own.map((subject) => ({
          label: subject.subject_name ?? subject.subject_id,
          status: subject.status,
          includeInAverage: subject.include_in_average,
          averageWeight: subject.average_weight === null ? 1 : Number(subject.average_weight),
          percentage: num(subject.percentage),
          gpaPoints: num(subject.gpa_points),
          weightedGpaPoints: num(subject.weighted_gpa_points),
          credits: num(subject.credits),
          passed: subject.passed,
          descriptive: subject.descriptive === true,
        })),
      },
    };
  });
}

/**
 * The cumulative GPA and credits across the given finalized term results, by the grading engine's
 * cumulative rule (one weighted mean over every counted subject). The GPA exists only when the
 * terms were shown as a GPA on one scale; credits are the attempted credits of complete subjects.
 */
export function setupCumulative(results: readonly SetupTermResult[]): {
  cumulative_gpa: number | null;
  total_credits: number;
} {
  if (results.length === 0) return { cumulative_gpa: null, total_credits: 0 };
  const cumulative = calculateCumulativeResult(
    results.map((result) => result.cumulative),
    DEFAULT_ROUNDING,
  );
  return {
    cumulative_gpa: cumulative.gpaScaleMax === null ? null : cumulative.gpa,
    total_credits: cumulative.creditsAttempted ?? 0,
  };
}
