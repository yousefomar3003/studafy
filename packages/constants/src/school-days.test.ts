// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { defaultSchoolDaysForCountry } from "./school-days";

describe("defaultSchoolDaysForCountry", () => {
  test("Monday to Friday in the UAE, Lebanon, Morocco and Tunisia", () => {
    for (const code of ["AE", "LB", "MA", "TN", "ae"]) {
      expect(defaultSchoolDaysForCountry(code)).toEqual([1, 2, 3, 4, 5]);
    }
  });

  test("Sunday to Thursday elsewhere in the region, and as the fallback", () => {
    for (const code of [
      "SA",
      "JO",
      "EG",
      "KW",
      "QA",
      "BH",
      "OM",
      "IQ",
      "DZ",
      "PS",
      "SY",
      "LY",
      "SD",
      "YE",
      "US",
      "",
      null,
      undefined,
    ]) {
      expect(defaultSchoolDaysForCountry(code)).toEqual([7, 1, 2, 3, 4]);
    }
  });

  test("returns a fresh array the caller may change", () => {
    const week = defaultSchoolDaysForCountry("AE");
    week.push(6);
    expect(defaultSchoolDaysForCountry("AE")).toEqual([1, 2, 3, 4, 5]);
  });
});
