// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { persistExamItemsAndMarkReady } from "./persistence";
import { toExamSources } from "./prompt";

import type { ExamGeneratedItem } from "./schema";
import type { TransactionSql } from "postgres";

const SCHOOL_ID = "00000000-0000-4000-8000-000000000001";
const EXAM_ID = "00000000-0000-4000-8000-00000000000b";
const CHUNK_ID = "10000000-0000-4000-8000-000000000001";

/** A postgres.js-shaped tagged template that records every statement and its parameters. */
function recordingTx() {
  const statements: { sql: string; params: unknown[] }[] = [];
  let nextId = 0;
  const tx = (strings: TemplateStringsArray, ...params: unknown[]) => {
    const sql = strings.join("?");
    statements.push({ sql, params });
    const rows = sql.includes("INSERT INTO app.exam_items")
      ? [{ id: `20000000-0000-4000-8000-00000000000${++nextId}` }]
      : [];
    return Promise.resolve(rows);
  };
  return { tx: tx as unknown as TransactionSql, statements };
}

describe("persistExamItemsAndMarkReady", () => {
  test("stores each item's explanation, and null for an item without one", async () => {
    const { tx, statements } = recordingTx();
    const items: ExamGeneratedItem[] = [
      {
        type: "short_answer",
        prompt: "Name the process plants use to make glucose.",
        source_id: 1,
        correct_answer: "Photosynthesis",
        explanation: "Plants turn light energy into glucose by photosynthesis.",
      },
      {
        type: "mcq",
        prompt: "What do plants make from light?",
        source_id: 1,
        options: [
          { id: "A", text: "Glucose" },
          { id: "B", text: "Salt" },
        ],
        correct_option_id: "A",
        explanation: null,
      },
    ];

    await persistExamItemsAndMarkReady(tx, {
      examSessionId: EXAM_ID,
      schoolId: SCHOOL_ID,
      items,
      sources: toExamSources([
        {
          id: CHUNK_ID,
          materialId: "00000000-0000-4000-8000-00000000000a",
          materialTitle: "Biology",
          chunkIndex: 0,
          pageNumber: 1,
          sectionTitle: null,
          content: "Plants turn light energy into glucose.",
        },
      ]),
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    });

    const itemInserts = statements.filter((s) => s.sql.includes("INSERT INTO app.exam_items"));
    expect(itemInserts).toHaveLength(2);
    for (const insert of itemInserts) expect(insert.sql).toContain("explanation");
    // The explanation is the last bound value of each item insert.
    expect(itemInserts.map((insert) => insert.params.at(-1))).toEqual([
      "Plants turn light energy into glucose by photosynthesis.",
      null,
    ]);
    expect(statements.at(-1)!.sql).toContain("SET status = 'ready'");
  });
});
