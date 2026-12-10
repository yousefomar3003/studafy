// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  displayMark,
  displayOverallResult,
  displayPercentageInFormat,
  displayPeriodResult,
  displaySubjectResult,
  formatGradeNumber,
} from "./index";

import type { GradeBand, RoundingRule } from "./index";

const THREE_FLOOR: RoundingRule = { decimals: 3, mode: "floor" };
const TWO_HALF_UP: RoundingRule = { decimals: 2, mode: "half_up" };

/** Custom letters: Distinction / Merit / Pass / Fail, with GPA points. */
const SCALE: GradeBand[] = [
  { label: "Distinction", minPercentage: 85, gpaPoints: 4 },
  { label: "Merit", minPercentage: 70, gpaPoints: 3 },
  { label: "Pass", minPercentage: 60, gpaPoints: 2 },
  { label: "Fail", minPercentage: 0, gpaPoints: 0 },
];

describe("formatGradeNumber", () => {
  test("keeps the configured decimals, by the configured mode, without trailing zeros", () => {
    expect(formatGradeNumber(16.4999, THREE_FLOOR)).toBe("16.499");
    expect(formatGradeNumber(16.5, THREE_FLOOR)).toBe("16.5");
    expect(formatGradeNumber(20, THREE_FLOOR)).toBe("20");
    expect(formatGradeNumber(82.125, { decimals: 2, mode: "half_even" })).toBe("82.12");
    expect(formatGradeNumber(82.135, { decimals: 2, mode: "half_even" })).toBe("82.14");
    expect(formatGradeNumber(7.1, { decimals: 0, mode: "ceil" })).toBe("8");
  });
});

describe("displayMark", () => {
  const rules = { rounding: THREE_FLOOR, scale: SCALE, passPercentage: 60 };

  test("a graded mark: raw out of the assessment, percentage, letter and pass/fail", () => {
    expect(displayMark({ status: "graded", score: 13.3337, maxMarks: 20 }, rules)).toEqual({
      format: "marks",
      value: 13.333,
      max: 20,
      percentage: 66.668,
      decimals: 3,
      text: "13.333 / 20",
      percentage_text: "66.668%",
      label: "Pass",
      gpa_points: 2,
      status: "pass",
      passed: true,
      provisional: false,
      tone: "success",
    });
    const failed = displayMark({ status: "graded", score: 11, maxMarks: 20 }, rules);
    // 55% is below the 60% pass mark: a fail and red, never green.
    expect(failed).toMatchObject({ label: "Fail", status: "fail", passed: false, tone: "danger" });
  });

  test("the pass mark is the school's, not a fixed 50%", () => {
    expect(
      displayMark({ status: "graded", score: 11, maxMarks: 20 }, { ...rules, passPercentage: 50 }),
    ).toMatchObject({ passed: true, tone: "success" });
    expect(
      displayMark(
        { status: "graded", score: 11, maxMarks: 20 },
        { ...rules, passPercentage: null },
      ),
    ).toMatchObject({ passed: null, status: "none", tone: "neutral" });
  });

  test("absence follows the absence policy", () => {
    expect(displayMark({ status: "absent", score: null, maxMarks: 20 }, rules)).toMatchObject({
      status: "absent",
      value: null,
      text: null,
      passed: null,
      tone: "neutral",
    });
    expect(
      displayMark(
        { status: "absent", score: null, maxMarks: 20 },
        { ...rules, absentPolicy: "zero" },
      ),
    ).toMatchObject({ status: "absent", value: 0, text: "0 / 20", passed: false, tone: "danger" });
  });

  test("excused, not applicable and pending carry no number", () => {
    for (const status of ["excused", "not_applicable", "pending"] as const) {
      expect(displayMark({ status, score: null, maxMarks: 20 }, rules)).toMatchObject({
        status,
        value: null,
        text: null,
        passed: null,
      });
    }
  });

  test("a descriptor mark", () => {
    expect(
      displayMark(
        { status: "graded", score: null, maxMarks: 1, descriptorLabel: "Emerging" },
        { ...rules, passPercentage: null },
      ),
    ).toMatchObject({ format: "descriptor", text: "Emerging", label: "Emerging", passed: true });
    expect(
      displayMark(
        {
          status: "graded",
          score: null,
          maxMarks: 1,
          descriptorLabel: "Not yet",
          descriptorNotAchieved: true,
        },
        rules,
      ),
    ).toMatchObject({ status: "fail", tone: "danger" });
  });
});

