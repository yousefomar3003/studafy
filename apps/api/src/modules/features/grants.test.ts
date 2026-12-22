// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  aiEntitlement,
  fakeEntitlements,
  fakeFeatureService,
  migratedCatalog,
  SCHOOL_ID,
  schoolEntitlement,
  USER_ID,
  userEntitlement,
} from "./__tests__/fakes";

import type { FeatureCatalog, Tier } from "./catalog";
import type {
  LicenseSeatGrant,
  ProgrammeSeatAccess,
  ManualTierGrant,
  UserSubscriptionGrant,
} from "../subscriptions/entitlements/resolve";

/**
 * The resolver matrix for school-license seats (session 2 of docs/billing/feature-licensing.md),
 * through the real feature service: a seat covers its holder with the license's tier for their
 * audience, while the license is active and inside its period, and combines with personal
 * subscriptions feature by feature.
 */

const NOW = new Date("2026-11-15T12:00:00Z");
const LICENSE_START = "2026-09-01T00:00:00.000Z";
const LICENSE_END = "2027-08-31T00:00:00.000Z";

function tier(code: string, overrides: Partial<Tier>): Tier {
  return {
    id: `plan-${code}`,
    code,
    audience: "student",
    rank: 1,
    includesAllFeatures: false,
    isActive: true,
    limits: {},
    ...overrides,
  };
}

function catalog(): FeatureCatalog {
  const c = migratedCatalog();
  c.tiers.student_basic = tier("student_basic", { limits: { ai_tutor: 100, study_tools: 20 } });
  c.tiers.student_plus = tier("student_plus", { rank: 2, limits: { ai_tutor: 300, notebook: 30 } });
  // A top teacher tier with no feature rows at all: it includes every teacher feature by default.
  c.tiers.teacher_pro = tier("teacher_pro", { audience: "teacher", includesAllFeatures: true });
  c.tiers.family = tier("family", { audience: "parent", limits: { family_plus: null } });
  return c;
}

function seat(overrides: Partial<LicenseSeatGrant> = {}): LicenseSeatGrant {
  return {
    seatId: "seat-1",
    licenseId: "license-1",
    audience: "student",
    planCode: "student_plus",
    licenseStatus: "active",
    startsAt: LICENSE_START,
    endsAt: LICENSE_END,
    ...overrides,
  };
}

