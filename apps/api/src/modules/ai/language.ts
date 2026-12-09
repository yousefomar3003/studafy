/**
 * Which language a model answers in, and the rule that keeps it there.
 *
 * Small multilingual models (production runs Qwen3.5-9B) drift into another language mid-answer,
 * most visibly Chinese words inside an Arabic answer, when the prompt does not pin the language.
 * Every model-calling prompt therefore carries one of the rules below, and `llm/script-guard.ts`
 * removes any Chinese, Japanese or Korean characters that still slip through.
 */

import type { SupportedLocale } from "../../middleware/locale";

export type ReplyLanguage = "ar" | "en";

const ARABIC_WORD = /\p{Script=Arabic}+/gu;
const LATIN_WORD = /[A-Za-z]+/g;

/**
 * The language to answer a student's message in: the script most of its words are written in, or
 * the app's language when the message has no words to go by (a formula, an emoji). Words, not
 * letters, so an Arabic question naming one long English term ("ما هو photosynthesis؟") is Arabic.
 */
export function replyLanguageFor(message: string, locale: SupportedLocale): ReplyLanguage {
  const arabic = message.match(ARABIC_WORD)?.length ?? 0;
  const latin = message.match(LATIN_WORD)?.length ?? 0;
  if (arabic === 0 && latin === 0) return locale;
  return arabic >= latin ? "ar" : "en";
}

const LANGUAGE_NAME: Readonly<Record<ReplyLanguage, string>> = {
  ar: "Arabic (Modern Standard Arabic, in Arabic script)",
  en: "English",
};

/** For a chat answer: the student's own language, whatever language the sources are in. */
export function replyLanguageRule(language: ReplyLanguage): string {
  return (
    `Write your whole answer in ${LANGUAGE_NAME[language]}, even when the sources are in another ` +
    "language. A technical term, formula or name may stay in its original form, but never write " +
    "Chinese, Japanese or Korean characters and never switch language part-way through."
  );
}

/**
 * For an answer shown exactly as written (the material summary). The apps draw these as plain text,
 * so Markdown such as `**bold**` would show its asterisks; larger models (Gemma 4) reach for it
 * unless told not to. Ask AI and explain render formulas and use {@link MATH_TEXT_RULE} instead.
 */
export const PLAIN_TEXT_RULE =
  "Plain text only, because the app shows your answer exactly as written. Never use Markdown: no " +
  "** or __ for bold, no # headings, no tables, no code fences. For a list, start each item on its " +
  'own line with "- " or a number and a dot.';

/**
 * {@link PLAIN_TEXT_RULE} plus LaTeX for formulas, for an answer the mobile app draws with its math
 * renderer (Ask AI's chat bubble and the explain card: `ai_rich_answer.dart`). Everything but a
 * formula stays plain text. Written as plain text, `x^2/(2a)` is hard to read, and a child cannot
 * tell `v = d/t` from a sentence; the renderer turns `$...$` into a typeset formula instead.
 *
 * The delimiters are the ones the renderer's parser (`ai_answer_segments.dart`) accepts: `$...$`
 * inline, `$$...$$` for a formula on its own line. A dollar sign that is money is written as a word
 * or escaped as `\$`, so "it costs $5" is never mistaken for the start of a formula (the parser
 * also refuses a `$` followed by a space or preceded by a digit). Words stay outside the formula:
 * the renderer cannot join Arabic letters inside math, so an Arabic word in a formula would come
 * out as separate, reversed letters.
 *
 * Only for a surface whose app renders it. A surface still drawn as plain text keeps
 * {@link PLAIN_TEXT_RULE}, or the student would see the raw `$` and backslashes.
 */
export const MATH_TEXT_RULE =
  "Plain text, because the app shows your answer as written, except formulas. Never use " +
  "Markdown: no ** or __ for bold, no # headings, no tables, no code fences. For a list, start " +
  'each item on its own line with "- " or a number and a dot. Write every formula, equation or ' +
  "calculation in LaTeX: inline between single dollar signs, like $v = \\frac{d}{t}$, or on a " +
  "line of its own between double dollar signs, like $$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$$. " +
  "Use LaTeX only for math and keep words, Arabic or English, outside the dollar signs. For " +
  "money, write the currency as a word or escape the sign as \\$.";

/**
 * How to ask the app for a graph. The model can only write text, so it describes the graph in one
 * line of JSON between `[[graph]]` and `[[/graph]]` lines and the app draws it
 * (`ai_graph_spec.dart` validates it, `ai_graph_view.dart` draws it). The format avoids anything
 * Markdown-like, and the app hides a block it cannot validate instead of showing the JSON.
 *
 * Kept short on purpose: it rides along on every Ask AI request, so its schema is the minimum the
 * model needs (one example, the field names, the expression grammar the app's evaluator accepts).
 * Only for Ask AI, the one surface that draws graphs.
 */
export const GRAPH_RULE = [
  "Graphs: you cannot draw, but the app can. Only when a graph really helps (a function, a motion",
  "graph, data to compare), add at most two, each as exactly three lines:",
  "[[graph]]",
  '{"type":"function","x":[-3,3],"fns":[{"expr":"x^2-1","name":"y = x^2 - 1"}],"xLabel":"x","yLabel":"y"}',
  "[[/graph]]",
  'The middle line is one line of JSON. "type" is "function" ("fns": 1-4 of {"expr","name"},',
  '"x":[min,max], optional "y":[min,max]; "expr" uses only x, numbers, + - * / ^, parentheses,',
  'sin cos tan sqrt abs ln log exp, pi, e), "line" or "points" ("series": 1-4 of',
  '{"name","points":[[x,y],...]}), or "bar" ("labels":[...] and "series": 1-3 of',
  '{"name","values":[...]}, one value per label). "title", "xLabel" and "yLabel" are optional, in',
  "the answer's language. Explain what the graph shows in words too; never mention the JSON.",
].join("\n");

/** For a study tool built from a material (summary, quiz, flashcards...): the material's language. */
export const SOURCE_LANGUAGE_RULE =
  "Write in the same language as the source material (Arabic material gets Modern Standard " +
  "Arabic in Arabic script). Never write Chinese, Japanese or Korean characters and never switch " +
  "language part-way through.";
