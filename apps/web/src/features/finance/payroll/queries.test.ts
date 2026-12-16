// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { minorToInput, monthEnd, parseMajorToMinor, payItemLabel } from "./queries";

describe("payItemLabel", () => {
  const t = (key: string) => `t:${key}`;
  const statutory = { code: "statutory", amount_minor: 1 };

  test("an Arabic reader sees social security in Arabic; anyone else the English name", () => {
    expect(payItemLabel({ ...statutory, label: "SSC", label_ar: "الضمان" }, t, "ar")).toBe(
      "الضمان",
    );
    expect(payItemLabel({ ...statutory, label: "SSC", label_ar: "الضمان" }, t, "en")).toBe("SSC");
    // Saved before rules had an Arabic name: the preset's own name, translated.
    expect(payItemLabel({ ...statutory, label: "Social Security" }, t, "ar")).toBe(
      "t:payroll.presetNames.jo_ssc",
    );
    expect(payItemLabel({ ...statutory, label: "Own fund" }, t, "ar")).toBe("Own fund");
    expect(payItemLabel({ code: "basic", label: null, amount_minor: 1 }, t, "ar")).toBe(
      "t:payroll.codes.basic",
    );
  });
});

describe("parseMajorToMinor", () => {
  test("reads a decimal at the currency's precision without float error", () => {
    expect(parseMajorToMinor("750", 3)).toBe(750_000);
    expect(parseMajorToMinor("1,250.5", 3)).toBe(1_250_500);
    expect(parseMajorToMinor("0.1", 2)).toBe(10);
    expect(parseMajorToMinor("19.99", 2)).toBe(1999);
    expect(parseMajorToMinor(" 40.000 ", 3)).toBe(40_000);
  });

  test("refuses text, negatives and too many decimals", () => {
    expect(parseMajorToMinor("", 3)).toBeNull();
    expect(parseMajorToMinor("abc", 3)).toBeNull();
    expect(parseMajorToMinor("-5", 3)).toBeNull();
    expect(parseMajorToMinor("1.0005", 3)).toBeNull();
    expect(parseMajorToMinor("1.5", 0)).toBeNull();
  });
});

describe("minorToInput", () => {
  test("writes minor units back as the decimal a field shows", () => {
    expect(minorToInput(125_500, 3)).toBe("125.500");
    expect(minorToInput(5, 3)).toBe("0.005");
    expect(minorToInput(1999, 2)).toBe("19.99");
    expect(minorToInput(42, 0)).toBe("42");
  });
});

describe("monthEnd", () => {
  test("is the month's last day, leap years included", () => {
    expect(monthEnd("2026-11")).toBe("2026-11-30");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(monthEnd("2026-12")).toBe("2026-12-31");
  });
});
