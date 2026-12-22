import { LIVE_STATUSES } from "@studafy/billing";

import {
  CARRIED_DAYS_HORIZON,
  nextDay,
  previousDay,
  studentAiCalendar,
} from "./student-ai-calendar";

import type { FeatureGrant } from "./resolve";
import type { StudentAiCalendar } from "./student-ai-calendar";
import type {
  AiEntitlement,
  ProgrammeSeatAccess,
  UserEntitlement,
} from "../subscriptions/entitlements/resolve";

/**
 * Grant sources: where a person's feature grants come from.
 *
 * Each adapter turns one kind of entitlement row into {@link FeatureGrant}s. The resolver does not
 * know or care which kinds exist -- it merges whatever {@link GRANT_SOURCES} hands it -- so a new
 * kind of grant is one adapter appended to the list: read the rows into `UserEntitlement`
 * (resolveUserEntitlement, so they are cached and invalidated under `ent:usr:{userId}`) and turn
 * them into grants here.
 *
 * Adapters get the clock: a grant whose validity is a date range (a license) is decided at read
 * time, so a cached entry stops covering at the end date without needing an invalidation.
 */

/** The `app.plans.code` of the per-student AI add-on, a student tier since migration 000161. */
export const AI_ADDON_TIER_CODE = "ai_addon";

/** Everything known about one person's entitlements, as the adapters consume it. */
export interface PersonEntitlements {
  /** The AI add-on verdict, or null for a person with no student record. */
  ai: AiEntitlement | null;
  user: UserEntitlement;
}

export type GrantSourceAdapter = (person: PersonEntitlements, now: Date) => FeatureGrant[];

/**
 * The per-student AI add-on (`app.ai_subscriptions`). `live` is the add-on's own status only --
 * exactly the half of today's `ai_active` that is not the school, which the resolver AND-s in.
 */
export const aiAddonGrants: GrantSourceAdapter = ({ ai }) => {
  if (!ai?.status || !ai.currentPeriodStart || !ai.currentPeriodEnd) return [];
  return [
    {
      source: ai.status === "trialing" ? "trial" : "purchase",
      tierCode: AI_ADDON_TIER_CODE,
      live: LIVE_STATUSES.has(ai.status),
      periodStart: ai.currentPeriodStart,
      periodEnd: ai.currentPeriodEnd,
      ref: `ai_subscriptions:${ai.studentId}`,
    },
  ];
};

/** Personal purchases of a tier (`app.user_subscriptions`). */
export const userSubscriptionGrants: GrantSourceAdapter = ({ user }) =>
  user.subscriptions.map((subscription) => ({
    source: subscription.status === "trialing" ? "trial" : "purchase",
    tierCode: subscription.planCode,
    live: subscription.live,
    periodStart: subscription.currentPeriodStart,
    periodEnd: subscription.currentPeriodEnd,
    ref: `user_subscriptions:${subscription.id}`,
  }));

/**
 * School-license seats (`app.license_seats`, docs/billing/feature-licensing.md). A seat covers its
 * holder with the license's tier for the seat's audience, for the license period, while the license
 * is active and the clock is inside that period:
 *
 *   - active, inside the period          -> live
 *   - active, past the end               -> ended (FEATURE_EXPIRED), even before the expiry job runs
 *   - active, not started yet            -> no grant (the license does not cover anyone yet)
 *   - suspended / expired / cancelled    -> ended
 *
 * A Family+ parent seat therefore covers the parent in this school only: seats, users and parent
 * links are all per school, so the parent's account at another school holds no seat from this one.
 */
export const licenseSeatGrants: GrantSourceAdapter = ({ user }, now) =>
  user.seats.flatMap((seat) => {
    if (!seat.planCode) return [];
    const started = Date.parse(seat.startsAt) <= now.getTime();
    const ended = now.getTime() >= Date.parse(seat.endsAt);
    if (seat.licenseStatus === "active" && !started) return [];
    const programme =
      seat.programme ??
      (seat.activeMonths
        ? { paid: seat.activeMonths, owed: [], overdueSince: null, timeZone: "UTC" }
        : null);
    if (programme) return programmeSeatGrant(seat, programme, now, started, ended);
    return [
      {
        source: "school_license" as const,
        tierCode: seat.planCode,
        live: seat.licenseStatus === "active" && started && !ended,
        periodStart: seat.startsAt,
        periodEnd: seat.endsAt,
        ref: `license_seats:${seat.seatId}`,
      },
    ];
  });

/** The first day (YYYY-MM-DD) of the month after a YYYY-MM-01 month. */
function monthEndOf(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10);
}

