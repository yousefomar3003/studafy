/**
 * Canonical event catalog for the funnels this app instruments. Naming convention: snake_case,
 * `<domain>_<subject>_<verb, past tense>`, no PII in the name itself (see `docs/analytics-event-schema.md`
 * for the full schema — every event's trigger and properties are documented there, not just here).
 *
 * One event, `feature_used`, covers all of feature adoption — a `feature` property distinguishes
 * which capability fired it, rather than minting a new event name per feature. That keeps the
 * catalog from growing one constant per feature while staying just as queryable downstream (funnel
 * and retention tooling groups by property as naturally as by event name).
 */

/** The public school self-registration flow (`/onboarding`). */
export const REGISTRATION_EVENTS = {
  STARTED: "registration_started",
  STEP_COMPLETED: "registration_step_completed",
  SUBMITTED: "registration_submitted",
  SUCCEEDED: "registration_succeeded",
  FAILED: "registration_failed",
  VERIFICATION_RESEND_REQUESTED: "registration_verification_resend_requested",
  VERIFICATION_RESEND_SUCCEEDED: "registration_verification_resend_succeeded",
} as const;

/**
 * From invitation link to a working account: invite verification and the OAuth activation hop. The
 * post-activation setup wizard and its step events were retired for the setup guide (`/portal/setup`).
 */
export const ACTIVATION_EVENTS = {
  INVITATION_VIEWED: "activation_invitation_viewed",
  INVITATION_INVALID: "activation_invitation_invalid",
  OAUTH_STARTED: "activation_oauth_started",
  SUCCEEDED: "activation_succeeded",
  ADMIN_APPROVAL_REQUIRED: "activation_admin_approval_required",
} as const;

/** Adoption of a core product capability, first use and every use after. */
export const FEATURE_EVENTS = {
  USED: "feature_used",
} as const;
