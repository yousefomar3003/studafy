import {
  SETUP_GROUPS,
  SETUP_PHASES,
  SETUP_ROLES,
  SETUP_STEPS,
  findSetupStep,
  isSetupRole,
} from "./steps";

import type { LocalizedText, SetupGroup, SetupPhaseId, SetupRole, SetupStep } from "./steps";

/**
 * `done`: the school's data shows the step is done (from `app.school_setup_done_steps()`).
 * `skipped`: the school marked a skippable step as not needed and the data does not show it done.
 * `todo`: neither.
 */
export type SetupStepStatus = "done" | "skipped" | "todo";

export interface SetupStepProgress extends SetupStep {
  readonly status: SetupStepStatus;
  /**
   * The steps this one `requires` that are still to do, on any role's checklist, in `requires`
   * order. Empty for a step that is done or skipped, and for one whose prerequisites are finished.
   */
  readonly waitingOn: readonly SetupStep[];
}

/** Done, skipped and total over a set of counted (non-extra, applicable) steps. */
export interface SetupCounts {
  readonly done: number;
  readonly skipped: number;
  readonly total: number;
  /** Every counted step is done or skipped. */
  readonly complete: boolean;
}

/** One group card on a role's checklist. Groups with no applicable step are left out. */
export interface SetupGroupProgress extends SetupCounts {
  readonly id: string;
  readonly phase: SetupPhaseId;
  readonly title: LocalizedText;
  /** Optional steps: the counts are always 0 and `complete` true (extras are never counted). */
  readonly extra: boolean;
  readonly shortcut: SetupGroup["shortcut"] | null;
  readonly groupSkip: LocalizedText | null;
  readonly steps: readonly SetupStepProgress[];
}

/** One role's checklist. */
export interface SetupSection extends SetupCounts {
  readonly role: SetupRole;
  /**
   * Who is doing this role's part when nobody holds the role: "ORG_ADMIN" when the school admin
   * chose "I'll do it myself" on the role's invitation step. Null for a role the person holds.
   */
  readonly coveredBy: SetupRole | null;
  /** The role's steps in order, extras included, not-applicable ones left out. */
  readonly steps: readonly SetupStepProgress[];
  /** The same steps by group, in order. */
  readonly groups: readonly SetupGroupProgress[];
  /**
   * The first counted step still to do that waits on nothing, or null: when the list is complete,
   * or when every step left waits on a step of another role's checklist. Never an extra.
   */
  readonly nextStep: SetupStepProgress | null;
}

/** A phase's progress for each of the three roles, whoever is asking (the "team strip"). */
export interface SetupPhaseProgress {
  readonly id: SetupPhaseId;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  /** Every setup role, in SETUP_ROLES order; a role with nothing in the phase has total 0. */
  readonly roles: readonly ({ readonly role: SetupRole } & SetupCounts)[];
  /** Every counted step of every role in the phase is done or skipped. */
  readonly complete: boolean;
}

export interface SummarizeOptions {
  /**
   * Steps that do not apply to this school (from `app.school_setup_not_applicable_steps()`, e.g.
   * Student AI billing at a school that does not offer Student AI). They are left off the list
   * entirely, so they count neither as done nor towards the total.
   */
  readonly notApplicableIds?: Iterable<string>;
  /**
   * Whether a school admin also gets the lists of the roles they chose to cover (`effectiveRoles`).
   * Default true. The reminder emails turn it off for a school created before guide v2.
   */
  readonly coverRoles?: boolean;
}

/** A role on a person's guide, and who covers it (null: the person holds it). */
export interface EffectiveRole {
  readonly role: SetupRole;
  readonly coveredBy: SetupRole | null;
}

/**
 * The invitation step of each role a school admin can cover. Skipping it ("I'll do it myself")
 * while it is not done puts the role's lists on the admin's guide; once someone holds the role or
 * is invited to it the step is done and the cover stops by itself.
 */
const COVER_STEPS: ReadonlyMap<SetupRole, string> = new Map([
  ["PRINCIPAL", "principal_access"],
  ["FINANCE", "finance_access"],
]);

/**
 * The setup roles a person's guide shows: the ones they hold, plus, for a school admin, each role
 * whose invitation step the school skipped and has not done (covered by ORG_ADMIN). SETUP_ROLES
 * order; roles without a checklist are ignored.
 */
export function effectiveRoles(
  roles: Iterable<string>,
  doneIds: Iterable<string>,
  skippedIds: Iterable<string>,
): EffectiveRole[] {
  const held = new Set([...roles].filter(isSetupRole));
  const done = new Set(doneIds);
  const skipped = new Set(skippedIds);
  return SETUP_ROLES.flatMap((role): EffectiveRole[] => {
    if (held.has(role)) return [{ role, coveredBy: null }];
    const coverStep = COVER_STEPS.get(role);
    if (held.has("ORG_ADMIN") && coverStep && skipped.has(coverStep) && !done.has(coverStep)) {
      return [{ role, coveredBy: "ORG_ADMIN" }];
    }
    return [];
  });
}

/** The steps on the checklists of these roles, role by role (SETUP_ROLES order), each in order. */
export function stepsForRoles(roles: Iterable<string>): SetupStep[] {
  const held = new Set<string>(roles);
  return SETUP_STEPS.filter((step) => held.has(step.role));
}

function statusOf(step: SetupStep, done: Set<string>, skipped: Set<string>): SetupStepStatus {
  if (done.has(step.id)) return "done";
  // A skip only counts for a step that may be skipped; a stale row for a step that has since
  // become required is ignored.
  if (step.skippable && skipped.has(step.id)) return "skipped";
  return "todo";
}

