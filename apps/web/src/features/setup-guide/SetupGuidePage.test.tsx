import { findSetupStep } from "@studafy/setup-guide";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../lib/auth";
import { i18next } from "../../lib/i18n/i18next";
import { expectNoA11yViolations } from "../../lib/test/axe";
import { createTestSessionStore } from "../../lib/test/session";

import { allSteps, progressFixture } from "./progress-fixtures";
import { IMPORT_DATA_STEP_IDS } from "./queries";

import type { SetupProgress } from "./queries";
import type { ComponentType } from "react";

/** The setup guide page. `../../lib/api` is stubbed; the progress comes from the real checklist. */

let current: SetupProgress = progressFixture(["ORG_ADMIN"]);

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: current }));
const putMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: current }),
);
const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: current }),
);
mock.module("../../lib/api", () => ({ api: { GET: getMock, PUT: putMock, POST: postMock } }));
// The real lookup reads the help articles through Vite's `?raw`, which `bun test` cannot load;
// content.test.ts checks every step's actions against the real articles.
mock.module("../help/setup-step-how-to", () => ({
  setupStepHowTo: (stepId: string, language: string) => ({
    source: `1. Open the page for ${stepId}.\n2. Click Save.`,
    language: language.startsWith("ar") ? "ar" : "en",
  }),
}));

const loadPage = async (): Promise<ComponentType> => (await import("./SetupGuidePage")).default;

