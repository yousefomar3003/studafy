import { calculateDescriptiveResult } from "./descriptive";
import { DEFAULT_DIPLOMA_CONFIG, calculateDiplomaResult } from "./diploma";
import { atLeast, matchBand, roundTo } from "./rounding";

import type { DiplomaCoreInput, DiplomaResult } from "./diploma";
import type {
  AssessmentOutcome,
  CategoryOutcome,
  EngineAssessment,
  EngineCategory,
  FailReason,
  MarkInput,
  OverallPolicy,
  OverallResult,
  PeriodOutcome,
  ResultDisplay,
  SubjectGradingConfig,
  SubjectOutcomeForOverall,
  SubjectResult,
} from "./types";

interface MarkPair {
  original?: MarkInput;
  retake?: MarkInput;
}

function indexMarks(marks: readonly MarkInput[]): Map<string, MarkPair> {
  const byAssessment = new Map<string, MarkPair>();
  for (const mark of marks) {
    const pair = byAssessment.get(mark.assessmentId) ?? {};
    if (mark.attempt === 2) pair.retake = mark;
    else pair.original = mark;
    byAssessment.set(mark.assessmentId, pair);
  }
  return byAssessment;
}

function percentOf(mark: MarkInput, assessment: EngineAssessment): number {
  return ((mark.score ?? 0) / assessment.maxMarks) * 100;
}

/**
 * How one assessment counts, after the school's missing-mark, absence and retake policies.
 *
 *  - No mark yet: an optional assessment is left out; a mandatory one is `missing` (the result
 *    stays incomplete) unless the school's policy says a missing mark is a zero.
 *  - Excused / not applicable: left out, and its weight goes to the other assessments.
 *  - Absent: a zero or `missing`, per the absence policy.
 *  - A graded retake replaces, beats, or (capped) partly replaces the original percentage.
 */
export function resolveAssessment(
  assessment: EngineAssessment,
  pair: MarkPair | undefined,
  config: SubjectGradingConfig,
): AssessmentOutcome {
  const base = {
    assessmentId: assessment.id,
    name: assessment.name,
    maxMarks: assessment.maxMarks,
  };
  const counted = (
    percentage: number,
    usedRetake: boolean,
    state: "counted" | "defaulted_zero",
  ) => ({
    ...base,
    state,
    percentage,
    points: (percentage / 100) * assessment.maxMarks,
    usedRetake,
  });
  const notCounted = (state: "excluded" | "missing") => ({
    ...base,
    state,
    percentage: null,
    points: null,
    usedRetake: false,
  });

  const original = pair?.original;
  const retake =
    config.retakePolicy !== "none" && pair?.retake?.status === "graded" ? pair.retake : undefined;

  let originalPercentage: number | null;
  let defaulted = false;
  if (!original) {
    if (retake) return counted(percentOf(retake, assessment), true, "counted");
    if (!assessment.mandatory) return notCounted("excluded");
    if (config.missingPolicy === "zero") return counted(0, false, "defaulted_zero");
    return notCounted("missing");
  }
  switch (original.status) {
    case "excused":
    case "not_applicable":
      return notCounted("excluded");
    case "absent":
      if (config.absentPolicy === "zero" || retake) {
        originalPercentage = 0;
        defaulted = true;
      } else {
        return notCounted("missing");
      }
      break;
    case "graded":
      originalPercentage = percentOf(original, assessment);
      break;
  }

  if (!retake) {
    return counted(originalPercentage, false, defaulted ? "defaulted_zero" : "counted");
  }

  const retakePercentage = percentOf(retake, assessment);
  let effective: number;
  switch (config.retakePolicy) {
    case "replace":
      effective = retakePercentage;
      break;
    case "highest":
      effective = Math.max(originalPercentage, retakePercentage);
      break;
    case "capped":
      effective = Math.max(
        originalPercentage,
        Math.min(retakePercentage, config.retakeCapPercentage ?? 100),
      );
      break;
    default:
      effective = originalPercentage;
  }
  return counted(effective, effective !== originalPercentage, "counted");
}

