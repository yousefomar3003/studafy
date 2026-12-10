/**
 * Shared published-grade calculation (student progress report, ST-176).
 *
 * The published grades API (apps/api/src/modules/grades/published) and the progress report worker
 * (apps/workers/src/queues/reports/progress-report.worker.ts) must render the exact same numbers:
 * the report's acceptance criteria require it to reconcile with the published grades API. This
 * package is the single implementation both callers import, mirroring how @studafy/attendance-
 * reporting is shared between the attendance report API and the attendance export worker.
 *
 * The rules are intentionally pinned here and covered by unit + reconciliation tests:
 *  - only `published` grade submissions with a non-null `published_at` count;
 *  - per-class percentage is the weight-weighted average of `score / max_score * 100`;
 *  - the letter grade and GPA points come from the academic setup's grade scale for the student's
 *    grade level and the course's subject (plan item 12, see `setup.ts`); only where the grade has
 *    no academic setup for the year do they fall back to the class's term grading scheme, then to
 *    the standard letter scale. The admin "Grading scheme" setting (`school_settings.grading_scheme`)
 *    is no longer read;
 *  - the term GPA / average / credits come from the academic setup's finalized term result
 *    (`loadSetupTermResults`); `app.student_term_summaries`, which the publication flow still
 *    materializes, is read only for students whose grade has no academic setup.
 */

import { displayMark } from "@studafy/grading-engine";

import { loadSetupContexts, setupKey } from "./setup";

import type { GradeSource, SetupContext } from "./setup";
import type { GradeBand, GradeDisplay } from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

export * from "./setup";

export type GradingSchemeType = "letter" | "percentage" | "gpa" | "numeric" | "pass_fail";

export interface GradeBoundary {
  label: string;
  min: number;
  max: number;
  gpa_points: number | null;
}

/** One published grade row as read from app.grades (column names preserved from the API port). */
export interface PublishedGradeRow {
  id: string;
  /** The student, the course's subject and the class's term: the academic setup's keys. */
  student_id: string;
  subject_id: string;
  term_id: string;
  grade_submission_id: string;
  gradebook_id: string;
  class_id: string;
  class_code: string;
  course_id: string;
  course_code: string;
  course_name: string;
  /** The course's subject's Arabic name (000264); null or absent when it has none. */
  subject_name_ar?: string | null;
  credit_hours: string;
  label: string;
  score: string | null;
  max_score: string;
  weight: string;
  published_at: Date;
  grading_scheme_id: string | null;
}

export interface BoundaryRow {
  grading_scheme_id: string;
  label: string;
  min_percentage: string;
  gpa_points: string | null;
}

/** One class's published aggregate: credit-weighted percentage and its letter-grade GPA points. */
export interface ClassResult {
  classId: string;
  creditHours: number;
  percentage: number;
  gpaPoints: number | null;
}

/** The per-grade shape the published snapshot and the progress report both render. */
export interface PublishedGradeItem {
  id: string;
  grade_submission_id: string;
  gradebook_id: string;
  class: { id: string; code: string };
  /** `subject_name_ar` (000264): present only when the course's subject has an Arabic name. */
  course: {
    id: string;
    code: string;
    name: string;
    credit_hours: number;
    subject_name_ar?: string;
  };
  label: string;
  score: number | null;
  max_score: number;
  weight: number;
  percentage: number | null;
  grade_label: string | null;
  gpa_points: number | null;
  published_at: string;
  /**
   * Where `grade_label` and `gpa_points` come from: the academic setup's grade scale, or (only
   * when the student's grade has no academic setup for the year) the gradebook's own scheme.
   */
  grade_source: GradeSource;
  /** The grade ready to show: "8 / 10", its percentage, the letter and pass/fail. */
  display: GradeDisplay;
}

export interface TermSummaryRow {
  term_gpa: string | null;
  term_average_percentage: string | null;
  total_credits: string;
  calculated_at: Date;
}

