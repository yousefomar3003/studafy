// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, it } from "bun:test";

import { localizedName } from "./localized-name";

describe("localizedName", () => {
  it("shows the English name in English", () => {
    expect(localizedName("en", "Arabic", "اللغة العربية")).toBe("Arabic");
  });

  it("shows the Arabic name in Arabic", () => {
    expect(localizedName("ar", "Arabic", "اللغة العربية")).toBe("اللغة العربية");
  });

  it("falls back to English when the Arabic name is blank", () => {
    expect(localizedName("ar", "Art", null)).toBe("Art");
    expect(localizedName("ar", "Art", "  ")).toBe("Art");
  });
});
