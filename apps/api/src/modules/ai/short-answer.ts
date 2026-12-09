/**
 * Short-answer normalization, shared by exam grading (`exam/grading.ts`) and quiz grading
 * (`quiz/grading.ts`).
 *
 * Both graders mark a short answer correct when the student's text and the answer key are equal
 * after this function -- a pure, deterministic first pass that catches the differences a student
 * never meant as a different answer: letter case, extra spaces, a full stop at the end, and, for
 * Arabic, the spelling variants a keyboard produces without the writer choosing them. It is
 * deliberately not a judgement of meaning: a synonym or a rephrasing is still a mismatch here. Exam
 * submit sends what is still a mismatch to an AI judge (`exam/answer-judge.ts`); quiz grading stops
 * here.
 *
 * Steps, in order:
 *   1. Unicode NFKC: Arabic presentation forms (the ligatures some keyboards emit) and full-width
 *      Latin become their plain letters.
 *   2. Remove invisible formatting characters (zero-width joiners, bidi marks, the BOM) that RTL
 *      typing often inserts.
 *   3. Arabic: strip tashkeel (harakat, tanween, shadda, sukun, superscript alef, Quranic marks) and
 *      tatweel; unify alef forms (أ إ آ ٱ -> ا), ة -> ه, ى -> ي, and the Persian-keyboard ی/ک to
 *      ي/ك. Arabic-Indic and Persian digits become ASCII, and the Arabic decimal separator,
 *      thousands separator and percent sign become `.`, `,` and `%`.
 *   4. Casefold.
 *   5. Strip punctuation -- but never in a way that changes a number: `.`, `,`, `/` and `:` between
 *      two digits stay (3.5 is not 35, 1/2 is not 12), a minus sign before a number stays (-5 is not
 *      5), and `%`/`‰` stay. Apostrophes are dropped (don't == dont); any other punctuation becomes a
 *      space, so "cell-membrane" matches "cell membrane". Symbols (`+`, `=`, `°`, currency) are not
 *      punctuation and are kept.
 *   6. Collapse whitespace and trim.
 */

/** Zero-width and bidi formatting characters: invisible, and never part of what the student meant. */
const INVISIBLE_FORMATTING = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * Arabic diacritics: every nonspacing mark in the Arabic block -- the Quranic annotation signs
 * (U+0610-061A), harakat, tanween, shadda, sukun and the hamza/madda combining marks
 * (U+064B-065F), the superscript alef (U+0670), and the small Quranic marks (U+06D6-06ED) -- plus
 * tatweel (U+0640), a stretching stroke rather than a letter. Written as "an Arabic-block code point
 * that is a nonspacing mark" rather than as a class of combining characters, which would read as
 * marks combining with the class's own brackets.
 */
const ARABIC_DIACRITICS_AND_TATWEEL = /(?:(?=\p{Mn})[\u0600-\u06FF]|\u0640)/gu;

/** Letter and sign variants folded onto one spelling; see {@link ARABIC_LETTER_VARIANTS}. */
const ARABIC_LETTER_VARIANT_PATTERN =
  /[\u0622\u0623\u0625\u0671-\u0673\u0629\u0649\u06CC\u06A9\u066A-\u066C\u2212]/g;

const ARABIC_LETTER_VARIANTS: ReadonlyMap<string, string> = new Map([
  ["\u0622", "\u0627"], // آ -> ا
  ["\u0623", "\u0627"], // أ -> ا
  ["\u0625", "\u0627"], // إ -> ا
  ["\u0671", "\u0627"], // ٱ -> ا
  ["\u0672", "\u0627"], // ٲ -> ا
  ["\u0673", "\u0627"], // ٳ -> ا
  ["\u0629", "\u0647"], // ة -> ه
  ["\u0649", "\u064A"], // ى -> ي
  ["\u06CC", "\u064A"], // ی (Persian yeh) -> ي
  ["\u06A9", "\u0643"], // ک (Persian kaf) -> ك
  ["\u066B", "."], // ٫ Arabic decimal separator
  ["\u066C", ","], // ٬ Arabic thousands separator
  ["\u066A", "%"], // ٪ Arabic percent sign
  ["\u2212", "-"], // − minus sign
]);

/** Arabic-Indic (U+0660-0669) and Persian (U+06F0-06F9) digits. */
const NON_ASCII_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

const APOSTROPHES = new Set(["'", "\u2018", "\u2019", "\u02BC"]);
/** Punctuation that carries meaning in an answer and is never stripped. */
const KEPT_MARKS = new Set(["%", "\u2030"]);
/** Punctuation kept when it sits between two digits: a decimal point, a separator, a ratio. */
const NUMERIC_JOINERS = new Set([".", ",", "/", ":"]);

const ASCII_DIGIT = /^[0-9]$/;
const LETTER_OR_NUMBER = /^[\p{L}\p{N}]$/u;

function asciiDigit(char: string): string {
  const code = char.charCodeAt(0);
  return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
}

function stripPunctuation(text: string): string {
  return text.replace(/\p{P}/gu, (mark: string, offset: number, whole: string) => {
    if (KEPT_MARKS.has(mark)) return mark;
    if (APOSTROPHES.has(mark)) return "";
    const before = whole[offset - 1] ?? "";
    const after = whole[offset + 1] ?? "";
    if (NUMERIC_JOINERS.has(mark) && ASCII_DIGIT.test(before) && ASCII_DIGIT.test(after)) {
      return mark;
    }
    // A minus sign: directly before a number, and not joining two words or numbers ("x-2").
    if (mark === "-" && ASCII_DIGIT.test(after) && !LETTER_OR_NUMBER.test(before)) return mark;
    return " ";
  });
}

/** Normalize a short answer (or an answer key) for equality comparison; see the module comment. */
export function normalizeShortAnswer(text: string): string {
  const unified = text
    .normalize("NFKC")
    .replace(INVISIBLE_FORMATTING, "")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL, "")
    .replace(ARABIC_LETTER_VARIANT_PATTERN, (char) => ARABIC_LETTER_VARIANTS.get(char) ?? char)
    .replace(NON_ASCII_DIGITS, asciiDigit)
    .toLowerCase();
  return stripPunctuation(unified).replace(/\s+/g, " ").trim();
}

/**
 * True when a submitted short answer equals the answer key after {@link normalizeShortAnswer}. An
 * answer that normalizes to nothing (only punctuation) never matches.
 */
export function shortAnswerMatches(answer: string, answerKey: string): boolean {
  const normalized = normalizeShortAnswer(answer);
  return normalized !== "" && normalized === normalizeShortAnswer(answerKey);
}
