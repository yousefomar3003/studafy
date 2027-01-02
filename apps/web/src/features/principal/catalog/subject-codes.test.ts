// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { subjectCode } from "./subject-codes";

describe("subjectCode", () => {
  test("shortens one word, and takes the initials of several", () => {
    expect(subjectCode("Math", [])).toBe("MATH");
    expect(subjectCode(" mathematics ", [])).toBe("MATH");
    expect(subjectCode("Physical Education", [])).toBe("PE");
  });

  test("numbers a code that is taken, ignoring case", () => {
    expect(subjectCode("Math", ["math"])).toBe("MATH-2");
    expect(subjectCode("Math", ["MATH", "MATH-2"])).toBe("MATH-3");
  });

  test("handles an Arabic name and one with no letters", () => {
    expect(subjectCode("علوم", [])).toBe("علوم");
    expect(subjectCode("التربية الفنية", [])).toBe("تف");
    expect(subjectCode("!!!", [])).toBe("SUBJ");
  });
});