export interface SchoolSettingsRow {
  grading_scheme: string;
}

/** Unrounded term aggregates; callers apply `round2` where they persist or display them. */
export interface TermSummaryCalculation {
  term_gpa: number | null;
  term_average_percentage: number | null;
  total_credits: number;
}

export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

export function matchBoundary(
  percentage: number,
  boundaries: readonly Pick<GradeBoundary, "label" | "min" | "gpa_points">[],
): { label: string; gpaPoints: number | null } | null {
  const boundary = [...boundaries]
    .sort((a, b) => b.min - a.min)
    .find((candidate) => percentage >= candidate.min);

  if (!boundary) return null;
  return {
    label: boundary.label,
    gpaPoints: boundary.gpa_points ?? null,
  };
}

/**
 * Default grade boundaries per scheme type. Ported from apps/api gradebook-config-service so both
 * processes agree on the fallback scale.
 */
export function getDefaultBoundaries(schemeType: GradingSchemeType): GradeBoundary[] {
  switch (schemeType) {
    case "letter":
      return [
        { label: "A", min: 90, max: 100, gpa_points: 4.0 },
        { label: "B", min: 80, max: 89, gpa_points: 3.0 },
        { label: "C", min: 70, max: 79, gpa_points: 2.0 },
        { label: "D", min: 60, max: 69, gpa_points: 1.0 },
        { label: "F", min: 0, max: 59, gpa_points: 0.0 },
      ];
    case "gpa":
      return [
        { label: "A", min: 90, max: 100, gpa_points: 4.0 },
        { label: "B", min: 80, max: 89, gpa_points: 3.0 },
        { label: "C", min: 70, max: 79, gpa_points: 2.0 },
        { label: "D", min: 60, max: 69, gpa_points: 1.0 },
        { label: "F", min: 0, max: 59, gpa_points: 0.0 },
      ];
    case "percentage":
      return [
        { label: "Excellent", min: 90, max: 100, gpa_points: null },
        { label: "Good", min: 80, max: 89, gpa_points: null },
        { label: "Average", min: 70, max: 79, gpa_points: null },
        { label: "Below Average", min: 60, max: 69, gpa_points: null },
        { label: "Failing", min: 0, max: 59, gpa_points: null },
      ];
    case "numeric":
      return [
        { label: "5", min: 90, max: 100, gpa_points: null },
        { label: "4", min: 80, max: 89, gpa_points: null },
        { label: "3", min: 70, max: 79, gpa_points: null },
        { label: "2", min: 60, max: 69, gpa_points: null },
        { label: "1", min: 0, max: 59, gpa_points: null },
      ];
    case "pass_fail":
      return [
        { label: "Pass", min: 60, max: 100, gpa_points: null },
        { label: "Fail", min: 0, max: 59, gpa_points: null },
      ];
  }
}

/**
 * The fallback scheme a term inherits when it has none: the standard letter scale.
 *
 * This used to follow the admin "Grading scheme" setting (`school_settings.grading_scheme`). Owner's
 * decision 8 (plan item 12) retires that setting: letters come from the academic setup's grade
 * scale, and the setting no longer affects anything. The settings endpoint still accepts and
 * returns the value for older clients; it is never read here. `tx` and `schoolId` are kept so
 * callers need not change.
 */
export async function getInheritedSchemeBoundaries(
  _tx: TransactionSql,
  _schoolId: string,
): Promise<{ schemeType: GradingSchemeType; boundaries: GradeBoundary[] }> {
  return { schemeType: "letter", boundaries: getDefaultBoundaries("letter") };
}

/** Engine bands as gradebook boundaries. */
function bandsAsBoundaries(bands: readonly GradeBand[]): GradeBoundary[] {
  return bands.map((band) => ({
    label: band.label,
    min: band.minPercentage,
    max: 100,
    gpa_points: band.gpaPoints,
  }));
}

/**
 * The boundaries a published grade row's letter comes from, and where they come from: the academic
 * setup's scale when the student's grade has a setup with a scale, else the gradebook's scheme.
 */
