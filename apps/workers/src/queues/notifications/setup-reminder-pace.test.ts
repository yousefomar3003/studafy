// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { nextSetupReminderDueAt, setupReminderPace } from "./setup-reminder-pace";

import type { SetupReminderPaceState } from "./setup-reminder-pace";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const start = new Date("2026-12-01T07:00:00.000Z");
const at = (days: number, hours = 0) => new Date(start.getTime() + days * DAY + hours * HOUR);

function state(overrides: Partial<SetupReminderPaceState> = {}): SetupReminderPaceState {
  return {
    firstEligibleAt: start,
    emailsSent: 0,
    lastSentAt: null,
    progressAt: null,
    ...overrides,
  };
}

describe("nextSetupReminderDueAt", () => {
  test("reminders 1-3 are due 1, 3 and 7 days after the person became eligible", () => {
    expect(nextSetupReminderDueAt(state())).toEqual(at(1));
    expect(nextSetupReminderDueAt(state({ emailsSent: 1, lastSentAt: at(1) }))).toEqual(at(3));
    expect(nextSetupReminderDueAt(state({ emailsSent: 2, lastSentAt: at(3) }))).toEqual(at(7));
  });

  test("from the 4th on, one a week after the previous one", () => {
    expect(nextSetupReminderDueAt(state({ emailsSent: 3, lastSentAt: at(7) }))).toEqual(at(14));
    expect(nextSetupReminderDueAt(state({ emailsSent: 5, lastSentAt: at(30) }))).toEqual(at(37));
    expect(nextSetupReminderDueAt(state({ emailsSent: 7, lastSentAt: at(44) }))).toEqual(at(51));
  });

  test("never two within 2 days of each other", () => {
    // The first went out late (day 2.5): the second waits until 2 days after it, not day 3.
    expect(nextSetupReminderDueAt(state({ emailsSent: 1, lastSentAt: at(2, 12) }))).toEqual(
      at(4, 12),
    );
  });

  test("none after the 8th", () => {
    expect(nextSetupReminderDueAt(state({ emailsSent: 8, lastSentAt: at(51) }))).toBeNull();
  });
});

describe("setupReminderPace", () => {
  test("not on the day the person became eligible; on the next day's run", () => {
    expect(setupReminderPace(state(), at(0))).toMatchObject({ send: false, reason: "not_due" });
    expect(setupReminderPace(state(), at(1))).toMatchObject({ send: true });
  });

  test("a run that starts a few seconds earlier than yesterday's still sends", () => {
    const eligible = new Date(start.getTime() + 5_000);
    expect(
      setupReminderPace(state({ firstEligibleAt: eligible }), new Date(start.getTime() + DAY)),
    ).toMatchObject({ send: true });
  });

  test("a rerun the same day sends nothing", () => {
    const after = state({ emailsSent: 1, lastSentAt: at(1) });
    expect(setupReminderPace(after, at(1, 2))).toMatchObject({ send: false, reason: "not_due" });
  });

  test("waits while the person made progress in the last 48 hours", () => {
    const moving = state({ progressAt: at(0, 12) });
    expect(setupReminderPace(moving, at(1))).toMatchObject({
      send: false,
      reason: "recent_progress",
    });
    expect(setupReminderPace(moving, at(2, 12))).toMatchObject({ send: true });
  });

  test("stops after 8", () => {
    expect(setupReminderPace(state({ emailsSent: 8, lastSentAt: at(51) }), at(80))).toEqual({
      send: false,
      reason: "max_sent",
    });
  });

  test("a person who was away for weeks gets the next one, not a burst", () => {
    // Eligible a month ago and never emailed: one reminder now, the next 2 days later at the earliest.
    expect(setupReminderPace(state(), at(30))).toMatchObject({ send: true });
    const once = state({ emailsSent: 1, lastSentAt: at(30) });
    expect(setupReminderPace(once, at(31))).toMatchObject({ send: false, reason: "not_due" });
    expect(setupReminderPace(once, at(32))).toMatchObject({ send: true });
  });
});