/** The calendar date (YYYY-MM-DD) of an instant in a time zone; UTC when the zone is unknown. */
export function localDay(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * A Student AI programme seat (000252, 000272, 000310) covers its holder in a month the parent paid
 * for, as soon as they pay it (owner, 2026-11-28), and gives back the days a late payment cost
 * (owner, 2026-12-22; ./student-ai-calendar.ts). In the school's own calendar:
 *
 *   - the school is late paying a statement (past its due date) -> ended, until it pays
 *   - this month paid for, the licence active and inside its period -> live, for this month
 *   - this month charged but not paid yet, in its grace week -> live, until the grace ends
 *   - today is a day carried forward from a month paid late -> live, until the carried days run out
 *   - otherwise, with a month paid or charged -> ended (waiting for payment)
 *   - nothing paid or charged -> no grant
 *
 * The period reported is the stretch of Student AI today is in: the month, the grace week or the
 * carried days, with any carried days straight after it (they follow on with no gap). Once it has
 * stopped, the last such stretch.
 */
function programmeSeatGrant(
  seat: {
    seatId: string;
    planCode: string | null;
    licenseStatus: string;
    startsAt: string;
    endsAt: string;
  },
  access: ProgrammeSeatAccess,
  now: Date,
  started: boolean,
  ended: boolean,
) {
  if (!seat.planCode || (access.paid.length === 0 && access.owed.length === 0)) return [];
  const today = localDay(now, access.timeZone);
  const thisMonth = `${today.slice(0, 7)}-01`;
  const late = access.overdueSince !== null && today > access.overdueSince;
  const calendar = studentAiCalendar({
    access,
    today,
    seatStartsOn: localDay(new Date(seat.startsAt), access.timeZone),
    seatEndsOn: localDay(new Date(seat.endsAt), access.timeZone),
  });
  const day = calendar.dayOf(today);
  const inForce = seat.licenseStatus === "active" && started && !ended;
  const period = day === "off" ? lastPeriod(access, calendar, today) : currentPeriod();
  return [
    {
      source: "school_license" as const,
      tierCode: seat.planCode,
      live: inForce && !late && day !== "off",
      periodStart: `${period.start}T00:00:00.000Z`,
      periodEnd: `${period.end}T00:00:00.000Z`,
      ref: `license_seats:${seat.seatId}`,
    },
  ];

  /** The stretch today is in: the month, the grace week or the carried run, then carried days. */
  function currentPeriod(): { start: string; end: string } {
    let start = thisMonth;
    let end: string;
    if (day === "paid") {
      end = monthEndOf(thisMonth);
    } else if (day === "grace") {
      // From today on a paid month reads as paid, so a grace day is one of an owed month.
      end = access.owed.find((owed) => owed.month === thisMonth)?.graceUntil ?? nextDay(today);
    } else {
      start = today;
      while (calendar.dayOf(previousDay(start)) === "carried") start = previousDay(start);
      end = today;
    }
    return { start, end: followingCarriedDays(calendar, end) };
  }
}

/** The first day after `end` and the carried days straight after it. */
function followingCarriedDays(calendar: StudentAiCalendar, end: string): string {
  let day = end;
  for (let i = 0; i < CARRIED_DAYS_HORIZON && calendar.dayOf(day) === "carried"; i += 1) {
    day = nextDay(day);
  }
  return day;
}

/**
 * The stretch of Student AI that ended last, for a seat with none today: the last paid month (or
 * this month) with the carried days straight after it, or a later run of carried days.
 */
function lastPeriod(
  access: ProgrammeSeatAccess,
  calendar: StudentAiCalendar,
  today: string,
): { start: string; end: string } {
  const shown = access.paid.at(-1) ?? `${today.slice(0, 7)}-01`;
  const monthPeriod = { start: shown, end: followingCarriedDays(calendar, monthEndOf(shown)) };
  const lastCarried = calendar.carriedDays.filter((day) => day < today).at(-1);
  if (!lastCarried || nextDay(lastCarried) <= monthPeriod.end) return monthPeriod;
  let start = lastCarried;
  while (calendar.dayOf(previousDay(start)) === "carried") start = previousDay(start);
  return { start, end: nextDay(lastCarried) };
}

/**
 * Tiers Studafy staff granted by hand (`app.manual_grants`, 000211), usually after a cash payment.
 * Reported as a purchase -- it is one, paid outside the online checkout. Decided from its dates at
 * read time like a seat:
 *
 *   - inside the period  -> live
 *   - past the end       -> ended (FEATURE_EXPIRED)
 *   - not started yet    -> no grant
 *
 * It adds to whatever else the person holds: with an App Store or Google Play subscription on the
 * same tier, the feature is on while either covers it, and the latest end is the one reported.
 */
export const manualTierGrants: GrantSourceAdapter = ({ user }, now) =>
  (user.manualGrants ?? []).flatMap((grant) => {
    if (Date.parse(grant.startsAt) > now.getTime()) return [];
    return [
      {
        source: "purchase" as const,
        tierCode: grant.planCode,
        live: now.getTime() < Date.parse(grant.endsAt),
        periodStart: grant.startsAt,
        periodEnd: grant.endsAt,
        ref: `manual_grants:${grant.grantId}`,
      },
    ];
  });

export const GRANT_SOURCES: readonly GrantSourceAdapter[] = [
  aiAddonGrants,
  userSubscriptionGrants,
  licenseSeatGrants,
  manualTierGrants,
];

export function collectGrants(
  person: PersonEntitlements,
  now: Date,
  sources: readonly GrantSourceAdapter[] = GRANT_SOURCES,
): FeatureGrant[] {
  return sources.flatMap((source) => source(person, now));
}
