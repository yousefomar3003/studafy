/**
 * @studafy/setup-guide -- the guided-setup checklist for school staff
 * (db/migrations/000274_school_setup_guide.sql has the "done" checks; 000307 is guide v2).
 *
 * Each setup role (school admin, principal, finance) has a list of steps in groups, and every group
 * sits in one of five school-wide phases, so the roles' lists line up. Whether a step is done is
 * computed from the school's real data by `app.school_setup_done_steps()`; a skippable step can be
 * marked not needed (`app.school_setup_skips`); a step that does not apply to the school at all
 * (`app.school_setup_not_applicable_steps()`) is left off the list. Progress counts a skipped step
 * as finished: (done + skipped) / total. Extra (optional) steps are never counted.
 *
 * Pure data and functions with no runtime imports, so the API, the workers and the web app all
 * use the same list.
 */

export {
  GUIDE_V2_ADDED_ON,
  SETUP_GROUPS,
  SETUP_PHASES,
  SETUP_ROLES,
  SETUP_STEPS,
  SETUP_STEP_IDS,
  findSetupGroup,
  findSetupStep,
  isSetupRole,
  stepsAddedAfter,
  stepsOfGroup,
} from "./steps";
export type {
  LocalizedText,
  SetupGroup,
  SetupPhase,
  SetupPhaseId,
  SetupRole,
  SetupStep,
  SetupStepDefinition,
} from "./steps";
export { effectiveRoles, phaseProgress, stepsForRoles, summarize, totals } from "./summarize";
export type {
  EffectiveRole,
  SetupCounts,
  SetupGroupProgress,
  SetupPhaseProgress,
  SetupSection,
  SetupStepProgress,
  SetupStepStatus,
  SetupTotals,
  SummarizeOptions,
} from "./summarize";