/** One category's percentage for one period (a term, or `null` for an annual-scope category). */
export function calculateCategory(
  category: EngineCategory,
  termId: string | null,
  config: SubjectGradingConfig,
  marks: Map<string, MarkPair>,
): CategoryOutcome {
  const items = config.assessments.filter(
    (assessment) => assessment.categoryId === category.id && assessment.termId === termId,
  );
  const outcomes = items.map((assessment) =>
    resolveAssessment(assessment, marks.get(assessment.id), config),
  );

  const counted = outcomes.filter(
    (outcome) => outcome.state === "counted" || outcome.state === "defaulted_zero",
  );
  if (category.dropLowest > 0 && counted.length > category.dropLowest) {
    const dropped = [...counted]
      .sort((a, b) => a.percentage! - b.percentage! || a.assessmentId.localeCompare(b.assessmentId))
      .slice(0, category.dropLowest);
    for (const outcome of dropped) outcome.state = "dropped";
  }

  const used = outcomes.filter(
    (outcome) => outcome.state === "counted" || outcome.state === "defaulted_zero",
  );
  const missing = outcomes.some((outcome) => outcome.state === "missing");

  let percentage: number | null = null;
  if (used.length > 0) {
    if (category.aggregation === "total_points") {
      const points = used.reduce((total, outcome) => total + outcome.points!, 0);
      const max = used.reduce((total, outcome) => total + outcome.maxMarks, 0);
      percentage = (points / max) * 100;
    } else {
      const weightOf = (outcome: AssessmentOutcome) =>
        items.find((assessment) => assessment.id === outcome.assessmentId)!.weight;
      const weighted = used.reduce(
        (total, outcome) => total + outcome.percentage! * weightOf(outcome),
        0,
      );
      const weights = used.reduce((total, outcome) => total + weightOf(outcome), 0);
      percentage = weighted / weights;
    }
  }

  return {
    categoryId: category.id,
    name: category.name,
    kind: category.kind,
    scope: category.scope,
    termId,
    weight: category.weight,
    percentage,
    empty: used.length === 0 && !missing,
    incomplete: missing,
    assessments: outcomes,
  };
}

/**
 * Weighted mean of components that have something to show. A component with no gradeable work
 * (everything excused) drops out and its weight is spread over the rest; a component that is
 * merely incomplete still contributes its partial percentage to the provisional figure.
 */
function weightedMean(components: { percentage: number | null; weight: number }[]): number | null {
  const usable = components.filter(
    (component) => component.percentage !== null && component.weight > 0,
  );
  const weights = usable.reduce((total, component) => total + component.weight, 0);
  if (weights === 0) return null;
  return (
    usable.reduce((total, component) => total + component.percentage! * component.weight, 0) /
    weights
  );
}

function pointsPercentage(categories: readonly CategoryOutcome[]): number | null {
  let points = 0;
  let max = 0;
  for (const category of categories) {
    for (const outcome of category.assessments) {
      if (outcome.state === "counted" || outcome.state === "defaulted_zero") {
        points += outcome.points!;
        max += outcome.maxMarks;
      }
    }
  }
  return max === 0 ? null : (points / max) * 100;
}

function calculatePeriod(
  termId: string,
  config: SubjectGradingConfig,
  marks: Map<string, MarkPair>,
): PeriodOutcome {
  const categories = config.categories
    .filter((category) => category.scope === "term")
    .map((category) => calculateCategory(category, termId, config, marks));
  const provisional =
    config.method === "total_points"
      ? pointsPercentage(categories)
      : weightedMean(
          categories.map((category) => ({
            percentage: category.percentage,
            weight: category.weight ?? 0,
          })),
        );
  const incomplete = categories.some((category) => category.incomplete);
  return {
    termId,
    provisionalPercentage: provisional,
    percentage: incomplete || provisional === null ? null : roundTo(provisional, config.rounding),
    incomplete,
    categories,
  };
}

/**
 * A subject's grade for one term (`options.termId`) or for the whole year (the default).
 *
 * Weighted method:
 *   category % = weighted mean (or points share) of its assessment percentages
 *   term %     = sum(category % x category weight) / sum(weights of categories with work)
 *   annual %   = sum(term % x term weight + annual category % x its weight) / sum(weights used)
 * Total-points method:
 *   % = sum(points earned) / sum(maximum points) over every counted assessment in scope
 *
 * The rounded percentage, marks and pass/fail exist only when the result is complete. A preview of
 * an incomplete result is `provisionalPercentage`, never `percentage`.
 *
 * `soFar`: a provisional result over the marks given (for a family before results are finalized).
 * Assessments still without a mark do not make it incomplete and are left out of the percentage
 * (they stay listed in `missingAssessments`); a final exam not yet marked is not held against the
 * student. It is complete as soon as anything counts, and is never a final grade.
 */
