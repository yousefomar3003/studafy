import type { components } from "@studafy/api-client";

/**
 * Ready-to-show grades (`GradeDisplay`) as the API sends them for its setup conformance school
 * (apps/api/src/modules/grading/__tests__/setup-conformance-fixture.ts): results out of 20, a 60%
 * pass mark, 3 decimals rounded down (floor), letters Distinction / Merit / Pass / Below, and Art
 * graded with descriptors only. Every value differs from what a browser would work out with the
 * old defaults (2 decimals, half up, A-F, 50% pass), so a screen that ignores `display` shows a
 * visibly wrong value in the tests that use these.
 *
 * Test-only: screens never build a GradeDisplay themselves.
 */

type GradeDisplay = components["schemas"]["GradeDisplay"];

const outOf20 = (
  value: number,
  percentage: number,
  text: string,
  percentageText: string,
  label: string | null,
  status: GradeDisplay["status"],
  extra: Partial<GradeDisplay> = {},
): GradeDisplay => ({
  format: "out_of",
  value,
  max: 20,
  percentage,
  decimals: 3,
  text,
  percentage_text: percentageText,
  label,
  gpa_points: null,
  status,
  passed: status === "pass" ? true : status === "fail" ? false : null,
  provisional: false,
  tone:
    status === "pass"
      ? "success"
      : status === "fail"
        ? "danger"
        : status === "incomplete" || status === "supplementary"
          ? "warning"
          : "neutral",
  ...extra,
});

/** Amal, term 1 overall: (3 × 77.5 + 66.666…) / 4 = 74.7916… → 74.791% → 14.958 / 20, Merit. */
export const AMAL_OVERALL = outOf20(14.958, 74.791, "14.958 / 20", "74.791%", "Merit", "pass");
/** Amal, Mathematics term 1: 77.5% → 15.5 / 20, Merit. */
export const AMAL_MATH = outOf20(15.5, 77.5, "15.5 / 20", "77.5%", "Merit", "pass");
/** Amal, Science term 1: 66.666…% floored → 13.333 / 20, Pass. */
export const AMAL_SCIENCE = outOf20(13.333, 66.666, "13.333 / 20", "66.666%", "Pass", "pass");
/** Amal, Art: graded with descriptors only, outside the average. */
export const AMAL_ART: GradeDisplay = {
  format: "descriptor",
  value: null,
  max: null,
  percentage: null,
  decimals: 3,
  text: "Excellent",
  percentage_text: null,
  label: "Excellent",
  gpa_points: null,
  status: "none",
  passed: null,
  provisional: false,
  tone: "neutral",
};
/** Amal, the year: 81.5104…% → 81.51% → 16.302 / 20, Merit. */
export const AMAL_YEAR = outOf20(16.302, 81.51, "16.302 / 20", "81.51%", "Merit", "pass");

/** Badr, term 1 overall: 59.21875% → 59.218% → 11.843 / 20, Below, failing the 60% pass mark. */
export const BADR_OVERALL = outOf20(11.843, 59.218, "11.843 / 20", "59.218%", "Below", "fail");
/** Badr, Mathematics term 1: 55.625% → 11.125 / 20, Below, a fail (a 50% pass mark would pass). */
export const BADR_MATH = outOf20(11.125, 55.625, "11.125 / 20", "55.625%", "Below", "fail");

/** Carim, still missing an approved sheet: the value so far, provisional and with no pass/fail. */
export const CARIM_SO_FAR = outOf20(12.5, 62.5, "12.5 / 20", "62.5%", "Pass", "incomplete", {
  provisional: true,
  passed: null,
});

/** A cumulative or ranked value: in the grade's format, with no pass/fail of its own. */
export const AMAL_CUMULATIVE = outOf20(16.302, 81.51, "16.302 / 20", "81.51%", null, "none");
