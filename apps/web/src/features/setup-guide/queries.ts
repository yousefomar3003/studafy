import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../lib/api";

import type { components } from "@studafy/api-client";

export type SetupProgress = components["schemas"]["SetupProgress"];
export type SetupSection = components["schemas"]["SetupSection"];
export type SetupStepProgress = components["schemas"]["SetupStepProgress"];
export type SetupGroup = components["schemas"]["SetupGroup"];
export type SetupPhase = components["schemas"]["SetupPhase"];

/** One cache entry for the caller's checklists: the setup guide page and the dashboard banner. */
export const SETUP_PROGRESS_QUERY_KEY = ["setup-guide", "progress"] as const;

/**
 * The caller's setup checklists (`GET /api/setup/progress`). `enabled` is false for a session
 * without `setupGuide:use`, so a page shared with other roles never asks.
 */
export function useSetupProgressQuery(enabled = true) {
  return useQuery({
    queryKey: SETUP_PROGRESS_QUERY_KEY,
    queryFn: async (): Promise<SetupProgress> => {
      const { data } = await api.GET("/api/setup/progress");
      if (!data) throw new Error("Setup progress returned no data.");
      // openapi-fetch maps readonly arrays to array-like objects; the JSON is the schema type.
      return data as SetupProgress;
    },
    enabled,
  });
}

/** Every write answers with the whole, updated progress: it replaces the cached copy as is. */
function useProgressMutation<TVariables>(
  write: (variables: TVariables) => Promise<SetupProgress | undefined>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: TVariables): Promise<SetupProgress> => {
      const progress = await write(variables);
      if (!progress) throw new Error("Setup progress returned no data.");
      return progress;
    },
    onSuccess: (progress) => queryClient.setQueryData(SETUP_PROGRESS_QUERY_KEY, progress),
  });
}

/** Marks a skippable step as not needed, or puts it back (`PUT /api/setup/steps/{stepId}/skip`). */
export function useSkipSetupStep() {
  return useProgressMutation(async ({ stepId, skipped }: { stepId: string; skipped: boolean }) => {
    const { data } = await api.PUT("/api/setup/steps/{stepId}/skip", {
      params: { path: { stepId } },
      body: { skipped },
    });
    return data as SetupProgress | undefined;
  });
}

/**
 * A group's one-click "none of this applies" (`POST /api/setup/groups/{groupId}/skip`), e.g. "We
 * don't teach secondary": marks every skippable step of the group not needed, or (`skipped: false`)
 * puts them all back.
 */
export function useSkipSetupGroup() {
  return useProgressMutation(
    async ({ groupId, skipped }: { groupId: string; skipped: boolean }) => {
      const { data } = await api.POST("/api/setup/groups/{groupId}/skip", {
        params: { path: { groupId } },
        body: { skipped },
      });
      return data as SetupProgress | undefined;
    },
  );
}

/** The caller's own reminder emails (`PUT /api/setup/reminders/me`). */
export function useSetMySetupReminders() {
  return useProgressMutation(async (enabled: boolean) => {
    const { data } = await api.PUT("/api/setup/reminders/me", { body: { enabled } });
    return data as SetupProgress | undefined;
  });
}

/** The school's switch for everyone's reminders (`PUT /api/setup/reminders/school`). */
export function useSetSchoolSetupReminders() {
  return useProgressMutation(async (enabled: boolean) => {
    const { data } = await api.PUT("/api/setup/reminders/school", { body: { enabled } });
    return data as SetupProgress | undefined;
  });
}

/**
 * The school admin's steps (`@studafy/setup-guide` ids) that "Import data" (`/portal/admin/import`)
 * already walks through in order; while any is still to do, the admin's checklist points there.
 */
export const IMPORT_DATA_STEP_IDS: ReadonlySet<string> = new Set([
  "students_parents",
  "teachers_staff",
  "login_slips",
]);

export interface SetupOverall {
  /** Steps finished: done plus skipped, as progress counts them. */
  readonly finished: number;
  readonly total: number;
  /** 0–1. */
  readonly ratio: number;
  readonly complete: boolean;
  /** The next step to do across sections (earliest phase first), or null. */
  readonly nextStep: SetupStepProgress | null;
}

/**
 * Progress across every section the caller has, as the page's header and the banner show it. The
 * next step is the progress's own `next_step_id` (the earliest phase first, across the sections).
 */
export function overallProgress(
  sections: readonly SetupSection[],
  nextStepId: string | null,
): SetupOverall {
  const finished = sections.reduce((sum, section) => sum + section.done + section.skipped, 0);
  const total = sections.reduce((sum, section) => sum + section.total, 0);
  const nextStep =
    sections.flatMap((section) => section.steps).find((step) => step.id === nextStepId) ?? null;
  return {
    finished,
    total,
    ratio: total === 0 ? 1 : finished / total,
    complete: sections.every((section) => section.complete),
    nextStep,
  };
}
