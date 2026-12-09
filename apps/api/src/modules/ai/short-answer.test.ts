// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { normalizeShortAnswer, shortAnswerMatches } from "./short-answer";

describe("normalizeShortAnswer", () => {
  test("trims, casefolds and collapses whitespace", () => {
    expect(normalizeShortAnswer("  Cellular   Respiration \n")).toBe("cellular respiration");
  });

  test("strips trailing and inner punctuation, turning separators into spaces", () => {
    expect(normalizeShortAnswer("Photosynthesis.")).toBe("photosynthesis");
    expect(normalizeShortAnswer("cell-membrane!")).toBe("cell membrane");
    expect(normalizeShortAnswer("«الخلية»؟")).toBe("الخليه");
    expect(normalizeShortAnswer("الماء، والضوء")).toBe("الماء والضوء");
  });

  test("drops apostrophes rather than splitting the word", () => {
    expect(normalizeShortAnswer("Newton’s law")).toBe("newtons law");
    expect(normalizeShortAnswer("don't")).toBe("dont");
  });

  test("never changes a number: decimals, fractions, ratios, signs and percentages survive", () => {
    expect(normalizeShortAnswer("3.5")).toBe("3.5");
    expect(normalizeShortAnswer("3.5")).not.toBe(normalizeShortAnswer("35"));
    expect(normalizeShortAnswer("1/2")).toBe("1/2");
    expect(normalizeShortAnswer("1,000")).toBe("1,000");
    expect(normalizeShortAnswer("10:30")).toBe("10:30");
    expect(normalizeShortAnswer("-5")).toBe("-5");
    expect(normalizeShortAnswer("−5 °C")).toBe("-5 °c");
    expect(normalizeShortAnswer("-5")).not.toBe(normalizeShortAnswer("5"));
    expect(normalizeShortAnswer("50%")).toBe("50%");
    expect(normalizeShortAnswer("x+2=5")).toBe("x+2=5");
    // A sentence-ending full stop after a number is still punctuation.
    expect(normalizeShortAnswer("It is 42.")).toBe("it is 42");
  });

  test("strips Arabic tashkeel and tatweel", () => {
    expect(normalizeShortAnswer("الْمَاءُ")).toBe("الماء");
    expect(normalizeShortAnswer("مُحَمَّدٌ")).toBe("محمد");
    expect(normalizeShortAnswer("الكتـــاب")).toBe("الكتاب");
  });

  test("unifies alef forms, taa marbuta and alef maqsura", () => {
    expect(normalizeShortAnswer("أحمد")).toBe("احمد");
    expect(normalizeShortAnswer("إسلام")).toBe("اسلام");
    expect(normalizeShortAnswer("آدم")).toBe("ادم");
    expect(normalizeShortAnswer("ٱلله")).toBe("الله");
    expect(normalizeShortAnswer("مدرسة")).toBe("مدرسه");
    expect(normalizeShortAnswer("مستشفى")).toBe("مستشفي");
    expect(normalizeShortAnswer("کتاب فارسی")).toBe("كتاب فارسي");
  });

  test("turns Arabic-Indic and Persian digits into ASCII, with their separators", () => {
    expect(normalizeShortAnswer("١٢٣")).toBe("123");
    expect(normalizeShortAnswer("۴۵۶")).toBe("456");
    expect(normalizeShortAnswer("٣٫٥")).toBe("3.5");
    expect(normalizeShortAnswer("٥٠٪")).toBe("50%");
  });

  test("removes invisible formatting characters that RTL typing inserts", () => {
    expect(normalizeShortAnswer("\u200Fالماء\u200C")).toBe("الماء");
    expect(normalizeShortAnswer("\uFEFFwater")).toBe("water");
  });

  test("folds Arabic presentation forms and full-width Latin through NFKC", () => {
    // U+FEFB is the isolated lam-alef ligature.
    expect(normalizeShortAnswer("ﻻ")).toBe("لا");
    expect(normalizeShortAnswer("ＷＡＴＥＲ")).toBe("water");
  });
});

describe("shortAnswerMatches", () => {
  test("matches answers that differ only in what normalization removes", () => {
    expect(shortAnswerMatches("التَّمْثِيلُ الضَّوْئِيُّ.", "التمثيل الضوئي")).toBe(true);
    expect(shortAnswerMatches("الطاقة الشمسيه", "الطاقة الشمسية")).toBe(true);
    expect(shortAnswerMatches("٢٥", "25")).toBe(true);
    expect(shortAnswerMatches("  photosynthesis ", "Photosynthesis")).toBe(true);
  });

  test("does not match a different answer", () => {
    expect(shortAnswerMatches("respiration", "photosynthesis")).toBe(false);
    expect(shortAnswerMatches("2.5", "25")).toBe(false);
  });

  test("an answer that is only punctuation never matches", () => {
    expect(shortAnswerMatches("...", "...")).toBe(false);
    expect(shortAnswerMatches("?", "Photosynthesis")).toBe(false);
  });
});
