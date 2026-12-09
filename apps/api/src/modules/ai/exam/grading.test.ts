// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { applyJudgedVerdicts, gradeExam, shortAnswerMismatches } from "./grading";

import type { GradableExamItem } from "./grading";

const items: GradableExamItem[] = [
  { id: "mcq", type: "mcq", correctOptionId: "A", correctAnswer: null },
  { id: "sa1", type: "short_answer", correctOptionId: null, correctAnswer: "التمثيل الضوئي" },
  { id: "sa2", type: "short_answer", correctOptionId: null, correctAnswer: "Mitochondria" },
  { id: "sa3", type: "short_answer", correctOptionId: null, correctAnswer: "25" },
];

describe("gradeExam", () => {
  test("grades every item exactly, with the improved short-answer normalization", () => {
    const graded = gradeExam(items, [
      { itemId: "mcq", answer: "A" },
      { itemId: "sa1", answer: "التَّمْثِيلُ الضَّوْئِيُّ." },
      { itemId: "sa2", answer: "the powerhouse of the cell" },
    ]);

    expect(graded.results.map((r) => [r.itemId, r.correct, r.gradedBy])).toEqual([
      ["mcq", true, "exact"],
      ["sa1", true, "exact"],
      ["sa2", false, "exact"],
      ["sa3", false, "exact"],
    ]);
    expect(graded.correctCount).toBe(2);
    expect(graded.percentage).toBe(50);
  });
});

describe("shortAnswerMismatches", () => {
  test("offers only answered short answers that did not match", () => {
    const graded = gradeExam(items, [
      { itemId: "mcq", answer: "B" },
      { itemId: "sa1", answer: "التمثيل الضوئي" },
      { itemId: "sa2", answer: "the powerhouse" },
    ]);

    // The wrong MCQ, the exact match and the blank are all final.
    expect(shortAnswerMismatches(items, graded).map((r) => r.itemId)).toEqual(["sa2"]);
  });
});

describe("applyJudgedVerdicts", () => {
  const graded = gradeExam(items, [
    { itemId: "mcq", answer: "B" },
    { itemId: "sa1", answer: "التمثيل الضوئي" },
    { itemId: "sa2", answer: "mitochondrion" },
  ]);

  test("upgrades a judged mismatch and records that the AI graded it", () => {
    const result = applyJudgedVerdicts(items, graded, new Map([["sa2", true]]));

    const sa2 = result.results.find((r) => r.itemId === "sa2")!;
    expect(sa2).toMatchObject({ correct: true, gradedBy: "ai", submittedAnswer: "mitochondrion" });
    expect(result.correctCount).toBe(2);
    expect(result.percentage).toBe(50);
  });

  test("a judged 'not the same' keeps the item wrong, marked as AI-graded", () => {
    const result = applyJudgedVerdicts(items, graded, new Map([["sa2", false]]));

    expect(result.results.find((r) => r.itemId === "sa2")).toMatchObject({
      correct: false,
      gradedBy: "ai",
    });
    expect(result.correctCount).toBe(1);
  });

  test("ignores verdicts for an MCQ, a blank, an exact match or an unknown id", () => {
    const result = applyJudgedVerdicts(
      items,
      graded,
      new Map([
        ["mcq", true],
        ["sa3", true],
        ["sa1", false],
        ["not-an-item", true],
      ]),
    );

    expect(result).toEqual(graded);
  });
});