export function calculateSubjectResult(
  config: SubjectGradingConfig,
  marks: readonly MarkInput[],
  options: { termId?: string | null; soFar?: boolean } = {},
): SubjectResult {
  const indexed = indexMarks(marks);
  const termId = options.termId ?? null;
  if (config.method === "descriptive") return calculateDescriptiveResult(config, indexed, termId);

  let provisional: number | null;
  let terms: PeriodOutcome[];
  let annualCategories: CategoryOutcome[] = [];

  if (termId !== null) {
    const period = calculatePeriod(termId, config, indexed);
    terms = [period];
    provisional = period.provisionalPercentage;
  } else {
    const countedTerms =
      config.method === "total_points"
        ? config.terms
        : config.terms.filter((term) => term.weight > 0);
    terms = [...countedTerms]
      .sort((a, b) => a.sequence - b.sequence)
      .map((term) => calculatePeriod(term.termId, config, indexed));
    annualCategories = config.categories
      .filter((category) => category.scope === "annual")
      .map((category) => calculateCategory(category, null, config, indexed));
    if (config.method === "total_points") {
      provisional = pointsPercentage([
        ...terms.flatMap((term) => term.categories),
        ...annualCategories,
      ]);
    } else {
      provisional = weightedMean([
        ...terms.map((period) => ({
          percentage: period.provisionalPercentage,
          weight: config.terms.find((term) => term.termId === period.termId)!.weight,
        })),
        ...annualCategories.map((category) => ({
          percentage: category.percentage,
          weight: category.weight ?? 0,
        })),
      ]);
    }
  }

  const allCategories = [...terms.flatMap((term) => term.categories), ...annualCategories];
  const missingAssessments = allCategories.flatMap((category) =>
    category.assessments
      .filter((outcome) => outcome.state === "missing")
      .map((outcome) => ({ assessmentId: outcome.assessmentId, name: outcome.name })),
  );
  const incomplete =
    provisional === null || (missingAssessments.length > 0 && options.soFar !== true);

  if (incomplete) {
    return {
      status: "incomplete",
      termId,
      percentage: null,
      provisionalPercentage: provisional,
      marksObtained: null,
      maxMarks: config.maxMarks,
      gradeLabel: null,
      gpaPoints: null,
      weightedGpaPoints: null,
      passed: null,
      failReasons: [],
      missingAssessments,
      terms,
      annualCategories,
    };
  }

  const percentage = roundTo(provisional!, config.rounding);
  const marksObtained = roundTo((provisional! * config.maxMarks) / 100, config.rounding);
  const band = matchBand(percentage, config.scale);

  const failReasons: FailReason[] = [];
  if (!atLeast(percentage, config.passPercentage)) {
    failReasons.push({
      code: "BELOW_PASS_PERCENTAGE",
      required: config.passPercentage,
      actual: percentage,
    });
  }
  if (config.finalExamPassPercentage !== null) {
    for (const category of allCategories) {
      if (category.kind !== "final_exam" || category.empty) continue;
      if (options.soFar === true && category.percentage === null) continue;
      const actual =
        category.percentage === null ? null : roundTo(category.percentage, config.rounding);
      if (actual === null || !atLeast(actual, config.finalExamPassPercentage)) {
        failReasons.push({
          code: "FINAL_EXAM_BELOW_REQUIRED",
          categoryId: category.categoryId,
          required: config.finalExamPassPercentage,
          actual,
        });
      }
    }
  }

  const gpaPoints = band?.gpaPoints ?? null;
  const passed = failReasons.length === 0;
  return {
    status: "complete",
    termId,
    percentage,
    provisionalPercentage: provisional,
    marksObtained,
    maxMarks: config.maxMarks,
    gradeLabel: band?.label ?? null,
    gpaPoints,
    weightedGpaPoints: weightedGpaPoints(gpaPoints, passed, config.gpaBoost),
    passed,
    failReasons,
    missingAssessments,
    terms,
    annualCategories,
  };
}

/** Credits and boosted GPA points carry two decimals (numeric(5,2) / numeric(4,2)). */
const CREDIT_ROUNDING = { decimals: 2, mode: "half_up" } as const;

/**
 * A subject's points in the weighted GPA: its GPA points plus its boost (Honors, AP, HL...), but
 * only when it is passed; a failed subject keeps its points. Null when the subject has no boost or
 * its grade band carries no GPA points, so a weighted figure only exists where one means something.
 */
function weightedGpaPoints(
  gpaPoints: number | null,
  passed: boolean,
  boost: number | undefined,
): number | null {
  if (gpaPoints === null || boost === undefined || !(boost > 0)) return null;
  // Points and boosts have at most two decimals; keep the sum free of binary noise (3.3 + 0.5).
  return passed ? roundTo(gpaPoints + boost, CREDIT_ROUNDING) : gpaPoints;
}

