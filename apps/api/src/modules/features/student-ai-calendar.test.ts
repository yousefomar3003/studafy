// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { studentAiCalendar } from "./student-ai-calendar";

import type { ProgrammeSeatAccess } from "../subscriptions/entitlements/resolve";

/**
 * The days a late payment gives back (owner, 2026-12-22, docs/billing/ai-programme.md): the days a
 * student was without Student AI in a month the parent paid after its grace week are spent again
 * from the payment day, on days that would otherwise have none, never past the seat's end.
 *
 * The opt-in charges September 2026 to June 2027, each month due on its 1st (grace to the 8th). The
 * seat runs for the licence, 1 September 2026 to 31 August 2027.
 */

const SEAT = { seatStartsOn: "2026-09-01", seatEndsOn: "2027-08-31" };
const CHARGED = [
  "2026-09-01",
  "2026-10-01",
  "2026-11-01",
  "2026-12-01",
  "2027-01-01",
  "2027-02-01",
  "2027-03-01",
  "2027-04-01",
  "2027-05-01",
  "2027-06-01",
];

/** The 8th of a YYYY-MM-01 month: its grace end with the tuition due on the 1st. */
const graceEnd = (month: string) => `${month.slice(0, 7)}-08`;

/** The opt-in's months, the paid ones paid on the given (UTC) days, the rest owed. */
function access(paidOn: Record<string, string>): ProgrammeSeatAccess {
  const paid = CHARGED.filter((month) => month in paidOn);
  return {
    paid,
    paidDetail: paid.map((month) => ({
      month,
      collectedOn: paidOn[month]!,
      graceUntil: graceEnd(month),
    })),
    owed: CHARGED.filter((month) => !(month in paidOn)).map((month) => ({
      month,
      graceUntil: graceEnd(month),
    })),
    overdueSince: null,
    timeZone: "UTC",
  };
}

/** Every day from `from` to `to`, both included. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`);) {
    out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86_400_000);
  }
  return out;
}

/** September and October paid before they began. */
const ON_TIME = { "2026-09-01": "2026-08-25", "2026-10-01": "2026-08-25" };

