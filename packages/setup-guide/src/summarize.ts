import { SETUP_ROLES, SETUP_STEPS, isSetupRole } from "./steps";

import type { SetupRole, SetupStep } from "./steps";

/**
 * `done`: the school's data shows the step is done (from `app.school_setup_done_steps()`).
 * `skipped`: the school marked a skippable step as not needed and the data does not show it done.
 * `todo`: neither.
 */
export type SetupStepStatus = "done" | "skipped" | "todo";

export interface SetupStepProgress extends SetupStep {
  readonly status: SetupStepStatus;
}

/** One role's checklist. */
export interface SetupSection {
  readonly role: SetupRole;
  /** The role's steps in order, not-applicable ones left out. */
  readonly steps: readonly SetupStepProgress[];
  /** Steps the data shows done. */
  readonly done: number;
  /** Steps skipped (and not done). */
  readonly skipped: number;
  /** Steps on the list. Progress is (done + skipped) / total: a skipped step counts as finished. */
  readonly total: number;
  /** Every step is done or skipped. */
  readonly complete: boolean;
  /** The first step still to do, or null when the list is complete. */
  readonly nextStep: SetupStepProgress | null;
}

export interface SummarizeOptions {
  /**
   * Steps that do not apply to this school (from `app.school_setup_not_applicable_steps()`, e.g.
   * Student AI billing at a school that does not offer Student AI). They are left off the list
   * entirely, so they count neither as done nor towards the total.
   */
  readonly notApplicableIds?: Iterable<string>;
}

/** The steps on the checklists of these roles, role by role (SETUP_ROLES order), each in order. */
export function stepsForRoles(roles: Iterable<string>): SetupStep[] {
  const held = new Set<string>(roles);
  return SETUP_ROLES.filter((role) => held.has(role)).flatMap((role) =>
    SETUP_STEPS.filter((step) => step.role === role).sort((a, b) => a.order - b.order),
  );
}

function statusOf(step: SetupStep, done: Set<string>, skipped: Set<string>): SetupStepStatus {
  if (done.has(step.id)) return "done";
  // A skip only counts for a step that may be skipped; a stale row for a step that has since
  // become required is ignored.
  if (step.skippable && skipped.has(step.id)) return "skipped";
  return "todo";
}

/**
 * The checklists of every setup role the caller holds, in SETUP_ROLES order. Roles without a
 * checklist (INSTRUCTOR, PARENT, ...) are ignored; ids that are not steps are ignored.
 */
export function summarize(
  doneIds: Iterable<string>,
  skippedIds: Iterable<string>,
  roles: Iterable<string>,
  options: SummarizeOptions = {},
): SetupSection[] {
  const done = new Set(doneIds);
  const skipped = new Set(skippedIds);
  const notApplicable = new Set(options.notApplicableIds ?? []);
  const held = new Set([...roles].filter(isSetupRole));

  return SETUP_ROLES.filter((role) => held.has(role)).map((role) => {
    const steps = stepsForRoles([role])
      .filter((step) => !notApplicable.has(step.id))
      .map((step) => ({ ...step, status: statusOf(step, done, skipped) }));
    const doneCount = steps.filter((step) => step.status === "done").length;
    const skippedCount = steps.filter((step) => step.status === "skipped").length;
    const nextStep = steps.find((step) => step.status === "todo") ?? null;
    return {
      role,
      steps,
      done: doneCount,
      skipped: skippedCount,
      total: steps.length,
      complete: nextStep === null,
      nextStep,
    };
  });
}

/** Totals across sections (one person holding several roles), for a reminder email's "4 of 10". */
export interface SetupTotals {
  readonly done: number;
  readonly skipped: number;
  readonly total: number;
  readonly complete: boolean;
  /** The first step still to do, in section order, or null. */
  readonly nextStep: SetupStepProgress | null;
}

export function totals(sections: readonly SetupSection[]): SetupTotals {
  const nextStep = sections.find((section) => section.nextStep)?.nextStep ?? null;
  return {
    done: sections.reduce((sum, section) => sum + section.done, 0),
    skipped: sections.reduce((sum, section) => sum + section.skipped, 0),
    total: sections.reduce((sum, section) => sum + section.total, 0),
    complete: nextStep === null,
    nextStep,
  };
}
