import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../lib/auth";

import type { SessionTokens } from "../../lib/auth";
import type { ComponentType } from "react";

function emptyReport(reportName: string) {
  return {
    report_name: reportName,
    columns: [],
    rows: [],
    report_summary: [],
    presentation: {
      locale: "en",
      direction: "ltr",
      currency: "JOD",
      currency_precision: 3,
      currency_display: [],
    },
  };
}

/** A real ERPNext report response always carries its report-defined columns, even with zero rows —
 * only `emptyReport`'s bare shape omits them, which `overdueInstallments` correctly treats as "can't
 * tell the shape" rather than "nothing overdue" (see queries.test.ts). This fixture is the honest
 * "no data yet" case for `collections-vs-due`. */
function emptyCollectionsVsDueReport() {
  return {
    ...emptyReport("Accounts Receivable"),
    columns: [
      { fieldname: "party_name", fieldtype: "Data" },
      { fieldname: "due_date", fieldtype: "Date" },
      { fieldname: "outstanding_amount", fieldtype: "Currency" },
    ],
  };
}

function emptyResponsesFor(path: string): Promise<{ data: unknown }> {
  switch (path) {
    case "/api/finance/reports/collections-vs-due":
      return Promise.resolve({ data: emptyCollectionsVsDueReport() });
    case "/api/finance/reports/ar-aging":
      return Promise.resolve({ data: emptyReport("Accounts Receivable Summary") });
    case "/api/finance/payments":
      return Promise.resolve({ data: { payments: [], total: 0 } });
    case "/api/finance/families":
      return Promise.resolve({ data: { families: [], total: 0 } });
    default:
      return Promise.resolve({ data: undefined });
  }
}

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: undefined }));
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

const loadFinanceDashboardPage = async (): Promise<ComponentType> =>
  (await import("./FinanceDashboardPage")).default;

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderPage(Page: ComponentType, role = "FINANCE") {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: [role] }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();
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

const MANAGEMENT_LINKS = ["Fee structures", "Invoices", "Payments", "Expenses"];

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

