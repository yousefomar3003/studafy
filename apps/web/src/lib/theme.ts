import { useCallback, useSyncExternalStore } from "react";

/**
 * The person's colour scheme choice. `system` follows the device (`prefers-color-scheme`, which the
 * design tokens already honour); `light` and `dark` force one through `data-theme` on `<html>`
 * (see `@studafy/ui` tokens.css). Kept in this browser only: it is a display preference, like the
 * language, not account data.
 */
export const THEME_PREFERENCES = ["system", "light", "dark"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const THEME_STORAGE_KEY = "studafy:theme";

const listeners = new Set<() => void>();

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    // Storage can be blocked (private mode, sandboxed frames); the preference then lasts the visit.
    return undefined;
  }
}

let current: ThemePreference = readStored();

function readStored(): ThemePreference {
  const stored = storage()?.getItem(THEME_STORAGE_KEY);
  return (THEME_PREFERENCES as readonly string[]).includes(stored ?? "")
    ? (stored as ThemePreference)
    : "system";
}

function apply(preference: ThemePreference): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (preference === "system") delete root.dataset.theme;
  else root.dataset.theme = preference;
}

/** Applies the stored choice. Called once before the app renders, so there is no flash of the other scheme. */
export function applyStoredTheme(): void {
  current = readStored();
  apply(current);
}

export function getThemePreference(): ThemePreference {
  return current;
}

export function setThemePreference(preference: ThemePreference): void {
  current = preference;
  const store = storage();
  if (preference === "system") store?.removeItem(THEME_STORAGE_KEY);
  else store?.setItem(THEME_STORAGE_KEY, preference);
  apply(preference);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current choice and a setter; every component using it re-renders when it changes. */
export function useThemePreference(): [ThemePreference, (preference: ThemePreference) => void] {
  const preference = useSyncExternalStore(subscribe, getThemePreference, getThemePreference);
  const set = useCallback((next: ThemePreference) => setThemePreference(next), []);
  return [preference, set];
}