type GradeKeys = Pick<
  PublishedGradeRow,
  "student_id" | "subject_id" | "term_id" | "grading_scheme_id"
>;

function boundariesFor(
  row: GradeKeys,
  setup: ReadonlyMap<string, SetupContext>,
  boundariesByScheme: ReadonlyMap<string, GradeBoundary[]>,
  fallbackBoundaries: GradeBoundary[],
): { boundaries: GradeBoundary[]; source: GradeSource; context: SetupContext | undefined } {
  const context = setup.get(
    setupKey({ studentId: row.student_id, subjectId: row.subject_id, termId: row.term_id }),
  );
  if (context?.hasProgram) {
    return { boundaries: bandsAsBoundaries(context.scale), source: "academic_setup", context };
  }
  return {
    boundaries: row.grading_scheme_id
      ? (boundariesByScheme.get(row.grading_scheme_id) ?? fallbackBoundaries)
      : fallbackBoundaries,
    source: "gradebook",
    context,
  };
}

/**
 * The display of classwork grades read outside the published snapshot (the parent home's recent
 * grades): each row's letter boundaries resolved exactly as {@link calculateGradeBreakdown} does,
 * then {@link classworkDisplay}.
 */
export async function classworkDisplays(
  tx: TransactionSql,
  schoolId: string,
  rows: readonly (GradeKeys & { score: number | null; max_score: number })[],
): Promise<{ display: GradeDisplay; grade_source: GradeSource }[]> {
  const boundariesByScheme = await loadBoundaries(tx, schoolId, rows);
  const { boundaries: fallbackBoundaries } = await getInheritedSchemeBoundaries(tx, schoolId);
  const setup = await setupContextsFor(tx, schoolId, rows);
  return rows.map((row) => {
    const { boundaries, source, context } = boundariesFor(
      row,
      setup,
      boundariesByScheme,
      fallbackBoundaries,
    );
    return {
      display: classworkDisplay(
        row.score,
        row.max_score,
        boundaries,
        source === "academic_setup" ? context : undefined,
      ),
      grade_source: source,
    };
  });
}

async function setupContextsFor(
  tx: TransactionSql,
  schoolId: string,
  rows: readonly GradeKeys[],
): Promise<Map<string, SetupContext>> {
  return loadSetupContexts(
    tx,
    schoolId,
    rows.map((row) => ({
      studentId: row.student_id,
      subjectId: row.subject_id,
      termId: row.term_id,
    })),
  );
}

