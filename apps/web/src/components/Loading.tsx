import { useTranslation } from "../lib/i18n";

import "./loading.css";

/**
 * What a page shows while it loads: the outline of a page (a title, a line of text and a few
 * cards) with a soft shimmer, in place of a bare "Loading…" line. Used as the Suspense fallback
 * for lazy pages and by pages waiting for their first data. It fades in after a moment, so a page
 * that loads quickly doesn't flash it. Screen readers hear the `label` (default "Loading…").
 */
export function Loading({ label }: { label?: string } = {}) {
  const { t } = useTranslation();

  return (
    <div className="page-loading" role="status" aria-live="polite">
      <span className="page-loading__label">{label ?? t("site.common.loading")}</span>
      <div className="page-loading__title" aria-hidden="true" />
      <div className="page-loading__line" aria-hidden="true" />
      <div className="page-loading__line page-loading__line--short" aria-hidden="true" />
      <div className="page-loading__cards" aria-hidden="true">
        <div className="page-loading__card" />
        <div className="page-loading__card" />
        <div className="page-loading__card" />
      </div>
    </div>
  );
}
