import { directionFor, useLocale } from "../../../lib/i18n";

import type { Locale } from "../../../lib/i18n";

/**
 * Year names and other names that are mostly digits and punctuation ("2026-2027",
 * "2026 – 2027", "Term 1 2026/27") keep their own order inside Arabic text.
 *
 * Without an isolate, an RTL line splits such a name into runs around its separators and the
 * reader sees "2027-2026". In Arabic the text is wrapped in a first-strong isolate
 * (U+2068 … U+2069): a name with no letters reads left to right, a name written in Arabic still
 * reads right to left, and neither disturbs the sentence around it. English text is left as it
 * is. In JSX prefer `<bdi>`, which does the same; this is for text that must stay a string — an
 * i18n interpolation, a select option, a caption.
 */

const FIRST_STRONG_ISOLATE = String.fromCharCode(0x2068);
const POP_ISOLATE = String.fromCharCode(0x2069);

export function isolateText(text: string, locale: Locale): string {
  if (text === "" || directionFor(locale) !== "rtl") return text;
  return `${FIRST_STRONG_ISOLATE}${text}${POP_ISOLATE}`;
}

/** `isolateText` for the reader's language. */
export function useIsolate(): (text: string) => string {
  const { locale } = useLocale();
  return (text) => isolateText(text, locale);
}
