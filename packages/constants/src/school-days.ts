/**
 * The school week a school is offered before it saves its own attendance settings (000280).
 *
 * ISO weekdays, 1 = Monday … 7 = Sunday, in the order a week is read in that country. Only a
 * proposal: school days are not enforced until the school saves its attendance settings, and a
 * week the school already set (in the timetable) is never replaced by this one.
 */

/** Sunday to Thursday: most of the Gulf and the Levant, Egypt and North Africa east of Tunisia. */
export const SCHOOL_WEEK_SUNDAY_TO_THURSDAY: readonly number[] = Object.freeze([7, 1, 2, 3, 4]);

/** Monday to Friday. */
export const SCHOOL_WEEK_MONDAY_TO_FRIDAY: readonly number[] = Object.freeze([1, 2, 3, 4, 5]);

/** Countries (ISO 3166-1 alpha-2) whose schools usually run Monday to Friday. */
const MONDAY_TO_FRIDAY_COUNTRIES: ReadonlySet<string> = new Set(["AE", "LB", "MA", "TN"]);

/**
 * The default school week for a school in `countryCode` (ISO 3166-1 alpha-2, any case). Saudi
 * Arabia, Jordan, Egypt, Kuwait, Qatar, Bahrain, Oman, Iraq, Algeria, Palestine, Syria, Libya, Sudan
 * and Yemen run Sunday to Thursday, which is also the fallback for any other or unknown country.
 */
export function defaultSchoolDaysForCountry(countryCode: string | null | undefined): number[] {
  const code = countryCode?.trim().toUpperCase() ?? "";
  return [
    ...(MONDAY_TO_FRIDAY_COUNTRIES.has(code)
      ? SCHOOL_WEEK_MONDAY_TO_FRIDAY
      : SCHOOL_WEEK_SUNDAY_TO_THURSDAY),
  ];
}
