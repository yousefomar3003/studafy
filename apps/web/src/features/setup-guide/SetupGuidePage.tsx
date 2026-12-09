import { PERMISSIONS } from "@studafy/constants";
import { Button, Checkbox } from "@studafy/ui";
import { Link } from "react-router-dom";

import { LinkButton } from "../../components/LinkButton";
import { usePermissions } from "../../lib/auth";
import { useFormatters, useTranslation } from "../../lib/i18n";
import { SETUP_STEP_ARTICLES } from "../help/setup-step-articles";

import {
  IMPORT_DATA_STEP_IDS,
  overallProgress,
  useSetMySetupReminders,
  useSetSchoolSetupReminders,
  useSetupProgressQuery,
  useSkipSetupStep,
} from "./queries";

import type { SetupProgress, SetupSection, SetupStepProgress } from "./queries";

import "./setup-guide.css";

/** The help article that walks through a step, at `/help/<slug>`; null for a step without one. */
function helpHref(stepId: string): string | null {
  // eslint-disable-next-line security/detect-object-injection -- a lookup in a fixed map; unknown ids give undefined
  const slug = SETUP_STEP_ARTICLES[stepId];
  return slug ? `/help/${slug}` : null;
}

type Language = "en" | "ar";

/** The sentence that reads a step's counts ("212 of 300 students have a parent linked"), by step. */
const COUNTS_KEYS: Readonly<Record<string, string>> = {
  students_parents: "setupGuide.counts.studentsParents",
};

/** How far along a step measured over people is; nothing for other steps, or with nobody yet. */
function StepCounts({ step }: { step: SetupStepProgress }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
   
  const key = COUNTS_KEYS[step.id];
  if (!key || !step.counts || step.counts.total === 0) return null;
  return (
    <p className="setup-guide__step-counts">
      {t(key, {
        count: step.counts.total,
        done: formatNumber(step.counts.done),
        total: formatNumber(step.counts.total),
      })}
    </p>
  );
}

/**
 * The guided setup (`/portal/setup`, `setupGuide:use`): one checklist per setup role the signed-in
 * person holds (school admin, principal, finance), from `GET /api/setup/progress`. A step is never
 * ticked here: it is done when the school's data shows it, so each step links to the page that does
 * it. The next step to do sits at the top with one big button; a skippable step can be marked not
 * needed (and undone); the reminder email switches close the page.
 *
 * Step titles and "why" lines come with the progress in both languages (`@studafy/setup-guide`), so
 * the page picks the one matching the interface language.
 */
export default function SetupGuidePage() {
  const { t, i18n } = useTranslation();
  const progress = useSetupProgressQuery();
  const language: Language = i18n.language.startsWith("ar") ? "ar" : "en";

  return (
    <div className="setup-guide">
      <header className="setup-guide__header">
        <h1>{t("setupGuide.title")}</h1>
        <p className="setup-guide__intro">{t("setupGuide.intro")}</p>
      </header>

      {progress.isPending ? (
        <p role="status" aria-live="polite">
          {t("setupGuide.loading")}
        </p>
      ) : progress.isError ? (
        <div className="setup-guide__error" role="alert">
          <p>{t("setupGuide.error")}</p>
          <Button type="button" variant="secondary" onClick={() => void progress.refetch()}>
            {t("setupGuide.retry")}
          </Button>
        </div>
      ) : (
        <SetupGuideContent progress={progress.data} language={language} />
      )}
    </div>
  );
}

