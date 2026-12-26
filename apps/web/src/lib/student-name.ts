import { isRedundantPreferredName } from "@studafy/student-import";

/**
 * A student's name as lists and pickers show it: the real first and last name, with a preferred
 * name in brackets when the school recorded one that differs ("Bader Alhindi (Bado)").
 *
 * Never the preferred name in place of the first name: a preferred name is free text an import can
 * fill with anything -- a family name typed into that column made a student read "Alhindi Alhindi"
 * on the roster while the account said "Bader Alhindi".
 */
export function studentFullName(student: {
  first_name: string;
  last_name: string;
  preferred_name?: string | null;
}): string {
  const full = `${student.first_name} ${student.last_name}`;
  const preferred = student.preferred_name?.trim();
  // A preferred name that only repeats the name ("Bader Alhindi (Alhindi)") adds nothing.
  return preferred && !isRedundantPreferredName(preferred, student)
    ? `${full} (${preferred})`
    : full;
}
