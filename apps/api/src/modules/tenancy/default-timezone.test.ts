/* eslint-disable import-x/no-unresolved -- "bun:test" is a virtual Bun built-in */
import { describe, expect, test } from "bun:test";
/* eslint-enable import-x/no-unresolved */

import {
  COUNTRY_DEFAULT_TIMEZONES,
  FALLBACK_SCHOOL_TIMEZONE,
  defaultTimezoneForCountryCode,
} from "./default-timezone";
import { timezoneSchema } from "./settings/schemas";

describe("defaultTimezoneForCountryCode", () => {
  test("maps the region's countries to their zone", () => {
    expect(defaultTimezoneForCountryCode("JO")).toBe("Asia/Amman");
    expect(defaultTimezoneForCountryCode("SA")).toBe("Asia/Riyadh");
    expect(defaultTimezoneForCountryCode("AE")).toBe("Asia/Dubai");
    expect(defaultTimezoneForCountryCode("EG")).toBe("Africa/Cairo");
    expect(defaultTimezoneForCountryCode("PS")).toBe("Asia/Hebron");
    expect(defaultTimezoneForCountryCode("YE")).toBe("Asia/Aden");
  });

  test("accepts a lowercase code", () => {
    expect(defaultTimezoneForCountryCode("kw")).toBe("Asia/Kuwait");
  });

  test("keeps the column default for an unlisted or missing country", () => {
    expect(defaultTimezoneForCountryCode("US")).toBe(FALLBACK_SCHOOL_TIMEZONE);
    expect(defaultTimezoneForCountryCode(undefined)).toBe(FALLBACK_SCHOOL_TIMEZONE);
    expect(FALLBACK_SCHOOL_TIMEZONE).toBe("Africa/Casablanca");
  });

  test("every zone is one the settings API accepts and the runtime knows", () => {
    for (const zone of Object.values(COUNTRY_DEFAULT_TIMEZONES)) {
      expect(timezoneSchema.safeParse(zone).success).toBe(true);
      expect(() => new Intl.DateTimeFormat("en", { timeZone: zone })).not.toThrow();
    }
  });
});