function countsOf(steps: readonly SetupStepProgress[]): SetupCounts {
  const counted = steps.filter((step) => !step.extra);
  return {
    done: counted.filter((step) => step.status === "done").length,
    skipped: counted.filter((step) => step.status === "skipped").length,
    total: counted.length,
    complete: counted.every((step) => step.status !== "todo"),
  };
}

/** Every step's progress, whoever's list it is on, not-applicable ones left out. */
function allProgress(
  doneIds: Iterable<string>,
  skippedIds: Iterable<string>,
  options: SummarizeOptions,
): SetupStepProgress[] {
  const done = new Set(doneIds);
  const skipped = new Set(skippedIds);
  const notApplicable = new Set(options.notApplicableIds ?? []);
  const applicable = SETUP_STEPS.filter((step) => !notApplicable.has(step.id));
  // Every role's steps still to do: a prerequisite may be on another list.
  const open = new Set(
    applicable.filter((step) => statusOf(step, done, skipped) === "todo").map((step) => step.id),
  );
  return applicable.map((step) => {
    const status = statusOf(step, done, skipped);
    const waitingOn =
      status === "todo"
        ? (step.requires ?? [])
            .filter((id) => open.has(id))
            .map((id) => findSetupStep(id))
            .filter((required): required is SetupStep => required !== undefined)
        : [];
    return { ...step, status, waitingOn };
  });
}

function isNextCandidate(step: SetupStepProgress): boolean {
  return !step.extra && step.status === "todo" && step.waitingOn.length === 0;
}

/**
 * The checklists on a person's guide, in SETUP_ROLES order: every setup role they hold, plus the
 * roles a school admin covers (`effectiveRoles`, unless `coverRoles` is false). Roles without a
 * checklist (INSTRUCTOR, PARENT, ...) are ignored; ids that are not steps are ignored.
 */
export function summarize(
  doneIds: Iterable<string>,
  skippedIds: Iterable<string>,
  roles: Iterable<string>,
  options: SummarizeOptions = {},
): SetupSection[] {
  const done = [...doneIds];
  const skipped = [...skippedIds];
  const held = new Set<string>(roles);
  const progress = allProgress(done, skipped, options);
  const onGuide: EffectiveRole[] =
    options.coverRoles === false
      ? SETUP_ROLES.filter((role) => held.has(role)).map((role) => ({ role, coveredBy: null }))
      : effectiveRoles(held, done, skipped);

  return onGuide.map(({ role, coveredBy }) => {
    const steps = progress.filter((step) => step.role === role);
    const groups = SETUP_GROUPS.filter((group) => group.role === role)
      .map((group): SetupGroupProgress => {
        const groupSteps = steps.filter((step) => step.group === group.id);
        return {
          id: group.id,
          phase: group.phase,
          title: group.title,
          extra: group.extra === true,
          shortcut: group.shortcut ?? null,
          groupSkip: group.groupSkip ?? null,
          steps: groupSteps,
          ...countsOf(groupSteps),
        };
      })
      .filter((group) => group.steps.length > 0)
      // Steps are in phase order; keep the groups in the same order.
      .sort((a, b) => a.phase - b.phase);
    return {
      role,
      coveredBy,
      steps,
      groups,
      ...countsOf(steps),
      nextStep: steps.find(isNextCandidate) ?? null,
    };
  });
}

/**
 * Each phase's progress for all three roles, whoever is asking, and the current phase: the lowest
 * one with a counted step still to do on any role's list (null once every list is finished).
 */
export function phaseProgress(
  doneIds: Iterable<string>,
  skippedIds: Iterable<string>,
  options: Pick<SummarizeOptions, "notApplicableIds"> = {},
): { phases: SetupPhaseProgress[]; currentPhase: SetupPhaseId | null } {
  const progress = allProgress(doneIds, skippedIds, options);
  const phases = SETUP_PHASES.map((phase): SetupPhaseProgress => {
    const roles = SETUP_ROLES.map((role) => ({
      role,
      ...countsOf(progress.filter((step) => step.phase === phase.id && step.role === role)),
    }));
    return {
      id: phase.id,
      title: phase.title,
      summary: phase.summary,
      roles,
      complete: roles.every((role) => role.complete),
    };
  });
  return { phases, currentPhase: phases.find((phase) => !phase.complete)?.id ?? null };
}

/** Totals across sections (one person holding several roles), for a reminder email's "4 of 10". */
export interface SetupTotals extends SetupCounts {
  /**
   * The next step across the sections: the lowest phase first, then the role order (school admin,
   * principal, finance), then list order. Null when no section has one.
   */
  readonly nextStep: SetupStepProgress | null;
}

export function totals(sections: readonly SetupSection[]): SetupTotals {
  const candidates = sections
    .map((section) => section.nextStep)
    .filter((step): step is SetupStepProgress => step !== null);
  // Sections come in role order, so the first of the lowest phase is the right one.
  const nextStep =
    candidates.reduce<SetupStepProgress | null>(
      (best, step) => (best === null || step.phase < best.phase ? step : best),
      null,
    ) ?? null;
  return {
    done: sections.reduce((sum, section) => sum + section.done, 0),
    skipped: sections.reduce((sum, section) => sum + section.skipped, 0),
    total: sections.reduce((sum, section) => sum + section.total, 0),
    complete: sections.every((section) => section.complete),
    nextStep,
  };
}
