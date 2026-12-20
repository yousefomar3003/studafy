import type { TransactionSql } from "postgres";

/**
 * The time zone a new school starts with, from its country (setup guide plan F2.2).
 *
 * app.school_settings.timezone defaults to Africa/Casablanca (000039), which is wrong for nearly
 * every school we sign up: a Jordanian school's attendance days, deadlines and reminders ran two
 * hours early until someone found the setting. Registration and an approved school application now
 * write the country's zone instead; a country with no entry keeps the column default. Each country
 * here has one zone for the whole country, so no city has to be guessed. Existing schools are never
 * touched: this runs only when a school is created.
 */
export const COUNTRY_DEFAULT_TIMEZONES: Readonly<Record<string, string>> = {
  JO: "Asia/Amman",
  SA: "Asia/Riyadh",
  AE: "Asia/Dubai",
  KW: "Asia/Kuwait",
  QA: "Asia/Qatar",
  BH: "Asia/Bahrain",
  OM: "Asia/Muscat",
  EG: "Africa/Cairo",
  LB: "Asia/Beirut",
  IQ: "Asia/Baghdad",
  PS: "Asia/Hebron",
  SY: "Asia/Damascus",
  MA: "Africa/Casablanca",
  TN: "Africa/Tunis",
  DZ: "Africa/Algiers",
  LY: "Africa/Tripoli",
  SD: "Africa/Khartoum",
  YE: "Asia/Aden",
};

/** The column default (000039), kept for a country not listed above. */
export const FALLBACK_SCHOOL_TIMEZONE = "Africa/Casablanca";

/** The zone for an ISO 3166-1 alpha-2 code; the fallback for an unknown or missing one. */
export function defaultTimezoneForCountryCode(alpha2: string | null | undefined): string {
  if (!alpha2) return FALLBACK_SCHOOL_TIMEZONE;
  return COUNTRY_DEFAULT_TIMEZONES[alpha2.toUpperCase()] ?? FALLBACK_SCHOOL_TIMEZONE;
}

/** The zone for a row of app.countries, read in the caller's transaction. */
export async function defaultTimezoneForCountry(
  tx: TransactionSql,
  countryId: string,
): Promise<string> {
  const [country] = await tx<{ alpha2_code: string }[]>`
    SELECT alpha2_code FROM app.countries WHERE id = ${countryId}::uuid
  `;
  return defaultTimezoneForCountryCode(country?.alpha2_code);
}