function SetupGuideContent({
  progress,
  language,
}: {
  progress: SetupProgress;
  language: Language;
}) {
  const { t } = useTranslation();
  const skip = useSkipSetupStep();

  if (progress.sections.length === 0) {
    return (
      <>
        <p className="setup-guide__muted">{t("setupGuide.empty")}</p>
        <Reminders progress={progress} />
      </>
    );
  }

  const overall = overallProgress(progress.sections);
  const pendingStepId = skip.isPending ? skip.variables.stepId : null;

  return (
    <>
      <section className="setup-guide__overall" aria-labelledby="setup-overall-heading">
        <ProgressSummary
          headingId="setup-overall-heading"
          heading={t("setupGuide.overall")}
          finished={overall.finished}
          total={overall.total}
          level={2}
        />
      </section>

      {overall.complete || !overall.nextStep ? (
        <section className="setup-guide__complete" role="status" aria-live="polite">
          <span className="setup-guide__complete-mark" aria-hidden="true">
            ✓
          </span>
          <div>
            <h2>{t("setupGuide.complete.title")}</h2>
            <p>{t("setupGuide.complete.body")}</p>
          </div>
        </section>
      ) : (
        <NextStep step={overall.nextStep} started={overall.finished > 0} language={language} />
      )}

      {skip.isError ? (
        <p className="setup-guide__alert" role="alert">
          {t("setupGuide.skipError")}
        </p>
      ) : null}

      {progress.sections.map((section) => (
        <ChecklistSection
          key={section.role}
          section={section}
          language={language}
          pendingStepId={pendingStepId}
          onSkip={(stepId, skipped) => skip.mutate({ stepId, skipped })}
        />
      ))}

      <Reminders progress={progress} />
    </>
  );
}

