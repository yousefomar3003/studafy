import { PERMISSIONS } from "@studafy/constants";
import { Button, Checkbox, Chip, Modal } from "@studafy/ui";
import { useState } from "react";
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
  useSkipSetupGroup,
  useSkipSetupStep,
} from "./queries";

import type {
  SetupGroup,
  SetupPhase,
  SetupProgress,
  SetupSection,
  SetupStepProgress,
} from "./queries";

import "./setup-guide.css";

/** The help article that walks through a step, at `/help/<slug>`; null for a step without one. */
function helpHref(stepId: string): string | null {
  // eslint-disable-next-line security/detect-object-injection -- a lookup in a fixed map; unknown ids give undefined
  const slug = SETUP_STEP_ARTICLES[stepId];
  return slug ? `/help/${slug}` : null;
}

type Language = "en" | "ar";
type Role = SetupSection["role"];

/** The sentence that reads one of a step's counts ("212 of 300 students have a parent linked"). */
const COUNTS_KEYS: Readonly<Record<SetupStepProgress["counts"][number]["key"], string>> = {
  students_parents: "setupGuide.counts.studentsParents",
  students_placed: "setupGuide.counts.studentsPlaced",
  classes: "setupGuide.counts.classes",
};

/**
 * The invitation steps whose skip means "I'll do it myself": skipping one puts that role's steps on
 * the school admin's own guide, so the page asks first.
 */
const COVER_STEPS: Readonly<Record<string, Role>> = {
  principal_access: "PRINCIPAL",
  finance_access: "FINANCE",
};

/** Where a phase stands school-wide: finished, the one under way, or still to come. */
type PhaseState = "done" | "current" | "upcoming";

/** A group card on the person's guide, with the checklist (role) it comes from. */
interface GuideGroup {
  readonly group: SetupGroup;
  readonly section: SetupSection;
}

/** What a skip button asks to confirm before it is sent. */
type PendingConfirm =
  | { readonly kind: "step"; readonly step: SetupStepProgress; readonly role: Role }
  | { readonly kind: "group"; readonly group: SetupGroup };

/** Everything the step rows and group cards share, passed down once. */
interface GuideContext {
  readonly language: Language;
  /** The roles on the person's guide: held ones and covered ones. */
  readonly guideRoles: ReadonlySet<string>;
  readonly stepsById: ReadonlyMap<string, SetupStepProgress>;
  readonly nextStepId: string | null;
  /** The person holds more than one setup role: each of their group cards says whose it is. */
  readonly multiRole: boolean;
  /** The one group card that points to Import data, or null. */
  readonly importGroupId: string | null;
  readonly pendingStepId: string | null;
  readonly pendingGroupId: string | null;
  readonly onSkip: (step: SetupStepProgress, skipped: boolean) => void;
  readonly onSkipGroup: (group: SetupGroup, skipped: boolean) => void;
}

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
 * "Do this first": the steps a step still waits on. One on the person's guide links to its page;
 * one on another role's list says whose it is, since its page would refuse them.
 */
