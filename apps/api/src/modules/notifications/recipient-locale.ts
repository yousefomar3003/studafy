import { isTemplateLocale } from "@studafy/notification-templates";

import type { TemplateLocale } from "@studafy/notification-templates";
import type { TransactionSql } from "postgres";

/**
 * One recipient's template locale in the armed school, for a notice the API writes itself: the
 * language they use the app in (saved by the apps, migration 000273), then the school's, then
 * English -- the order the workers' dispatcher uses (resolveLocale).
 */
export async function recipientLocale(tx: TransactionSql, userId: string): Promise<TemplateLocale> {
  const [row] = await tx<{ recipient_locale: string | null; school_locale: string | null }[]>`
    SELECT recipient_locale, school_locale FROM app.notification_locales(${userId}::uuid)
  `;
  if (isTemplateLocale(row?.recipient_locale)) return row.recipient_locale;
  if (isTemplateLocale(row?.school_locale)) return row.school_locale;
  return "en";
}
