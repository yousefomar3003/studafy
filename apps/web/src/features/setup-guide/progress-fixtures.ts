import { phaseProgress, SETUP_STEPS, summarize, totals } from "@studafy/setup-guide";

import type { SetupProgress, SetupStepProgress } from "./queries";
import type { SetupRole } from "@studafy/setup-guide";

type Status = SetupStepProgress["status"];

/**
 * For tests: a `GET /api/setup/progress` body built from the real checklist the way the API builds
 * it (`summarize`, `phaseProgress` and `totals` from `@studafy/setup-guide`, so the groups, phases,
 * next steps and each step's `waiting_on` are the real ones): `statuses` sets a step's status by id
 * (default "todo"; any role's step, since a step may wait on another role's), `counts` a step's
 * counts by id (default none), `notApplicable` the steps that do not apply to the school.
 */
export function progressFixture(
  roles: readonly SetupRole[],
  statuses: Readonly<Record<string, Status>> = {},
  reminders: { school?: boolean; mine?: boolean } = {},
  counts: Readonly<Record<string, SetupStepProgress["counts"]>> = {},
  {
    notApplicable = [],
    financeReady = true,
  }: { notApplicable?: readonly string[]; financeReady?: boolean } = {},
): SetupProgress {
  const withStatus = (status: Status) =>
    Object.entries(statuses)
      .filter(([, value]) => value === status)
      .map(([id]) => id);
  const done = withStatus("done");
  const skipped = withStatus("skipped");
  const options = { notApplicableIds: notApplicable };
  const summarized = summarize(done, skipped, roles, options);
  const { phases, currentPhase } = phaseProgress(done, skipped, options);
  const sections = summarized.map((section) => ({
    role: section.role,
    covered_by: section.coveredBy,
    done: section.done,
    skipped: section.skipped,
    total: section.total,
    complete: section.complete,
    next_step_id: section.nextStep?.id ?? null,
    groups: section.groups.map((group) => ({
      id: group.id,
      phase: group.phase,
      title: group.title,
      extra: group.extra,
      done: group.done,
      skipped: group.skipped,
      total: group.total,
      complete: group.complete,
      step_ids: group.steps.map((step) => step.id),
      shortcut: group.shortcut
        ? {
            path: group.shortcut.path,
            label: group.shortcut.label,
            after_step_id: group.shortcut.afterStep,
          }
        : null,
      group_skip_label: group.groupSkip ?? null,
    })),
    steps: section.steps.map((step) => ({
      id: step.id,
      order: step.order,
      group_id: step.group,
      phase: step.phase,
      extra: step.extra,
      path: step.path,
      skippable: step.skippable,
      skip_label: step.skipLabel ?? null,
      status: step.status,
      title: step.title,
      why: step.why,
      waiting_on: step.waitingOn.map((required) => ({
        id: required.id,
        role: required.role,
        path: required.path,
        title: required.title,
      })),
      counts: counts[step.id] ?? [],
    })),
  }));
  return {
    sections,
    phases: phases.map((phase) => ({
      id: phase.id,
      title: phase.title,
      summary: phase.summary,
      complete: phase.complete,
      roles: phase.roles.map((role) => ({
        role: role.role,
        done: role.done,
        skipped: role.skipped,
        total: role.total,
        complete: role.complete,
      })),
    })),
    current_phase: currentPhase,
    next_step_id: totals(summarized).nextStep?.id ?? null,
    finance_ready: financeReady,
    reminders_enabled: reminders.school ?? true,
    my_reminders_enabled: reminders.mine ?? true,
  };
}

/** Every step of these roles' checklists marked `status`. */
export function allSteps(roles: readonly SetupRole[], status: Status): Record<string, Status> {
  return Object.fromEntries(
    SETUP_STEPS.filter((step) => roles.includes(step.role)).map((step) => [step.id, status]),
  );
}
