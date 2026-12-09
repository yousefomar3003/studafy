import { SETUP_STEPS } from "@studafy/setup-guide";

import type { SetupProgress, SetupSection, SetupStepProgress } from "./queries";
import type { SetupRole } from "@studafy/setup-guide";

type Status = SetupStepProgress["status"];

/**
 * For tests: a `GET /api/setup/progress` body built from the real checklist (`@studafy/setup-guide`), the way
 * the API builds it: `statuses` sets a step's status by id (default "todo"), `counts` a step's
 * counts by id (default null).
 */
export function progressFixture(
  roles: readonly SetupRole[],
  statuses: Readonly<Record<string, Status>> = {},
  reminders: { school?: boolean; mine?: boolean } = {},
  counts: Readonly<Record<string, SetupStepProgress["counts"]>> = {},
): SetupProgress {
  const sections: SetupSection[] = roles.map((role) => {
    const steps: SetupStepProgress[] = SETUP_STEPS.filter((step) => step.role === role)
      .sort((a, b) => a.order - b.order)
      .map((step) => ({
        id: step.id,
        order: step.order,
        path: step.path,
        skippable: step.skippable,
        title: step.title,
        why: step.why,
        status: statuses[step.id] ?? "todo",
        counts: counts[step.id] ?? null,
      }));
    const done = steps.filter((step) => step.status === "done").length;
    const skipped = steps.filter((step) => step.status === "skipped").length;
    const next = steps.find((step) => step.status === "todo") ?? null;
    return {
      role,
      steps,
      done,
      skipped,
      total: steps.length,
      complete: next === null,
      next_step_id: next?.id ?? null,
    };
  });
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