/**
 * Credits attempted and earned: the credits of every complete, non-exempt subject that carries
 * credits, and of those that are passed. Unlike the average, credits are not limited to subjects
 * counted in it: a pass/fail (descriptive) subject or one left out of the average (PE, an elective)
 * still earns its credits, as in American schools. Null when no such subject carries credits, so a
 * school that does not use credits never sees a 0.
 */
function creditTotals(considered: readonly SubjectOutcomeForOverall[]): {
  creditsAttempted: number | null;
  creditsEarned: number | null;
} {
  const withCredits = considered.filter(
    (subject) => !subject.exempt && subject.credits !== null && subject.credits !== undefined,
  );
  if (withCredits.length === 0) return { creditsAttempted: null, creditsEarned: null };
  const total = (subjects: readonly SubjectOutcomeForOverall[]) =>
    roundTo(
      subjects.reduce((sum, subject) => sum + subject.credits!, 0),
      CREDIT_ROUNDING,
    );
  const complete = withCredits.filter((subject) => subject.result?.status === "complete");
  return {
    creditsAttempted: total(complete),
    creditsEarned: total(complete.filter((subject) => subject.result!.passed === true)),
  };
}

/**
 * A student's overall result across their subjects.
 *
 *  - average = sum(subject % x coefficient) / sum(coefficients), over subjects counted in the
 *    average (exempt subjects are left out). Any counted subject still incomplete makes the
 *    overall result incomplete: no average is invented from the subjects that happen to be done.
 *  - totals add each counted subject's marks obtained and maximum marks.
 *  - failures count mandatory and (chosen) elective subjects; an optional subject's result is
 *    reported but never holds a student back.
 *  - status: promoted with no failures, supplementary with up to the policy's allowance,
 *    retained beyond it.
 *  - display: the average in the grade's chosen format (see {@link resultDisplay}).
 *  - weighted GPA: for a GPA result where a counted subject has a boost, the same GPA with each
 *    boosted subject's weighted points (see {@link weightedGpa}).
 *  - credits: attempted and earned over every complete, non-exempt subject that carries credits,
 *    counted in the average or not (see {@link creditTotals}). The coefficient (`averageWeight`)
 *    still weights the average and GPA; credits are reported, not used to weight.
 *  - diploma: a `points_total` result (the IB Diploma total) adds the diploma outcome worked out
 *    from the subjects counted in the average and the student's core grades (`core`; nothing
 *    recorded when absent). Its total is the result's display value. See `diploma.ts`.
 */
export function calculateOverallResult(
  subjects: readonly SubjectOutcomeForOverall[],
  policy: OverallPolicy,
  core?: DiplomaCoreInput,
): OverallResult {
  const considered = subjects.filter((subject) => !subject.exempt);
  // A descriptive subject has no percentage, so it never counts in the average or the totals.
  const counted = considered.filter(
    (subject) => subject.includeInAverage && subject.result?.descriptive !== true,
  );
  const incompleteSubjectIds = considered
    .filter((subject) => subject.requirement !== "optional" || subject.includeInAverage)
    .filter((subject) => subject.result === null || subject.result.status !== "complete")
    .map((subject) => subject.subjectId);

  const failedSubjectIds = considered
    .filter((subject) => subject.requirement !== "optional")
    .filter((subject) => subject.result?.passed === false)
    .map((subject) => subject.subjectId);
  const diploma = diplomaFor(counted, policy, core);

  if (incompleteSubjectIds.length > 0) {
    return {
      status: "incomplete",
      averagePercentage: null,
      totalObtained: null,
      totalMax: null,
      gradeLabel: null,
      display: null,
      weightedGpa: null,
      ...creditTotals(considered),
      subjectsFailed: failedSubjectIds.length,
      failedSubjectIds,
      incompleteSubjectIds,
      academicStatus: "incomplete",
      ...(diploma ? { diploma } : {}),
    };
  }

  const coefficients = counted.reduce((total, subject) => total + subject.averageWeight, 0);
  const average =
    coefficients === 0
      ? null
      : roundTo(
          counted.reduce(
            (total, subject) => total + subject.result!.percentage! * subject.averageWeight,
            0,
          ) / coefficients,
          policy.rounding,
        );
  const totalObtained =
    counted.length === 0
      ? null
      : roundTo(
          counted.reduce((total, subject) => total + subject.result!.marksObtained!, 0),
          policy.rounding,
        );
  const totalMax =
    counted.length === 0
      ? null
      : counted.reduce((total, subject) => total + subject.result!.maxMarks, 0);
  const band = average !== null && policy.scale ? matchBand(average, policy.scale) : null;

  const failed = failedSubjectIds.length;
  const display = resultDisplay(counted, average, policy, diploma);
  return {
    status: "complete",
    averagePercentage: average,
    totalObtained,
    totalMax,
    gradeLabel: band?.label ?? null,
    display,
    weightedGpa: weightedGpa(counted, display, policy),
    ...creditTotals(considered),
    subjectsFailed: failed,
    failedSubjectIds,
    incompleteSubjectIds,
    academicStatus:
      failed === 0
        ? "promoted"
        : failed <= policy.maxFailedSubjectsForSupplementary
          ? "supplementary"
          : "retained",
    ...(diploma ? { diploma } : {}),
  };
}

