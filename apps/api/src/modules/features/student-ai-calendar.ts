import type { ProgrammeSeatAccess } from "../subscriptions/entitlements/resolve";

/**
 * Which days a Student AI programme seat gives Student AI, and why (owner's rules of 2026-11-28 and
 * 2026-12-22, docs/billing/ai-programme.md). Pure: dates in, days out. Every date is a calendar
 * date (YYYY-MM-DD) in the school's time zone; `collectedOn` is the UTC day Studafy saw the
 * parent's tuition paid, read as that day.
 *
 * A day is one of:
 *
 *   - `paid`     its month is paid for: Student AI all month, from the day it is paid
 *   - `grace`    its month is charged but not paid yet, before the month's grace end (7 days after
 *                the later of the month's 1st and the due date of the tuition carrying it)
 *   - `carried`  a day given back for a late payment (below)
 *   - `off`      none of these: no Student AI
 *
 * Carried days (owner, 2026-12-22). A parent who pays a month after its grace week has been without
 * Student AI from the grace end to the day they paid. Those days -- the month's `off` days before
 * its payment, never past the month's end -- are given back:
 *
 *   - they are spent one a day from the payment day, only on days that would otherwise be `off`:
 *     days of a paid month or of a grace week are skipped, and so are days an earlier late payment
 *     already took (credits are spent in the order they were paid)
 *   - the grace days are not given back (they had Student AI)
 *   - a day lit by an earlier carried day was not lost, so it is not given back twice: the days are
 *     worked out by walking the calendar from the seat's first day, as it happened
 *   - they never run past the seat's end (the licence period): what is left then is lost
 *
 * The school being late paying Studafy is not part of this: it stops the seat on top of whatever the
 * day is (./grants.ts), and carried days spent while it is late are not given back, like paid days.
 */

export type StudentAiDay = "paid" | "grace" | "carried" | "off";

export interface StudentAiCalendarInput {
  access: ProgrammeSeatAccess;
  /** Today in the school's time zone. */
  today: string;
  /** The seat's first day (its licence start), in the school's time zone. */
  seatStartsOn: string;
  /** The first day the seat no longer covers (its licence end), in the school's time zone. */
  seatEndsOn: string;
}

export interface StudentAiCalendar {
  /** What a day is. Days outside the walked range read as if no day had been carried. */
  dayOf(day: string): StudentAiDay;
  /** Every carried day, past and to come, in order. */
  carriedDays: string[];
  /** The days each paid month gave back, by month (YYYY-MM-01); months that gave none are left out. */
  lostDays: Record<string, number>;
}

/** How far past today carried days are laid out. Bounds the walk; a licence is shorter than this. */
export const CARRIED_DAYS_HORIZON = 400;
/** The most days walked in all, whatever the seat's dates say. */
const MAX_WALKED_DAYS = 1_500;

const DAY_MS = 86_400_000;

/** A YYYY-MM-DD date as a whole number of days since 1970-01-01. */
function dayNumber(date: string): number {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The first day (YYYY-MM-01) of the month of a day number. */
function monthOf(day: number): string {
  return `${dateOf(day).slice(0, 7)}-01`;
}

/** The YYYY-MM-DD day after a date. */
export function nextDay(date: string): string {
  return dateOf(dayNumber(date) + 1);
}

/** The YYYY-MM-DD day before a date. */
export function previousDay(date: string): string {
  return dateOf(dayNumber(date) - 1);
}

export function studentAiCalendar(input: StudentAiCalendarInput): StudentAiCalendar {
  const { access } = input;
  const today = dayNumber(input.today);

  // Each paid month, with the day it was paid and its grace end. A month with no detail (an entry
  // cached before 000310) reads as paid all along, with nothing to give back -- the rule before.
  const detail = new Map((access.paidDetail ?? []).map((d) => [d.month, d]));
  const paid = new Map(
    access.paid.map((month) => {
      const d = detail.get(month);
      return [
        month,
        d
          ? { collectedOn: dayNumber(d.collectedOn), graceUntil: dayNumber(d.graceUntil) }
          : { collectedOn: Number.NEGATIVE_INFINITY, graceUntil: null },
      ] as const;
    }),
  );
  const owed = new Map(access.owed.map((o) => [o.month, dayNumber(o.graceUntil)]));

  /**
   * What a day is without carried days, as it was on that day: a month paid later was charged and
   * unpaid until then. From today on every paid month counts as paid, whatever its UTC payment day.
   */
  function baseDay(day: number): Exclude<StudentAiDay, "carried"> {
    const month = monthOf(day);
    const p = paid.get(month);
    if (p && (p.collectedOn <= day || day >= today)) return "paid";
    const graceUntil = p ? p.graceUntil : owed.get(month);
    if (graceUntil !== undefined && graceUntil !== null && day < graceUntil) return "grace";
    return "off";
  }

  // The walk: from the seat's first day (no earlier than the first month it has) to the seat's end,
  // at most the horizon past today.
  const months = [...paid.keys(), ...owed.keys()].map(dayNumber);
  const end = Math.min(dayNumber(input.seatEndsOn), today + CARRIED_DAYS_HORIZON);
  const start = Math.max(
    dayNumber(input.seatStartsOn),
    Math.min(today, ...months),
    end - MAX_WALKED_DAYS,
  );

  // Payments that give days back, in the order they were paid.
  const credits = [...paid.entries()]
    .filter(([, p]) => Number.isFinite(p.collectedOn))
    .sort(([am, a], [bm, b]) => a.collectedOn - b.collectedOn || am.localeCompare(bm))
    .map(([month, p]) => ({ month, collectedOn: p.collectedOn }));

  const walked: StudentAiDay[] = [];
  const lost = new Map<string, number>();
  const carriedDays: string[] = [];
  let nextCredit = 0;
  let balance = 0;
  for (let day = start; day < end; day += 1) {
    // A payment's days are counted by the time it is paid (they are all before it): bank them.
    while (
      nextCredit < credits.length &&
      (credits[nextCredit]!.collectedOn <= day || day >= today)
    ) {
      balance += lost.get(credits[nextCredit]!.month) ?? 0;
      nextCredit += 1;
    }
    const base = baseDay(day);
    if (base !== "off") {
      walked.push(base);
    } else if (balance > 0) {
      balance -= 1;
      walked.push("carried");
      carriedDays.push(dateOf(day));
    } else {
      walked.push("off");
      // Off in a month the parent paid later: a day the late payment gives back.
      const month = monthOf(day);
      const p = paid.get(month);
      if (p && day < today && day < p.collectedOn) lost.set(month, (lost.get(month) ?? 0) + 1);
    }
  }

  return {
    dayOf(date) {
      const day = dayNumber(date);
      return day >= start && day < end ? walked[day - start]! : baseDay(day);
    },
    carriedDays,
    lostDays: Object.fromEntries([...lost].filter(([, count]) => count > 0)),
  };
}