describe("the days a late payment gives back", () => {
  test("a month paid by its grace end gives nothing back", () => {
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-11-07" }),
      today: "2026-12-20",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({});
    expect(calendar.carriedDays).toEqual([]);
    expect(calendar.dayOf("2026-11-03")).toBe("grace");
    expect(calendar.dayOf("2026-11-07")).toBe("paid");
    // December not paid: its grace week, then nothing.
    expect(calendar.dayOf("2026-12-07")).toBe("grace");
    expect(calendar.dayOf("2026-12-08")).toBe("off");
  });

  test("paid late in the month: the days from the grace end to the payment come after it", () => {
    // Grace to 8 November, paid on the 20th: 8-19 November (12 days) were without Student AI. The
    // rest of November is paid; December is owed, so its grace week comes first, then the 12 days.
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-11-20" }),
      today: "2026-11-25",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2026-11-01": 12 });
    expect(calendar.dayOf("2026-11-07")).toBe("grace");
    expect(calendar.dayOf("2026-11-08")).toBe("off");
    expect(calendar.dayOf("2026-11-19")).toBe("off");
    expect(calendar.dayOf("2026-11-20")).toBe("paid");
    expect(calendar.dayOf("2026-12-07")).toBe("grace");
    expect(calendar.carriedDays).toEqual(days("2026-12-08", "2026-12-19"));
    expect(calendar.dayOf("2026-12-20")).toBe("off");
  });

  test("with the next month paid too, the days wait for the month after it", () => {
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-11-20", "2026-12-01": "2026-11-20" }),
      today: "2026-11-25",
      ...SEAT,
    });

    expect(calendar.dayOf("2026-12-15")).toBe("paid");
    // January's grace week is not spent: the 12 days start when it ends.
    expect(calendar.carriedDays).toEqual(days("2027-01-08", "2027-01-19"));
  });

  test("a month with nothing charged after it takes the days straight after the paid month", () => {
    // The opt-in's last month, June, paid on the 20th: the 12 days run 1-12 July, inside the seat.
    const paidOn = Object.fromEntries(CHARGED.map((month) => [month, "2026-08-25"]));
    const calendar = studentAiCalendar({
      access: access({ ...paidOn, "2027-06-01": "2027-06-20" }),
      today: "2027-06-25",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2027-06-01": 12 });
    expect(calendar.carriedDays).toEqual(days("2027-07-01", "2027-07-12"));
  });

  test("paid after the month ended, with the next month paid at the same time", () => {
    // November and December paid on 10 December. November lost 8-30 November (23 days); December
    // had its grace week and then 8-9 December off before the payment (2 days): 25 in all, after
    // December, skipping January's and February's grace weeks.
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-12-10", "2026-12-01": "2026-12-10" }),
      today: "2026-12-15",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2026-11-01": 23, "2026-12-01": 2 });
    expect(calendar.dayOf("2026-12-03")).toBe("grace");
    expect(calendar.dayOf("2026-12-09")).toBe("off");
    expect(calendar.dayOf("2026-12-10")).toBe("paid");
    expect(calendar.carriedDays).toEqual([
      ...days("2027-01-08", "2027-01-31"),
      ...days("2027-02-08", "2027-02-08"),
    ]);
  });

  test("paid after the month ended, the next month still unpaid: from the payment day", () => {
    // November alone paid on 10 December: its 23 days start that day (December is past its grace
    // and unpaid), stop for January's grace week, and finish after it.
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-12-10" }),
      today: "2026-12-15",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2026-11-01": 23 });
    // December's own off days before the payment are not given back: December is not paid.
    expect(calendar.dayOf("2026-12-09")).toBe("off");
    expect(calendar.carriedDays).toEqual([
      ...days("2026-12-10", "2026-12-31"),
      ...days("2027-01-08", "2027-01-08"),
    ]);
    expect(calendar.dayOf("2027-01-03")).toBe("grace");
    expect(calendar.dayOf("2027-01-09")).toBe("off");
  });

  test("two late months: each gives back its own days, spent in the order they were paid", () => {
    // October paid on the 20th: 12 days, spent 8-19 November after November's grace. November
    // still unpaid then, paid on the 25th: only 20-24 November were without Student AI (5 days).
    const calendar = studentAiCalendar({
      access: access({
        "2026-09-01": "2026-08-25",
        "2026-10-01": "2026-10-20",
        "2026-11-01": "2026-11-25",
      }),
      today: "2026-11-28",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2026-10-01": 12, "2026-11-01": 5 });
    expect(calendar.carriedDays).toEqual([
      ...days("2026-11-08", "2026-11-19"),
      ...days("2026-12-08", "2026-12-12"),
    ]);
    expect(calendar.dayOf("2026-11-22")).toBe("off");
  });

  test("days lit by carried days were not lost: a month paid during them gives none back", () => {
    // October's 12 days run from 8 November; November is paid on the 15th, while they last. What is
    // left of them (5 days) moves to after December's grace week.
    const calendar = studentAiCalendar({
      access: access({
        "2026-09-01": "2026-08-25",
        "2026-10-01": "2026-10-20",
        "2026-11-01": "2026-11-15",
      }),
      today: "2026-11-28",
      ...SEAT,
    });

    expect(calendar.lostDays).toEqual({ "2026-10-01": 12 });
    expect(calendar.carriedDays).toEqual([
      ...days("2026-11-08", "2026-11-14"),
      ...days("2026-12-08", "2026-12-12"),
    ]);
  });

  test("carried days stop at the seat's end: the rest are lost", () => {
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-11-20" }),
      today: "2026-11-25",
      seatStartsOn: SEAT.seatStartsOn,
      seatEndsOn: "2026-12-10",
    });

    expect(calendar.carriedDays).toEqual(["2026-12-08", "2026-12-09"]);
    expect(calendar.dayOf("2026-12-10")).not.toBe("carried");
  });

  test("a payment recorded on a later UTC day than the school's today is paid from today", () => {
    // Late evening west of UTC: the school's today is the 19th, the payment's UTC day the 20th.
    const calendar = studentAiCalendar({
      access: access({ ...ON_TIME, "2026-11-01": "2026-11-20" }),
      today: "2026-11-19",
      ...SEAT,
    });

    expect(calendar.dayOf("2026-11-19")).toBe("paid");
    expect(calendar.lostDays).toEqual({ "2026-11-01": 11 });
    expect(calendar.carriedDays).toEqual(days("2026-12-08", "2026-12-18"));
  });

  test("an entry cached before the paid months had their payment day gives nothing back", () => {
    const cached = access({ ...ON_TIME, "2026-11-01": "2026-11-20" });
    delete cached.paidDetail;
    const calendar = studentAiCalendar({ access: cached, today: "2026-11-10", ...SEAT });

    expect(calendar.dayOf("2026-11-10")).toBe("paid");
    expect(calendar.carriedDays).toEqual([]);
  });
});
