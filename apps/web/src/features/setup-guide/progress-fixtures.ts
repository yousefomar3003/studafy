import { SETUP_STEPS, summarize } from "@studafy/setup-guide";

import type { SetupProgress, SetupStepProgress } from "./queries";
import type { SetupRole } from "@studafy/setup-guide";

type Status = SetupStepProgress["status"];

/**
 * For tests: a `GET /api/setup/progress` body built from the real checklist the way the API builds
 * it (`summarize` from `@studafy/setup-guide`, so the next step and each step's `waiting_on` are the
 * real ones): `statuses` sets a step's status by id (default "todo"; any role's step, since a step
 * may wait on another role's), `counts` a step's counts by id (default null).
 */
export function progressFixture(
  roles: readonly SetupRole[],
  statuses: Readonly<Record<string, Status>> = {},
  reminders: { school?: boolean; mine?: boolean } = {},
  counts: Readonly<Record<string, SetupStepProgress["counts"]>> = {},
): SetupProgress {
  const withStatus = (status: Status) =>
    Object.entries(statuses)
      .filter(([, value]) => value === status)
      .map(([id]) => id);
  const sections = summarize(withStatus("done"), withStatus("skipped"), roles).map((section) => ({
    role: section.role,
    done: section.done,
    skipped: section.skipped,
    total: section.total,
    complete: section.complete,
    next_step_id: section.nextStep?.id ?? null,
    steps: section.steps.map((step) => ({
      id: step.id,
      order: step.order,
      path: step.path,
      skippable: step.skippable,
      title: step.title,
      why: step.why,
      status: step.status,
      waiting_on: step.waitingOn.map((required) => ({
        id: required.id,
        role: required.role,
        path: required.path,
        title: required.title,
      })),
      counts: counts[step.id] ?? null,
    })),
  }));
  return {
    sections,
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