function personal(overrides: Partial<UserSubscriptionGrant> = {}): UserSubscriptionGrant {
  return {
    id: "us-1",
    planCode: "student_basic",
    provider: "app_store",
    status: "active",
    live: true,
    autoRenew: true,
    currentPeriodStart: "2026-11-01T00:00:00.000Z",
    currentPeriodEnd: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function manual(overrides: Partial<ManualTierGrant> = {}): ManualTierGrant {
  return {
    grantId: "grant-1",
    planCode: "student_plus",
    startsAt: "2026-11-01T00:00:00.000Z",
    endsAt: "2027-05-01T00:00:00.000Z",
    ...overrides,
  };
}

async function resolve(input: {
  seats?: LicenseSeatGrant[];
  subscriptions?: UserSubscriptionGrant[];
  manualGrants?: ManualTierGrant[];
  schoolActive?: boolean;
  studentId?: string | null;
  now?: Date;
}) {
  const service = fakeFeatureService({
    catalog: catalog(),
    entitlements: fakeEntitlements({
      school: schoolEntitlement(input.schoolActive ?? true),
      ai: aiEntitlement(null),
      user: userEntitlement({
        studentId: input.studentId === undefined ? "student-1" : input.studentId,
        seats: input.seats ?? [],
        subscriptions: input.subscriptions ?? [],
        manualGrants: input.manualGrants ?? [],
      }),
    }),
  });
  return (await service.resolve(SCHOOL_ID, { userId: USER_ID }, { now: input.now ?? NOW }))
    .features;
}

describe("school-license seats in the resolver", () => {
  test("a seat on an active license covers its holder with the tier for their audience", async () => {
    const features = await resolve({ seats: [seat()] });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      source: "school_license",
      limit: 300,
      periodStart: LICENSE_START,
      periodEnd: LICENSE_END,
    });
    expect(features.notebook).toMatchObject({ active: true, limit: 30 });
    // student_plus does not include study_tools.
    expect(features.study_tools).toMatchObject({ active: false, reason: "not_included" });
  });

  test("no seat, no coverage", async () => {
    const features = await resolve({});

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "not_included" });
  });

  for (const status of ["expired", "cancelled", "suspended"] as const) {
    test(`a seat on a ${status} license covers nothing and reads expired`, async () => {
      const features = await resolve({ seats: [seat({ licenseStatus: status })] });

      expect(features.ai_tutor).toMatchObject({
        active: false,
        reason: "expired",
        periodEnd: LICENSE_END,
      });
    });
  }

  test("an active license stops covering at its end date, before any expiry job runs", async () => {
    const features = await resolve({
      seats: [seat()],
      now: new Date("2027-08-31T00:00:01Z"),
    });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "expired" });
  });

  test("an active license that has not started yet covers nobody", async () => {
    const features = await resolve({
      seats: [seat({ startsAt: "2026-12-01T00:00:00.000Z" })],
    });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "not_included" });
  });

  // A Student AI programme seat (000252, 000272): it covers its holder in the months the parent paid
  // for, with a grace week for a month not paid yet, while the school is not late paying Studafy
  // (owner, 2026-11-28). NOW is 15 November 2026.
  function programme(overrides: Partial<ProgrammeSeatAccess> = {}): ProgrammeSeatAccess {
    return { paid: [], owed: [], overdueSince: null, timeZone: "UTC", ...overrides };
  }

  test("a programme seat covers its holder in a month the parent paid for", async () => {
    const features = await resolve({
      seats: [seat({ programme: programme({ paid: ["2026-10-01", "2026-11-01"] }) })],
    });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      source: "school_license",
      periodStart: "2026-11-01T00:00:00.000Z",
      periodEnd: "2026-12-01T00:00:00.000Z",
    });
  });

  test("a month not paid yet keeps Student AI through its grace week", async () => {
    const access = programme({
      paid: ["2026-10-01"],
      owed: [{ month: "2026-11-01", graceUntil: "2026-11-08" }],
    });
    const features = await resolve({
      seats: [seat({ programme: access })],
      now: new Date("2026-11-07T23:00:00Z"),
    });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      periodStart: "2026-11-01T00:00:00.000Z",
      periodEnd: "2026-11-08T00:00:00.000Z",
    });
  });

  test("after the grace week an unpaid month stops, waiting for the payment", async () => {
    const access = programme({
      paid: ["2026-10-01"],
      owed: [{ month: "2026-11-01", graceUntil: "2026-11-08" }],
    });
    const features = await resolve({ seats: [seat({ programme: access })] });

    expect(features.ai_tutor).toMatchObject({
      active: false,
      reason: "expired",
      periodEnd: "2026-11-01T00:00:00.000Z",
    });
  });

  test("a first month not paid yet also has its grace week, then stops", async () => {
    const access = programme({ owed: [{ month: "2026-11-01", graceUntil: "2026-11-08" }] });

    const inGrace = await resolve({
      seats: [seat({ programme: access })],
      now: new Date("2026-11-03T09:00:00Z"),
    });
    expect(inGrace.ai_tutor).toMatchObject({ active: true });

    const after = await resolve({ seats: [seat({ programme: access })] });
    expect(after.ai_tutor).toMatchObject({ active: false, reason: "expired" });
  });

  test("the school late paying a statement stops a paid month, until it pays", async () => {
    const late = await resolve({
      seats: [seat({ programme: programme({ paid: ["2026-11-01"], overdueSince: "2026-11-14" }) })],
    });
    expect(late.ai_tutor).toMatchObject({ active: false, reason: "expired" });

    const onItsDueDate = await resolve({
      seats: [seat({ programme: programme({ paid: ["2026-11-01"], overdueSince: "2026-11-15" }) })],
    });
    expect(onItsDueDate.ai_tutor).toMatchObject({ active: true });
  });

  test("the month and the grace follow the school's time zone", async () => {
    // 22:30 UTC on 30 November is 01:30 on 1 December in Amman: December is the month there.
    const access = programme({ paid: ["2026-12-01"], timeZone: "Asia/Amman" });
    const features = await resolve({
      seats: [seat({ programme: access })],
      now: new Date("2026-11-30T22:30:00Z"),
    });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      periodStart: "2026-12-01T00:00:00.000Z",
    });
  });

  // Days a late payment gives back (owner, 2026-12-22): October paid on the 20th, after its grace
  // week (to the 8th), gives back 8-19 October (12 days), spent on days with no Student AI.
  const paidLate = (month: string, collectedOn: string) => ({
    month,
    collectedOn,
    graceUntil: `${month.slice(0, 7)}-08`,
  });
  const octoberPaidLate = programme({
    paid: ["2026-10-01"],
    paidDetail: [paidLate("2026-10-01", "2026-10-20")],
    owed: [{ month: "2026-11-01", graceUntil: "2026-11-08" }],
  });

  test("a day carried forward from a month paid late gives Student AI, until they run out", async () => {
    // November is unpaid and past its grace week: the 12 days run 8-19 November.
    const features = await resolve({ seats: [seat({ programme: octoberPaidLate })] });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      source: "school_license",
      periodStart: "2026-11-08T00:00:00.000Z",
      periodEnd: "2026-11-20T00:00:00.000Z",
    });
  });

  test("once the carried days run out it stops, ended on the last of them", async () => {
    const features = await resolve({
      seats: [seat({ programme: octoberPaidLate })],
      now: new Date("2026-11-25T12:00:00Z"),
    });

    expect(features.ai_tutor).toMatchObject({
      active: false,
      reason: "expired",
      periodStart: "2026-11-08T00:00:00.000Z",
      periodEnd: "2026-11-20T00:00:00.000Z",
    });
  });

  test("the school late paying a statement stops carried days too", async () => {
    const late = programme({ ...octoberPaidLate, overdueSince: "2026-11-14" });
    const features = await resolve({ seats: [seat({ programme: late })] });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "expired" });
  });

  test("a paid month runs on through the carried days straight after it", async () => {
    // October (late) and November paid on 20 October, nothing charged after: the 12 days follow
    // November, so Student AI runs to 12 December.
    const access = programme({
      paid: ["2026-10-01", "2026-11-01"],
      paidDetail: [paidLate("2026-10-01", "2026-10-20"), paidLate("2026-11-01", "2026-10-20")],
    });
    const features = await resolve({ seats: [seat({ programme: access })] });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      periodStart: "2026-11-01T00:00:00.000Z",
      periodEnd: "2026-12-13T00:00:00.000Z",
    });
  });

  test("a grace week runs on through the carried days after it", async () => {
    // As above with December charged: its grace week (1-7 December), then the 12 days.
    const access = programme({
      paid: ["2026-10-01", "2026-11-01"],
      paidDetail: [paidLate("2026-10-01", "2026-10-20"), paidLate("2026-11-01", "2026-10-20")],
      owed: [{ month: "2026-12-01", graceUntil: "2026-12-08" }],
    });
    const features = await resolve({
      seats: [seat({ programme: access })],
      now: new Date("2026-12-03T12:00:00Z"),
    });

    expect(features.ai_tutor).toMatchObject({
      active: true,
      periodStart: "2026-12-01T00:00:00.000Z",
      periodEnd: "2026-12-20T00:00:00.000Z",
    });
  });

  test("carried days never run past the licence's end", async () => {
    const features = await resolve({
      seats: [seat({ programme: octoberPaidLate, endsAt: "2026-11-12T00:00:00.000Z" })],
      now: new Date("2026-11-11T12:00:00Z"),
    });
    expect(features.ai_tutor).toMatchObject({
      active: true,
      periodEnd: "2026-11-12T00:00:00.000Z",
    });
  });

  test("a programme seat with nothing paid or charged covers nothing", async () => {
    const features = await resolve({ seats: [seat({ programme: programme() })] });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "not_included" });
  });

  test("an entry cached before 000272 reads its paid months as before", async () => {
    const features = await resolve({ seats: [seat({ activeMonths: ["2026-11-01"] })] });

    expect(features.ai_tutor).toMatchObject({ active: true });
  });

  test("a seat the school bought (no months) covers the whole licence period as before", async () => {
    const features = await resolve({ seats: [seat({ programme: null })] });

    expect(features.ai_tutor).toMatchObject({ active: true, periodEnd: LICENSE_END });
  });

  test("a personal subscription alone covers as a purchase", async () => {
    const features = await resolve({ subscriptions: [personal()] });

    expect(features.ai_tutor).toMatchObject({ active: true, source: "purchase", limit: 100 });
    expect(features.study_tools).toMatchObject({ active: true, source: "purchase", limit: 20 });
  });

  test("a personal subscription and a seat: the best of both, feature by feature", async () => {
    const features = await resolve({ seats: [seat()], subscriptions: [personal()] });

    // Both include ai_tutor: the higher limit (300 from the seat), the later end (the license).
    expect(features.ai_tutor).toMatchObject({
      active: true,
      limit: 300,
      source: "school_license",
      periodEnd: LICENSE_END,
    });
    expect(features.ai_tutor.sources.map((s) => [s.source, s.tierCode, s.limit])).toEqual([
      ["school_license", "student_plus", 300],
      ["purchase", "student_basic", 100],
    ]);
    // Only the personal tier includes study_tools; only the seat's includes notebook.
    expect(features.study_tools).toMatchObject({ active: true, source: "purchase", limit: 20 });
    expect(features.notebook).toMatchObject({ active: true, source: "school_license", limit: 30 });
  });

  test("when the personal subscription has ended, the seat carries on with no gap", async () => {
    const features = await resolve({
      seats: [seat()],
      subscriptions: [personal({ status: "canceled", live: false })],
    });

    expect(features.ai_tutor).toMatchObject({ active: true, source: "school_license", limit: 300 });
    expect(features.ai_tutor.sources).toHaveLength(1);
  });

  test("a Family+ parent seat gives the parent Family+", async () => {
    const features = await resolve({
      studentId: null,
      seats: [seat({ audience: "parent", planCode: "family" })],
    });

    expect(features.family_plus).toMatchObject({
      active: true,
      source: "school_license",
      limit: null,
    });
    expect(features.ai_tutor.active).toBe(false);
  });

  test("an inactive school covers nobody, seat or not", async () => {
    const features = await resolve({ seats: [seat()], schoolActive: false });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "school_inactive" });
  });

  test("a tier with includes_all_features picks up a feature it has no row for", async () => {
    const features = await resolve({
      studentId: null,
      seats: [seat({ audience: "teacher", planCode: "teacher_pro" })],
    });

    // auto_grading was never added to teacher_pro: it comes with the tier at the code default.
    expect(features.auto_grading).toMatchObject({
      active: true,
      source: "school_license",
      limit: 500,
    });
    // Only the tier's own audience.
    expect(features.ai_tutor.active).toBe(false);
  });

  test("a seat whose audience has no tier on the license covers nothing", async () => {
    const features = await resolve({ seats: [seat({ planCode: null })] });

    expect(features.ai_tutor).toMatchObject({ active: false, reason: "not_included" });
  });
});

