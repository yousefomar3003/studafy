// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { inferGradeStage } from "../grade-stage";

describe("inferGradeStage", () => {
  test("Jordan's grades 11-12, Tawjihi and international programmes are secondary", () => {
    for (const [name, nameAr] of [
      ["Grade 11", null],
      ["Grade 12 Scientific", null],
      ["Year 13", null],
      ["Tawjihi", null],
      ["IGCSE", null],
      ["A Level", null],
      ["IB DP1", null],
      ["Diploma 2", null],
      ["الصف الحادي عشر", null],
      ["G12", "الثاني عشر"],
      ["First Secondary", "الأول الثانوي"],
      ["الصف ١٢", null],
    ] as const) {
      expect({ name, stage: inferGradeStage(name, nameAr) }).toEqual({ name, stage: "secondary" });
    }
  });

  test("kindergarten names are kg", () => {
    for (const [name, nameAr] of [
      ["KG1", null],
      ["KG 2", null],
      ["Kindergarten", null],
      ["Nursery", null],
      ["Pre-K", null],
      ["Level 1", "الروضة الأولى"],
      ["Prep", "التمهيدي"],
    ] as const) {
      expect({ name, stage: inferGradeStage(name, nameAr) }).toEqual({ name, stage: "kg" });
    }
  });

  test("other grade numbers and ordinals (basic grades 1-10) are primary", () => {
    for (const [name, nameAr] of [
      ["Grade 1", null],
      ["Grade 10", "الصف العاشر"],
      ["Year 6", null],
      ["الصف السابع", null],
      ["Seventh", "السابع الأساسي"],
    ] as const) {
      expect({ name, stage: inferGradeStage(name, nameAr) }).toEqual({ name, stage: "primary" });
    }
  });

  test("a name that says nothing about the stage gets none", () => {
    expect(inferGradeStage("Explorers", null)).toBeNull();
    expect(inferGradeStage("Explorers", "المستكشفون")).toBeNull();
  });
});
