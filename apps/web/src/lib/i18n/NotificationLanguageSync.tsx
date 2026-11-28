import { useEffect, useState } from "react";

import { api } from "../api";
import { useAuth } from "../auth/context";

import { useLocale } from "./context";

import type { Locale } from "./config";

/** Sends one person's notification language; resolves true when the server saved it. */
type SaveLanguage = (language: Locale) => Promise<boolean>;

/**
 * The save, once per person and language: a repeat is not sent, and a failed save is sent again on
 * the next call. Pure, so it is tested without React.
 */
export function createNotificationLanguageSaver(save: SaveLanguage) {
  let saved: string | null = null;
  return (userId: string | null, language: Locale): void => {
    if (!userId) return;
    const key = `${userId}:${language}`;
    if (saved === key) return;
    saved = key;
    const forget = () => {
      if (saved === key) saved = null;
    };
    void save(language).then((ok) => (ok ? undefined : forget()), forget);
  };
}

const saveToApi: SaveLanguage = async (language) => {
  const { error } = await api.PUT("/api/notification-preferences/language", {
    body: { language },
  });
  return !error;
};

/**
 * Renders nothing; inside `AuthProvider` it saves the language the person uses the web app in as
 * their notification language (`PUT /api/notification-preferences/language`, migration 000273), so
 * their notifications are written in it rather than the school's language. Sent at sign-in and
 * whenever the language changes.
 */
export function NotificationLanguageSync(): null {
  const { isAuthenticated, userId } = useAuth();
  const { locale } = useLocale();
  const [saveOnce] = useState(() => createNotificationLanguageSaver(saveToApi));

  useEffect(() => {
    if (isAuthenticated) saveOnce(userId, locale);
  }, [isAuthenticated, userId, locale, saveOnce]);

  return null;
}
