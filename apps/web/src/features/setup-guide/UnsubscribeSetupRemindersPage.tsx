import { ApiError } from "@studafy/api-client";
import { Button } from "@studafy/ui";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { useSeo } from "../../components/Seo";
import { api } from "../../lib/api";
import { useTranslation } from "../../lib/i18n";

import type { ReactNode } from "react";

/** The page the reminder email's unsubscribe link opens. */
export const UNSUBSCRIBE_PATH = "/setup-reminders/unsubscribe";

/** The shape the API accepts: 64 lowercase hex characters. */
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

type Outcome = "done" | "invalid" | "failed";

/**
 * Where a setup reminder email's "stop these emails" link lands
 * (`/setup-reminders/unsubscribe#token=...`). Public: the person may not be signed in.
 *
 * Built like the school verification page (`routes/onboarding/VerifyEmailPage.tsx`): the token is in
 * the fragment so it never reaches a server log, and it is removed from the address bar once read.
 * Nothing is sent until the button is pressed, so a mail scanner opening the link does not turn
 * anyone's reminders off.
 */
export default function UnsubscribeSetupRemindersPage() {
  const { t } = useTranslation();
  useSeo({
    title: t("setupGuide.unsubscribe.seoTitle"),
    description: t("setupGuide.unsubscribe.seoDescription"),
    path: UNSUBSCRIBE_PATH,
  });

  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(hash.slice(1)).get("token"));
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    if (hash) navigate(pathname, { replace: true });
  }, [hash, pathname, navigate]);

  const wellFormed = token !== null && TOKEN_PATTERN.test(token);

  async function handleUnsubscribe() {
    if (!token || !wellFormed) return;
    setSubmitting(true);
    setOutcome(null);
    try {
      await api.POST("/api/setup/reminders/unsubscribe", { body: { token } });
      setOutcome("done");
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : null;
      setOutcome(status === 404 || status === 400 ? "invalid" : "failed");
    } finally {
      setSubmitting(false);
    }
  }

  if (outcome === "done") {
    return (
      <PageShell>
        <h1>{t("setupGuide.unsubscribe.doneTitle")}</h1>
        <p role="status">{t("setupGuide.unsubscribe.doneBody")}</p>
        <SignInLink />
      </PageShell>
    );
  }

  if (!wellFormed || outcome === "invalid") {
    return (
      <PageShell>
        <h1>{t("setupGuide.unsubscribe.title")}</h1>
        <p role="alert">
          {token
            ? t("setupGuide.unsubscribe.linkInvalid")
            : t("setupGuide.unsubscribe.linkIncomplete")}
        </p>
        <SignInLink />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <h1>{t("setupGuide.unsubscribe.title")}</h1>
      {outcome === "failed" ? (
        <p role="alert">{t("setupGuide.unsubscribe.error")}</p>
      ) : (
        <p>{t("setupGuide.unsubscribe.body")}</p>
      )}
      <Button type="button" loading={submitting} onClick={handleUnsubscribe}>
        {t("setupGuide.unsubscribe.submit")}
      </Button>
    </PageShell>
  );
}

function PageShell({ children }: { children: ReactNode }) {
  return (
    <section className="marketing-section">
      <div className="marketing-container marketing-about-body">{children}</div>
    </section>
  );
}

function SignInLink() {
  const { t } = useTranslation();
  return (
    <p>
      <Link to="/auth/login">{t("setupGuide.unsubscribe.signIn")}</Link>
    </p>
  );
}