describe("FinanceDashboardPage", () => {
  test("renders live data from every tile's endpoint", async () => {
    getMock.mockImplementation((path: string) => {
      switch (path) {
        case "/api/finance/reports/collections-vs-due":
          return Promise.resolve({
            data: {
              ...emptyReport("Accounts Receivable"),
              columns: [
                { fieldname: "party_name", fieldtype: "Data" },
                { fieldname: "due_date", fieldtype: "Date" },
                { fieldname: "outstanding_amount", fieldtype: "Currency" },
              ],
              rows: [
                { party_name: "Nour Family", due_date: "2026-07-01", outstanding_amount: 120 },
              ],
              report_summary: [{ label: "Total Collected", value: 5000 }],
              presentation: {
                locale: "en",
                direction: "ltr",
                currency: "JOD",
                currency_precision: 3,
                currency_display: [{ outstanding_amount: "120.000" }],
              },
            },
          });
        case "/api/finance/reports/ar-aging":
          return Promise.resolve({
            data: {
              ...emptyReport("Accounts Receivable Summary"),
              columns: [
                { fieldname: "party_name", fieldtype: "Data" },
                { fieldname: "range1", fieldtype: "Currency", label: "0-30" },
              ],
              rows: [{ party_name: "Nour Family", range1: 120 }],
            },
          });
        case "/api/finance/families":
          return Promise.resolve({
            data: {
              total: 3,
              families: [
                {
                  id: "family-1",
                  display_name: "Nour Family",
                  guardians: [],
                  children: [],
                  balances: [
                    {
                      currency: "JOD",
                      currency_minor_unit: 3,
                      billed: "500.000",
                      billed_minor: 500000,
                      outstanding: "120.000",
                      outstanding_minor: 120000,
                      overdue: "120.000",
                      overdue_minor: 120000,
                    },
                  ],
                  overdue_invoice_count: 1,
                  oldest_overdue_due_date: "2026-07-01",
                  days_overdue: 48,
                  last_payment_date: null,
                  last_reminder_at: null,
                },
              ],
            },
          });
        case "/api/finance/payments":
          return Promise.resolve({
            data: {
              total: 1,
              payments: [
                {
                  id: "payment-1",
                  school_id: "school-1",
                  student_id: "student-1",
                  erpnext_payment_entry_id: "PE-0001",
                  erpnext_invoice_id: "ACC-SINV-0001",
                  amount: "75.000",
                  amount_minor: 75000,
                  currency: "JOD",
                  currency_minor_unit: 3,
                  payment_mode: "cash",
                  status: "confirmed",
                  erpnext_status: "Submitted",
                  receipt_url: null,
                  payment_date: "2026-08-17",
                  confirmed_at: "2026-08-17T10:00:00.000Z",
                  last_synced_at: "2026-08-17T10:00:00.000Z",
                },
              ],
            },
          });
        default:
          return Promise.resolve({ data: undefined });
      }
    });

    await renderPage(await loadFinanceDashboardPage());

    expect(await screen.findByText("Total Collected")).toBeTruthy();
    expect(screen.getByText("5000.000")).toBeTruthy();
    expect(screen.getByText("0-30")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nour Family" })).toBeTruthy();
    expect(screen.getByText("120.000 JOD")).toBeTruthy();
    expect(screen.getByText("Oldest due 2026-07-01 · 48d overdue")).toBeTruthy();
    expect(screen.getByText("75.000 JOD")).toBeTruthy();
    expect(screen.getByText("Confirmed")).toBeTruthy();
  });

  test("renders each tile's empty state when there is nothing to show yet", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage());

    expect(await screen.findByText("No collections summary for this term yet.")).toBeTruthy();
    expect(screen.getByText("No outstanding receivables to age.")).toBeTruthy();
    expect(screen.getByText("Nothing is overdue.")).toBeTruthy();
    expect(screen.getByText("No payments recorded yet.")).toBeTruthy();
  });

  test("gives the FINANCE role every management link", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");
    openShortcutGroups();

    for (const name of [...MANAGEMENT_LINKS, "Refunds", "Reports"]) {
      expect(screen.getByRole("link", { name })).toBeTruthy();
    }
  });

  test("gives a school admin a view-only dashboard: the figures, no way into finance's pages", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "ORG_ADMIN");

    expect(await screen.findByText("No payments recorded yet.")).toBeTruthy();
    expect(screen.getByText(/^View only\./)).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Shortcuts" })).toBeNull();
    // With nothing beyond what the tiles show, only the help guide stays a link.
    const links = screen.queryAllByRole("link").map((link) => link.getAttribute("href") ?? "");
    expect(links.filter((href) => href.startsWith("/portal/finance"))).toEqual([]);
    // The aging tile repeats the statistics' "How late is what's owed", so the admin does not get it.
    expect(screen.queryByRole("region", { name: "Aging buckets" })).toBeNull();
    expect(screen.getByRole("region", { name: "Overdue families" })).toBeTruthy();
  });

  test("still links a school admin to the full list when a tile shows only part of it", async () => {
    getMock.mockImplementation((path: string) =>
      path === "/api/finance/families"
        ? Promise.resolve({
            data: {
              // One family shown, three owing: the rest are on the overdue page.
              total: 3,
              families: [
                {
                  id: "family-1",
                  display_name: "Nour Family",
                  guardians: [],
                  children: [],
                  balances: [
                    {
                      currency: "JOD",
                      currency_minor_unit: 3,
                      billed: "500.000",
                      billed_minor: 500000,
                      outstanding: "120.000",
                      outstanding_minor: 120000,
                      overdue: "120.000",
                      overdue_minor: 120000,
                    },
                  ],
                  overdue_invoice_count: 1,
                  oldest_overdue_due_date: "2026-07-01",
                  days_overdue: 48,
                  last_payment_date: null,
                  last_reminder_at: null,
                },
              ],
            },
          })
        : emptyResponsesFor(path),
    );

    await renderPage(await loadFinanceDashboardPage(), "ORG_ADMIN");

    const more = await screen.findByRole("link", { name: /View all overdue families/ });
    expect(more.getAttribute("href")).toBe("/portal/finance/overdue");
    // The family's name stays text: the list page is where to open one.
    expect(screen.queryByRole("link", { name: "Nour Family" })).toBeNull();
    // Every payment is already shown (none), so there is nothing more to link to.
    expect(screen.queryByRole("link", { name: /View all payments/ })).toBeNull();
  });
});
