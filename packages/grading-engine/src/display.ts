import { atLeast, matchBand, roundTo } from "./rounding";

import type {
  AbsentPolicy,
  AcademicStatus,
  GradeBand,
  MarkStatus,
  ResultDisplay,
  ResultFormat,
  ResultFormatKind,
  RoundingRule,
} from "./types";

/**
 * Ready-to-show marks: the one formatter every screen's number goes through.
 *
 * A mark, a subject result and an overall result each come out as a {@link GradeDisplay}: the
 * number on the scale the school chose, its maximum, the percentage behind it, the text to print,
 * the letter or descriptor, pass/fail, and a tone for colouring. The apps print `text` and colour
 * by `tone` instead of formatting numbers or guessing thresholds themselves, so a mark reads the
 * same on the mark sheet, the teacher's student page, the family's app and the report card.
 *
 * The shape is the API's wire shape (snake_case), and a superset of {@link ResultDisplay}: an
 * overall result's `format`, `value` and `max` mean exactly what they mean there.
 *
 * Which scale the number is on:
 *  - a single mark: the raw mark out of the assessment's maximum (`format: "marks"`, "8 / 10");
 *  - a subject result: the grade's result format (#411, as the teacher's student page shows it):
 *    a percentage, the percentage rescaled to the grade's out-of maximum (82.5% out of 20 is
 *    16.5), the subject's GPA points out of the grade's GPA maximum, or for an IB Diploma grade
 *    (points_total) the subject's points out of the scale's highest points (7);
 *  - an overall result: the result in the grade's format, as finalized.
 * A descriptive subject (or a mark given as a descriptor) is `format: "descriptor"` with no number.
 *
 * Text is locale-neutral (ASCII digits, "." for decimals) and keeps at most the configured number
 * of decimals, rounded by the configured mode, with trailing zeros dropped ("16.5", not "16.500");
 * `decimals` tells a client that wants to pad or localise how many the school keeps.
 */

export type GradeDisplayFormat = ResultFormatKind | "marks" | "descriptor";

/**
 * Where the value stands:
 *  - pass / fail: a complete result (or a graded mark) against the pass mark;
 *  - supplementary: an overall result with up to the allowed number of failed subjects;
 *  - incomplete: a result still missing required marks (its value, if any, is provisional);
 *  - absent: a mark the student was absent for (a zero only when the absence policy says so);
 *  - excused / not_applicable: a mark that does not count;
 *  - pending: no mark yet;
 *  - exempt: the student does not take the subject;
 *  - none: a value with no pass/fail of its own (a cumulative average, a ranking value).
 */
export type GradeDisplayStatus =
  | "pass"
  | "fail"
  | "supplementary"
  | "incomplete"
  | "absent"
  | "excused"
  | "not_applicable"
  | "pending"
  | "exempt"
  | "none";

/** How to colour it: pass green, fail red, incomplete or supplementary amber, otherwise neutral. */
export type GradeDisplayTone = "success" | "warning" | "danger" | "neutral";

export interface GradeDisplay {
  format: GradeDisplayFormat;
  /** The number on the scale above, rounded by the school's rule; null when there is none. */
  value: number | null;
  /** The scale's maximum; null for a descriptor. */
  max: number | null;
  /** The percentage behind the value, rounded by the same rule; null when there is none. */
  percentage: number | null;
  /** Decimal places the school keeps for this number. */
  decimals: number;
  /** What to print: "16.5 / 20", "82.5%", "3.3 / 4", "Excellent"; null when there is nothing. */
  text: string | null;
  /** The percentage as text ("82.5%"); null when there is none. */
  percentage_text: string | null;
  /** The grade scale's letter (or band name) for the percentage, or the descriptor's label. */
  label: string | null;
  /** The grade band's GPA points; null when the band has none or there is no band. */
  gpa_points: number | null;
  status: GradeDisplayStatus;
  /** True passed, false failed, null not decided (incomplete, pending, excused...). */
  passed: boolean | null;
  /** True when the value is a preview over the marks so far, not a final result. */
  provisional: boolean;
  tone: GradeDisplayTone;
}

const DEFAULT_ROUNDING: RoundingRule = { decimals: 2, mode: "half_up" };
const PERCENTAGE: ResultFormat = { format: "percentage", max: 100 };

/**
 * A number rounded by the school's rule, as text: at most `rule.decimals` decimals, trailing zeros
 * dropped. Locale-neutral.
 */
