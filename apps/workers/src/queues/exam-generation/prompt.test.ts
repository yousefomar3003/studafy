// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { assembleExamPrompt, toExamSources } from "./prompt";

const sources = toExamSources([
  {
    id: "10000000-0000-4000-8000-000000000001",
    materialId: "00000000-0000-4000-8000-00000000000a",
    materialTitle: "Biology",
    chunkIndex: 0,
    pageNumber: 3,
    sectionTitle: "Photosynthesis",
    content: "Plants turn light energy into chemical energy stored in glucose.",
  },
]);

describe("assembleExamPrompt", () => {
  test("asks for a short explanation on every item, in the item's language", () => {
    const { system } = assembleExamPrompt(sources, 10, ["mcq", "short_answer"], "b0und4ry");

    expect(system).toContain('"explanation": "..."');
    expect(system).toContain('Every item must carry an "explanation"');
    expect(system).toContain("one or two short sentences, in the same language");
    expect(system).toContain("why the correct answer is right");
  });

  test("keeps the source boundary and the numbered rules intact", () => {
    const prompt = assembleExamPrompt(sources, 10, ["mcq"], "b0und4ry");

    expect(prompt.user).toContain('<source-b0und4ry id="1" material="Biology" page="3"');
    expect(prompt.system).toContain('Every item must have "type": "mcq".');
    for (const rule of ["1.", "2.", "3.", "4.", "5.", "6.", "7."]) {
      expect(prompt.system).toContain(`\n${rule} `);
    }
  });
});