function WaitingOn({ step, context }: { step: SetupStepProgress; context: GuideContext }) {
  const { t } = useTranslation();
  const { language, guideRoles } = context;
  if (step.waiting_on.length === 0) return null;
  return (
    <div className="setup-guide__waiting">
      <p>{t("setupGuide.waiting.first")}</p>
      <ul>
        {step.waiting_on.map((required) => (
          <li key={required.id}>
            {guideRoles.has(required.role) ? (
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

/** How far along a step measured over people or subjects is; nothing with nobody yet. */
function StepCounts({ step }: { step: SetupStepProgress }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const rows = step.counts.filter((row) => row.total > 0 && COUNTS_KEYS[row.key] !== undefined);
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map((row) => (
        <p key={row.key} className="setup-guide__step-counts">
          {t(COUNTS_KEYS[row.key], {
            count: row.total,
            done: formatNumber(row.done),
            total: formatNumber(row.total),
          })}
        </p>
      ))}
    </>
  );
}

/** "Principal's part, you're doing it" on a covered role's cards; the role's name otherwise. */
function RoleChip({ section, multiRole }: { section: SetupSection; multiRole: boolean }) {
  const { t } = useTranslation();
  if (section.covered_by) {
    return <Chip>{t(`setupGuide.covered.${section.role}`)}</Chip>;
  }
  if (!multiRole) return null;
  return <Chip variant="outlined">{t(`home.roles.${section.role}`)}</Chip>;
}

/**
 * The guided setup (`/portal/setup`, `setupGuide:use`), from `GET /api/setup/progress` in one
 * request: the person's next step on top, then one vertical timeline of the five school-wide phases.
 * Each phase holds the person's group cards (title, "2 of 3 done", the steps) and a team strip with
 * how far the other roles are in it, so everyone sees what the school is waiting for. The phase
 * under way is open, finished phases fold to "Done", later ones are muted. A role the school admin
 * chose to do themselves ("I'll do the principal's part myself") adds its cards to the admin's
 * guide with a chip saying so.
 *
 * A step is never ticked here: it is done when the school's data shows it, so each step links to
 * the page that does it. A skippable step can be marked not needed (and undone); the invitation
 * steps and a group's "We don't teach secondary" ask first. Step titles and "why" lines come with
 * the progress in both languages (`@studafy/setup-guide`), so the page picks the interface's one.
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

function phaseState(phase: SetupPhase, currentPhase: number | null): PhaseState {
  if (currentPhase === null || phase.id < currentPhase) return "done";
  return phase.id === currentPhase ? "current" : "upcoming";
}

function SetupGuideContent({
  progress,
  language,
}: {
  progress: SetupProgress;
  language: Language;
}) {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const skip = useSkipSetupStep();
  const skipGroup = useSkipSetupGroup();
  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);

  if (progress.sections.length === 0) {
    return (
      <>
        <p className="setup-guide__muted">{t("setupGuide.empty")}</p>
        <Reminders progress={progress} />
      </>
    );
  }

  const overall = overallProgress(progress.sections, progress.next_step_id);
  const guideRoles = new Set<string>(progress.sections.map((section) => section.role));
  const stepsById = new Map(
    progress.sections.flatMap((section) => section.steps.map((step) => [step.id, step] as const)),
  );
  const roleOfStep = new Map(
    progress.sections.flatMap((section) =>
      section.steps.map((step) => [step.id, section.role] as const),
    ),
  );
  const groups: GuideGroup[] = progress.sections.flatMap((section) =>
    section.groups.map((group) => ({ group, section })),
  );
  const nextSection = overall.nextStep
    ? progress.sections.find((section) => section.role === roleOfStep.get(overall.nextStep!.id))
    : undefined;

  // Students, teachers and login slips are easiest from Import data: point there once, on the
  // first of the school admin's cards with one of those steps still to do.
  const importGroup = permissions.has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS)
    ? groups.find(
        ({ group, section }) =>
          section.role === "ORG_ADMIN" &&
          !group.extra &&
          group.step_ids.some(
            (id) => IMPORT_DATA_STEP_IDS.has(id) && stepsById.get(id)?.status === "todo",
          ),
      )
    : undefined;

  // Finance pages cannot save until the school's books are ready; say so to those with money steps.
  const showFinanceBanner =
    !progress.finance_ready &&
    progress.sections.some((section) => section.role === "FINANCE" || section.role === "ORG_ADMIN");

  const context: GuideContext = {
    language,
    guideRoles,
    stepsById,
    nextStepId: progress.next_step_id,
    // A role the school admin covers says so on its own cards; the person's own role is named only
    // when they hold several.
    multiRole: progress.sections.filter((section) => section.covered_by === null).length > 1,
    importGroupId: importGroup?.group.id ?? null,
    pendingStepId: skip.isPending ? skip.variables.stepId : null,
    pendingGroupId: skipGroup.isPending ? skipGroup.variables.groupId : null,
    onSkip: (step, skipped) => {
      const role = COVER_STEPS[step.id];
      if (skipped && role) {
        setConfirming({ kind: "step", step, role });
      } else {
        skip.mutate({ stepId: step.id, skipped });
      }
    },
    onSkipGroup: (group, skipped) => {
      if (skipped) setConfirming({ kind: "group", group });
      else skipGroup.mutate({ groupId: group.id, skipped: false });
    },
  };

  function confirm() {
    if (!confirming) return;
    const close = { onSettled: () => setConfirming(null) };
    if (confirming.kind === "step") {
      skip.mutate({ stepId: confirming.step.id, skipped: true }, close);
    } else {
      skipGroup.mutate({ groupId: confirming.group.id, skipped: true }, close);
    }
  }

  return (
    <>
      {showFinanceBanner ? (
        <section className="setup-guide__notice" aria-labelledby="setup-finance-heading">
          <h2 id="setup-finance-heading">{t("setupGuide.financeNotReady.title")}</h2>
          <p>{t("setupGuide.financeNotReady.body")}</p>
        </section>
      ) : null}

      <section className="setup-guide__overall" aria-labelledby="setup-overall-heading">
        <ProgressSummary
          headingId="setup-overall-heading"
          heading={t("setupGuide.overall")}
          finished={overall.finished}
          total={overall.total}
        />
      </section>

      {overall.nextStep ? (
        <NextStep
          step={overall.nextStep}
          section={nextSection}
          phase={progress.phases.find((phase) => phase.id === overall.nextStep!.phase)}
          started={overall.finished > 0}
          context={context}
        />
      ) : !overall.complete ? (
        <WaitingForOthers sections={progress.sections} context={context} />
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

      {skip.isError || skipGroup.isError ? (
        <p className="setup-guide__alert" role="alert">
          {t("setupGuide.skipError")}
        </p>
      ) : null}

      <ol className="setup-guide__timeline" aria-label={t("setupGuide.phase.listLabel")}>
        {progress.phases.map((phase) => (
          <PhaseItem
            key={phase.id}
            phase={phase}
            state={phaseState(phase, progress.current_phase)}
            groups={groups.filter(({ group }) => group.phase === phase.id && !group.extra)}
            extras={groups.filter(({ group }) => group.phase === phase.id && group.extra)}
            context={context}
          />
        ))}
      </ol>

      <Reminders progress={progress} />

      <ConfirmSkip
        pending={confirming}
        language={language}
        loading={skip.isPending || skipGroup.isPending}
        onConfirm={confirm}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}

function ProgressSummary({
  headingId,
  heading,
  finished,
  total,
}: {
  headingId: string;
  heading: string;
  finished: number;
  total: number;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const ratio = total === 0 ? 1 : finished / total;
  const text = t("setupGuide.progress", {
    done: formatNumber(finished),
    total: formatNumber(total),
  });
  return (
    <>
      <div className="setup-guide__progress-header">
        <h2 id={headingId} className="setup-guide__progress-heading">
          {heading}
        </h2>
        <p className="setup-guide__count">{text}</p>
      </div>
      <div
        className="setup-guide__bar"
        role="progressbar"
        aria-labelledby={headingId}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={finished}
        aria-valuetext={text}
      >
        <span style={{ inlineSize: `${ratio * 100}%` }} />
      </div>
    </>
  );
}

function NextStep({
  step,
  section,
  phase,
  started,
  context,
}: {
  step: SetupStepProgress;
  section: SetupSection | undefined;
  phase: SetupPhase | undefined;
  started: boolean;
  context: GuideContext;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { language } = context;
  const help = helpHref(step.id);
  return (
    <section className="setup-guide__next" aria-labelledby="setup-next-heading">
      <p className="setup-guide__next-label">
        {t("setupGuide.next.label")}
        {phase ? (
          <span className="setup-guide__next-phase">
            {" · "}
            {t("setupGuide.phase.heading", {
              number: formatNumber(phase.id),
              // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
              title: phase.title[language],
            })}
          </span>
        ) : null}
      </p>
      {section ? <RoleChip section={section} multiRole={context.multiRole} /> : null}
      {/* eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union */}
      <h2 id="setup-next-heading">{step.title[language]}</h2>
      {/* eslint-disable-next-line security/detect-object-injection -- as above */}
      <p className="setup-guide__next-why">{step.why[language]}</p>
      <StepCounts step={step} />
      <HowTo stepId={step.id} open />
      <div className="setup-guide__next-actions">
        <LinkButton href={step.path}>
          {started ? t("setupGuide.next.continue") : t("setupGuide.next.start")}
        </LinkButton>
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
 * Every step left on the person's guide waits on someone else's step (a finance officer whose fees
 * need the school admin's grades): what they are waiting for, instead of a next step.
 */
function WaitingForOthers({
  sections,
  context,
}: {
  sections: readonly SetupSection[];
  context: GuideContext;
}) {
  const { t } = useTranslation();
  const { language, guideRoles } = context;
  // Only other people's steps: one on the person's own guide waits in turn on one of those.
  const waiting = new Map<string, SetupStepProgress["waiting_on"][number]>();
  for (const step of sections.flatMap((section) => section.steps)) {
    for (const required of step.waiting_on) {
      if (!guideRoles.has(required.role)) waiting.set(required.id, required);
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

/**
 * One phase on the timeline: its title, where it stands, the other roles' progress in it, then the
 * person's group cards (folded away once the phase is done) and, in the last phase, the extras.
 */
function PhaseItem({
  phase,
  state,
  groups,
  extras,
  context,
}: {
  phase: SetupPhase;
  state: PhaseState;
  groups: readonly GuideGroup[];
  extras: readonly GuideGroup[];
  context: GuideContext;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { language } = context;
  const headingId = `setup-phase-${phase.id}`;
  const stateLabel =
    state === "done"
      ? t("setupGuide.phase.done")
      : state === "current"
        ? t("setupGuide.phase.current")
        : t("setupGuide.phase.upcoming", { number: formatNumber(phase.id - 1) });

  const cards =
    groups.length > 0 ? (
      <div className="setup-guide__groups">
        {groups.map(({ group, section }) => (
          <GroupCard key={group.id} group={group} section={section} context={context} />
        ))}
      </div>
    ) : (
      <p className="setup-guide__muted">{t("setupGuide.phase.nothingForYou")}</p>
    );

  return (
    <li
      className={`setup-guide__phase setup-guide__phase--${state}`}
      aria-current={state === "current" ? "step" : undefined}
    >
      <span className="setup-guide__phase-marker" aria-hidden="true">
        {state === "done" ? "✓" : formatNumber(phase.id)}
      </span>
      <section className="setup-guide__phase-body" aria-labelledby={headingId}>
        <div className="setup-guide__phase-header">
          <h2 id={headingId}>
            {t("setupGuide.phase.heading", {
              number: formatNumber(phase.id),
              // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
              title: phase.title[language],
            })}
          </h2>
          <span className={`setup-guide__phase-state setup-guide__phase-state--${state}`}>
            {stateLabel}
          </span>
        </div>
        {/* eslint-disable-next-line security/detect-object-injection -- as above */}
        <p className="setup-guide__phase-summary">{phase.summary[language]}</p>
        <TeamStrip phase={phase} context={context} />
        {state === "done" && groups.length > 0 ? (
          <details className="setup-guide__phase-fold">
            <summary>{t("setupGuide.phase.showDone")}</summary>
            {cards}
          </details>
        ) : (
          cards
        )}
        {extras.length > 0 ? <ExtrasCard extras={extras} context={context} /> : null}
      </section>
    </li>
  );
}

/**
 * The team strip: for the roles not on the person's guide, how far each is in this phase ("Principal
 * 1 of 2 done"), so the school admin sees what the principal and the finance officer still have.
 */
function TeamStrip({ phase, context }: { phase: SetupPhase; context: GuideContext }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const others = phase.roles.filter((role) => role.total > 0 && !context.guideRoles.has(role.role));
  if (others.length === 0) return null;
  const labelId = `setup-team-${phase.id}`;
  return (
    <div className="setup-guide__team">
      <span id={labelId} className="setup-guide__team-label">
        {t("setupGuide.team.label")}
      </span>
      <ul aria-labelledby={labelId}>
        {others.map((role) => (
          <li
            key={role.role}
            className={role.complete ? "setup-guide__team-role--done" : undefined}
          >
            {role.complete
              ? t("setupGuide.team.complete", { role: t(`home.roles.${role.role}`) })
              : t("setupGuide.team.progress", {
                  role: t(`home.roles.${role.role}`),
                  done: formatNumber(role.done + role.skipped),
                  total: formatNumber(role.total),
                })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A group card: its title, whose part it is, "2 of 3 done", its steps, and its own actions. */
function GroupCard({
  group,
  section,
  context,
}: {
  group: SetupGroup;
  section: SetupSection;
  context: GuideContext;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { language, stepsById } = context;
  const headingId = `setup-group-${group.id}`;
  const steps = group.step_ids
    .map((id) => stepsById.get(id))
    .filter((step): step is SetupStepProgress => step !== undefined);

  // The shortcut sits right after its step, while the group still has something to do.
  const shortcut = group.shortcut && !group.complete ? group.shortcut : null;
  const splitAt = shortcut ? steps.findIndex((step) => step.id === shortcut.after_step_id) + 1 : 0;
  const before = splitAt > 0 ? steps.slice(0, splitAt) : steps;
  const after = splitAt > 0 ? steps.slice(splitAt) : [];

  const renderSteps = (list: readonly SetupStepProgress[], offset: number) => (
    <ol className="setup-guide__steps" start={offset + 1}>
      {list.map((step, index) => (
        <ChecklistStep
          key={step.id}
          step={step}
          position={offset + index + 1}
          headingLevel={4}
          context={context}
        />
      ))}
    </ol>
  );

  const groupSkipLabel = group.group_skip_label;
  const hasTodo = steps.some((step) => step.status === "todo");
  const groupPending = context.pendingGroupId === group.id;

  return (
    <section
      className={`setup-guide__group${group.complete ? " setup-guide__group--complete" : ""}`}
      aria-labelledby={headingId}
    >
      <div className="setup-guide__group-header">
        {/* eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union */}
        <h3 id={headingId}>{group.title[language]}</h3>
        <RoleChip section={section} multiRole={context.multiRole} />
        <p className="setup-guide__count">
          {t("setupGuide.progress", {
            done: formatNumber(group.done + group.skipped),
            total: formatNumber(group.total),
          })}
        </p>
      </div>

      {context.importGroupId === group.id ? (
        <p className="setup-guide__import">
          {t("setupGuide.importData.body")}{" "}
          <Link to="/portal/admin/import">{t("setupGuide.importData.link")}</Link>
        </p>
      ) : null}

      {renderSteps(before, 0)}
      {shortcut ? (
        <div className="setup-guide__shortcut">
          {/* eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union */}
          <p>{shortcut.label[language]}</p>
          <LinkButton href={shortcut.path} variant="secondary">
            {t("setupGuide.shortcut.open")}
          </LinkButton>
        </div>
      ) : null}
      {after.length > 0 ? renderSteps(after, splitAt) : null}

      {groupSkipLabel && hasTodo ? (
        <div className="setup-guide__group-actions">
          <Button
            type="button"
            variant="secondary"
            loading={groupPending}
            onClick={() => context.onSkipGroup(group, true)}
          >
            {/* eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union */}
            {groupSkipLabel[language]}
          </Button>
        </div>
      ) : null}
      {groupSkipLabel && !hasTodo && group.skipped > 0 ? (
        <div className="setup-guide__group-actions">
          <p className="setup-guide__muted">{t("setupGuide.groupSkip.skipped")}</p>
          <Button
            type="button"
            variant="tertiary"
            loading={groupPending}
            aria-label={t("setupGuide.groupSkip.undoLabel", {
              // eslint-disable-next-line security/detect-object-injection -- as above
              group: group.title[language],
            })}
            onClick={() => context.onSkipGroup(group, false)}
          >
            {t("setupGuide.groupSkip.undo")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The optional steps ("Optional, when you need them"), folded away in the last phase. They are never
 * counted, so the card has no progress.
 */
function ExtrasCard({ extras, context }: { extras: readonly GuideGroup[]; context: GuideContext }) {
  const { t } = useTranslation();
  const { stepsById } = context;
  // One list: its steps are the card's headings. Several (a person with several roles): each role's
  // list under its name.
  const single = extras.length === 1;
  return (
    <details className="setup-guide__extras">
      <summary>{t("setupGuide.extras.title")}</summary>
      <p className="setup-guide__muted">{t("setupGuide.extras.intro")}</p>
      {extras.map(({ group, section }) => {
        const steps = group.step_ids
          .map((id) => stepsById.get(id))
          .filter((step): step is SetupStepProgress => step !== undefined);
        return (
          <div key={group.id} className="setup-guide__extras-group">
            {single ? null : (
              <h3>
                {section.covered_by
                  ? t(`setupGuide.covered.${section.role}`)
                  : t(`home.roles.${section.role}`)}
              </h3>
            )}
            <ol className="setup-guide__steps">
              {steps.map((step, index) => (
                <ChecklistStep
                  key={step.id}
                  step={step}
                  position={index + 1}
                  headingLevel={single ? 3 : 4}
                  context={context}
                />
              ))}
            </ol>
          </div>
        );
      })}
    </details>
  );
}

function ChecklistStep({
  step,
  position,
  headingLevel,
  context,
}: {
  step: SetupStepProgress;
  position: number;
  headingLevel: 3 | 4;
  context: GuideContext;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { language } = context;
  const Heading = headingLevel === 3 ? "h3" : "h4";
  const isNext = step.id === context.nextStepId;
  const pending = context.pendingStepId === step.id;
  // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
  const title = step.title[language];
  // eslint-disable-next-line security/detect-object-injection -- as above
  const skipLabel = step.skip_label?.[language];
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
        <Heading className="setup-guide__step-title">
          {title}{" "}
          <span className={`setup-guide__status setup-guide__status--${step.status}`}>
            {t(`setupGuide.status.${step.status}`)}
          </span>
        </Heading>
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
            aria-label={skipLabel ?? t("setupGuide.skipLabel", { step: title })}
            onClick={() => context.onSkip(step, true)}
          >
            {skipLabel ?? t("setupGuide.skip")}
          </Button>
        ) : null}
        {step.status === "skipped" ? (
          <Button
            type="button"
            variant="tertiary"
            loading={pending}
            aria-label={t("setupGuide.undoLabel", { step: title })}
            onClick={() => context.onSkip(step, false)}
          >
            {t("setupGuide.undo")}
          </Button>
        ) : null}
      </div>
      {/* Under the row, across its full width: what the step waits on and its exact clicks. Both
          render nothing when they have nothing to say, and the CSS hides the empty box. */}
      <div className="setup-guide__step-more">
        <WaitingOn step={step} context={context} />
        {step.status === "todo" ? <HowTo stepId={step.id} /> : null}
      </div>
    </li>
  );
}

/**
 * Asks before a skip that changes more than one step: "I'll do the principal's part myself" (their
 * steps join the admin's guide) and a group's "We don't teach secondary".
 */
function ConfirmSkip({
  pending,
  language,
  loading,
  onConfirm,
  onCancel,
}: {
  pending: PendingConfirm | null;
  language: Language;
  loading: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  let title = "";
  let body = "";
  if (pending?.kind === "step") {
    // eslint-disable-next-line security/detect-object-injection -- `language` is the closed "en" | "ar" union
    title = pending.step.skip_label?.[language] ?? pending.step.title[language];
    body = t(`setupGuide.cover.${pending.role}`);
  } else if (pending?.kind === "group") {
    // eslint-disable-next-line security/detect-object-injection -- as above
    title = pending.group.group_skip_label?.[language] ?? pending.group.title[language];
    // eslint-disable-next-line security/detect-object-injection -- as above
    body = t("setupGuide.groupSkip.confirm", { group: pending.group.title[language] });
  }
  return (
    <Modal open={pending !== null} onClose={onCancel} title={title}>
      <Modal.Body>
        <p>{body}</p>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onCancel}>
          {t("setupGuide.confirm.cancel")}
        </Button>
        <Button type="button" loading={loading} onClick={onConfirm}>
          {t("setupGuide.confirm.yes")}
        </Button>
      </Modal.Footer>
    </Modal>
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
