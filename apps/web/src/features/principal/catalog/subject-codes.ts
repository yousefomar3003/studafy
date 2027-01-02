import type { Course } from "../school/queries";

const BASE_LENGTH = 4;
const FALLBACK = "SUBJ";

/**
 * A short code for a subject the admin only names: "Mathematics" → MATH, "Physical Education" → PE.
 * Codes are unique in a school, so a taken one gets a number (MATH-2). `taken` is compared ignoring
 * case. The admin can change it later with Edit.
 */
export function subjectCode(name: string, taken: readonly string[]): string {
  const words = name.toUpperCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  // The Arabic article would make every initial the same letter.
  const initial = (word: string) => [...word.replace(/^ال(?=.)/u, "")][0];
  const base =
    (words.length > 1
      ? words.map(initial).join("")
      : [...(words[0] ?? "")].slice(0, BASE_LENGTH).join("")) || FALLBACK;
  // Initials of a very long name stay within the code's length.
  const short = [...base].slice(0, 10).join("");
  const used = new Set(taken.map((code) => code.toUpperCase()));
  let code = short;
  for (let n = 2; used.has(code); n += 1) code = `${short}-${n}`;
  return code;
}

/** Whether two catalog names read the same, ignoring case and surrounding space. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The course a subject was added with: its only course, under the subject's own name. The catalog
 * shows the two as one row.
 */
export function ownCourse(
  subject: { name: string },
  courses: readonly Course[],
): Course | undefined {
  const [only] = courses;
  return courses.length === 1 && only && sameName(only.name, subject.name) ? only : undefined;
}
