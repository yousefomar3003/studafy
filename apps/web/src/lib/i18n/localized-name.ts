import { useCallback } from "react";

import { useLocale } from "./context";

/**
 * A name stored in English and, optionally, Arabic (a subject's, a grade's, a term's...), in the
 * language the user reads the app in. Arabic falls back to the English name when the school left
 * the Arabic one blank, so a row never renders empty.
 */
export function localizedName(
  locale: string,
  en: string | null | undefined,
  ar: string | null | undefined,
): string {
  const arabic = ar?.trim();
  if (locale.toLowerCase().startsWith("ar") && arabic) return arabic;
  return en ?? arabic ?? "";
}

/** {@link localizedName} bound to the active locale, for components. */
export function useLocalizedName(): (
  en: string | null | undefined,
  ar: string | null | undefined,
) => string {
  const { locale } = useLocale();
  return useCallback((en, ar) => localizedName(locale, en, ar), [locale]);
}
