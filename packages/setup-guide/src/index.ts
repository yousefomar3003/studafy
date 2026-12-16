/**
 * @studafy/setup-guide -- the guided-setup checklist for school staff
 * (db/migrations/000274_school_setup_guide.sql has the "done" checks).
 *
 * Each setup role (school admin, principal, finance) has an ordered list of steps. Whether a step
 * is done is computed from the school's real data by `app.school_setup_done_steps()`; a skippable
 * step can be marked not needed (`app.school_setup_skips`); a step that does not apply to the school
 * at all (`app.school_setup_not_applicable_steps()`) is left off the list. Progress counts a skipped
 * step as finished: (done + skipped) / total.
 *
 * Pure data and functions with no runtime imports, so the API, the workers and the web app all
 * use the same list.
 */

export {
  SETUP_ROLES,
  SETUP_STEPS,
  SETUP_STEP_IDS,
  findSetupStep,
  isSetupRole,
  stepsAddedAfter,
} from "./steps";
export type { LocalizedText, SetupRole, SetupStep } from "./steps";
export { stepsForRoles, summarize, totals } from "./summarize";
export type {
  SetupSection,
  SetupStepProgress,
  SetupStepStatus,
  SetupTotals,
  SummarizeOptions,
} from "./summarize";
