import {
  displayMark,
  displayOverallResult,
  displayPeriodResult,
  displaySubjectResult,
  resolveAssessment,
} from "@studafy/grading-engine";

import { programResultFormat } from "./engine-config";

import type { ConfigSnapshot, LoadedConfig, ProgramRow } from "./engine-config";
import type {
  AbsentPolicy,
  GradeBand,
  GradeDisplay,
  MarkStatus,
  RetakePolicy,
  ResultDisplay,
  ResultFormat,
  RoundingMode,
  RoundingRule,
  SubjectGradingConfig,
  SubjectResult,
} from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/**
 * The academic setup's display rules, for the ready-to-show `display` objects every marks,
 * results and recent-grades response carries (see `display.ts` in @studafy/grading-engine).
 *
 * Live rules come from the subject's configuration and its grade's program (for marks and
 * previews); a finalized result's come from its config snapshot, so a result always reads with the
 * rules it was finalized under. Every table read here is readable by anyone in the school
 * (tenant-scoped, no role narrowing), so students and parents get the same rules staff do.
 */

/** One subject configuration's rules for showing its marks and results. */
export interface SubjectDisplayContext {
  configId: string;
  academicYearId: string;
  gradeLevelId: string;
  subjectId: string;
  rounding: RoundingRule;
  scale: GradeBand[];
  passPercentage: number;
  finalExamPassPercentage: number | null;
  absentPolicy: AbsentPolicy;
  retakePolicy: RetakePolicy;
  retakeCapPercentage: number | null;
  descriptive: boolean;
  /** The grade's result format and average rounding. */
  resultFormat: ResultFormat;
  averageRounding: RoundingRule;
}

interface ContextRow {
  id: string;
  academic_year_id: string;
  grade_level_id: string;
  subject_id: string;
  grading_method: "weighted" | "total_points" | "descriptive";
  pass_percentage: string;
  final_exam_pass_percentage: string | null;
  rounding_decimals: number;
  rounding_mode: RoundingMode;
  absent_policy: AbsentPolicy;
  retake_policy: RetakePolicy;
  retake_cap_percentage: string | null;
  scale_id: string | null;
  result_format: ProgramRow["result_format"] | null;
  result_scale_max: number | null;
  average_rounding_decimals: number | null;
  average_rounding_mode: RoundingMode | null;
}

const DEFAULT_ROUNDING: RoundingRule = { decimals: 2, mode: "half_up" };