export function formatGradeNumber(value: number, rule: RoundingRule): string {
  const fixed = roundTo(value, rule).toFixed(rule.decimals);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

function textOf(
  format: GradeDisplayFormat,
  value: number | null,
  max: number | null,
  rule: RoundingRule,
): string | null {
  if (value === null) return null;
  if (format === "percentage") return `${formatGradeNumber(value, rule)}%`;
  return max === null
    ? formatGradeNumber(value, rule)
    : `${formatGradeNumber(value, rule)} / ${formatGradeNumber(max, rule)}`;
}

function toneOf(status: GradeDisplayStatus): GradeDisplayTone {
  switch (status) {
    case "pass":
      return "success";
    case "fail":
      return "danger";
    case "supplementary":
    case "incomplete":
      return "warning";
    default:
      return "neutral";
  }
}

function percentageText(percentage: number | null, rule: RoundingRule): string | null {
  return percentage === null ? null : `${formatGradeNumber(percentage, rule)}%`;
}

/** The highest GPA points on a scale: an IB subject's maximum (7). */
function scalePointsMax(scale: readonly GradeBand[] | undefined): number | null {
  const points = (scale ?? []).flatMap((band) => (band.gpaPoints === null ? [] : [band.gpaPoints]));
  return points.length === 0 ? null : Math.max(...points);
}

function empty(
  format: GradeDisplayFormat,
  max: number | null,
  status: GradeDisplayStatus,
  rule: RoundingRule,
): GradeDisplay {
  return {
    format,
    value: null,
    max,
    percentage: null,
    decimals: rule.decimals,
    text: null,
    percentage_text: null,
    label: null,
    gpa_points: null,
    status,
    passed: null,
    provisional: false,
    tone: toneOf(status),
  };
}

// ---------------------------------------------------------------------------
// One mark
// ---------------------------------------------------------------------------

export interface MarkDisplayInput {
  /** `pending`: no mark recorded. */
  status: MarkStatus | "pending";
  /** Raw points; null unless graded (numeric subjects). */
  score: number | null;
  /** The assessment's maximum. */
  maxMarks: number;
  /** A descriptive mark: the chosen descriptor's label and whether it is a "not achieved" one. */
  descriptorLabel?: string | null;
  descriptorNotAchieved?: boolean | null;
}

export interface MarkDisplayRules {
  rounding: RoundingRule;
  /** The subject's grade scale (its own, or the grade's); empty or absent for no letters. */
  scale?: readonly GradeBand[];
  /**
   * The pass mark this assessment is held to: the subject's pass percentage, or its final exam
   * pass percentage for a final exam when the subject sets one. Null: no pass/fail for marks.
   */
  passPercentage: number | null;
  /** An absence counts as a zero only under the `zero` policy (default: incomplete). */
  absentPolicy?: AbsentPolicy;
}

/**
 * One recorded mark, ready to show: "8 / 10", its percentage, its letter on the subject's scale and
 * whether it reaches the pass mark. An absence is a zero (and a fail) only when the subject's
 * absence policy says so; otherwise it is shown as absent with no number. Excused and not
 * applicable marks, and marks not yet recorded, carry no number and no pass/fail.
 */
export function displayMark(input: MarkDisplayInput, rules: MarkDisplayRules): GradeDisplay {
  const rule = rules.rounding;
  if (input.descriptorLabel) {
    const notAchieved = input.descriptorNotAchieved === true;
    const status: GradeDisplayStatus = notAchieved ? "fail" : "pass";
    return {
      ...empty("descriptor", null, status, rule),
      text: input.descriptorLabel,
      label: input.descriptorLabel,
      passed: !notAchieved,
    };
  }

  let score: number;
  let status: GradeDisplayStatus;
  switch (input.status) {
    case "graded":
      if (input.score === null) return empty("marks", input.maxMarks, "pending", rule);
      score = input.score;
      status = "pass";
      break;
    case "absent":
      if (rules.absentPolicy !== "zero") return empty("marks", input.maxMarks, "absent", rule);
      score = 0;
      status = "absent";
      break;
    case "excused":
    case "not_applicable":
    case "pending":
      return empty("marks", input.maxMarks, input.status, rule);
  }

  const rawPercentage = input.maxMarks > 0 ? (score / input.maxMarks) * 100 : 0;
  const percentage = roundTo(rawPercentage, rule);
  const band = rules.scale && rules.scale.length > 0 ? matchBand(percentage, rules.scale) : null;
  const passed = rules.passPercentage === null ? null : atLeast(percentage, rules.passPercentage);
  if (status === "pass") status = passed === null ? "none" : passed ? "pass" : "fail";
  const value = roundTo(score, rule);
  return {
    format: "marks",
    value,
    max: input.maxMarks,
    percentage,
    decimals: rule.decimals,
    text: textOf("marks", value, input.maxMarks, rule),
    percentage_text: percentageText(percentage, rule),
    label: band?.label ?? null,
    gpa_points: band?.gpaPoints ?? null,
    status,
    passed,
    provisional: false,
    // A zero for an absence is a fail: the status keeps the reason, the tone the outcome.
    tone: status === "absent" ? (passed === false ? "danger" : "warning") : toneOf(status),
  };
}

// ---------------------------------------------------------------------------
// One subject's result
// ---------------------------------------------------------------------------

export interface SubjectDisplayInput {
  status: "complete" | "incomplete" | "exempt";
  /** The final rounded percentage; null while incomplete. */
  percentage: number | null;
  /** The percentage over the marks so far, for an incomplete result (unrounded is fine). */
  provisionalPercentage?: number | null;
  gradeLabel: string | null;
  gpaPoints: number | null;
  passed: boolean | null;
  /** A descriptive subject: no number, its descriptor label instead. */
  descriptive?: boolean;
  /** A descriptive subject's own descriptor (when its descriptors carry points). */
  descriptorLabel?: string | null;
}

export interface SubjectDisplayRules {
  /** The grade's result format; a percentage when absent. */
  resultFormat?: ResultFormat;
  /** The subject's rounding rule. */
  rounding: RoundingRule;
  /** The subject's grade scale: letters for a provisional value, and an IB subject's maximum. */
  scale?: readonly GradeBand[];
}

/**
 * One subject's result in the grade's result format (see the module comment). An incomplete result
 * shows its provisional value (flagged `provisional`, no pass/fail); a complete one is final.
 */
export function displaySubjectResult(
  input: SubjectDisplayInput,
  rules: SubjectDisplayRules,
): GradeDisplay {
  const rule = rules.rounding;
  const format = rules.resultFormat ?? PERCENTAGE;
  if (input.status === "exempt") return empty("descriptor", null, "exempt", rule);

  const status: GradeDisplayStatus =
    input.status === "incomplete" || input.passed === null
      ? "incomplete"
      : input.passed
        ? "pass"
        : "fail";

  if (input.descriptive) {
    const label = input.descriptorLabel ?? input.gradeLabel;
    return {
      ...empty("descriptor", null, status, rule),
      text: label,
      label,
      passed: status === "incomplete" ? null : input.passed,
    };
  }

  const final = input.status === "complete" && input.percentage !== null;
  const raw = final ? input.percentage : (input.provisionalPercentage ?? null);
  const percentage = raw === null ? null : roundTo(raw, rule);
  const band =
    final || percentage === null || !rules.scale || rules.scale.length === 0
      ? null
      : matchBand(percentage, rules.scale);
  const label = final ? input.gradeLabel : (band?.label ?? null);
  const gpaPoints = final ? input.gpaPoints : (band?.gpaPoints ?? null);

  let shownFormat: GradeDisplayFormat = format.format;
  let value: number | null;
  let max: number;
  switch (format.format) {
    case "percentage":
      value = percentage;
      max = 100;
      break;
    case "out_of":
      value = percentage === null ? null : roundTo((percentage * format.max) / 100, rule);
      max = format.max;
      break;
    case "gpa":
      value = gpaPoints;
      max = format.max;
      break;
    case "points_total": {
      // One subject of an IB Diploma grade is its points on the scale (1-7), not the 45 total.
      value = gpaPoints;
      max = scalePointsMax(rules.scale) ?? 7;
      shownFormat = "gpa";
      break;
    }
  }

  return {
    format: shownFormat,
    value,
    max,
    percentage,
    decimals: rule.decimals,
    text: textOf(shownFormat, value, max, rule),
    percentage_text: percentageText(percentage, rule),
    label,
    gpa_points: gpaPoints,
    status,
    passed: status === "incomplete" ? null : input.passed,
    provisional: !final && percentage !== null,
    tone: toneOf(status),
  };
}

/**
 * One term (or the annual period) of a subject, in the grade's result format: a complete period
 * takes its letter from the subject's scale and is held to the subject's pass mark; an incomplete
 * one is provisional. The term's own grade, as the mark sheet and report card show per term.
 */
export function displayPeriodResult(
  period: {
    percentage: number | null;
    provisionalPercentage: number | null;
    incomplete: boolean;
  },
  rules: SubjectDisplayRules & { passPercentage: number },
): GradeDisplay {
  const complete = !period.incomplete && period.percentage !== null;
  const band =
    complete && rules.scale && rules.scale.length > 0
      ? matchBand(period.percentage!, rules.scale)
      : null;
  return displaySubjectResult(
    {
      status: complete ? "complete" : "incomplete",
      percentage: complete ? period.percentage : null,
      provisionalPercentage: period.provisionalPercentage,
      gradeLabel: band?.label ?? null,
      gpaPoints: band?.gpaPoints ?? null,
      passed: complete ? atLeast(period.percentage!, rules.passPercentage) : null,
    },
    rules,
  );
}

// ---------------------------------------------------------------------------
// An overall result
// ---------------------------------------------------------------------------

export interface OverallDisplayInput {
  status: "complete" | "incomplete";
  averagePercentage: number | null;
  /** The finalized result in the grade's format; null while incomplete. */
  display: ResultDisplay | null;
  gradeLabel: string | null;
  academicStatus: AcademicStatus;
}

export interface OverallDisplayRules {
  /** The grade's average rounding rule. */
  rounding: RoundingRule;
  /** The grade's result format, used for an incomplete result's empty display. */
  resultFormat?: ResultFormat;
}

const ACADEMIC_STATUS: Record<AcademicStatus, GradeDisplayStatus> = {
  promoted: "pass",
  supplementary: "supplementary",
  retained: "fail",
  incomplete: "incomplete",
};

/**
 * An overall result, ready to show: the finalized value in the grade's format ("16.5 / 20",
 * "3.25 / 4", "38 / 45", "82.5%"), its average percentage and letter, and the academic status as
 * pass (promoted), supplementary, fail (retained) or incomplete.
 */
export function displayOverallResult(
  input: OverallDisplayInput,
  rules: OverallDisplayRules,
): GradeDisplay {
  const rule = rules.rounding;
  const format = input.display ?? {
    format: (rules.resultFormat ?? PERCENTAGE).format,
    value: null,
    max: (rules.resultFormat ?? PERCENTAGE).max,
  };
  const status =
    input.status === "incomplete" ? "incomplete" : ACADEMIC_STATUS[input.academicStatus];
  return {
    format: format.format,
    value: format.value,
    max: format.max,
    percentage: input.averagePercentage,
    decimals: rule.decimals,
    text: textOf(format.format, format.value, format.max, rule),
    percentage_text: percentageText(input.averagePercentage, rule),
    label: input.gradeLabel,
    gpa_points: format.format === "gpa" ? format.value : null,
    status,
    passed: status === "pass" ? true : status === "fail" ? false : null,
    provisional: false,
    tone: toneOf(status),
  };
}

/**
 * A percentage in the grade's result format (an average not tied to one finalized result: a
 * cumulative transcript average, a ranking value). GPA and points totals cannot be derived from a
 * percentage, so those formats come back as the percentage itself.
 */
export function displayPercentageInFormat(
  percentage: number | null,
  rules: { resultFormat?: ResultFormat; rounding?: RoundingRule },
): GradeDisplay {
  const rule = rules.rounding ?? DEFAULT_ROUNDING;
  const format = rules.resultFormat ?? PERCENTAGE;
  const outOf = format.format === "out_of";
  const value =
    percentage === null
      ? null
      : outOf
        ? roundTo((percentage * format.max) / 100, rule)
        : roundTo(percentage, rule);
  const shown: GradeDisplayFormat = outOf ? "out_of" : "percentage";
  const max = outOf ? format.max : 100;
  return {
    format: shown,
    value,
    max,
    percentage: percentage === null ? null : roundTo(percentage, rule),
    decimals: rule.decimals,
    text: textOf(shown, value, max, rule),
    percentage_text: percentageText(percentage, rule),
    label: null,
    gpa_points: null,
    status: percentage === null ? "incomplete" : "none",
    passed: null,
    provisional: false,
    tone: "neutral",
  };
}
