// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { greetingFamilyName } from "./service";

describe("greetingFamilyName", () => {
  test("drops the word the greeting already says, so the Arabic reminder never reads 'عائلة عائلة'", () => {
    expect(greetingFamilyName("عائلة باسل فارس")).toBe("باسل فارس");
    expect(greetingFamilyName("Family of Bassel Fares")).toBe("Bassel Fares");
    expect(greetingFamilyName("family of  Maha Saleh ")).toBe("Maha Saleh");
  });

  test("keeps a name the school chose", () => {
    expect(greetingFamilyName("The Haddads")).toBe("The Haddads");
    expect(greetingFamilyName("Family")).toBe("Family");
    expect(greetingFamilyName("عائلة")).toBe("عائلة");
  });
});
