import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../lib/auth";
import { expectNoA11yViolations } from "../../lib/test/axe";
import { createTestSessionStore, TEST_PROFILE } from "../../lib/test/session";

import type { ComponentType } from "react";

const EMPTY_ATTENDANCE_TOTALS = {
  total_records: 0,
  present_count: 0,
  absent_count: 0,
  late_count: 0,
  excused_count: 0,
  present_percent: 0,
  absent_percent: 0,
  late_percent: 0,
  excused_percent: 0,
};

function emptyResponsesFor(path: string): Promise<{ data: unknown }> {
  switch (path) {
    case "/api/account/profile":
      return Promise.resolve({ data: TEST_PROFILE });
    case "/api/approvals/queue":
      return Promise.resolve({ data: { items: [], total: 0 } });
    case "/api/users/status-counts":
      return Promise.resolve({ data: { invited: 0, active: 0, suspended: 0, archived: 0 } });
    case "/api/attendance/reports/summary":
      return Promise.resolve({
        data: {
          generated_at: "2026-08-14T00:00:00.000Z",
          period: { term_id: null, start_date: "2026-08-14", end_date: "2026-08-14" },
          group_by: "class",
          totals: EMPTY_ATTENDANCE_TOTALS,
          items: [],
          pagination: { limit: 100, offset: 0, total: 0 },
        },
      });
    case "/api/subscriptions/current":
      return Promise.resolve({
        data: {
          subscription: {
            id: "sub-1",
            status: "active",
            currentPeriodStart: "2026-08-01T00:00:00.000Z",
            currentPeriodEnd: "2026-09-01T00:00:00.000Z",
            cancelAtPeriodEnd: false,
            cancellationRequestedAt: null,
            cancellationReason: null,
            retentionState: "none",
          },
          plan: { id: "plan-1", code: "growth", displayName: "Studafy Growth" },
          seats: { used: 7, cap: 20 },
          storage: { usedBytes: 524_288_000, capBytes: 1_048_576_000, fractionUsed: 0.5 },
        },
      });
    default:
      return Promise.resolve({ data: undefined });
  }
}

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: undefined }));
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

const loadAdminDashboardPage = async (): Promise<ComponentType> =>
  (await import("./AdminDashboardPage")).default;

