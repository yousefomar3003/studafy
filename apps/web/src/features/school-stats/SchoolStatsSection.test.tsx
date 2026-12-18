import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";

import type { SchoolStatsLinks } from "./SchoolStatsSection";

const METRICS = {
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

function classRow(id: string, code: string, present: number, late: number, absent: number) {
  const total = present + late + absent;
  return {
    ...METRICS,
    group_by: "class",
    class_id: id,
    class_code: code,
    total_records: total,
    present_count: present,
    late_count: late,
    absent_count: absent,
    present_percent: (present / total) * 100,
    late_percent: (late / total) * 100,
    absent_percent: (absent / total) * 100,
  };
}

const CLASS_A = classRow("class-a", "G7-A", 18, 1, 1); // 95%
const CLASS_B = classRow("class-b", "G8-B", 14, 0, 6); // 70%, below the 80% threshold

interface Init {
  params?: { query?: Record<string, unknown> };
}

function responses(path: string, _init?: Init): Promise<{ data: unknown }> {
  switch (path) {
    case "/api/users/people-stats": {
      const query = _init?.params?.query ?? {};
      const count = (total: number, joined = 0) => ({ total, joined });
      return Promise.resolve({
        data:
          query.class_id === undefined
            ? {
                class_id: null,
                start_date: query.start_date,
                end_date: query.end_date,
                users: {
                  ...count(126, 5),
                  by_status: { invited: 4, active: 120, suspended: 2, archived: 7 },
                },
                students: count(85, 3),
                parents: count(64),
                teachers: count(11, 1),
                attendance_officers: count(1),
              }
            : {
                class_id: query.class_id,
                start_date: query.start_date,
                end_date: query.end_date,
                users: {
                  ...count(31),
                  by_status: { invited: 0, active: 31, suspended: 0, archived: 0 },
                },
                students: count(20),
                parents: count(9),
                teachers: count(2),
                attendance_officers: count(0),
              },
      });
    }
    case "/api/academics/classes":
      return Promise.resolve({
        data: {
          classes: [
            { id: "class-a", code: "G7-A", status: "active" },
            { id: "class-b", code: "G8-B", status: "active" },
            // No attendance in the period, but still a class to filter by.
            { id: "class-c", code: "G9-C", status: "active" },
          ],
          total: 3,
        },
      });
    case "/api/attendance/reports/summary":
      return Promise.resolve({
        data: {
          generated_at: "2026-12-16T00:00:00.000Z",
          period: { term_id: null, start_date: "2026-11-17", end_date: "2026-12-16" },
          group_by: "class",
          attendance_alert_threshold: 80,
          totals: {
            ...METRICS,
            total_records: 40,
            present_count: 32,
            late_count: 1,
            absent_count: 7,
            present_percent: 80,
            late_percent: 2.5,
            absent_percent: 17.5,
          },
          items: [CLASS_A, CLASS_B],
          pagination: { limit: 500, offset: 0, total: 2 },
        },
      });
    case "/api/attendance/reports/trends":
      return Promise.resolve({
        data: {
          generated_at: "2026-12-16T00:00:00.000Z",
          period: { term_id: null, start_date: "2026-11-17", end_date: "2026-12-16" },
          interval: "day",
          points: [
            { ...METRICS, bucket_start: "2026-12-14", total_records: 0 },
            {
              ...METRICS,
              bucket_start: "2026-12-15",
              total_records: 20,
              present_count: 18,
              late_count: 1,
              absent_count: 1,
              present_percent: 90,
              late_percent: 5,
              absent_percent: 5,
            },
          ],
        },
      });
    default:
      return Promise.resolve({ data: undefined });
  }
}

const getMock = mock(responses);
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

async function renderSection(links: SchoolStatsLinks = {}, url = "/portal/admin") {
  const { SchoolStatsSection } = await import("./SchoolStatsSection");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <main>
          <SchoolStatsSection links={links} />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function peopleQueries(): Record<string, unknown>[] {
  return getMock.mock.calls
    .filter(([path]) => path === "/api/users/people-stats")
    .map(([, init]) => init?.params?.query ?? {});
}

function trendQueries(): Record<string, unknown>[] {
  return getMock.mock.calls
    .filter(([path]) => path === "/api/attendance/reports/trends")
    .map(([, init]) => init?.params?.query ?? {});
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

describe("SchoolStatsSection", () => {
  test("shows users, students, parents and teachers as separate cards", async () => {
    await renderSection({ students: "/portal/admin/students" });

    const cards = within(screen.getByRole("list", { name: "People in the school" }));
    await cards.findByText("85");
    expect(cards.getByText("126")).toBeTruthy();
    expect(cards.getByText("64")).toBeTruthy();
    expect(cards.getByText("11")).toBeTruthy();
    // Each card says how many joined in the period.
    expect(cards.getByText("+5 joined in this period")).toBeTruthy();
    expect(cards.getByText("+3 joined in this period")).toBeTruthy();
    expect(cards.getByText("No one joined in this period")).toBeTruthy();
    // Only the cards given a link drill through.
    expect(cards.getByRole("link", { name: /Students/ }).getAttribute("href")).toBe(
      "/portal/admin/students",
    );
    expect(cards.queryByRole("link", { name: /Teachers/ })).toBeNull();
  });

  test("charts attendance over time, by class and by status, and accounts by status", async () => {
    await renderSection();

    const trend = within(
      await screen.findByRole("region", { name: "Attendance rate — whole school" }),
    );
    expect(await trend.findByText("Dec 15: 95%")).toBeTruthy();
    expect(trend.getByText("Dec 14: no attendance recorded")).toBeTruthy();

    // Lowest rate first; the class under the alert threshold is the first bar.
    const byClass = within(screen.getByRole("region", { name: "Attendance by class" }));
    const rows = byClass.getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual(["G8-B70%", "G7-A95%"]);

    const breakdown = within(
      screen.getByRole("region", { name: "Attendance breakdown — whole school" }),
    );
    expect(breakdown.getByText("32 (80%)")).toBeTruthy();
    expect(breakdown.getByText("7 (18%)")).toBeTruthy();

    const accounts = within(screen.getByRole("region", { name: "Accounts by status" }));
    expect(accounts.getByText("Archived")).toBeTruthy();
    expect(accounts.getByText("7")).toBeTruthy();
  });

  test("filters the charts to one class when its bar is selected, and back again", async () => {
    await renderSection();

    const byClass = within(await screen.findByRole("region", { name: "Attendance by class" }));
    fireEvent.click(await byClass.findByRole("button", { name: /G8-B/ }));

    expect(await screen.findByRole("region", { name: "Attendance rate — G8-B" })).toBeTruthy();
    await waitFor(() => expect(trendQueries().at(-1)?.class_id).toBe("class-b"));
    // The cards follow the class filter too.
    const cards = within(screen.getByRole("list", { name: "People in the school" }));
    expect(await cards.findByText("31")).toBeTruthy();
    expect(peopleQueries().at(-1)?.class_id).toBe("class-b");
    const breakdown = within(screen.getByRole("region", { name: "Attendance breakdown — G8-B" }));
    expect(breakdown.getByText("6 (30%)")).toBeTruthy();
    expect(byClass.getByRole("button", { name: /G8-B/ }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(byClass.getByRole("button", { name: /G8-B/ }));
    expect(
      await screen.findByRole("region", { name: "Attendance rate — whole school" }),
    ).toBeTruthy();
  });

  test("reads its period and interval from the URL", async () => {
    await renderSection({}, "/portal/admin?stats_period=7&stats_interval=week");

    await waitFor(() => expect(trendQueries().length).toBeGreaterThan(0));
    const query = trendQueries().at(-1)!;
    expect(query.interval).toBe("week");
    const start = Date.parse(`${String(query.start_date)}T00:00:00Z`);
    const end = Date.parse(`${String(query.end_date)}T00:00:00Z`);
    // Seven inclusive days, ending today.
    expect((end - start) / 86_400_000).toBe(6);
    // The people cards count who joined in the same period.
    expect(peopleQueries().at(-1)).toMatchObject({
      start_date: query.start_date,
      end_date: query.end_date,
    });
    expect(screen.getByRole("button", { name: "Reset filters" })).toBeTruthy();
  });

  test("charts people by role around the total", async () => {
    await renderSection();

    const roles = within(await screen.findByRole("region", { name: "People by role" }));
    // 85 students + 64 parents + 11 teachers + 1 attendance officer.
    expect(await roles.findByText("161")).toBeTruthy();
    expect(roles.getByText("85 (53%)")).toBeTruthy();
    expect(roles.getByText("Attendance officers")).toBeTruthy();
  });

  test("keeps an empty period's axis and offers the longest period", async () => {
    getMock.mockImplementation((path: string, init?: Init) =>
      path === "/api/attendance/reports/trends"
        ? Promise.resolve({
            data: {
              generated_at: "2026-12-16T00:00:00.000Z",
              period: { term_id: null, start_date: "2026-12-10", end_date: "2026-12-16" },
              interval: "day",
              points: [],
            },
          })
        : responses(path, init),
    );
    await renderSection({}, "/portal/admin?stats_period=7");

    const trend = within(
      await screen.findByRole("region", { name: "Attendance rate — whole school" }),
    );
    expect(await trend.findByText("No attendance was recorded in this period.")).toBeTruthy();
    // Seven empty columns, one per day.
    expect(trend.getAllByText(/: no attendance recorded$/)).toHaveLength(7);

    fireEvent.click(trend.getByRole("button", { name: "Show the last 12 months" }));
    await waitFor(() => {
      const query = trendQueries().at(-1)!;
      const days =
        (Date.parse(String(query.end_date)) - Date.parse(String(query.start_date))) / 86_400_000;
      expect(days).toBe(364);
    });
    getMock.mockImplementation(responses);
  });

  test("keeps every figure apart when one endpoint fails", async () => {
    getMock.mockImplementation((path: string, init?: Init) =>
      path === "/api/users/people-stats"
        ? Promise.reject(new Error("down"))
        : responses(path, init),
    );
    await renderSection();

    const cards = within(screen.getByRole("list", { name: "People in the school" }));
    expect(await cards.findAllByText("Couldn't load this count")).toHaveLength(4);
    // Attendance comes from its own endpoints and still draws.
    expect(await screen.findByText("Dec 15: 95%")).toBeTruthy();
    getMock.mockImplementation(responses);
  });

  test("filters to a class with no attendance: its people, and zeros rather than the school's", async () => {
    await renderSection({}, "/portal/admin?stats_class=class-c");

    expect(await screen.findByRole("region", { name: "Attendance rate — G9-C" })).toBeTruthy();
    const cards = within(screen.getByRole("list", { name: "People in the school" }));
    expect(await cards.findByText("31")).toBeTruthy();
    await waitFor(() => expect(peopleQueries().at(-1)?.class_id).toBe("class-c"));

    const breakdown = within(screen.getByRole("region", { name: "Attendance breakdown — G9-C" }));
    expect(breakdown.getAllByText("0 (0%)")).toHaveLength(4);
    // Attendance officers serve the whole school, so a class's ring leaves them out.
    const roles = within(screen.getByRole("region", { name: "People by role" }));
    expect(roles.queryByText("Attendance officers")).toBeNull();
  });

  test("drops a class from a stale link that is no longer active", async () => {
    await renderSection({}, "/portal/admin?stats_class=class-gone");

    expect(
      await screen.findByRole("region", { name: "Attendance rate — whole school" }),
    ).toBeTruthy();
    await waitFor(() => expect(peopleQueries().at(-1)?.class_id).toBeUndefined());
  });

  test("has no accessibility violations", async () => {
    const { container } = await renderSection({ users: "/portal/admin/users" });
    await screen.findByRole("region", { name: "Attendance rate — whole school" });
    await screen.findByText("Dec 15: 95%");
    await expectNoA11yViolations(container);
  });
});