/** The diploma outcome of a `points_total` result; undefined for every other format. */
function diplomaFor(
  counted: readonly SubjectOutcomeForOverall[],
  policy: OverallPolicy,
  core: DiplomaCoreInput | undefined,
): DiplomaResult | undefined {
  if (policy.resultFormat?.format !== "points_total") return undefined;
  return calculateDiplomaResult(
    counted.map((subject) => ({
      subjectId: subject.subjectId,
      points: subject.result?.status === "complete" ? (subject.result.gpaPoints ?? null) : null,
      level: subject.courseLevel ?? null,
    })),
    core ?? { tok: null, ee: null, casComplete: null },
    policy.diploma ?? DEFAULT_DIPLOMA_CONFIG,
    policy.resultFormat.max,
  );
}

/**
 * The final result in the grade's chosen format.
 *
 *  - percentage  the average itself, out of 100.
 *  - out_of      average x max / 100, rounded like the average (16.5 out of 20 for 82.5%).
 *  - gpa         sum(subject GPA points x coefficient) / sum(coefficients) over the subjects
 *                counted in the average. A counted subject whose grade band carries no GPA points
 *                makes the GPA null rather than an average of the rest; the publish check warns
 *                about such a scale before results exist.
 *  - points_total the diploma total (`diploma.total`); null while it is pending.
 */
export function resultDisplay(
  counted: readonly SubjectOutcomeForOverall[],
  average: number | null,
  policy: OverallPolicy,
  diploma?: DiplomaResult,
): ResultDisplay {
  const format = policy.resultFormat ?? { format: "percentage", max: 100 };
  if (format.format === "points_total") {
    return { format: "points_total", value: diploma?.total ?? null, max: format.max };
  }
  if (format.format === "percentage") {
    return { format: "percentage", value: average, max: 100 };
  }
  if (format.format === "out_of") {
    return {
      format: "out_of",
      value: average === null ? null : roundTo((average * format.max) / 100, policy.rounding),
      max: format.max,
    };
  }
  const coefficients = counted.reduce((total, subject) => total + subject.averageWeight, 0);
  const missingPoints = counted.some(
    (subject) => subject.result?.gpaPoints === null || subject.result?.gpaPoints === undefined,
  );
  const value =
    coefficients === 0 || missingPoints
      ? null
      : roundTo(
          counted.reduce(
            (total, subject) => total + subject.result!.gpaPoints! * subject.averageWeight,
            0,
          ) / coefficients,
          policy.rounding,
        );
  return { format: "gpa", value, max: format.max };
}

/**
 * The weighted GPA beside a GPA result: the same weighted mean as {@link resultDisplay}'s GPA, over
 * the same subjects and coefficients, with each boosted subject's weighted points in place of its
 * points. Null unless the result is a GPA, the GPA itself could be worked out and at least one
 * counted subject has a boost.
 */
function weightedGpa(
  counted: readonly SubjectOutcomeForOverall[],
  display: ResultDisplay,
  policy: OverallPolicy,
): number | null {
  if (display.format !== "gpa" || display.value === null) return null;
  const boosted = counted.some(
    (subject) =>
      subject.result?.weightedGpaPoints !== null && subject.result?.weightedGpaPoints !== undefined,
  );
  if (!boosted) return null;
  const coefficients = counted.reduce((total, subject) => total + subject.averageWeight, 0);
  return roundTo(
    counted.reduce(
      (total, subject) =>
        total +
        (subject.result!.weightedGpaPoints ?? subject.result!.gpaPoints!) * subject.averageWeight,
      0,
    ) / coefficients,
    policy.rounding,
  );
}
