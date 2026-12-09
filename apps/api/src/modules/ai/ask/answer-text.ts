/**
 * The parts of an Ask AI answer that are not prose: LaTeX formulas and graph blocks.
 *
 * The tutor writes formulas as `$...$` / `$$...$$` and describes a graph as one line of JSON between
 * `[[graph]]` and `[[/graph]]` (`../language.ts`, `MATH_TEXT_RULE` and `GRAPH_RULE`); the mobile app
 * renders both (`apps/mobile/lib/src/features/ai/domain/ai_answer_segments.dart`). The stored answer
 * keeps them verbatim, so the server-side readers of an answer have to look past them:
 *
 *   - citation parsing (`citations.ts`): `\sqrt[3]{x}` or a graph's `"values":[4]` hold a `[n]` that
 *     is not a citation, so `[n]` is only read from the prose;
 *   - history as context (`prompt.ts`): a graph's JSON is long and says little to the model on a
 *     follow-up, so it is replaced by a short note naming what it plotted; and the sanitizer's HTML
 *     escaping is undone, so the model reads `x < 3` rather than `x &lt; 3` (and does not copy the
 *     entity into a formula it writes next).
 *
 * The span rules below mirror the app's parser closely enough for those two uses; the app's parser
 * stays the authority on how an answer is drawn.
 */

/** A graph block, or an unclosed one running to the end of a truncated answer. */
const GRAPH_BLOCK = /\[\[graph\]\]([\s\S]*?)(?:\[\[\/graph\]\]|$)/g;

/** Display math: `$$...$$`, across lines. */
const DISPLAY_MATH = /(?<!\\)\$\$[\s\S]+?\$\$/g;

/**
 * Inline math, by the app's rules: the opening `$` is not escaped, not preceded by a digit ("5$")
 * and not followed by a space; the closing `$` is not preceded by a space and not followed by a
 * digit; the formula stays on one line.
 */
// eslint-disable-next-line security/detect-unsafe-regex -- each attempt stops at the next "$" or line end, so it is linear per line
const INLINE_MATH = /(?<![\\\d$])\$[^\s$](?:[^$\n]*?[^\s\\$])?\$(?![\d$])/g;

/** The answer with every formula and graph block blanked out, for reading citations from it. */
export function proseOnly(text: string): string {
  return text.replace(GRAPH_BLOCK, " ").replace(DISPLAY_MATH, " ").replace(INLINE_MATH, " ");
}

const SANITIZER_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["#39", "'"],
  ["#x27", "'"],
]);

/**
 * Undo the HTML escaping `sanitizePlainText` applied when the turn was stored (`&lt;` back to `<`,
 * `&amp;` to `&`). One pass, so a literal `&amp;lt;` comes back as the text `&lt;`, not `<`. Only
 * for text going back into a prompt: the request boundary (`escapeBoundaryCollisions`) still runs
 * afterwards, so an unescaped `<` cannot forge a source or conversation tag.
 */
export function unescapeStoredText(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, name: string) => {
    return SANITIZER_ENTITIES.get(name) ?? `&${name};`;
  });
}

/** A short, readable stand-in for a graph block: what it plotted, never its JSON. */
function graphNote(json: string): string {
  try {
    const spec: unknown = JSON.parse(json.trim());
    if (typeof spec === "object" && spec !== null) {
      const { title, fns, series } = spec as { title?: unknown; fns?: unknown; series?: unknown };
      const names: string[] = [];
      if (typeof title === "string") names.push(title);
      for (const item of [
        ...(Array.isArray(fns) ? fns : []),
        ...(Array.isArray(series) ? series : []),
      ]) {
        if (typeof item !== "object" || item === null) continue;
        const { name, expr } = item as { name?: unknown; expr?: unknown };
        if (typeof name === "string") names.push(name);
        else if (typeof expr === "string") names.push(`y = ${expr}`);
      }
      const label = names
        .map((name) => name.replace(/\s+/g, " ").trim())
        .filter((name) => name.length > 0)
        .slice(0, 4)
        .join("; ")
        .slice(0, 120);
      if (label.length > 0) return `(graph: ${label})`;
    }
  } catch {
    // An invalid block was hidden from the student; the note says only that a graph was there.
  }
  return "(graph)";
}

/** An earlier answer as the model should read it in the conversation history. */
export function answerForHistory(answer: string): string {
  return unescapeStoredText(answer).replace(GRAPH_BLOCK, (_, json: string) => graphNote(json));
}
