import { PERMISSIONS } from "@studafy/constants";
import { Button, Checkbox } from "@studafy/ui";
import { Link } from "react-router-dom";

import { LinkButton } from "../../components/LinkButton";
import { usePermissions } from "../../lib/auth";
import { useFormatters, useTranslation } from "../../lib/i18n";
import { MarkdownContent } from "../help/markdown";
import { SETUP_STEP_ARTICLES } from "../help/setup-step-articles";
import { setupStepHowTo } from "../help/setup-step-how-to";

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

/**
 * "Show me how": the exact clicks for a step, from its help article, right in the guide. Open from
 * the start on the next step; folded away on the checklist.
 */
function HowTo({ stepId, open = false }: { stepId: string; open?: boolean }) {
  const { t, i18n } = useTranslation();
  const howTo = setupStepHowTo(stepId, i18n.language);
  if (!howTo) return null;
  return (
    <details className="setup-guide__how" open={open}>
      <summary>{t("setupGuide.showHow")}</summary>
      <div lang={howTo.language} dir={howTo.language === "ar" ? "rtl" : "ltr"}>
        <MarkdownContent source={howTo.source} />
      </div>
    </details>
  );
}

/**
 * "Do this first": the steps a step still waits on. One on a list the person has links to its
 * page; one on another role's list says whose it is, since its page would refuse them.
 */
function WaitingOn({
  step,
  heldRoles,
  language,
}: {
  step: SetupStepProgress;
  heldRoles: ReadonlySet<string>;
  language: Language;
}) {
  const { t } = useTranslation();
  if (step.waiting_on.length === 0) return null;
  return (
    <div className="setup-guide__waiting">
      <p>{t("setupGuide.waiting.first")}</p>
      <ul>
        {step.waiting_on.map((required) => (
          <li key={required.id}>
            {heldRoles.has(required.role) ? (
              // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
              <Link to={required.path}>{required.title[language]}</Link>
            ) : (
              t("setupGuide.waiting.otherRole", {
                // eslint-disable-next-line security/detect-object-injection -- as above
                step: required.title[language],
                role: t(`home.roles.${required.role}`),
              })
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How far along a step measured over people is; nothing for other steps, or with nobody yet. */
function StepCounts({ step }: { step: SetupStepProgress }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const key = COUNTS_KEYS[step.id];
  const counts = step.counts.find((row) => row.key === step.id);
  if (!key || !counts || counts.total === 0) return null;
  return (
    <p className="setup-guide__step-counts">
      {t(key, {
        count: counts.total,
        done: formatNumber(counts.done),
        total: formatNumber(counts.total),
      })}
    </p>
  );
}

/**
 * The guided setup (`/portal/setup`, `setupGuide:use`): one checklist per setup role the signed-in
 * person holds (school admin, principal, finance), from `GET /api/setup/progress`. A step is never
 * ticked here: it is done when the school's data shows it, so each step links to the page that does
 * it. The next step to do sits at the top with one big button and its "Show me how" open (the
 * exact clicks, from the step's help article); a step still waiting on another one says "Do this
 * first" and is never the next step. A skippable step can be marked not needed (and undone); the
 * reminder email switches close the page.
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

  const overall = overallProgress(progress.sections, progress.next_step_id);
  const pendingStepId = skip.isPending ? skip.variables.stepId : null;
  const heldRoles = new Set(progress.sections.map((section) => section.role));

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

      {overall.nextStep ? (
        <NextStep step={overall.nextStep} started={overall.finished > 0} language={language} />
      ) : !overall.complete ? (
        <WaitingForOthers sections={progress.sections} heldRoles={heldRoles} language={language} />
      ) : (
        <section className="setup-guide__complete" role="status" aria-live="polite">
          <span className="setup-guide__complete-mark" aria-hidden="true">
            ✓
          </span>
          <div>
            <h2>{t("setupGuide.complete.title")}</h2>
            <p>{t("setupGuide.complete.body")}</p>
          </div>
        </section>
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
          heldRoles={heldRoles}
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
      <HowTo stepId={step.id} open />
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

/**
 * Every step left on the person's lists waits on someone else's step (a finance officer whose fees
 * need the school admin's grades): what they are waiting for, instead of a next step.
 */
function WaitingForOthers({
  sections,
  heldRoles,
  language,
}: {
  sections: readonly SetupSection[];
  heldRoles: ReadonlySet<string>;
  language: Language;
}) {
  const { t } = useTranslation();
  // Only other people's steps: one on the person's own lists waits in turn on one of those.
  const waiting = new Map<string, SetupStepProgress["waiting_on"][number]>();
  for (const step of sections.flatMap((section) => section.steps)) {
    for (const required of step.waiting_on) {
      if (!heldRoles.has(required.role)) waiting.set(required.id, required);
    }
  }
  return (
    <section className="setup-guide__next" aria-labelledby="setup-waiting-heading">
      <p className="setup-guide__next-label">{t("setupGuide.next.label")}</p>
      <h2 id="setup-waiting-heading">{t("setupGuide.waiting.title")}</h2>
      <p className="setup-guide__next-why">{t("setupGuide.waiting.body")}</p>
      <ul className="setup-guide__waiting-list">
        {[...waiting.values()].map((required) => (
          <li key={required.id}>
            {t("setupGuide.waiting.otherRole", {
              // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
              step: required.title[language],
              role: t(`home.roles.${required.role}`),
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChecklistSection({
  section,
  language,
  heldRoles,
  pendingStepId,
  onSkip,
}: {
  section: SetupSection;
  language: Language;
  heldRoles: ReadonlySet<string>;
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
        {section.steps
          .filter((step) => !step.extra)
          .map((step, index) => (
            <ChecklistStep
              key={step.id}
              step={step}
              position={index + 1}
              isNext={step.id === section.next_step_id}
              language={language}
              heldRoles={heldRoles}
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
  heldRoles,
  pending,
  onSkip,
}: {
  step: SetupStepProgress;
  position: number;
  isNext: boolean;
  language: Language;
  heldRoles: ReadonlySet<string>;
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
    step.waiting_on.length > 0 ? "setup-guide__step--waiting" : "",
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
        <WaitingOn step={step} heldRoles={heldRoles} language={language} />
        {step.status === "todo" ? <HowTo stepId={step.id} /> : null}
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
