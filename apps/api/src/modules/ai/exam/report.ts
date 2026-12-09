import { AI_EXAM_WEAK_TOPIC_THRESHOLD } from "@studafy/constants";

import { loadExamItemOptions } from "./persistence";

import type { ExamGradingMethod, ExamItemType } from "./grading";
import type { ExamItemCitation, ExamOptionView } from "./persistence";
import type { TransactionSql } from "postgres";

/**
 * The submitted exam's report (ST-171): "scoring report maps weaknesses to materials with cited
 * study references" -- and, per item, what the student answered against the right answer.
 *
 * No report is denormalized/persisted -- consistent with the codebase's stated normalization rule
 * (`quiz_questions`' migration: "a citation is rendered by joining back to `app.material_chunks` /
 * `app.materials` at read time"). This computes it fresh from `app.exam_item_answers`, which is the
 * one thing submit actually persists, every time it is asked for: once by the submit route to build
 * its response, and again by any later `GET` of a `submitted` session -- both call this, so the two
 * can never drift apart.
 *
 * "Topic" is the material an item was grounded on: coarser than the chunk (a section within a
 * material is not a stable, nameable unit the way a whole material is) and finer than "the exam"
 * (which would not tell a student where to go re-study).
 *
 * The per-item review (`items`) is the one place the answer key leaves the server. It only exists
 * here, and this is only ever called for a `submitted` session (exam-routes.ts), so the key is never
 * visible while the clock can still run.
 */

export interface TopicStudyReference {
  chunkId: string;
  pageNumber: number | null;
  sectionTitle: string | null;
}

export interface ExamTopicReport {
  materialId: string;
  materialTitle: string | null;
  correct: number;
  total: number;
  /** Rounded to the nearest whole percent. */
  percentage: number;
  /** True at or below `AI_EXAM_WEAK_TOPIC_THRESHOLD`. */
  weak: boolean;
  /** Citations of this topic's incorrect items only -- what to go re-read, not everything asked. */
  studyReferences: TopicStudyReference[];
}

/** One item, as the student reviews it after submitting. */
export interface ExamItemReview {
  itemId: string;
  /** 1-based position within the exam. */
  order: number;
  type: ExamItemType;
  prompt: string;
  /** The choices for an `mcq` item, in generation order; null for `short_answer`. */
  options: ExamOptionView[] | null;
  /** What the student submitted (an option id for `mcq`), or null when left unanswered. */
  submittedAnswer: string | null;
  /** The correct option's id for `mcq`; null for `short_answer`. */
  correctOptionId: string | null;
  /** The right answer as text: the correct option's text for `mcq`, the answer key for `short_answer`. */
  correctAnswer: string;
  isCorrect: boolean;
  gradedBy: ExamGradingMethod;
  /** Why the right answer is right, in the material's language. Null for items generated before explanations existed. */
  explanation: string | null;
  citation: ExamItemCitation;
}

export interface ExamReport {
  correctCount: number;
  totalItems: number;
  /** Rounded to the nearest whole percent; 0 for an exam with no items. */
  percentage: number;
  topics: ExamTopicReport[];
  /** Every item, in exam order. */
  items: ExamItemReview[];
}

export async function loadExamReport(
  tx: TransactionSql,
  input: { examSessionId: string; schoolId: string },
): Promise<ExamReport> {
  const rows = await tx<
    {
      item_id: string;
      item_order: number;
      item_type: ExamItemType;
      prompt: string;
      correct_option_id: string | null;
      correct_answer: string | null;
      explanation: string | null;
      submitted_answer: string | null;
      is_correct: boolean;
      graded_by: ExamGradingMethod;
      material_id: string;
      material_title: string | null;
      chunk_id: string;
      page_number: number | null;
      section_title: string | null;
    }[]
  >`
    SELECT
      ei.id AS item_id, ei.item_order, ei.item_type, ei.prompt, ei.correct_option_id,
      ei.correct_answer, ei.explanation,
      eia.submitted_answer, eia.is_correct, eia.graded_by,
      m.id AS material_id, m.title AS material_title,
      mc.id AS chunk_id, mc.page_number, mc.section_title
    FROM app.exam_items ei
    JOIN app.exam_item_answers eia
      ON eia.exam_item_id = ei.id AND eia.school_id = ei.school_id
    JOIN app.material_chunks mc ON mc.id = ei.material_chunk_id
    JOIN app.materials m ON m.id = mc.material_id
    WHERE ei.exam_session_id = ${input.examSessionId}::uuid AND ei.school_id = ${input.schoolId}::uuid
    ORDER BY m.title, ei.item_order ASC
  `;
  const optionsByItem = await loadExamItemOptions(tx, input);

  interface TopicAccumulator {
    materialId: string;
    materialTitle: string | null;
    correct: number;
    total: number;
    studyReferences: Map<string, TopicStudyReference>;
  }

  const topics = new Map<string, TopicAccumulator>();
  const reviews: ExamItemReview[] = [];
  for (const row of rows) {
    let topic = topics.get(row.material_id);
    if (!topic) {
      topic = {
        materialId: row.material_id,
        materialTitle: row.material_title,
        correct: 0,
        total: 0,
        studyReferences: new Map(),
      };
      topics.set(row.material_id, topic);
    }
    topic.total += 1;
    if (row.is_correct) {
      topic.correct += 1;
    } else if (!topic.studyReferences.has(row.chunk_id)) {
      topic.studyReferences.set(row.chunk_id, {
        chunkId: row.chunk_id,
        pageNumber: row.page_number,
        sectionTitle: row.section_title,
      });
    }

    const options = row.item_type === "mcq" ? (optionsByItem.get(row.item_id) ?? []) : null;
    const correctOption = options?.find((option) => option.id === row.correct_option_id);
    reviews.push({
      itemId: row.item_id,
      order: row.item_order,
      type: row.item_type,
      prompt: row.prompt,
      options,
      submittedAnswer: row.submitted_answer,
      correctOptionId: row.item_type === "mcq" ? row.correct_option_id : null,
      // ck_exam_items_shape guarantees the key for the item's type; an option row gone missing
      // falls back to its id rather than showing nothing.
      correctAnswer:
        row.item_type === "mcq"
          ? (correctOption?.text ?? row.correct_option_id ?? "")
          : (row.correct_answer ?? ""),
      isCorrect: row.is_correct,
      gradedBy: row.graded_by,
      explanation: row.explanation,
      citation: {
        chunkId: row.chunk_id,
        materialId: row.material_id,
        materialTitle: row.material_title,
        pageNumber: row.page_number,
        sectionTitle: row.section_title,
      },
    });
  }

  const topicReports: ExamTopicReport[] = [...topics.values()].map((topic) => {
    const percentage = topic.total === 0 ? 0 : Math.round((topic.correct / topic.total) * 100);
    return {
      materialId: topic.materialId,
      materialTitle: topic.materialTitle,
      correct: topic.correct,
      total: topic.total,
      percentage,
      weak: percentage <= AI_EXAM_WEAK_TOPIC_THRESHOLD,
      studyReferences: [...topic.studyReferences.values()],
    };
  });

  const correctCount = topicReports.reduce((sum, topic) => sum + topic.correct, 0);
  const totalItems = topicReports.reduce((sum, topic) => sum + topic.total, 0);
  const percentage = totalItems === 0 ? 0 : Math.round((correctCount / totalItems) * 100);

  // Rows arrive grouped by material (the topic order above); the review reads in exam order.
  reviews.sort((a, b) => a.order - b.order);

  return { correctCount, totalItems, percentage, topics: topicReports, items: reviews };
}