describe("manual tier grants in the resolver", () => {
  test("an in-force grant covers its tier as a purchase", async () => {
    const features = await resolve({ manualGrants: [manual()] });
    expect(features.ai_tutor).toMatchObject({ active: true, source: "purchase", limit: 300 });
    expect(features.ai_tutor.periodEnd).toBe("2027-05-01T00:00:00.000Z");
  });

  test("an ended grant reads as expired, a future one as not included", async () => {
    const ended = await resolve({
      manualGrants: [
        manual({ startsAt: "2026-09-01T00:00:00.000Z", endsAt: "2026-10-01T00:00:00.000Z" }),
      ],
    });
    expect(ended.ai_tutor.active).toBe(false);
    expect(ended.ai_tutor.reason).toBe("expired");
    const future = await resolve({
      manualGrants: [manual({ startsAt: "2027-01-01T00:00:00.000Z" })],
    });
    expect(future.ai_tutor).toMatchObject({ active: false, reason: "not_included" });
  });

  test("with a store subscription on a lower tier, both count and the later end is reported", async () => {
    const features = await resolve({
      subscriptions: [personal()],
      manualGrants: [manual()],
    });
    expect(features.ai_tutor.active).toBe(true);
    expect(features.ai_tutor.sources).toHaveLength(2);
    expect(features.ai_tutor.periodEnd).toBe("2027-05-01T00:00:00.000Z");
    // The grant's tier gives the notebook the basic subscription does not.
    expect(features.notebook.active).toBe(true);
  });
});
