import { PERMISSIONS } from "@studafy/constants";
import { Link } from "react-router-dom";

import { usePermissions } from "../../lib/auth";
import { useFormatters, useTranslation } from "../../lib/i18n";

import { overallProgress, useSetupProgressQuery } from "./queries";

import "./setup-banner.css";

/** Where the banner leads: the guided setup checklist. */
export const SETUP_GUIDE_PATH = "/portal/setup";

/**
 * "Setup 40% done · Next: Invite the principal · Continue" on the school admin, principal and finance
 * homes, until the signed-in person's setup checklists are finished. The next step is the guide's
 * own (the earliest phase first, across the person's checklists). Shares the setup guide's cached
 * progress.
 *
 * Shows nothing — and, without `setupGuide:use`, asks nothing — when the session has no checklist
 * (other roles, or a Studafy platform operator, who holds every permission but runs no school),
 * while loading, when everything is done or marked not needed, or when the request fails: a
 * dashboard must never break or nag over a reminder.
 */
export function SetupProgressBanner() {
  const { t, i18n } = useTranslation();
  const { formatNumber } = useFormatters();
  const permissions = usePermissions();
  const eligible =
    permissions.has(PERMISSIONS.SETUP_GUIDE_USE) && !permissions.has(PERMISSIONS.PLATFORM_READ);
  const progress = useSetupProgressQuery(eligible);

  if (!eligible || !progress.data) return null;
  const overall = overallProgress(progress.data.sections, progress.data.next_step_id);
  if (overall.complete || overall.total === 0) return null;

  const percent = formatNumber(Math.floor(overall.ratio * 100) / 100, { style: "percent" });
  const nextTitle = overall.nextStep?.title[i18n.language.startsWith("ar") ? "ar" : "en"];

  return (
    <section className="setup-banner" aria-label={t("home.setupBanner.label")}>
      <p className="setup-banner__text">{t("home.setupBanner.progress", { percent })}</p>
      {nextTitle ? (
        <p className="setup-banner__next">{t("home.setupBanner.next", { step: nextTitle })}</p>
      ) : null}
      <div className="setup-banner__bar" aria-hidden="true">
        <span style={{ inlineSize: `${overall.ratio * 100}%` }} />
      </div>
      <Link className="setup-banner__link" to={SETUP_GUIDE_PATH}>
        {t("home.setupBanner.continue")}
        <span className="setup-banner__arrow" aria-hidden="true">
          →
        </span>
      </Link>
    </section>
  );
}