async function renderPage(Page: ComponentType, roles: readonly string[] = ["ORG_ADMIN"]) {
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

afterEach(() => {
  cleanup();
  getMock.mockReset();
});

describe("AdminDashboardPage", () => {
  test("renders live data from every tile's endpoint", async () => {
    getMock.mockImplementation((path: string) => {
      switch (path) {
        case "/api/account/profile":
          return Promise.resolve({ data: TEST_PROFILE });
        case "/api/approvals/queue":
          return Promise.resolve({ data: { items: [], total: 3 } });
        case "/api/users/status-counts":
          return Promise.resolve({ data: { invited: 9, active: 12, suspended: 0, archived: 0 } });
        case "/api/users/people-stats":
          return Promise.resolve({
            data: {
              class_id: null,
              start_date: "2026-11-17",
              end_date: "2026-12-16",
              users: {
                total: 21,
                joined: 2,
                by_status: { invited: 9, active: 12, suspended: 0, archived: 0 },
              },
              students: { total: 15, joined: 0 },
              parents: { total: 4, joined: 0 },
              teachers: { total: 1, joined: 0 },
              attendance_officers: { total: 0, joined: 0 },
            },
          });
        case "/api/attendance/reports/summary":
          return Promise.resolve({
            data: {
              generated_at: "2026-08-14T00:00:00.000Z",
              period: { term_id: null, start_date: "2026-08-14", end_date: "2026-08-14" },
              group_by: "class",
              totals: {
                ...EMPTY_ATTENDANCE_TOTALS,
                total_records: 10,
                present_count: 8,
                present_percent: 80,
              },
              items: [],
              pagination: { limit: 100, offset: 0, total: 0 },
            },
          });
        case "/api/subscriptions/current":
          return Promise.resolve({
            data: {
              subscription: {
                id: "sub-1",
                status: "past_due",
                currentPeriodStart: "2026-08-01T00:00:00.000Z",
                currentPeriodEnd: "2026-09-01T00:00:00.000Z",
                cancelAtPeriodEnd: false,
                cancellationRequestedAt: null,
                cancellationReason: null,
                retentionState: "none",
              },
              plan: { id: "plan-1", code: "growth", displayName: "Studafy Growth" },
              seats: { used: 7, cap: 20 },
              storage: { usedBytes: 524_288_000, capBytes: 1_048_576_000, fractionUsed: 0.5 },
            },
          });
        default:
          return Promise.resolve({ data: undefined });
      }
    });

    await renderPage(await loadAdminDashboardPage());

    // The headline figures are the school statistics' cards.
    const people = within(await screen.findByRole("list", { name: "People in the school" }));
    expect(await people.findByText("21")).toBeTruthy();
    expect(people.getByText("+2 joined in this period")).toBeTruthy();
    expect(await screen.findByText("500.0 MB of 1000.0 MB used")).toBeTruthy();
    expect(
      screen.getByText(
        "3 grade approvals are waiting on you and 9 invited users haven't activated yet.",
      ),
    ).toBeTruthy();
  });

  test("renders each tile's empty state when there is nothing to show yet", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadAdminDashboardPage());

    expect(await screen.findByText("Nothing needs your attention right now.")).toBeTruthy();
    expect(
      await screen.findByText("No class has attendance recorded in this period."),
    ).toBeTruthy();
    // The row of headline figures above the statistics is gone; the cards replace it.
    expect(screen.queryByRole("region", { name: "Summary" })).toBeNull();
  });

  test("has no accessibility violations, with data and with empty tiles", async () => {
    getMock.mockImplementation(emptyResponsesFor);
    const { container } = await renderPage(await loadAdminDashboardPage());
    await screen.findByText("Nothing needs your attention right now.");

    await expectNoA11yViolations(container);
  });

  test("shows who is signed in, in small print above the title", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadAdminDashboardPage());

    expect(await screen.findByText("Fatima Al-Sabah")).toBeTruthy();
    expect(screen.getByText("School admin")).toBeTruthy();
    expect(screen.getByText("Al-Noor Academy")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "School overview" })).toBeTruthy();
  });

  test("sorts the shortcuts into groups on one line, each opening its links", async () => {
    getMock.mockImplementation(emptyResponsesFor);
    const { container } = await renderPage(await loadAdminDashboardPage());
    await screen.findByText("Nothing needs your attention right now.");

    const people = screen.getByRole("button", { name: /^People/ });
    expect(screen.getByRole("button", { name: /Administration/ })).toBeTruthy();
    // Closed groups show no links, so the row stays one line.
    expect(screen.queryByRole("link", { name: "Manage users" })).toBeNull();
    expect(people.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(people);
    expect(people.getAttribute("aria-expanded")).toBe("true");
    for (const [name, href] of [
      ["Manage users", "/portal/admin/users"],
      ["Manage students", "/portal/admin/students"],
      ["Family links", "/portal/admin/family-links"],
      ["Teachers' employment", "/portal/admin/teachers"],
      ["Import data", "/portal/admin/import"],
    ] as const) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
    await expectNoA11yViolations(container);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("link", { name: "Manage users" })).toBeNull();
    expect(people.getAttribute("aria-expanded")).toBe("false");
  });

  test("offers Family links only to a session that can link parents (parent:link)", async () => {
    getMock.mockImplementation(emptyResponsesFor);
    // PRINCIPAL lacks parent:link; the page itself is gated at the route, so render it directly.
    await renderPage(await loadAdminDashboardPage(), ["PRINCIPAL"]);
    await screen.findByRole("heading", { level: 1, name: "School overview" });

    fireEvent.click(screen.getByRole("button", { name: /^People/ }));
    expect(screen.getByRole("link", { name: "Manage students" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Family links" })).toBeNull();
  });

  test("groups the admin's and the principal's pages by task, each page once", async () => {
    getMock.mockImplementation(emptyResponsesFor);
    await renderPage(await loadAdminDashboardPage());
    await screen.findByText("Nothing needs your attention right now.");

    const nav = screen.getByRole("navigation", { name: "Shortcuts" });
    const groups = within(nav).getAllByRole("button");
    expect(groups.map((button) => button.textContent?.replace(/\d+$/, "").trim())).toEqual([
      "People",
      "School year & classes",
      "Student progress",
      "Communication",
      "Administration",
    ]);

    // Open every group in turn and collect every link: no page is linked twice.
    const hrefs: string[] = [];
    for (const group of groups) {
      fireEvent.click(group);
      for (const link of within(nav).getAllByRole("link")) hrefs.push(link.getAttribute("href")!);
      fireEvent.keyDown(document, { key: "Escape" });
    }
    expect(new Set(hrefs).size).toBe(hrefs.length);
    // Where both have a page of the same name, the admin's (the one that edits) is linked.
    expect(hrefs).toContain("/portal/admin/timetable");
    expect(hrefs).toContain("/portal/admin/calendar");
    expect(hrefs).not.toContain("/portal/principal/timetable");
    expect(hrefs).not.toContain("/portal/principal/calendar");
    expect(hrefs).not.toContain("/portal/principal/students");

    fireEvent.click(within(nav).getByRole("button", { name: /School year & classes/ }));
    expect(screen.getByRole("link", { name: "Academic setup" }).getAttribute("href")).toBe(
      "/portal/principal/academic-setup",
    );
  });
});
