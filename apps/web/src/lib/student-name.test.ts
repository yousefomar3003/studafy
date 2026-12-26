// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { studentFullName } from "./student-name";

describe("studentFullName", () => {
  test("is the first and last name", () => {
    expect(studentFullName({ first_name: "Bader", last_name: "Alhindi" })).toBe("Bader Alhindi");
  });

  test("never puts the preferred name in place of the first name", () => {
    expect(
      studentFullName({ first_name: "Bader", last_name: "Alhindi", preferred_name: "Bado" }),
    ).toBe("Bader Alhindi (Bado)");
  });

  test("leaves out a preferred name that is blank or only repeats the name", () => {
    expect(
      studentFullName({ first_name: "Bader", last_name: "Alhindi", preferred_name: " " }),
    ).toBe("Bader Alhindi");
    expect(
      studentFullName({ first_name: "Bader", last_name: "Alhindi", preferred_name: "Bader" }),
    ).toBe("Bader Alhindi");
    expect(
      studentFullName({ first_name: "Bader", last_name: "Alhindi", preferred_name: "Alhindi" }),
    ).toBe("Bader Alhindi");
  });
});
