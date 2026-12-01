/**
 * When the next guided-setup reminder email is due (000274). Pure, so the schedule is unit tested
 * without a database; the daily job (setup-reminders.ts) applies it to each person's
 * app.setup_reminders row.
 *
 * The pace slows down: the first reminder a day after the person became eligible, the second at
 * three days, the third at a week, then one a week after the previous one, eight at most. Two are
 * never sent within two days of each other, and nothing goes out while the person is visibly
 * working on it (their progress moved in the last 48 hours).
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The most reminder emails one person ever gets (also ck_setup_reminders_emails_sent). */
export const SETUP_REMINDER_MAX_EMAILS = 8;

/** Reminders 1, 2 and 3: days after first_eligible_at. */
export const SETUP_REMINDER_FIRST_OFFSETS_DAYS = [1, 3, 7] as const;

/** Reminder 4 onwards: days after the previous reminder. */
export const SETUP_REMINDER_LATER_INTERVAL_DAYS = 7;

/** Never two reminders closer together than this. */
export const SETUP_REMINDER_MIN_GAP_DAYS = 2;

/** No reminder while the person's progress moved this recently: they are on it. */
export const SETUP_REMINDER_PROGRESS_QUIET_HOURS = 48;

/**
 * The job runs once a day, and each run starts a little earlier or later than the one before. Every
 * comparison above allows this much slack, so a reminder due "one day after" a run at 07:00:05 still
 * goes out on the next day's run at 07:00:01 instead of a whole day late.
 */
export const SETUP_REMINDER_RUN_SLACK_HOURS = 1;

export interface SetupReminderPaceState {
  firstEligibleAt: Date;
  emailsSent: number;
  lastSentAt: Date | null;
  progressAt: Date | null;
}

export type SetupReminderPaceDecision =
  | { send: true; dueAt: Date }
  | { send: false; reason: "max_sent" }
  | { send: false; reason: "recent_progress"; dueAt: Date }
  | { send: false; reason: "not_due"; dueAt: Date };

/**
 * When reminder number `emailsSent + 1` is due, or null once the maximum has gone out. Ignores
 * recent progress (see `setupReminderPace`).
 */
export function nextSetupReminderDueAt(state: SetupReminderPaceState): Date | null {
  const n = state.emailsSent + 1;
  if (n > SETUP_REMINDER_MAX_EMAILS) return null;

  const offset = SETUP_REMINDER_FIRST_OFFSETS_DAYS[n - 1];
  let due: number;
  if (offset !== undefined) {
    due = state.firstEligibleAt.getTime() + offset * DAY_MS;
  } else {
    // Reminder 4 onwards counts from the previous one. A missing last_sent_at past the third
    // reminder cannot happen through the job; fall back to the third reminder's slot.
    const previous =
      state.lastSentAt?.getTime() ??
      state.firstEligibleAt.getTime() +
        SETUP_REMINDER_FIRST_OFFSETS_DAYS[SETUP_REMINDER_FIRST_OFFSETS_DAYS.length - 1]! * DAY_MS;
    due = previous + SETUP_REMINDER_LATER_INTERVAL_DAYS * DAY_MS;
  }
  if (state.lastSentAt) {
    due = Math.max(due, state.lastSentAt.getTime() + SETUP_REMINDER_MIN_GAP_DAYS * DAY_MS);
  }
  return new Date(due);
}

/** Whether to send a reminder now, and if not, why not. */
export function setupReminderPace(
  state: SetupReminderPaceState,
  now: Date,
): SetupReminderPaceDecision {
  const dueAt = nextSetupReminderDueAt(state);
  if (dueAt === null) return { send: false, reason: "max_sent" };
  const slack = SETUP_REMINDER_RUN_SLACK_HOURS * HOUR_MS;
  if (
    state.progressAt &&
    now.getTime() - state.progressAt.getTime() <
      SETUP_REMINDER_PROGRESS_QUIET_HOURS * HOUR_MS - slack
  ) {
    return { send: false, reason: "recent_progress", dueAt };
  }
  if (now.getTime() < dueAt.getTime() - slack) return { send: false, reason: "not_due", dueAt };
  return { send: true, dueAt };
}