function ProgressSummary({
  headingId,
  heading,
  finished,
  total,
  level,
}: {
  headingId: string;
  heading: string;
  finished: number;
  total: number;
  level: 2 | 3;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const Heading = level === 2 ? "h2" : "h3";
  const ratio = total === 0 ? 1 : finished / total;
  return (
    <>
      <div className="setup-guide__progress-header">
        <Heading id={headingId} className="setup-guide__progress-heading">
          {heading}
        </Heading>
        <p className="setup-guide__count">
          {t("setupGuide.progress", { done: formatNumber(finished), total: formatNumber(total) })}
        </p>
      </div>
      <div
        className="setup-guide__bar"
        role="progressbar"
        aria-labelledby={headingId}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={finished}
        aria-valuetext={t("setupGuide.progress", {
          done: formatNumber(finished),
          total: formatNumber(total),
        })}
      >
        <span style={{ inlineSize: `${ratio * 100}%` }} />
      </div>
    </>
  );
}

function NextStep({
  step,
  started,
  language,
}: {
  step: SetupStepProgress;
  started: boolean;
  language: Language;
}) {
  const { t } = useTranslation();
  const help = helpHref(step.id);
  return (
    <section className="setup-guide__next" aria-labelledby="setup-next-heading">
      <p className="setup-guide__next-label">{t("setupGuide.next.label")}</p>
      {/* eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union */}
      <h2 id="setup-next-heading">{step.title[language]}</h2>
      {/* eslint-disable-next-line security/detect-object-injection -- as above */}
      <p className="setup-guide__next-why">{step.why[language]}</p>
      <StepCounts step={step} />
      <div>
        <LinkButton href={step.path}>
          {started ? t("setupGuide.next.continue") : t("setupGuide.next.start")}
        </LinkButton>{" "}
        {help ? (
          <Link className="setup-guide__help-link" to={help}>
            {t("setupGuide.help")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function ChecklistSection({
  section,
  language,
  pendingStepId,
  onSkip,
}: {
  section: SetupSection;
  language: Language;
  pendingStepId: string | null;
  onSkip: (stepId: string, skipped: boolean) => void;
}) {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const headingId = `setup-section-${section.role}`;
  const offerImportData =
    section.role === "ORG_ADMIN" &&
    permissions.has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS) &&
    section.steps.some((step) => IMPORT_DATA_STEP_IDS.has(step.id) && step.status === "todo");

  return (
    <section className="setup-guide__section" aria-labelledby={headingId}>
      <ProgressSummary
        headingId={headingId}
        heading={t(`home.roles.${section.role}`)}
        finished={section.done + section.skipped}
        total={section.total}
        level={2}
      />

      {offerImportData ? (
        <p className="setup-guide__import">
          {t("setupGuide.importData.body")}{" "}
          <Link to="/portal/admin/import">{t("setupGuide.importData.link")}</Link>
        </p>
      ) : null}

      <ol className="setup-guide__steps">
        {section.steps.map((step, index) => (
          <ChecklistStep
            key={step.id}
            step={step}
            position={index + 1}
            isNext={step.id === section.next_step_id}
            language={language}
            pending={pendingStepId === step.id}
            onSkip={onSkip}
          />
        ))}
      </ol>
    </section>
  );
}

function ChecklistStep({
  step,
  position,
  isNext,
  language,
  pending,
  onSkip,
}: {
  step: SetupStepProgress;
  position: number;
  isNext: boolean;
  language: Language;
  pending: boolean;
  onSkip: (stepId: string, skipped: boolean) => void;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
  const title = step.title[language];
  const help = helpHref(step.id);
  const className = [
    "setup-guide__step",
    `setup-guide__step--${step.status}`,
    isNext ? "setup-guide__step--next" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li className={className} aria-current={isNext ? "step" : undefined}>
      <span className="setup-guide__marker" aria-hidden="true">
        {step.status === "done" ? "✓" : step.status === "skipped" ? "–" : formatNumber(position)}
      </span>
      <div className="setup-guide__step-body">
        <h3 className="setup-guide__step-title">
          {title}{" "}
          <span className={`setup-guide__status setup-guide__status--${step.status}`}>
            {t(`setupGuide.status.${step.status}`)}
          </span>
        </h3>
        {/* eslint-disable-next-line security/detect-object-injection -- as above */}
        <p className="setup-guide__step-why">{step.why[language]}</p>
        <StepCounts step={step} />
      </div>
      <div className="setup-guide__step-actions">
        <Link
          className="setup-guide__step-link"
          to={step.path}
          aria-label={t("setupGuide.openLabel", { step: title })}
        >
          {t("setupGuide.open")}
          <span className="setup-guide__arrow" aria-hidden="true">
            →
          </span>
        </Link>
        {help ? (
          <Link
            className="setup-guide__help-link"
            to={help}
            aria-label={t("setupGuide.helpLabel", { step: title })}
          >
            {t("setupGuide.help")}
          </Link>
        ) : null}
        {step.skippable && step.status === "todo" ? (
          <Button
            type="button"
            variant="tertiary"
            loading={pending}
            aria-label={t("setupGuide.skipLabel", { step: title })}
            onClick={() => onSkip(step.id, true)}
          >
            {t("setupGuide.skip")}
          </Button>
        ) : null}
        {step.status === "skipped" ? (
          <Button
            type="button"
            variant="tertiary"
            loading={pending}
            aria-label={t("setupGuide.undoLabel", { step: title })}
            onClick={() => onSkip(step.id, false)}
          >
            {t("setupGuide.undo")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The reminder emails: everyone's own switch, and (for those who manage the school's settings) the
 * school's switch for all its staff. Each change answers with the whole progress, which replaces
 * the cached copy, so the switches always show what the server saved.
 */
function Reminders({ progress }: { progress: SetupProgress }) {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const mine = useSetMySetupReminders();
  const school = useSetSchoolSetupReminders();
  const canManageSchool = permissions.has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);

  return (
    <section className="setup-guide__reminders" aria-labelledby="setup-reminders-heading">
      <h2 id="setup-reminders-heading">{t("setupGuide.reminders.heading")}</h2>
      <div className="setup-guide__toggle">
        <Checkbox
          role="switch"
          label={t("setupGuide.reminders.me")}
          checked={progress.my_reminders_enabled}
          disabled={mine.isPending}
          onChange={(event) => mine.mutate(event.target.checked)}
        />
        <p className="setup-guide__muted">
          {progress.reminders_enabled
            ? t("setupGuide.reminders.meHint")
            : t("setupGuide.reminders.schoolOff")}
        </p>
      </div>
      {canManageSchool ? (
        <div className="setup-guide__toggle">
          <Checkbox
            role="switch"
            label={t("setupGuide.reminders.school")}
            checked={progress.reminders_enabled}
            disabled={school.isPending}
            onChange={(event) => school.mutate(event.target.checked)}
          />
          <p className="setup-guide__muted">{t("setupGuide.reminders.schoolHint")}</p>
        </div>
      ) : null}
      {mine.isError || school.isError ? (
        <p className="setup-guide__alert" role="alert">
          {t("setupGuide.reminders.error")}
        </p>
      ) : null}
    </section>
  );
}