export async function loadPublishedGradeRows(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<PublishedGradeRow[]> {
  return tx<PublishedGradeRow[]>`
    SELECT
      g.id,
      gs.student_id,
      co.subject_id,
      c.term_id,
      gs.id AS grade_submission_id,
      gb.id AS gradebook_id,
      c.id AS class_id,
      c.code AS class_code,
      co.id AS course_id,
      co.code AS course_code,
      co.name AS course_name,
      (SELECT n.name_ar FROM app.subject_names_ar(ARRAY[co.subject_id]) AS n) AS subject_name_ar,
      co.credit_hours,
      g.label,
      g.score,
      g.max_score,
      g.weight,
      gs.published_at,
      COALESCE(
        gb.grading_scheme_id,
        (
          SELECT scheme.id
          FROM app.grading_schemes AS scheme
          WHERE scheme.school_id = gs.school_id
            AND scheme.term_id = c.term_id
          ORDER BY scheme.version DESC
          LIMIT 1
        )
      ) AS grading_scheme_id
    FROM app.grade_submissions AS gs
    JOIN app.gradebooks AS gb
      ON gb.id = gs.gradebook_id AND gb.school_id = gs.school_id
    JOIN app.classes AS c
      ON c.id = gb.class_id AND c.school_id = gs.school_id
    JOIN app.courses AS co
      ON co.id = c.course_id AND co.school_id = gs.school_id
    JOIN app.grades AS g
      ON g.grade_submission_id = gs.id AND g.school_id = gs.school_id
    WHERE gs.school_id = ${schoolId}::uuid
      AND gs.student_id = ${studentId}::uuid
      AND gs.status = 'published'
      AND gs.published_at IS NOT NULL
      AND c.term_id = ${termId}::uuid
      AND g.score IS NOT NULL
    ORDER BY c.code, g.label, g.id
  `;
}

export async function loadBoundaries(
  tx: TransactionSql,
  schoolId: string,
  rows: readonly Pick<PublishedGradeRow, "grading_scheme_id">[],
): Promise<Map<string, GradeBoundary[]>> {
  const schemeIds = [
    ...new Set(rows.flatMap((row) => (row.grading_scheme_id ? [row.grading_scheme_id] : []))),
  ];

  const stored =
    schemeIds.length === 0
      ? []
      : await tx<BoundaryRow[]>`
          SELECT grading_scheme_id, label, min_percentage, gpa_points
          FROM app.grading_scheme_boundaries
          WHERE school_id = ${schoolId}::uuid
            AND grading_scheme_id = ANY (${schemeIds}::uuid[])
          ORDER BY grading_scheme_id, min_percentage DESC, position ASC
        `;

  const byScheme = new Map<string, GradeBoundary[]>();
  for (const row of stored) {
    const boundary: GradeBoundary = {
      label: row.label,
      min: Number(row.min_percentage),
      max: 100,
      gpa_points: row.gpa_points === null ? null : Number(row.gpa_points),
    };
    const current = byScheme.get(row.grading_scheme_id);
    if (current) current.push(boundary);
    else byScheme.set(row.grading_scheme_id, [boundary]);
  }

  return byScheme;
}

export async function calculateClasses(
  tx: TransactionSql,
  schoolId: string,
  rows: readonly PublishedGradeRow[],
): Promise<{
  classes: ClassResult[];
  boundariesByScheme: Map<string, GradeBoundary[]>;
  fallbackBoundaries: GradeBoundary[];
  setup: Map<string, SetupContext>;
}> {
  const boundariesByScheme = await loadBoundaries(tx, schoolId, rows);
  const { boundaries: fallbackBoundaries } = await getInheritedSchemeBoundaries(tx, schoolId);
  const setup = await setupContextsFor(tx, schoolId, rows);
  const byClass = new Map<string, PublishedGradeRow[]>();

  for (const row of rows) {
    const current = byClass.get(row.class_id);
    if (current) current.push(row);
    else byClass.set(row.class_id, [row]);
  }

  const classes: ClassResult[] = [];
  for (const [classId, classRows] of byClass) {
    let weightedPercentage = 0;
    let totalWeight = 0;

    for (const row of classRows) {
      if (row.score === null) continue;
      const weight = Number(row.weight);
      weightedPercentage += (Number(row.score) / Number(row.max_score)) * 100 * weight;
      totalWeight += weight;
    }

    if (totalWeight === 0) continue;
    const percentage = weightedPercentage / totalWeight;
    const first = classRows[0]!;
    const { boundaries } = boundariesFor(first, setup, boundariesByScheme, fallbackBoundaries);
    const grade = matchBoundary(percentage, boundaries);

    classes.push({
      classId,
      creditHours: Number(first.credit_hours),
      percentage,
      gpaPoints: grade?.gpaPoints ?? null,
    });
  }

  return { classes, boundariesByScheme, fallbackBoundaries, setup };
}

/**
 * The shared snapshot of a student's published grades for a term: the per-grade breakdown (letter
 * label and GPA points per scored row) plus the per-class aggregates. The published grades API
 * builds its response from `grades` and reads the term summary via `queryStudentTermSummary`; the
 * progress report renders the same `grades` and `classes` so the two always reconcile.
 */
export async function calculateGradeBreakdown(
  tx: TransactionSql,
  schoolId: string,
  rows: readonly PublishedGradeRow[],
): Promise<{ classes: ClassResult[]; grades: PublishedGradeItem[] }> {
  const { classes, boundariesByScheme, fallbackBoundaries, setup } = await calculateClasses(
    tx,
    schoolId,
    rows,
  );

  const grades = rows.map((row) => {
    const percentage =
      row.score === null ? null : (Number(row.score) / Number(row.max_score)) * 100;
    const { boundaries, source, context } = boundariesFor(
      row,
      setup,
      boundariesByScheme,
      fallbackBoundaries,
    );
    const grade = percentage === null ? null : matchBoundary(percentage, boundaries);

    return {
      id: row.id,
      grade_submission_id: row.grade_submission_id,
      gradebook_id: row.gradebook_id,
      class: { id: row.class_id, code: row.class_code },
      course: {
        id: row.course_id,
        code: row.course_code,
        name: row.course_name,
        credit_hours: Number(row.credit_hours),
        ...(row.subject_name_ar ? { subject_name_ar: row.subject_name_ar } : {}),
      },
      label: row.label,
      score: row.score === null ? null : Number(row.score),
      max_score: Number(row.max_score),
      weight: Number(row.weight),
      percentage: percentage === null ? null : round2(percentage),
      grade_label: grade?.label ?? null,
      gpa_points: grade?.gpaPoints ?? null,
      published_at: row.published_at.toISOString(),
      grade_source: source,
      display: classworkDisplay(
        row.score === null ? null : Number(row.score),
        Number(row.max_score),
        boundaries,
        source === "academic_setup" ? context : undefined,
      ),
    };
  });

  return { classes, grades };
}

/**
 * The term-level aggregates the publication flow materializes into app.student_term_summaries.
 * Returns unrounded numbers; the writer applies `round2` when persisting, callers display as-is.
 */
export function calculateTermSummary(classes: readonly ClassResult[]): TermSummaryCalculation {
  const totalCredits = classes.reduce((sum, result) => sum + result.creditHours, 0);
  const termAverage =
    totalCredits === 0
      ? null
      : classes.reduce((sum, result) => sum + result.percentage * result.creditHours, 0) /
        totalCredits;
  const hasCompleteGpa = classes.length > 0 && classes.every((result) => result.gpaPoints !== null);
  const termGpa =
    totalCredits === 0 || !hasCompleteGpa
      ? null
      : classes.reduce((sum, result) => sum + result.gpaPoints! * result.creditHours, 0) /
        totalCredits;

  return { term_gpa: termGpa, term_average_percentage: termAverage, total_credits: totalCredits };
}

/** The published term summary row a snapshot/report reads, or null when none is materialized yet. */
export async function queryStudentTermSummary(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<TermSummaryRow | null> {
  const [summary] = await tx<TermSummaryRow[]>`
    SELECT term_gpa, term_average_percentage, total_credits, calculated_at
    FROM app.student_term_summaries
    WHERE school_id = ${schoolId}::uuid
      AND student_id = ${studentId}::uuid
      AND academic_term_id = ${termId}::uuid
  `;
  return summary ?? null;
}

/**
 * A classwork grade ready to show: the raw score out of its maximum, its percentage, the letter
 * from `boundaries` (the academic setup's scale when there is one) and, under the setup, pass/fail
 * against the subject's pass percentage with the subject's rounding.
 */
export function classworkDisplay(
  score: number | null,
  maxScore: number,
  boundaries: readonly GradeBoundary[],
  context: SetupContext | undefined,
): GradeDisplay {
  return displayMark(
    { status: score === null ? "pending" : "graded", score, maxMarks: maxScore },
    {
      rounding: context?.rounding ?? { decimals: 2, mode: "half_up" },
      scale: boundaries.map((boundary) => ({
        label: boundary.label,
        minPercentage: boundary.min,
        gpaPoints: boundary.gpa_points,
      })),
      passPercentage: context?.passPercentage ?? null,
    },
  );
}
