import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../lib/auth";
import { createTestSessionStore } from "../../lib/test/session";

import type { ComponentType } from "react";

const EMPTY_ATTENDANCE_SUMMARY = {
  generated_at: "2026-08-17T00:00:00.000Z",
  period: { term_id: null, start_date: "2026-08-11", end_date: "2026-08-17" },
  group_by: "class",
  totals: {
    total_records: 0,
    present_count: 0,
    absent_count: 0,
    late_count: 0,
    excused_count: 0,
    present_percent: 0,
    absent_percent: 0,
    late_percent: 0,
    excused_percent: 0,
  },
  items: [],
  pagination: { limit: 100, offset: 0, total: 0 },
};

function emptyResponsesFor(path: string): Promise<{ data: unknown }> {
  switch (path) {
    case "/api/approvals/queue":
      return Promise.resolve({ data: { items: [], total: 0 } });
    case "/api/attendance/reports/summary":
      return Promise.resolve({ data: EMPTY_ATTENDANCE_SUMMARY });
    case "/api/discipline/incidents":
      return Promise.resolve({ data: { incidents: [], total: 0 } });
    case "/api/announcements":
      return Promise.resolve({ data: { items: [], next_cursor: null } });
    case "/api/messaging/reports":
      return Promise.resolve({ data: { reports: [], total: 0, limit: 3, offset: 0 } });
    default:
      return Promise.resolve({ data: undefined });
  }
}

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: undefined }));
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

const loadPrincipalDashboardPage = async (): Promise<ComponentType> =>
  (await import("./PrincipalDashboardPage")).default;

async function renderPage(Page: ComponentType, roles: readonly string[] = ["PRINCIPAL"]) {
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  getMock.mockReset();
});

/** Opens every shortcut group, so the test can see all of the home's links at once. */
function openShortcutGroups(): void {
  const nav = screen.getByRole("navigation", { name: "Shortcuts" });
  for (const button of within(nav).getAllByRole("button")) {
    if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
  }
}

describe("PrincipalDashboardPage", () => {
  test("renders live data from every tile's endpoint", async () => {
    getMock.mockImplementation((path: string, init?: { params?: { query?: unknown } }) => {
      switch (path) {
        case "/api/approvals/queue":
          return Promise.resolve({ data: { items: [], total: 4 } });
        case "/api/attendance/reports/summary":
          return Promise.resolve({
            data: {
              ...EMPTY_ATTENDANCE_SUMMARY,
              items: [
                {
                  group_by: "class",
                  class_id: "class-1",
                  class_code: "G9-MATH",
                  total_records: 20,
                  present_count: 19,
                  absent_count: 1,
                  late_count: 0,
                  excused_count: 0,
                  present_percent: 95,
                  absent_percent: 5,
                  late_percent: 0,
                  excused_percent: 0,
                },
              ],
            },
          });
        case "/api/discipline/incidents": {
          const query = (init?.params?.query ?? {}) as { status?: string };
          if (query.status === "reported") {
            return Promise.resolve({
              data: {
                total: 1,
                incidents: [
                  {
                    id: "incident-1",
                    school_id: "school-1",
                    student_id: "student-1",
                    class_id: null,
                    reporter_user_id: "user-1",
                    incident_type: "behavioral",
                    severity: "major",
                    status: "reported",
                    title: "Cafeteria altercation",
                    description: null,
                    incident_at: "2026-08-16T10:00:00.000Z",
                    resolved_at: null,
                    created_at: "2026-08-16T10:00:00.000Z",
                    updated_at: "2026-08-16T10:00:00.000Z",
                  },
                ],
              },
            });
          }
          return Promise.resolve({ data: { incidents: [], total: 0 } });
        }
        case "/api/announcements":
          return Promise.resolve({
            data: {
              items: [
                {
                  id: "announcement-1",
                  title: "Early dismissal Friday",
                  status: "published",
                  mandatory: false,
                  audience_type: "school",
                  audience_role: null,
                  audience_class_code: null,
                  scheduled_at: "2026-08-15T09:00:00.000Z",
                  published_at: "2026-08-15T09:00:00.000Z",
                  recipient_count: 500,
                  notified_count: 500,
                  created_by_name: "Jamie Chen",
                },
              ],
              next_cursor: null,
            },
          });
        default:
          return Promise.resolve({ data: undefined });
      }
    });

    await renderPage(await loadPrincipalDashboardPage());

    expect(await screen.findByText("4")).toBeTruthy();
    const heatMap = within(screen.getByRole("region", { name: "Attendance heat map" }));
    expect(await heatMap.findByText("G9-MATH")).toBeTruthy();
    expect(heatMap.getByText("95%")).toBeTruthy();
    expect(await screen.findByText("Cafeteria altercation")).toBeTruthy();
    expect(screen.getByText("Early dismissal Friday")).toBeTruthy();
    expect(
      await screen.findByText(
        "4 grade approvals are waiting on you and 1 discipline incident is still open.",
      ),
    ).toBeTruthy();
  });

  test("reads draft evaluations as one preview page with the server's total", async () => {
    getMock.mockImplementation((path: string) => {
      if (path === "/api/evaluations") {
        return Promise.resolve({
          data: {
            evaluations: [{ id: "evaluation-1", evaluation_type: "peer_review", scores: [] }],
            total: 137,
            limit: 5,
            offset: 0,
          },
        });
      }
      return emptyResponsesFor(path);
    });

    await renderPage(await loadPrincipalDashboardPage());

    const tile = within(await screen.findByRole("region", { name: "Draft evaluations" }));
    expect(await tile.findByText("Peer review")).toBeTruthy();
    const evaluationCalls = getMock.mock.calls.filter(([path]) => path === "/api/evaluations");
    expect(evaluationCalls).toHaveLength(1);
    expect((evaluationCalls[0] as unknown[])[1]).toEqual({
      params: { query: { limit: 5, offset: 0, status: "draft" } },
    });
  });

  test("renders each tile's empty state when there is nothing to show yet", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadPrincipalDashboardPage());

    expect(await screen.findByText("No attendance recorded in this window.")).toBeTruthy();
    expect(screen.getByText("No open incidents.")).toBeTruthy();
    expect(screen.getByText("No announcements published yet.")).toBeTruthy();
    expect(screen.getByText("No open message reports.")).toBeTruthy();
  });

  test("links to every area of the principal's work", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadPrincipalDashboardPage());
    openShortcutGroups();

    for (const [name, href] of [
      ["Grades", "/portal/principal/grades"],
      ["School calendar", "/portal/principal/calendar"],
      ["Timetable", "/portal/principal/timetable"],
      ["Classes", "/portal/principal/classes"],
      ["Students", "/portal/principal/students"],
      ["Discipline", "/portal/principal/discipline"],
      ["Message reports", "/portal/principal/message-reports"],
      ["Approvals", "/portal/approvals"],
    ] as const) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
  });

  test("is a view-only dashboard for a school admin: the figures, no way into the principal's pages", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadPrincipalDashboardPage(), ["ORG_ADMIN"]);

    expect(await screen.findByText("No attendance recorded in this window.")).toBeTruthy();
    expect(screen.getByText(/^View only\./)).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Shortcuts" })).toBeNull();
    const links = screen.queryAllByRole("link").map((link) => link.getAttribute("href") ?? "");
    expect(links.filter((href) => href.startsWith("/portal/"))).toEqual([]);
  });
});
