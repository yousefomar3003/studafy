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
mock.module("../../lib/api", () => ({ api: { GET: getMock, PUT: putMock } }));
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
  putMock.mockImplementation(() => Promise.resolve({ data: current }));
  current = progressFixture(["ORG_ADMIN"]);
  await act(() => i18next.changeLanguage("en"));
});

const section = (name: string) => screen.getByRole("region", { name });

describe("SetupGuidePage", () => {
  test("shows one section per role with its progress, and the overall progress", async () => {
    current = progressFixture(["ORG_ADMIN", "PRINCIPAL"], {
      school_profile: "done",
      academic_year: "done",
      grades_sections: "done",
      finance_access: "done",
      grading_system: "done",
    });
    await renderPage(["ORG_ADMIN", "PRINCIPAL"]);

    const admin = await screen.findByRole("region", { name: "School admin" });
    expect(admin.textContent).toContain("4 of 21 done");
    const principal = section("Principal");
    expect(principal.textContent).toContain("1 of 17 done");
    expect(section("Overall progress").textContent).toContain("5 of 38 done");

    const bar = within(admin).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("4");
    expect(bar.getAttribute("aria-valuemax")).toBe("21");
  });

  test("puts the next step first, with a Continue button to its page", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      academic_year: "done",
      principal_access: "done",
      finance_access: "done",
      teachers_staff: "done",
      attendance_officers: "done",
      exam_system: "done",
    });
    await renderPage();

    const next = await screen.findByRole("region", {
      name: "Add grades and sections",
    });
    expect(next.textContent).toContain("Next step");
    expect(next.textContent).toContain("Students, timetables and marks are organised by section.");
    const button = within(next).getByRole("link", { name: "Continue" });
    expect(button.getAttribute("href")).toBe("/portal/principal/sections");

    // It comes before every checklist, and is marked as the current step in its own.
    const regions = screen
      .getAllByRole("region")
      .map((region) => region.getAttribute("aria-labelledby"));
    expect(regions.indexOf("setup-next-heading")).toBeLessThan(
      regions.indexOf("setup-section-ORG_ADMIN"),
    );
    const currentStep = section("School admin").querySelector('[aria-current="step"]');
    expect(currentStep?.textContent).toContain("Add grades and sections");
  });

  test("each step, and the next step, links to its help article", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      academic_year: "done",
      principal_access: "done",
      finance_access: "done",
      teachers_staff: "done",
      attendance_officers: "done",
      exam_system: "done",
    });
    await renderPage();

    const next = await screen.findByRole("region", { name: "Add grades and sections" });
    expect(within(next).getByRole("link", { name: "Full article" }).getAttribute("href")).toBe(
      "/help/grades-and-sections",
    );
    const howTo = within(section("School admin")).getByRole("link", {
      name: "Full article: Import students into their sections and link parents",
    });
    expect(howTo.getAttribute("href")).toBe("/help/import-students");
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

    const finance = await screen.findByRole("region", { name: "Finance" });
    const titles = within(finance)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent?.replace(/\s*(To do|Done|Not needed)$/, ""));
    expect(titles).toEqual([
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
      within(finance).getByRole("button", {
        name: 'Mark "Carry over balances from before Studafy" as not needed',
      }),
    ).toBeTruthy();
    // Every school invoices: no Not needed.
    expect(
      within(finance).queryByRole("button", {
        name: 'Mark "Issue the first invoices, in one payment or instalments" as not needed',
      }),
    ).toBeNull();
    // The money steps link their help articles too.
    expect(
      within(finance)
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

    const admin = section("School admin");
    const folded = [...admin.querySelectorAll("details")];
    expect(folded.length).toBeGreaterThan(0);
    expect(folded.every((details) => !details.open)).toBe(true);
    // A done step has nothing left to show.
    const done = admin.querySelector(".setup-guide__step--done")!;
    expect(done.querySelector("details")).toBeNull();
  });

  test("a step that needs another first says Do this first, and is never the next step", async () => {
    await renderPage();

    const admin = await screen.findByRole("region", { name: "School admin" });
    const students = [...admin.querySelectorAll(".setup-guide__steps > li")].find((item) =>
      item.textContent?.includes("Import students into their sections and link parents"),
    )!;
    expect(students.textContent).toContain("Do this first:");
    // A step on the person's own list links to its page.
    expect(
      within(students as HTMLElement)
        .getByRole("link", { name: "Add grades and sections" })
        .getAttribute("href"),
    ).toBe("/portal/principal/sections");
    // One on another role's list says whose it is, with no link its page would refuse.
    const optIn = [...admin.querySelectorAll(".setup-guide__steps > li")].find((item) =>
      item.textContent?.includes("Open Student AI sign-up for parents"),
    )!;
    expect(optIn.textContent).toContain(
      "Decide how Student AI is billed, on the Finance checklist",
    );
    expect(
      within(optIn as HTMLElement).queryByRole("link", {
        name: "Decide how Student AI is billed",
      }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: "Set the school's language and time zone" }),
    ).toBeTruthy();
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

    const admin = await screen.findByRole("region", { name: "School admin" });
    const items = [...admin.querySelectorAll(".setup-guide__steps > li")];
    expect(items[0]!.textContent).toContain("✓");
    expect(items[0]!.textContent).toContain("Done");
    expect(items[5]!.textContent).toContain("Not needed");
    expect(items[6]!.textContent).toContain("To do");
  });

  test("lists the school admin's steps in the approved order", async () => {
    await renderPage();

    const admin = await screen.findByRole("region", { name: "School admin" });
    const titles = within(admin)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent?.replace(/\s*To do$/, ""));
    // The counted steps only: the extras are not on this list.
    expect(titles).toEqual([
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

  test("shows how many students have a parent linked", async () => {
    const before = [
      "school_profile",
      "academic_year",
      "principal_access",
      "finance_access",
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
      { students_parents: [{ key: "students_parents", done: 212, total: 300 }] },
    );
    await renderPage();

    // On the next-step card and on the step in the list.
    const next = await screen.findByRole("region", {
      name: "Import students into their sections and link parents",
    });
    expect(next.textContent).toContain("212 of 300 students have a parent linked");
    expect(section("School admin").textContent).toContain(
      "212 of 300 students have a parent linked",
    );
  });

  test("says one student in the singular, and nothing when there are no students", async () => {
    current = progressFixture(
      ["ORG_ADMIN"],
      {},
      {},
      { students_parents: [{ key: "students_parents", done: 0, total: 1 }] },
    );
    const { unmount } = await renderPage();
    expect((await screen.findByRole("region", { name: "School admin" })).textContent).toContain(
      "0 of 1 student has a parent linked",
    );
    unmount();

    current = progressFixture(
      ["ORG_ADMIN"],
      {},
      {},
      { students_parents: [{ key: "students_parents", done: 0, total: 0 }] },
    );
    await renderPage();
    expect((await screen.findByRole("region", { name: "School admin" })).textContent).not.toMatch(
      /of 0 students?/,
    );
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
      const admin = await screen.findByRole("region", { name: "مسؤول المدرسة" });
      expect(admin.textContent).toMatch(expected);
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
    expect((await screen.findByRole("region", { name: "School admin" })).textContent).toContain(
      "1 of 21 done",
    );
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
      expect(section("School admin").textContent).toContain("0 of 21 done");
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
    expect(section("Finance").textContent).toContain("0 of 9 done");
  });

  test("points the school admin to Import data while its steps are to do", async () => {
    await renderPage();

    const admin = await screen.findByRole("region", { name: "School admin" });
    expect(within(admin).getByRole("link", { name: "Open Import data" }).getAttribute("href")).toBe(
      "/portal/admin/import",
    );
  });

  test("the Import data steps are real checklist steps of the school admin", () => {
    for (const id of IMPORT_DATA_STEP_IDS) expect(findSetupStep(id)?.role).toBe("ORG_ADMIN");
  });

  test("congratulates when everything is done or not needed", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      ...allSteps(["ORG_ADMIN"], "done"),
      attendance_officers: "skipped",
    });
    await renderPage();

    expect(await screen.findByRole("heading", { name: "Your school is set up" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Every step is done");
    expect(screen.queryByRole("link", { name: /^(Start|Continue)$/ })).toBeNull();
    expect(section("Overall progress").textContent).toContain("21 of 21 done");
  });

  test("shows the steps in Arabic when the interface is in Arabic", async () => {
    await act(() => i18next.changeLanguage("ar"));
    await renderPage();

    const next = await screen.findByRole("region", { name: "اضبط لغة المدرسة ومنطقتها الزمنية" });
    expect(within(next).getByRole("link", { name: "ابدأ" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "مسؤول المدرسة" })).toBeTruthy();
  });

  test("offers a retry when the checklist cannot load", async () => {
    getMock.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    await renderPage();

    expect((await screen.findByRole("alert")).textContent).toContain("couldn't load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "School admin" })).toBeTruthy();
  });

  test("has no accessibility violations", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      attendance_officers: "skipped",
    });
    const { container } = await renderPage();
    await screen.findByRole("region", { name: "School admin" });
    await expectNoA11yViolations(container);
  });
});