async function renderPage(roles: readonly string[] = ["ORG_ADMIN"]) {
  const Page = await loadPage();
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <main>
            <Page />
          </main>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(async () => {
  cleanup();
  getMock.mockClear();
  putMock.mockClear();
  postMock.mockClear();
  putMock.mockImplementation(() => Promise.resolve({ data: current }));
  postMock.mockImplementation(() => Promise.resolve({ data: current }));
  current = progressFixture(["ORG_ADMIN"]);
  await act(() => i18next.changeLanguage("en"));
});

const region = (name: string | RegExp) => screen.getByRole("region", { name });
const PHASE_TITLES = [
  "Foundations",
  "Structure and people",
  "Academic and fee setup",
  "Ready to open",
  "Go live",
];
const phase = (id: number) => region(`Phase ${id}: ${PHASE_TITLES[id - 1]}`);
/** Step titles in a card or phase, in order, without their status chip. */
const stepTitles = (scope: HTMLElement) =>
  [...scope.querySelectorAll(".setup-guide__step-title")].map((heading) =>
    heading.textContent?.replace(/\s*(To do|Done|Not needed)$/, ""),
  );
const stepRow = (scope: HTMLElement, title: string) =>
  [...scope.querySelectorAll<HTMLElement>(".setup-guide__steps > li")].find((item) =>
    item.querySelector(".setup-guide__step-title")?.textContent?.startsWith(title),
  )!;

/** The school admin's first phase done: language and year, both invitations sent. */
const ADMIN_PHASE_1 = {
  school_profile: "done",
  academic_year: "done",
  principal_access: "done",
  finance_access: "done",
} as const;

describe("SetupGuidePage", () => {
  test("lays the five phases out as a timeline: done ones folded, the current one open, later ones waiting", async () => {
    current = progressFixture(["ORG_ADMIN"], ADMIN_PHASE_1);
    await renderPage();

    await screen.findByRole("region", { name: "Phase 2: Structure and people" });
    const timeline = screen.getByRole("list", { name: "Setup phases" });
    const phases = within(timeline)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(phases).toEqual([
      "Phase 1: Foundations",
      "Phase 2: Structure and people",
      "Phase 3: Academic and fee setup",
      "Phase 4: Ready to open",
      "Phase 5: Go live",
    ]);

    // Phase 1 is done: its cards fold behind "Show what was done".
    const first = phase(1);
    expect(first.textContent).toContain("Done");
    const fold = first.querySelector("details")!;
    expect(fold.open).toBe(false);
    expect(within(fold).getByText("Show what was done")).toBeTruthy();
    expect(within(fold).getByRole("heading", { name: "School basics" })).toBeTruthy();

    // Phase 2 is under way, open, and marked as the current step of the timeline.
    const second = phase(2);
    expect(second.textContent).toContain("Now");
    expect(second.closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(within(second).getByRole("region", { name: "Staff accounts" })).toBeTruthy();

    // Later phases are open but say when they start.
    expect(phase(3).textContent).toContain("Starts after phase 2");
    expect(phase(4).textContent).toContain("Starts after phase 3");
    expect(within(phase(3)).getByRole("region", { name: "Fee rules and add-ons" })).toBeTruthy();
  });

  test("each group card says how far along it is", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...ADMIN_PHASE_1,
      exam_system: "done",
      grades_sections: "done",
    });
    await renderPage();

    const academic = await screen.findByRole("region", {
      name: "Grades, subjects and school days",
    });
    expect(academic.textContent).toContain("2 of 4 done");
    expect(stepTitles(academic)).toEqual([
      "Choose the exam system",
      "Add grades and sections",
      "Add the subjects each grade studies",
      "Choose school days and how attendance is taken",
    ]);
    expect(region("Staff accounts").textContent).toContain("0 of 2 done");
    expect(region("Overall progress").textContent).toContain("6 of 21 done");
    const bar = within(region("Overall progress")).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("6");
    expect(bar.getAttribute("aria-valuemax")).toBe("21");
  });

  test("the team strip shows how far the other roles are in each phase", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...ADMIN_PHASE_1,
      calendar_holidays: "done",
      bank_accounts: "done",
      petty_cash: "skipped",
    });
    await renderPage();

    const second = await screen.findByRole("region", { name: "Phase 2: Structure and people" });
    const team = within(second).getByRole("list", { name: "The rest of the team:" });
    expect(
      within(team)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Principal 1 of 2", "Finance done"]);
    // In phase 4 the school admin has nothing, but sees what the others still have.
    const fourth = phase(4);
    expect(fourth.textContent).toContain("Nothing on your list in this phase.");
    expect(
      within(within(fourth).getByRole("list", { name: "The rest of the team:" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Principal 0 of 3", "Finance 0 of 2"]);
    // Phase 1 is the school admin's alone: no strip.
    expect(within(phase(1)).queryByRole("list", { name: "The rest of the team:" })).toBeNull();
  });

  test("puts the phase-major next step first, with a Continue button to its page", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...ADMIN_PHASE_1,
      teachers_staff: "done",
      attendance_officers: "done",
      exam_system: "done",
    });
    await renderPage();

    const next = await screen.findByRole("region", { name: "Add grades and sections" });
    expect(next.textContent).toContain("Your next step · Phase 2: Structure and people");
    expect(next.textContent).toContain("Students, timetables and marks are organised by section.");
    const button = within(next).getByRole("link", { name: "Continue" });
    expect(button.getAttribute("href")).toBe("/portal/principal/sections");

    // It comes before the timeline, and is marked as the current step in its card.
    const regions = screen
      .getAllByRole("region")
      .map((section) => section.getAttribute("aria-labelledby"));
    expect(regions.indexOf("setup-next-heading")).toBeLessThan(regions.indexOf("setup-phase-1"));
    const currentStep = region("Grades, subjects and school days").querySelector(
      '[aria-current="step"]',
    );
    expect(currentStep?.textContent).toContain("Add grades and sections");
  });

  test("each step, and the next step, links to its help article", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...ADMIN_PHASE_1,
      teachers_staff: "done",
      attendance_officers: "done",
      exam_system: "done",
    });
    await renderPage();

    const next = await screen.findByRole("region", { name: "Add grades and sections" });
    expect(within(next).getByRole("link", { name: "Full article" }).getAttribute("href")).toBe(
      "/help/grades-and-sections",
    );
    const howTo = within(region("Students and families")).getByRole("link", {
      name: "Full article: Import students into their sections and link parents",
    });
    expect(howTo.getAttribute("href")).toBe("/help/import-students");
  });

  test("lists the school admin's steps in the approved order, group by group", async () => {
    await renderPage();

    await screen.findByRole("region", { name: "School basics" });
    const timeline = screen.getByRole("list", { name: "Setup phases" });
    const counted = [...timeline.querySelectorAll<HTMLElement>(".setup-guide__group")].flatMap(
      stepTitles,
    );
    expect(counted).toEqual([
      "Set the school's language and time zone",
      "Create and start the school year",
      "Invite the principal",
      "Invite the finance officer",
      "Add teachers and staff",
      "Add attendance officers",
      "Choose the exam system",
      "Add grades and sections",
      "Add the subjects each grade studies",
      "Choose school days and how attendance is taken",
      "Choose what you keep on students and parents",
      "Import students into their sections and link parents",
      "Decide on VAT",
      "Connect to JoFotara",
      "Decide on the sibling discount",
      "Decide on late fees",
      "Decide on the financial hold",
      "Decide whether to offer Student AI to families",
      "Hand out login slips",
      "Open Student AI sign-up for parents",
      "Send your first announcement",
    ]);
  });

  test("the extras are folded in the last phase, with no progress count", async () => {
    await renderPage();

    const last = await screen.findByRole("region", { name: "Phase 5: Go live" });
    const extras = last.querySelector<HTMLDetailsElement>(".setup-guide__extras")!;
    expect(extras.open).toBe(false);
    expect(extras.querySelector("summary")?.textContent).toBe("Optional, when you need them");
    expect(extras.textContent).not.toMatch(/\d+ of \d+ done/);
    expect(stepTitles(extras).length).toBeGreaterThan(0);
    // Not counted anywhere: the overall total is the 21 counted steps.
    expect(region("Overall progress").textContent).toContain("0 of 21 done");
  });

  test("offers quick school setup inside the grades group, right after the exam system", async () => {
    await renderPage();

    const academic = await screen.findByRole("region", {
      name: "Grades, subjects and school days",
    });
    expect(
      within(academic).getByText(
        "Quick school setup adds the grades, sections and subjects in one go",
      ),
    ).toBeTruthy();
    const shortcut = within(academic).getByRole("link", { name: "Open quick school setup" });
    expect(shortcut.getAttribute("href")).toBe("/portal/principal/academic-setup?quickSetup=1");
    const exam = stepRow(academic, "Choose the exam system");
    const grades = stepRow(academic, "Add grades and sections");
    expect(exam.compareDocumentPosition(shortcut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      shortcut.compareDocumentPosition(grades) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(exam).getByRole("link", { name: "Open: Choose the exam system" }).getAttribute("href"),
    ).toBe("/portal/admin/settings#exam-system");
  });

  test("finance: the money steps in order, opening balances before the first invoices", async () => {
    current = progressFixture(["FINANCE"], {
      bank_accounts: "done",
      petty_cash: "skipped",
      fee_structure: "done",
      discounts: "skipped",
      student_ai_billing: "done",
      // The school admin's step that opening balances waits on.
      students_parents: "done",
    });
    await renderPage(["FINANCE"]);

    await screen.findByRole("region", { name: "Bank and cash" });
    const timeline = screen.getByRole("list", { name: "Setup phases" });
    expect(
      [...timeline.querySelectorAll<HTMLElement>(".setup-guide__group")].flatMap(stepTitles),
    ).toEqual([
      "Add the school's bank accounts",
      "Set up petty cash boxes",
      "Set and publish this year's tuition fees",
      "Set up scholarships",
      "Carry over balances from before Studafy",
      "Decide how Student AI is billed",
      "Issue the first invoices, in one payment or instalments",
      "Set up payroll",
      "Plan this year's budget",
    ]);
    // Opening balances is next, opens its page, and can be marked not needed by a new school.
    const next = await screen.findByRole("region", {
      name: "Carry over balances from before Studafy",
    });
    expect(within(next).getByRole("link", { name: "Continue" }).getAttribute("href")).toBe(
      "/portal/finance/opening-balances",
    );
    expect(
      within(region("Tuition and discounts")).getByRole("button", {
        name: 'Mark "Carry over balances from before Studafy" as not needed',
      }),
    ).toBeTruthy();
    // Every school invoices: no Not needed.
    expect(
      screen.queryByRole("button", {
        name: 'Mark "Issue the first invoices, in one payment or instalments" as not needed',
      }),
    ).toBeNull();
    expect(
      within(region("Bank and cash"))
        .getByRole("link", { name: "Full article: Add the school's bank accounts" })
        .getAttribute("href"),
    ).toBe("/help/bank-accounts");
  });

  test("the next step shows exactly what to click; the other steps fold it away", async () => {
    current = progressFixture(["ORG_ADMIN"], { school_profile: "done" });
    await renderPage();

    const next = await screen.findByRole("region", { name: "Create and start the school year" });
    const how = next.querySelector("details")!;
    expect(how.open).toBe(true);
    expect(within(how).getByText("Show me how")).toBeTruthy();
    expect(within(how).getByText("Open the page for academic_year.")).toBeTruthy();
    expect(within(how).getAllByRole("listitem")).toHaveLength(2);

    const basics = region("School basics");
    const folded = [...basics.querySelectorAll("details")];
    expect(folded.length).toBeGreaterThan(0);
    expect(folded.every((details) => !details.open)).toBe(true);
    // A done step has nothing left to show.
    const done = basics.querySelector(".setup-guide__step--done")!;
    expect(done.querySelector("details")).toBeNull();
  });

  test("a step that needs another first says Do this first, and is never the next step", async () => {
    await renderPage();

    const students = stepRow(
      await screen.findByRole("region", { name: "Students and families" }),
      "Import students into their sections and link parents",
    );
    expect(students.textContent).toContain("Do this first:");
    // A step on the person's own guide links to its page.
    expect(
      within(students).getByRole("link", { name: "Add grades and sections" }).getAttribute("href"),
    ).toBe("/portal/principal/sections");
    // One on another role's list says whose it is, with no link its page would refuse.
    const optIn = stepRow(region("Go live"), "Open Student AI sign-up for parents");
    expect(optIn.textContent).toContain(
      "Decide how Student AI is billed, on the Finance checklist",
    );
    expect(
      within(optIn).queryByRole("link", { name: "Decide how Student AI is billed" }),
    ).toBeNull();
    expect(region("Set the school's language and time zone")).toBeTruthy();
  });

  test("a principal waiting on the school admin sees what they wait for, and where the admin is", async () => {
    current = progressFixture(["PRINCIPAL"], {
      lesson_plan_approvals: "skipped",
      report_card: "done",
      external_exams: "skipped",
      evaluation_templates: "skipped",
      budgets: "skipped",
    });
    await renderPage(["PRINCIPAL"]);

    const waiting = await screen.findByRole("region", { name: "Waiting on someone else's steps" });
    expect(waiting.textContent).toContain(
      "Create and start the school year, on the School admin checklist",
    );
    expect(waiting.textContent).toContain(
      "Add the subjects each grade studies, on the School admin checklist",
    );
    expect(screen.queryByRole("link", { name: /^(Start|Continue)$/ })).toBeNull();

    // Phase 1 is the school admin's: nothing for the principal, but they see how far it is.
    const first = phase(1);
    expect(first.textContent).toContain("Now");
    expect(first.textContent).toContain("Nothing on your list in this phase.");
    expect(
      within(within(first).getByRole("list", { name: "The rest of the team:" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["School admin 0 of 4"]);
    expect(phase(2).textContent).toContain("Starts after phase 1");
    const calendar = stepRow(region("Year calendar and lesson plans"), "Add this year's holidays");
    expect(calendar.textContent).toContain(
      "Create and start the school year, on the School admin checklist",
    );
  });

  test("when every step left waits on someone else's, says what it is waiting for", async () => {
    current = progressFixture(["FINANCE"], {
      bank_accounts: "done",
      petty_cash: "skipped",
      student_ai_billing: "done",
      opening_balances: "skipped",
      payroll_setup: "skipped",
      budgets: "skipped",
    });
    await renderPage(["FINANCE"]);

    const waiting = await screen.findByRole("region", { name: "Waiting on someone else's steps" });
    expect(waiting.textContent).toContain("Add grades and sections, on the School admin checklist");
    // Not the finance steps that wait in turn on those.
    expect(waiting.textContent).not.toContain("Finance checklist");
    expect(screen.queryByText("Your school is set up")).toBeNull();
  });

  test("says Start when nothing is done yet", async () => {
    await renderPage();

    const next = await screen.findByRole("region", {
      name: "Set the school's language and time zone",
    });
    expect(within(next).getByRole("link", { name: "Start" })).toBeTruthy();
  });

  test("shows each step's state", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      attendance_officers: "skipped",
    });
    await renderPage();

    const basics = await screen.findByRole("region", { name: "School basics" });
    const profile = stepRow(basics, "Set the school's language and time zone");
    expect(profile.textContent).toContain("✓");
    expect(profile.textContent).toContain("Done");
    const staff = region("Staff accounts");
    expect(stepRow(staff, "Add attendance officers").textContent).toContain("Not needed");
    expect(stepRow(staff, "Add teachers and staff").textContent).toContain("To do");
  });

  test("shows how many students have a parent linked, and are in a section", async () => {
    const before = [
      ...Object.keys(ADMIN_PHASE_1),
      "teachers_staff",
      "attendance_officers",
      "exam_system",
      "grades_sections",
      "subjects",
      "attendance_settings",
      "records",
    ];
    current = progressFixture(
      ["ORG_ADMIN"],
      Object.fromEntries(before.map((id) => [id, "done" as const])),
      {},
      {
        students_parents: [
          { key: "students_parents", done: 212, total: 300 },
          { key: "students_placed", done: 290, total: 300 },
        ],
      },
    );
    await renderPage();

    // On the next-step card and on the step in its card.
    const next = await screen.findByRole("region", {
      name: "Import students into their sections and link parents",
    });
    expect(next.textContent).toContain("212 of 300 students have a parent linked");
    expect(next.textContent).toContain("290 of 300 students are in a section");
    expect(region("Students and families").textContent).toContain(
      "212 of 300 students have a parent linked",
    );
  });

  test("shows how many subjects have a class this term on the classes step", async () => {
    current = progressFixture(
      ["PRINCIPAL"],
      {},
      {},
      { classes: [{ key: "classes", done: 18, total: 40 }] },
    );
    await renderPage(["PRINCIPAL"]);

    const classes = stepRow(
      await screen.findByRole("region", { name: "Classes, timetable and gradebook" }),
      "Add this term's classes",
    );
    expect(classes.textContent).toContain("18 of 40 subjects have a class this term");
    expect(classes.textContent).toContain("It's one click");
    expect(
      within(classes)
        .getByRole("link", { name: /^Open: Add this term's classes/ })
        .getAttribute("href"),
    ).toBe("/portal/principal/classes?create=assignments");
  });

  test("says one student in the singular, and nothing when there are no students", async () => {
    current = progressFixture(
      ["ORG_ADMIN"],
      {},
      {},
      { students_parents: [{ key: "students_parents", done: 0, total: 1 }] },
    );
    const { unmount } = await renderPage();
    expect(
      (await screen.findByRole("region", { name: "Students and families" })).textContent,
    ).toContain("0 of 1 student has a parent linked");
    unmount();

    current = progressFixture(
      ["ORG_ADMIN"],
      {},
      {},
      { students_parents: [{ key: "students_parents", done: 0, total: 0 }] },
    );
    await renderPage();
    expect(
      (await screen.findByRole("region", { name: "Students and families" })).textContent,
    ).not.toMatch(/of 0 students?/);
  });

  test("the parents progress uses Arabic plurals", async () => {
    await act(() => i18next.changeLanguage("ar"));
    const counted = (done: number, total: number) =>
      progressFixture(
        ["ORG_ADMIN"],
        {},
        {},
        { students_parents: [{ key: "students_parents", done, total }] },
      );
    const cases: [number, number, RegExp][] = [
      [1, 1, /من أصل طالب واحد وليّ أمر مرتبط/],
      [1, 2, /من أصل طالبَين وليّ أمر مرتبط/],
      [3, 5, /من أصل 5 طلاب وليّ أمر مرتبط/],
      [10, 12, /من أصل 12 طالبًا وليّ أمر مرتبط/],
      [212, 300, /من أصل 300 طالب وليّ أمر مرتبط/],
    ];
    for (const [done, total, expected] of cases) {
      current = counted(done, total);
      const { unmount } = await renderPage();
      const students = await screen.findByRole("region", { name: "الطلبة وأولياء الأمور" });
      expect(students.textContent).toMatch(expected);
      unmount();
    }
  });

  test("Not needed skips a step, and Undo puts it back, using the returned progress", async () => {
    current = progressFixture(["ORG_ADMIN"]);
    const skipped = progressFixture(["ORG_ADMIN"], { attendance_officers: "skipped" });
    putMock.mockImplementationOnce(() => Promise.resolve({ data: skipped }));
    await renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: 'Mark "Add attendance officers" as not needed',
      }),
    );

    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith("/api/setup/steps/{stepId}/skip", {
        params: { path: { stepId: "attendance_officers" } },
        body: { skipped: true },
      });
    });
    await waitFor(() => {
      expect(region("Staff accounts").textContent).toContain("1 of 2 done");
    });
    // A required step has no skip button.
    expect(
      screen.queryByRole("button", {
        name: 'Mark "Set the school\'s language and time zone" as not needed',
      }),
    ).toBeNull();

    putMock.mockImplementationOnce(() => Promise.resolve({ data: progressFixture(["ORG_ADMIN"]) }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'Put "Add attendance officers" back on the list',
      }),
    );
    await waitFor(() => {
      expect(putMock).toHaveBeenLastCalledWith("/api/setup/steps/{stepId}/skip", {
        params: { path: { stepId: "attendance_officers" } },
        body: { skipped: false },
      });
    });
    await waitFor(() => {
      expect(region("Staff accounts").textContent).toContain("0 of 2 done");
    });
  });

  test("a failed skip says so", async () => {
    putMock.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    await renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: 'Mark "Add attendance officers" as not needed',
      }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain("couldn't save");
  });

  test("I'll do the principal's part myself asks first, then skips the invitation", async () => {
    current = progressFixture(["ORG_ADMIN"], { school_profile: "done", academic_year: "done" });
    putMock.mockImplementationOnce(() =>
      Promise.resolve({
        data: progressFixture(["ORG_ADMIN"], {
          school_profile: "done",
          academic_year: "done",
          principal_access: "skipped",
        }),
      }),
    );
    await renderPage();

    const team = await screen.findByRole("region", { name: "Your leadership team" });
    // The invitations say what skipping them means; the other steps keep "Not needed".
    expect(within(team).getByRole("button", { name: "I'll do the finance myself" })).toBeTruthy();
    fireEvent.click(
      within(team).getByRole("button", { name: "I'll do the principal's part myself" }),
    );

    // Cancel sends nothing.
    let dialog = await screen.findByRole("dialog", { name: "I'll do the principal's part myself" });
    expect(dialog.textContent).toContain("The principal's steps will be added to your guide.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(putMock).not.toHaveBeenCalled();

    fireEvent.click(
      within(team).getByRole("button", { name: "I'll do the principal's part myself" }),
    );
    dialog = await screen.findByRole("dialog", { name: "I'll do the principal's part myself" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, go ahead" }));
    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith("/api/setup/steps/{stepId}/skip", {
        params: { path: { stepId: "principal_access" } },
        body: { skipped: true },
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The principal's cards are now on the admin's guide, marked as theirs to do.
    const calendar = await screen.findByRole("region", { name: "Year calendar and lesson plans" });
    expect(calendar.textContent).toContain("Principal's part, you're doing it");
  });

  test("a school admin covering finance gets the finance cards, and the team strip shows the principal only", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      academic_year: "done",
      principal_access: "done",
      finance_access: "skipped",
    });
    await renderPage();

    const bank = await screen.findByRole("region", { name: "Bank and cash" });
    expect(bank.textContent).toContain("Finance part, you're doing it");
    expect(
      within(bank).getByRole("link", { name: /^Open: Add the school's bank accounts/ }),
    ).toBeTruthy();
    // The school admin's own cards carry no chip.
    expect(region("Staff accounts").textContent).not.toContain("you're doing it");
    expect(
      within(within(phase(2)).getByRole("list", { name: "The rest of the team:" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Principal 0 of 2"]);
    // Phase 4 now has the finance officer's billing card instead of nothing.
    expect(within(phase(4)).getByRole("region", { name: "Bill families" })).toBeTruthy();
    expect(region("Overall progress").textContent).toContain("4 of 30 done");
    // The next step is still the earliest phase's: the admin's staff, before finance's bank.
    expect(screen.getByRole("region", { name: "Add teachers and staff" })).toBeTruthy();
    // The skipped invitation can be undone.
    expect(
      within(region("Your leadership team")).getByRole("button", {
        name: 'Put "Invite the finance officer" back on the list',
      }),
    ).toBeTruthy();
  });

  test("someone holding two roles sees whose each card is, and the third role in the team strip", async () => {
    current = progressFixture(["ORG_ADMIN", "PRINCIPAL"], ADMIN_PHASE_1);
    await renderPage(["ORG_ADMIN", "PRINCIPAL"]);

    const calendar = await screen.findByRole("region", { name: "Year calendar and lesson plans" });
    expect(calendar.querySelector(".sf-chip")?.textContent).toBe("Principal");
    expect(region("Staff accounts").querySelector(".sf-chip")?.textContent).toBe("School admin");
    expect(
      within(within(phase(2)).getByRole("list", { name: "The rest of the team:" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Finance 0 of 2"]);
    expect(region("Overall progress").textContent).toContain("4 of 38 done");
  });

  test("We don't teach secondary skips the secondary group after asking, and can be undone", async () => {
    current = progressFixture(["PRINCIPAL"]);
    const secondary = {
      external_exams: "skipped",
      graduation_requirements: "skipped",
      multi_year_results: "skipped",
      tawjihi_equivalency: "skipped",
    } as const;
    postMock.mockImplementationOnce(() =>
      Promise.resolve({ data: progressFixture(["PRINCIPAL"], secondary) }),
    );
    await renderPage(["PRINCIPAL"]);

    const group = await screen.findByRole("region", { name: "Secondary school" });
    fireEvent.click(within(group).getByRole("button", { name: "We don't teach secondary" }));
    const dialog = await screen.findByRole("dialog", { name: "We don't teach secondary" });
    expect(dialog.textContent).toContain(
      "Every step in Secondary school will be marked not needed.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, go ahead" }));
    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith("/api/setup/groups/{groupId}/skip", {
        params: { path: { groupId: "principal_secondary" } },
        body: { skipped: true },
      });
    });

    await waitFor(() => expect(region("Secondary school").textContent).toContain("4 of 4 done"));
    expect(region("Secondary school").textContent).toContain("Marked not needed.");
    expect(
      within(region("Secondary school")).queryByRole("button", {
        name: "We don't teach secondary",
      }),
    ).toBeNull();

    postMock.mockImplementationOnce(() =>
      Promise.resolve({ data: progressFixture(["PRINCIPAL"]) }),
    );
    fireEvent.click(
      within(region("Secondary school")).getByRole("button", {
        name: "Put the Secondary school steps back on the list",
      }),
    );
    await waitFor(() => {
      expect(postMock).toHaveBeenLastCalledWith("/api/setup/groups/{groupId}/skip", {
        params: { path: { groupId: "principal_secondary" } },
        body: { skipped: false },
      });
    });
    await waitFor(() => expect(region("Secondary school").textContent).toContain("0 of 4 done"));
  });

  test("says the finance books are not ready yet to those with money steps", async () => {
    current = progressFixture(["FINANCE"], {}, {}, {}, { financeReady: false });
    const { unmount } = await renderPage(["FINANCE"]);
    const notice = await screen.findByRole("region", {
      name: "Your school's finance books are still being prepared",
    });
    expect(notice.textContent).toContain("Finance pages can't save until they're ready");
    unmount();

    current = progressFixture(["PRINCIPAL"], {}, {}, {}, { financeReady: false });
    await renderPage(["PRINCIPAL"]);
    await screen.findByRole("region", { name: "Phase 1: Foundations" });
    expect(
      screen.queryByRole("region", {
        name: "Your school's finance books are still being prepared",
      }),
    ).toBeNull();
  });

  test("the reminder switches call the API", async () => {
    current = progressFixture(["ORG_ADMIN"], {}, { school: true, mine: true });
    putMock.mockImplementation((path: string) =>
      Promise.resolve({
        data: progressFixture(
          ["ORG_ADMIN"],
          {},
          path === "/api/setup/reminders/me" ? { mine: false } : { school: false },
        ),
      }),
    );
    await renderPage();

    const mine = await screen.findByRole("switch", { name: "Email me reminders" });
    expect((mine as HTMLInputElement).checked).toBe(true);
    fireEvent.click(mine);
    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith("/api/setup/reminders/me", { body: { enabled: false } });
    });
    await waitFor(() => {
      expect(
        (screen.getByRole("switch", { name: "Email me reminders" }) as HTMLInputElement).checked,
      ).toBe(false);
    });

    fireEvent.click(
      screen.getByRole("switch", { name: "Send setup reminders to this school's staff" }),
    );
    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith("/api/setup/reminders/school", {
        body: { enabled: false },
      });
    });
  });

  test("only those who manage the school's settings get the school's switch", async () => {
    current = progressFixture(["FINANCE"]);
    await renderPage(["FINANCE"]);

    expect(await screen.findByRole("switch", { name: "Email me reminders" })).toBeTruthy();
    expect(
      screen.queryByRole("switch", { name: "Send setup reminders to this school's staff" }),
    ).toBeNull();
    expect(region("Overall progress").textContent).toContain("0 of 9 done");
  });

  test("points the school admin to Import data once, on the first card with its steps to do", async () => {
    await renderPage();

    const staff = await screen.findByRole("region", { name: "Staff accounts" });
    expect(within(staff).getByRole("link", { name: "Open Import data" }).getAttribute("href")).toBe(
      "/portal/admin/import",
    );
    expect(screen.getAllByRole("link", { name: "Open Import data" })).toHaveLength(1);
  });

  test("the Import data steps are real checklist steps of the school admin", () => {
    for (const id of IMPORT_DATA_STEP_IDS) expect(findSetupStep(id)?.role).toBe("ORG_ADMIN");
  });

  test("congratulates when everything is done or not needed", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...allSteps(["ORG_ADMIN", "PRINCIPAL", "FINANCE"], "done"),
      attendance_officers: "skipped",
    });
    await renderPage();

    expect(await screen.findByRole("heading", { name: "Your school is set up" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Every step is done");
    expect(screen.queryByRole("link", { name: /^(Start|Continue)$/ })).toBeNull();
    expect(region("Overall progress").textContent).toContain("21 of 21 done");
    // Every phase is done and folded; none is current.
    for (const id of [1, 2, 3, 4, 5]) {
      expect(phase(id).querySelector(".setup-guide__phase-state")?.textContent).toBe("Done");
    }
    expect(document.querySelector('.setup-guide__phase[aria-current="step"]')).toBeNull();
  });

  test("shows the steps in Arabic when the interface is in Arabic", async () => {
    await act(() => i18next.changeLanguage("ar"));
    await renderPage();

    const next = await screen.findByRole("region", { name: "اضبط لغة المدرسة ومنطقتها الزمنية" });
    expect(next.textContent).toContain("خطوتك التالية");
    expect(within(next).getByRole("link", { name: "ابدأ" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "أساسيات المدرسة" })).toBeTruthy();
    expect(screen.getByRole("region", { name: /^المرحلة 1: الأساسيات$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "سأتولى مهام المدير بنفسي" })).toBeTruthy();
  });

  test("offers a retry when the checklist cannot load", async () => {
    getMock.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    await renderPage();

    expect((await screen.findByRole("alert")).textContent).toContain("couldn't load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "School basics" })).toBeTruthy();
  });

  test("has no accessibility violations", async () => {
    current = progressFixture(
      ["ORG_ADMIN"],
      { ...ADMIN_PHASE_1, finance_access: "skipped", attendance_officers: "skipped" },
      {},
      {},
      { financeReady: false },
    );
    const { container } = await renderPage();
    await screen.findByRole("region", { name: "Bank and cash" });
    await expectNoA11yViolations(container);
  });

  test("has no accessibility violations in Arabic, with a confirm open", async () => {
    await act(() => i18next.changeLanguage("ar"));
    current = progressFixture(["PRINCIPAL"]);
    const { container } = await renderPage(["PRINCIPAL"]);
    const group = await screen.findByRole("region", { name: "المرحلة الثانوية" });
    await expectNoA11yViolations(container);
    fireEvent.click(within(group).getByRole("button", { name: "لا ندرّس المرحلة الثانوية" }));
    await screen.findByRole("dialog", { name: "لا ندرّس المرحلة الثانوية" });
    await expectNoA11yViolations(document.body);
  });
});