describe("displaySubjectResult", () => {
  const complete = {
    status: "complete" as const,
    percentage: 82.5,
    gradeLabel: "Merit",
    gpaPoints: 3,
    passed: true,
  };

  test("out of 20: one subject reads 16.5 / 20 everywhere", () => {
    expect(
      displaySubjectResult(complete, {
        resultFormat: { format: "out_of", max: 20 },
        rounding: THREE_FLOOR,
        scale: SCALE,
      }),
    ).toEqual({
      format: "out_of",
      value: 16.5,
      max: 20,
      percentage: 82.5,
      decimals: 3,
      text: "16.5 / 20",
      percentage_text: "82.5%",
      label: "Merit",
      gpa_points: 3,
      status: "pass",
      passed: true,
      provisional: false,
      tone: "success",
    });
  });

  test("percentage, GPA and IB points formats", () => {
    expect(displaySubjectResult(complete, { rounding: TWO_HALF_UP }).text).toBe("82.5%");
    expect(
      displaySubjectResult(complete, {
        resultFormat: { format: "gpa", max: 4 },
        rounding: TWO_HALF_UP,
      }),
    ).toMatchObject({ format: "gpa", value: 3, max: 4, text: "3 / 4" });
    const ib: GradeBand[] = [
      { label: "7", minPercentage: 80, gpaPoints: 7 },
      { label: "1", minPercentage: 0, gpaPoints: 1 },
    ];
    expect(
      displaySubjectResult(
        { ...complete, gradeLabel: "7", gpaPoints: 7 },
        { resultFormat: { format: "points_total", max: 45 }, rounding: TWO_HALF_UP, scale: ib },
      ),
    ).toMatchObject({ format: "gpa", value: 7, max: 7, text: "7 / 7" });
  });

  test("an incomplete result is provisional, with no pass/fail", () => {
    expect(
      displaySubjectResult(
        {
          status: "incomplete",
          percentage: null,
          provisionalPercentage: 58.33333,
          gradeLabel: null,
          gpaPoints: null,
          passed: null,
        },
        { resultFormat: { format: "out_of", max: 20 }, rounding: THREE_FLOOR, scale: SCALE },
      ),
    ).toMatchObject({
      value: 11.666,
      percentage: 58.333,
      label: "Fail",
      status: "incomplete",
      passed: null,
      provisional: true,
      tone: "warning",
    });
  });

  test("a failed subject is red", () => {
    expect(
      displaySubjectResult(
        { ...complete, percentage: 55, gradeLabel: "Fail", gpaPoints: 0, passed: false },
        { rounding: TWO_HALF_UP },
      ),
    ).toMatchObject({ status: "fail", tone: "danger", passed: false });
  });

  test("descriptive and exempt subjects", () => {
    expect(
      displaySubjectResult(
        { ...complete, percentage: null, descriptive: true, descriptorLabel: "Secure" },
        { rounding: TWO_HALF_UP },
      ),
    ).toMatchObject({ format: "descriptor", value: null, text: "Secure", label: "Secure" });
    expect(
      displaySubjectResult(
        {
          status: "exempt",
          percentage: null,
          gradeLabel: null,
          gpaPoints: null,
          passed: null,
        },
        { rounding: TWO_HALF_UP },
      ),
    ).toMatchObject({ status: "exempt", text: null, tone: "neutral" });
  });
});

describe("displayOverallResult", () => {
  test("the finalized result in the grade's format, with the academic status", () => {
    expect(
      displayOverallResult(
        {
          status: "complete",
          averagePercentage: 72.345,
          display: { format: "out_of", value: 14.469, max: 20 },
          gradeLabel: "Merit",
          academicStatus: "supplementary",
        },
        { rounding: THREE_FLOOR },
      ),
    ).toMatchObject({
      format: "out_of",
      value: 14.469,
      max: 20,
      text: "14.469 / 20",
      percentage_text: "72.345%",
      label: "Merit",
      status: "supplementary",
      passed: null,
      tone: "warning",
    });
  });

  test("an incomplete result keeps its format with no value", () => {
    expect(
      displayOverallResult(
        {
          status: "incomplete",
          averagePercentage: null,
          display: null,
          gradeLabel: null,
          academicStatus: "incomplete",
        },
        { rounding: TWO_HALF_UP, resultFormat: { format: "gpa", max: 4 } },
      ),
    ).toMatchObject({ format: "gpa", value: null, max: 4, text: null, status: "incomplete" });
  });
});

describe("displayPercentageInFormat", () => {
  test("rescales to out-of; GPA formats stay a percentage", () => {
    expect(
      displayPercentageInFormat(82.5, {
        resultFormat: { format: "out_of", max: 20 },
        rounding: THREE_FLOOR,
      }),
    ).toMatchObject({ format: "out_of", value: 16.5, max: 20, text: "16.5 / 20" });
    expect(
      displayPercentageInFormat(82.5, { resultFormat: { format: "gpa", max: 4 } }),
    ).toMatchObject({ format: "percentage", value: 82.5, text: "82.5%" });
  });
});

describe("displayPeriodResult", () => {
  test("a complete term takes the scale's letter and the subject's pass mark", () => {
    expect(
      displayPeriodResult(
        { percentage: 58.5, provisionalPercentage: 58.5, incomplete: false },
        {
          resultFormat: { format: "out_of", max: 20 },
          rounding: THREE_FLOOR,
          scale: SCALE,
          passPercentage: 60,
        },
      ),
    ).toMatchObject({ text: "11.7 / 20", label: "Fail", status: "fail", tone: "danger" });
  });
});