/** Bands of the given scales, highest first, keyed by scale id. */
export async function loadScaleBands(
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
    const band: GradeBand = {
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

/** The display rules of the given subject configurations, keyed by config id. */
export async function loadSubjectDisplayContexts(
  tx: TransactionSql,
  schoolId: string,
  configIds: readonly string[],
): Promise<Map<string, SubjectDisplayContext>> {
  const ids = [...new Set(configIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx<ContextRow[]>`
    SELECT config.id, config.academic_year_id, config.grade_level_id, config.subject_id,
           config.grading_method, config.pass_percentage, config.final_exam_pass_percentage,
           config.rounding_decimals, config.rounding_mode, config.absent_policy,
           config.retake_policy, config.retake_cap_percentage,
           coalesce(config.grade_scale_id, program.grade_scale_id) AS scale_id,
           program.result_format, program.result_scale_max::float8 AS result_scale_max,
           program.average_rounding_decimals, program.average_rounding_mode
    FROM app.subject_configs AS config
    LEFT JOIN app.grade_programs AS program
      ON program.school_id = config.school_id
     AND program.academic_year_id = config.academic_year_id
     AND program.grade_level_id = config.grade_level_id
    WHERE config.school_id = ${schoolId}::uuid AND config.id = ANY (${ids}::uuid[])
  `;
  const scales = await loadScaleBands(
    tx,
    schoolId,
    rows.flatMap((row) => (row.scale_id ? [row.scale_id] : [])),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        configId: row.id,
        academicYearId: row.academic_year_id,
        gradeLevelId: row.grade_level_id,
        subjectId: row.subject_id,
        rounding: { decimals: row.rounding_decimals, mode: row.rounding_mode },
        scale: row.scale_id ? (scales.get(row.scale_id) ?? []) : [],
        passPercentage: Number(row.pass_percentage),
        finalExamPassPercentage:
          row.final_exam_pass_percentage === null ? null : Number(row.final_exam_pass_percentage),
        absentPolicy: row.absent_policy,
        retakePolicy: row.retake_policy,
        retakeCapPercentage:
          row.retake_cap_percentage === null ? null : Number(row.retake_cap_percentage),
        descriptive: row.grading_method === "descriptive",
        resultFormat:
          row.result_format === null
            ? { format: "percentage", max: 100 }
            : programResultFormat({
                result_format: row.result_format,
                result_scale_max: row.result_scale_max,
              }),
        averageRounding:
          row.average_rounding_decimals === null || row.average_rounding_mode === null
            ? DEFAULT_ROUNDING
            : { decimals: row.average_rounding_decimals, mode: row.average_rounding_mode },
      },
    ]),
  );
}

/** The display rules of a config already loaded for the engine, with its grade's program. */
export function contextFromLoaded(
  loaded: LoadedConfig,
  program: Pick<
    ProgramRow,
    "result_format" | "result_scale_max" | "average_rounding_decimals" | "average_rounding_mode"
  >,
): SubjectDisplayContext {
  const { config } = loaded;
  return {
    configId: config.id,
    academicYearId: config.academic_year_id,
    gradeLevelId: config.grade_level_id,
    subjectId: config.subject_id,
    rounding: { decimals: config.rounding_decimals, mode: config.rounding_mode },
    scale: loaded.scale,
    passPercentage: Number(config.pass_percentage),
    finalExamPassPercentage:
      config.final_exam_pass_percentage === null ? null : Number(config.final_exam_pass_percentage),
    absentPolicy: config.absent_policy,
    retakePolicy: config.retake_policy,
    retakeCapPercentage:
      config.retake_cap_percentage === null ? null : Number(config.retake_cap_percentage),
    descriptive: config.grading_method === "descriptive",
    resultFormat: programResultFormat(program),
    averageRounding: {
      decimals: program.average_rounding_decimals,
      mode: program.average_rounding_mode,
    },
  };
}

/**
 * The pass mark one assessment is held to: the subject's final exam pass percentage for a final
 * exam when the subject sets one, its pass percentage otherwise.
 */
export function assessmentPassPercentage(
  context: Pick<
    SubjectDisplayContext,
    "passPercentage" | "finalExamPassPercentage" | "descriptive"
  >,
  categoryKind: string,
): number | null {
  if (context.descriptive) return null;
  if (categoryKind === "final_exam" && context.finalExamPassPercentage !== null) {
    return context.finalExamPassPercentage;
  }
  return context.passPercentage;
}

/** One recorded mark (or a missing one: status `pending`) under its subject's rules. */
export function markDisplayFor(
  context: SubjectDisplayContext,
  mark: {
    status: MarkStatus | "pending";
    score: number | null;
    maxMarks: number;
    categoryKind: string;
    descriptorLabel?: string | null;
    descriptorNotAchieved?: boolean | null;
  },
): GradeDisplay {
  return displayMark(
    {
      status: mark.status,
      score: mark.score,
      maxMarks: mark.maxMarks,
      descriptorLabel: mark.descriptorLabel ?? null,
      descriptorNotAchieved: mark.descriptorNotAchieved ?? null,
    },
    {
      rounding: context.rounding,
      scale: context.scale,
      passPercentage: assessmentPassPercentage(context, mark.categoryKind),
      absentPolicy: context.absentPolicy,
    },
  );
}

interface AttemptInput {
  attempt: number;
  status: MarkStatus;
  score: number | null;
  descriptorLabel?: string | null;
  descriptorNotAchieved?: boolean | null;
}

/**
 * The attempt of an assessment that counts, ready to show: the engine's retake rule
 * (`resolveAssessment`) decides between the original and a graded retake -- replaced, the higher
 * of the two, or the retake capped -- exactly as the subject's result counts it. Without a counted
 * retake it is the original attempt as recorded (absent, excused...).
 */
export function effectiveMarkDisplay(
  context: SubjectDisplayContext,
  assessment: { id: string; name: string; maxMarks: number; categoryKind: string },
  attempts: readonly AttemptInput[],
): GradeDisplay {
  const original = attempts.find((attempt) => attempt.attempt !== 2);
  const retake = attempts.find((attempt) => attempt.attempt === 2);
  const shown = (attempt: AttemptInput | undefined) =>
    markDisplayFor(context, {
      status: attempt?.status ?? "pending",
      score: attempt?.score ?? null,
      maxMarks: assessment.maxMarks,
      categoryKind: assessment.categoryKind,
      descriptorLabel: attempt?.descriptorLabel ?? null,
      descriptorNotAchieved: attempt?.descriptorNotAchieved ?? null,
    });
  if (
    context.descriptive ||
    context.retakePolicy === "none" ||
    retake?.status !== "graded" ||
    retake.score === null
  ) {
    return shown(original ?? retake);
  }
  // Only the retake fields of the engine config matter to resolveAssessment.
  const rules = {
    retakePolicy: context.retakePolicy,
    retakeCapPercentage: context.retakeCapPercentage,
    missingPolicy: "incomplete",
    absentPolicy: context.absentPolicy,
  } as SubjectGradingConfig;
  const toInput = (attempt: AttemptInput, number: 1 | 2) => ({
    assessmentId: assessment.id,
    attempt: number,
    status: attempt.status,
    score: attempt.score,
  });
  const outcome = resolveAssessment(
    {
      id: assessment.id,
      categoryId: "",
      termId: null,
      name: assessment.name,
      maxMarks: assessment.maxMarks,
      weight: 1,
      mandatory: true,
    },
    { ...(original ? { original: toInput(original, 1) } : {}), retake: toInput(retake, 2) },
    rules,
  );
  if (outcome.points === null) return shown(original);
  return markDisplayFor(context, {
    status: "graded",
    score: outcome.points,
    maxMarks: assessment.maxMarks,
    categoryKind: assessment.categoryKind,
  });
}

/** A live engine result (mark sheet preview, teacher's student page) under the live rules. */
export function liveSubjectDisplay(
  context: Pick<SubjectDisplayContext, "rounding" | "scale" | "resultFormat">,
  result: SubjectResult,
  exempt = false,
): GradeDisplay {
  return displaySubjectResult(
    {
      status: exempt ? "exempt" : result.status,
      percentage: result.percentage,
      provisionalPercentage: result.provisionalPercentage,
      gradeLabel: result.gradeLabel,
      gpaPoints: result.gpaPoints,
      passed: result.passed,
      descriptive: result.descriptive === true,
      descriptorLabel: result.descriptor?.label ?? null,
    },
    { resultFormat: context.resultFormat, rounding: context.rounding, scale: context.scale },
  );
}

/** One term (or the annual period) of a live engine result under the live rules. */
export function livePeriodDisplay(
  context: Pick<SubjectDisplayContext, "rounding" | "scale" | "resultFormat" | "passPercentage">,
  period: { percentage: number | null; provisionalPercentage: number | null; incomplete: boolean },
): GradeDisplay {
  return displayPeriodResult(period, {
    resultFormat: context.resultFormat,
    rounding: context.rounding,
    scale: context.scale,
    passPercentage: context.passPercentage,
  });
}

/**
 * A snapshot's display rules. Snapshots are stored JSON: one written by an older version (or a
 * hand-seeded one) may lack parts, which fall back to the engine's defaults.
 */
function snapshotRules(snapshot: ConfigSnapshot | undefined): {
  resultFormat: ResultFormat;
  rounding: RoundingRule;
  averageRounding: RoundingRule;
  scale: GradeBand[];
  passPercentage: number;
  hasFormat: boolean;
} {
  const stored = snapshot as Partial<ConfigSnapshot> | undefined;
  const format = stored?.program?.result_format ?? null;
  return {
    resultFormat: format ?? { format: "percentage", max: 100 },
    rounding: stored?.engine?.rounding ?? DEFAULT_ROUNDING,
    averageRounding: stored?.program?.rounding ?? DEFAULT_ROUNDING,
    scale: stored?.engine?.scale ?? [],
    // The subject pass mark's column default.
    passPercentage: stored?.engine?.passPercentage ?? 50,
    hasFormat: format !== null,
  };
}

/** A finalized subject result under the rules its snapshot was finalized with. */
export function storedSubjectDisplay(
  snapshot: ConfigSnapshot,
  subject: {
    status: "complete" | "incomplete" | "exempt";
    percentage: number | null;
    grade_label: string | null;
    gpa_points: number | null;
    passed: boolean | null;
    is_descriptive: boolean;
  },
  provisionalPercentage: number | null = null,
): GradeDisplay {
  return displaySubjectResult(
    {
      status: subject.status,
      percentage: subject.percentage,
      provisionalPercentage,
      gradeLabel: subject.grade_label,
      gpaPoints: subject.gpa_points,
      passed: subject.passed,
      descriptive: subject.is_descriptive,
    },
    snapshotRules(snapshot),
  );
}

/** One term of a finalized subject result, under the rules it was finalized with. */
export function storedPeriodDisplay(
  snapshot: ConfigSnapshot,
  period: {
    percentage: number | null;
    provisionalPercentage?: number | null;
    incomplete?: boolean;
  },
): GradeDisplay {
  return displayPeriodResult(
    {
      percentage: period.percentage,
      provisionalPercentage: period.provisionalPercentage ?? null,
      incomplete: period.incomplete ?? period.percentage === null,
    },
    snapshotRules(snapshot),
  );
}

/** An overall result, with the grade's average rounding and format. */
export function overallDisplay(
  result: {
    status: "complete" | "incomplete";
    average_percentage: number | null;
    result_display: ResultDisplay | null;
    grade_label: string | null;
    academic_status: "promoted" | "supplementary" | "retained" | "incomplete";
  },
  rules: { rounding: RoundingRule; resultFormat?: ResultFormat },
): GradeDisplay {
  return displayOverallResult(
    {
      status: result.status,
      averagePercentage: result.average_percentage,
      display: result.result_display,
      gradeLabel: result.grade_label,
      academicStatus: result.academic_status,
    },
    rules,
  );
}

/** A finalized result's overall rules, from any of its subjects' snapshots. */
export function snapshotOverallRules(snapshot: ConfigSnapshot | undefined): {
  rounding: RoundingRule;
  resultFormat?: ResultFormat;
} {
  const rules = snapshotRules(snapshot);
  return {
    rounding: rules.averageRounding,
    ...(rules.hasFormat ? { resultFormat: rules.resultFormat } : {}),
  };
}
