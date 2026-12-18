import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../../lib/test/axe";

interface Init {
  params?: { query?: Record<string, unknown> };
}

const GRADE_5 = "grade-5";

function currency(overrides: Record<string, unknown> = {}) {
  return {
    currency: "JOD",
    currency_minor_unit: 3,
    invoiced: { amount_minor: 120_000, count: 3 },
    collected: { amount_minor: 75_000, count: 2 },
    outstanding: { amount_minor: 65_000, count: 3, students: 3 },
    overdue: { amount_minor: 50_000, count: 2, students: 2 },
    trend: [{ bucket_start: "2026-12-15", collected_minor: 25_000 }],
    by_method: [
      { payment_mode: "cash", amount_minor: 50_000, count: 1 },
      { payment_mode: "bank_transfer", amount_minor: 25_000, count: 1 },
    ],
    invoice_states: { paid: 1, partly_paid: 1, unpaid: 0, overdue: 1 },
    aging: {
      not_due: 15_000,
      days_1_30: 0,
      days_31_60: 30_000,
      days_61_90: 0,
      days_90_plus: 20_000,
    },
    by_grade: [
      {
        id: GRADE_5,
        name: "Grade 5",
        name_ar: null,
        outstanding_minor: 45_000,
        overdue_minor: 30_000,
        students: 2,
      },
      {
        id: null,
        name: null,
        name_ar: null,
        outstanding_minor: 20_000,
        overdue_minor: 20_000,
        students: 1,
      },
    ],
    ...overrides,
  };
}

function responses(path: string, init?: Init): Promise<{ data: unknown }> {
  const query = init?.params?.query ?? {};
  switch (path) {
    case "/api/finance/reports/overview":
      return Promise.resolve({
        data: {
          from_date: query.from_date,
          to_date: query.to_date,
          interval: query.interval ?? "day",
          currencies: query.grade_level_id
            ? [currency({ outstanding: { amount_minor: 45_000, count: 2, students: 2 } })]
            : [currency()],
        },
      });
    case "/api/finance/class-options":
      return Promise.resolve({
        data: { grades: [{ id: GRADE_5, name: "Grade 5", name_ar: "الصف الخامس", sections: [] }] },
      });
    default:
      return Promise.resolve({ data: undefined });
  }
}

const getMock = mock(responses);
mock.module("../../../lib/api", () => ({ api: { GET: getMock } }));

async function renderSection(url = "/portal/finance") {
  const { FinanceStatsSection } = await import("./FinanceStatsSection");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <main>
          <FinanceStatsSection />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function overviewQueries(): Record<string, unknown>[] {
  return getMock.mock.calls
    .filter(([path]) => path === "/api/finance/reports/overview")
    .map(([, init]) => (init as Init | undefined)?.params?.query ?? {});
}

/** The card's figure, whatever symbol and spacing the locale gives the currency. */
const card = (name: string) =>
  within(screen.getByRole("list", { name: "Money" }))
    .getByText(name)
    .closest("li") as HTMLElement;

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

describe("FinanceStatsSection", () => {
  test("shows the money cards for the last 30 days by default", async () => {
    await renderSection();

    await waitFor(() => expect(card("Invoiced").textContent).toContain("120"));
    expect(card("Invoiced").textContent).toContain("3 invoices issued in this period");
    expect(card("Collected").textContent).toContain("75");
    // 75 of 120 invoiced.
    expect(card("Collected").textContent).toContain("63%");
    expect(card("Outstanding").textContent).toContain("Owed today by 3 students");
    expect(card("Overdue").textContent).toContain("Past due for 2 students");

    const [query] = overviewQueries();
    expect(query?.interval).toBe("day");
    expect(query?.grade_level_id).toBeUndefined();
  });

  test("draws the status, aging, grade and method charts", async () => {
    await renderSection();

    expect(await screen.findByRole("list", { name: "Invoices by status" })).toBeTruthy();
    expect(screen.getByText("Over 90 days late")).toBeTruthy();
    expect(screen.getByText("Not in a class")).toBeTruthy();
    const methods = screen.getByRole("list", { name: "How money came in" });
    expect(within(methods).getByText("Cash")).toBeTruthy();
    expect(within(methods).getByText("Bank transfer")).toBeTruthy();
  });

  test("a grade's bar narrows the whole dashboard to that grade", async () => {
    await renderSection();

    fireEvent.click(await screen.findByRole("button", { name: /Grade 5/ }));
    await waitFor(() =>
      expect(overviewQueries().some((query) => query.grade_level_id === GRADE_5)).toBe(true),
    );
    await waitFor(() => expect(card("Outstanding").textContent).toContain("2 students"));
    expect(screen.getByRole("button", { name: "Reset filters" })).toBeTruthy();
  });

  test("reads its filters from the address, so a shared link keeps the view", async () => {
    await renderSection("/portal/finance?fin_period=365&fin_interval=month");

    await waitFor(() => expect(overviewQueries().length).toBeGreaterThan(0));
    expect(overviewQueries()[0]?.interval).toBe("month");
  });

  test("has no accessibility violations", async () => {
    const { container } = await renderSection();
    await waitFor(() => expect(card("Invoiced").textContent).toContain("120"));
    await expectNoA11yViolations(container);
  });
});
