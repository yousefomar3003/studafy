// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { SAVABLE_TIMEZONE, timezoneLabel, timezoneOptions } from "./timezones";

describe("timezoneOptions", () => {
  test("offers the region's zones, each one the settings API will save", () => {
    const values = timezoneOptions().map((option) => option.value);
    for (const zone of ["Asia/Amman", "Asia/Riyadh", "Asia/Dubai", "Africa/Cairo"]) {
      expect(values).toContain(zone);
    }
    expect(values.every((zone) => SAVABLE_TIMEZONE.test(zone))).toBe(true);
  });

  test("labels start with the city, so typing a city jumps to it, and show the offset", () => {
    expect(timezoneLabel("Asia/Amman")).toMatch(/^Amman — Asia\/Amman \(GMT[+-]\d{2}:\d{2}\)$/);
    expect(timezoneLabel("America/New_York")).toStartWith("New York — America/New_York");
    const labels = timezoneOptions().map((option) => option.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, "en")));
  });

  test("keeps a saved zone this browser does not list", () => {
    const options = timezoneOptions("Asia/Calcutta_Old");
    expect(options[0]).toEqual({
      value: "Asia/Calcutta_Old",
      label: "Calcutta Old — Asia/Calcutta_Old",
    });
    expect(timezoneOptions("Asia/Amman")[0]?.value).not.toBe("Asia/Amman");
  });
});
