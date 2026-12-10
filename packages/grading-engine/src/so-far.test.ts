// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { calculateSubjectResult } from "./index";

import type { GradeBand, MarkInput, SubjectGradingConfig } from "./index";

const SCALE: GradeBand[] = [
  { label: "Merit", minPercentage: 70, gpaPoints: 3 },
  { label: "Pass", minPercentage: 60, gpaPoints: 2 },
  { label: "Below", minPercentage: 0, gpaPoints: 0 },
];

/** Term T1: a quiz (25%) and a final exam (75%), each out of 20; pass 60%, final exam 50%. */
const CONFIG: SubjectGradingConfig = {
  method: "weighted",
  maxMarks: 20,
  passPercentage: 60,
  finalExamPassPercentage: 50,
  rounding: { decimals: 3, mode: "floor" },
  missingPolicy: "incomplete",
  absentPolicy: "incomplete",
  retakePolicy: "none",
  retakeCapPercentage: null,
  scale: SCALE,
  terms: [{ termId: "T1", name: "Term 1", sequence: 1, weight: 100 }],
  categories: [
    {
      id: "quiz",
      name: "Quizzes",
      kind: "quiz",
      scope: "term",
      weight: 25,
      aggregation: "weighted_average",
      dropLowest: 0,
    },
    {
      id: "final",
      name: "Final",
      kind: "final_exam",
      scope: "term",
      weight: 75,
      aggregation: "weighted_average",
      dropLowest: 0,
    },
  ],
  assessments: [
    {
      id: "q1",
      categoryId: "quiz",
      termId: "T1",
      name: "Quiz",
      maxMarks: 20,
      weight: 1,
      mandatory: true,
    },
    {
      id: "f1",
      categoryId: "final",
      termId: "T1",
      name: "Final",
      maxMarks: 20,
      weight: 1,
      mandatory: true,
    },
  ],
};

const mark = (assessmentId: string, score: number): MarkInput => ({
  assessmentId,
  attempt: 1,
  status: "graded",
  score,
});

describe("a so-far subject result", () => {
  test("without soFar, a missing mark keeps the result incomplete", () => {
    const result = calculateSubjectResult(CONFIG, [mark("q1", 13)], { termId: "T1" });
    expect(result.status).toBe("incomplete");
    expect(result.percentage).toBeNull();
  });

  test("counts the marks given, with the setup's rounding, letter and pass mark", () => {
    // 13.333/20 = 66.665% floored to 3 decimals; the final exam is not marked yet.
    const result = calculateSubjectResult(CONFIG, [mark("q1", 13.333)], {
      termId: "T1",
      soFar: true,
    });
    expect(result).toMatchObject({
      status: "complete",
      percentage: 66.665,
      gradeLabel: "Pass",
      gpaPoints: 2,
      passed: true,
      failReasons: [],
      missingAssessments: [{ assessmentId: "f1", name: "Final" }],
    });
  });

  test("a final exam that is marked still has to meet its own pass mark", () => {
    const result = calculateSubjectResult(CONFIG, [mark("q1", 20), mark("f1", 9)], {
      termId: "T1",
      soFar: true,
    });
    // 25% x 100 + 75% x 45 = 58.75: below 60, and the final exam is below its 50%.
    expect(result.percentage).toBe(58.75);
    expect(result.passed).toBe(false);
    expect(result.failReasons.map((reason) => reason.code).sort()).toEqual([
      "BELOW_PASS_PERCENTAGE",
      "FINAL_EXAM_BELOW_REQUIRED",
    ]);
  });

  test("nothing marked is still nothing to show", () => {
    const result = calculateSubjectResult(CONFIG, [], { termId: "T1", soFar: true });
    expect(result.status).toBe("incomplete");
    expect(result.provisionalPercentage).toBeNull();
  });
});
