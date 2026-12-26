// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { isRedundantPreferredName, toStudentImportRecord } from "./record";

const row = (preferred: string) =>
  toStudentImportRecord(2, {
    admission_number: "A-1",
    first_name: "Bader",
    last_name: "Alhindi",
    preferred_name: preferred,
  });

describe("preferred name", () => {
  test("a preferred name that repeats the family, first or full name is dropped", () => {
    expect(row("Alhindi").record?.preferred_name).toBeNull();
    expect(row(" alhindi ").record?.preferred_name).toBeNull();
    expect(row("Bader").record?.preferred_name).toBeNull();
    expect(row("Bader  Alhindi").record?.preferred_name).toBeNull();
  });

  test("a real preferred name is kept", () => {
    expect(row("Bado").record?.preferred_name).toBe("Bado");
  });

  test("a blank preferred name is never redundant", () => {
    expect(isRedundantPreferredName(null, { first_name: "", last_name: "" })).toBe(false);
  });
});

describe("admission number", () => {
  const admission = (value: string) =>
    toStudentImportRecord(2, { admission_number: value, first_name: "A", last_name: "B" }).record
      ?.admission_number;

  test("Arabic and Persian digits read as 0-9", () => {
    expect(admission("١٠٠١")).toBe("1001");
    expect(admission("۲۰۲")).toBe("202");
  });

  test("invisible marks are removed", () => {
    expect(admission("\u200f1001\u200b")).toBe("1001");
  });
});
