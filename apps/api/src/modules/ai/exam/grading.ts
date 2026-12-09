import { shortAnswerMatches } from "../short-answer";

/**
 * Exam grading (ST-171), in two passes.
 *
 * 1. {@link gradeExam} -- deterministic, the same algorithm as `quiz/grading.ts`'s `gradeQuiz`: a
 *    pure function of the persisted answer key and the submitted answers, MCQ by exact option-id
 *    match, short-answer by normalized-string equality (`../short-answer.ts`), unanswered graded
 *    wrong rather than skipped, last write wins on a duplicate item id -- reimplemented with
 *    exam-appropriate naming (`item`, not `question`) rather than imported, since an exam item and a
 *    quiz question are the same shape by coincidence, not by a real domain relationship; see
 *    docs/rag/exam-mode.md. Every result is `gradedBy: "exact"`.
 * 2. {@link applyJudgedVerdicts} -- the short answers pass 1 still marked wrong
 *    ({@link shortAnswerMismatches}) are judged for meaning by one batched model call at submit
 *    (`answer-judge.ts`); this folds those verdicts back in, as `gradedBy: "ai"`. When that call is
 *    skipped or fails, pass 1's result stands unchanged -- the judge is only ever an upgrade path
 *    that submit does not depend on.
 *
 * Unlike quiz grading (an unpersisted, repeatable pure function), the final result is what
 * `exam/persistence.ts`'s `submitExamAnswers` writes to `app.exam_item_answers` -- an exam is a
 * one-shot timed submission, not something re-graded on demand.
 */

export const EXAM_ITEM_TYPES = ["mcq", "short_answer"] as const;
export type ExamItemType = (typeof EXAM_ITEM_TYPES)[number];

export interface GradableExamItem {
  id: string;
  type: ExamItemType;
  /** Required and used when `type === "mcq"`; null for `short_answer`. */
  correctOptionId: string | null;
  /** Required and used when `type === "short_answer"`; null for `mcq`. */
  correctAnswer: string | null;
}

export interface ExamAnswerInput {
  itemId: string;
  answer: string;
}

/**
 * How an item's verdict was reached: `exact` -- MCQ option match, normalized short-answer equality,
 * or unanswered; `ai` -- a short answer the AI judge ruled on, either way. Persisted as
 * `app.exam_item_answers.graded_by`.
 */
export const EXAM_GRADING_METHODS = ["exact", "ai"] as const;
export type ExamGradingMethod = (typeof EXAM_GRADING_METHODS)[number];

export interface ExamItemResult {
  itemId: string;
  correct: boolean;
  gradedBy: ExamGradingMethod;
  /** What the student submitted for this item, or null when they left it unanswered. */
  submittedAnswer: string | null;
  /** The answer key, revealed now that grading has happened: the option id or the short-answer text. */
  correctAnswer: string;
}

export interface ExamGradeResult {
  correctCount: number;
  totalItems: number;
  /** Rounded to the nearest whole percent; 0 for an exam with no items. */
  percentage: number;
  /** One entry per item in the exam, in the exam's item order. */
  results: ExamItemResult[];
}

/**
 * Grade an exam. `answers` may omit items (graded wrong) and, if it names the same `itemId` twice,
 * the later entry in the array wins.
 */
export function gradeExam(
  items: readonly GradableExamItem[],
  answers: readonly ExamAnswerInput[],
): ExamGradeResult {
  const submitted = new Map<string, string>();
  for (const answer of answers) {
    submitted.set(answer.itemId, answer.answer);
  }

  const results: ExamItemResult[] = items.map((item) => {
    const answer = submitted.get(item.id) ?? null;

    if (item.type === "mcq") {
      const correctOptionId = item.correctOptionId!;
      return {
        itemId: item.id,
        correct: answer !== null && answer.trim() === correctOptionId,
        gradedBy: "exact",
        submittedAnswer: answer,
        correctAnswer: correctOptionId,
      };
    }

    const correctAnswer = item.correctAnswer!;
    return {
      itemId: item.id,
      correct: answer !== null && shortAnswerMatches(answer, correctAnswer),
      gradedBy: "exact",
      submittedAnswer: answer,
      correctAnswer,
    };
  });

  return summarize(results);
}

function summarize(results: ExamItemResult[]): ExamGradeResult {
  const correctCount = results.filter((result) => result.correct).length;
  const totalItems = results.length;
  const percentage = totalItems === 0 ? 0 : Math.round((correctCount / totalItems) * 100);

  return { correctCount, totalItems, percentage, results };
}

/**
 * The short answers worth a second look: answered, but not equal to the key after normalization.
 * An unanswered item and every MCQ item are final after {@link gradeExam}.
 */
export function shortAnswerMismatches(
  items: readonly GradableExamItem[],
  graded: ExamGradeResult,
): ExamItemResult[] {
  const shortAnswerIds = new Set(
    items.filter((item) => item.type === "short_answer").map((item) => item.id),
  );
  return graded.results.filter(
    (result) =>
      shortAnswerIds.has(result.itemId) && !result.correct && result.submittedAnswer !== null,
  );
}

/**
 * Fold the AI judge's verdicts (item id -> same meaning as the key?) into a deterministic grade. Only
 * an item {@link shortAnswerMismatches} would have offered is touched -- a verdict for any other
 * item (an MCQ, an unanswered item, an exact match, an id the judge invented) is ignored, so the
 * judge can never mark an MCQ or a blank correct, nor mark an exact match wrong.
 */
export function applyJudgedVerdicts(
  items: readonly GradableExamItem[],
  graded: ExamGradeResult,
  verdicts: ReadonlyMap<string, boolean>,
): ExamGradeResult {
  const judgeable = new Set(shortAnswerMismatches(items, graded).map((result) => result.itemId));
  const results = graded.results.map((result): ExamItemResult => {
    const verdict = verdicts.get(result.itemId);
    if (verdict === undefined || !judgeable.has(result.itemId)) return result;
    return { ...result, correct: verdict, gradedBy: "ai" };
  });
  return summarize(results);
}
