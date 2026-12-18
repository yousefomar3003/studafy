// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, test } from "bun:test";

import {
  THEME_STORAGE_KEY,
  applyStoredTheme,
  getThemePreference,
  setThemePreference,
} from "./theme";

afterEach(() => {
  setThemePreference("system");
});

describe("theme preference", () => {
  test("light and dark are stored and set on <html>", () => {
    setThemePreference("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    setThemePreference("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  test("system clears the stored choice and follows the device", () => {
    setThemePreference("dark");
    setThemePreference("system");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  test("the stored choice is applied on start; an unknown value falls back to system", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    applyStoredTheme();
    expect(getThemePreference()).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    applyStoredTheme();
    expect(getThemePreference()).toBe("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
