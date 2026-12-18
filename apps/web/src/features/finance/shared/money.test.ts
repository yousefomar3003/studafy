// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  currencyDigits,
  formatAmountNumber,
  formatMinorMoney,
  formatMoney,
  formatSignedMoney,
} from "./money";

const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);

describe("formatMoney", () => {
  test("groups digits and puts the currency after the number", () => {
    expect(formatMoney(14836.99, "JOD", "en")).toBe(`14,836.990 JOD`);
    expect(formatMoney("3400.000", "JOD", "en")).toBe(`3,400.000 JOD`);
  });

  test("reads the same in Arabic, kept left to right so it never shows as JOD 300.000", () => {
    expect(formatMoney("300.000", "JOD", "ar")).toBe(`${LRI}300.000 JOD${PDI}`);
    expect(formatMoney(3400, "JOD", "ar")).toBe(`${LRI}3,400.000 JOD${PDI}`);
  });

  test("uses the currency's own decimals unless told otherwise", () => {
    expect(formatMoney(1500, "SAR", "en")).toBe(`1,500.00 SAR`);
    expect(formatMoney(1500, "JOD", "en", 2)).toBe(`1,500.00 JOD`);
  });

  test("never rounds a decimal string: it is padded, not cut", () => {
    expect(formatMoney("1800.75", "JOD", "en")).toBe(`1,800.750 JOD`);
    expect(formatMoney("12345678901234567.125", "JOD", "en")).toBe(
      `12,345,678,901,234,567.125 JOD`,
    );
    expect(formatMoney("-250.5", "JOD", "en")).toBe(`-250.500 JOD`);
  });

  test("shows a dash for a missing amount and passes an unreadable one through", () => {
    expect(formatMoney(null, "JOD", "en")).toBe("—");
    expect(formatMoney(undefined, "JOD", "en")).toBe("—");
    expect(formatMoney("n/a", "JOD", "en")).toBe(`n/a JOD`);
  });

  test("leaves the code off when there is no currency", () => {
    expect(formatMoney("12.5", "", "en")).toBe("12.50");
  });
});

describe("formatMinorMoney", () => {
  test("turns minor units into the currency's decimals without float error", () => {
    expect(formatMinorMoney(1_250_000, 3, "JOD", "en")).toBe(`1,250.000 JOD`);
    expect(formatMinorMoney(5, 3, "JOD", "en")).toBe(`0.005 JOD`);
    expect(formatMinorMoney(-12_345, 2, "SAR", "en")).toBe(`-123.45 SAR`);
    expect(formatMinorMoney(300_000, 3, "JOD", "ar")).toBe(`${LRI}300.000 JOD${PDI}`);
  });
});

describe("formatSignedMoney", () => {
  test("shows the direction, with the sign kept on the number in Arabic", () => {
    expect(formatSignedMoney("1234.5", "+", "JOD", "en")).toBe("+1,234.500 JOD");
    expect(formatSignedMoney("35.75", "−", "JOD", "en")).toBe("−35.750 JOD");
    expect(formatSignedMoney("35.75", "−", "JOD", "ar")).toBe(`${LRI}−35.750 JOD${PDI}`);
  });
});

describe("formatAmountNumber", () => {
  test("is the grouped figure alone, Western digits in both languages", () => {
    expect(formatAmountNumber("15250.5", "JOD", "en")).toBe("15,250.500");
    expect(formatAmountNumber(15250.5, "JOD", "ar")).toBe("15,250.500");
  });
});

describe("currencyDigits", () => {
  test("knows the region's currencies and falls back for an unknown code", () => {
    expect(currencyDigits("JOD")).toBe(3);
    expect(currencyDigits("SAR")).toBe(2);
    expect(currencyDigits("AED")).toBe(2);
    expect(currencyDigits("not a code")).toBe(2);
  });
});
