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
    case "/api/finance/reports/collections-by-method":
      return Promise.resolve({
        data: {
          from_date: "2026-01-01",
          to_date: "2026-12-16",
          rows: [],
          totals: [],
          by_cashier: [],
        },
      });
    case "/api/finance/reports/outstanding-by-class":
      return Promise.resolve({ data: { rows: [] } });
    case "/api/finance/bank-accounts":
      return Promise.resolve({ data: { bank_accounts: [] } });
    case "/api/finance/payroll/runs":
      return Promise.resolve({ data: { runs: [], total: 0 } });
    default:
      return Promise.resolve({ data: undefined });
  }
}

/** This month as the home computes it, so fixtures land in the chart's last column. */
function thisMonth(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

/** Data for the charts and figures the redesigned home added. */
function chartResponsesFor(path: string): Promise<{ data: unknown }> {
  const month = thisMonth();
  switch (path) {
    case "/api/finance/reports/collections-by-method":
      return Promise.resolve({
        data: {
          from_date: "2026-01-01",
          to_date: `${month}-16`,
          rows: [
            {
              date: `${month}-02`,
              currency: "JOD",
              payment_mode: "cash",
              amount: "300.000",
              amount_minor: 300000,
              count: 3,
            },
            {
              date: `${month}-03`,
              currency: "JOD",
              payment_mode: "bank_transfer",
              amount: "100.000",
              amount_minor: 100000,
              count: 1,
            },
          ],
          totals: [
            {
              currency: "JOD",
              payment_mode: "cash",
              amount: "300.000",
              amount_minor: 300000,
              count: 3,
            },
            {
              currency: "JOD",
              payment_mode: "bank_transfer",
              amount: "100.000",
              amount_minor: 100000,
              count: 1,
            },
          ],
          by_cashier: [],
        },
      });
    case "/api/finance/reports/outstanding-by-class":
      return Promise.resolve({
        data: {
          rows: [
            {
              grade_level_id: "grade-5",
              grade_name: "Grade 5",
              grade_name_ar: "الصف الخامس",
              section_id: "section-a",
              section_name: "A",
              section_name_ar: "أ",
              currency: "JOD",
              currency_minor_unit: 3,
              students: 4,
              invoices: 4,
              outstanding: "800.000",
              outstanding_minor: 800000,
              overdue: "200.000",
              overdue_minor: 200000,
            },
          ],
        },
      });
    case "/api/finance/bank-accounts":
      return Promise.resolve({
        data: {
          bank_accounts: [
            {
              id: "bank-1",
              bank_name: "Arab Bank",
              account_name: "School current account",
              iban: null,
              account_number: null,
              currency: "JOD",
              currency_minor_unit: 3,
              gl_account: "Arab Bank - S",
              erpnext_bank_account: "Arab Bank - S",
              statement_mapping: null,
              last_import: {
                imported_at: "2026-11-30T10:00:00.000Z",
                last_date: "2026-11-30",
                closing_balance: "15250.500",
              },
              created_at: "2026-09-01T10:00:00.000Z",
            },
          ],
        },
      });
    case "/api/finance/payroll/runs":
      return Promise.resolve({
        data: {
          total: 1,
          runs: [
            {
              id: "run-1",
              period: month,
              status: "approved",
              currency: "JOD",
              currency_minor_unit: 3,
              posting_date: `${month}-25`,
              employee_count: 12,
              gross_minor: 9000000,
              deductions_minor: 600000,
              net_minor: 8400000,
              employer_minor: 1000000,
            },
          ],
        },
      });
    default:
      return emptyResponsesFor(path);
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
    // ERPNext's figures in the one money format, and its bucket labels in plain words.
    expect(screen.getByText("5,000.000 JOD")).toBeTruthy();
    expect(screen.getByText("0–30 days")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nour Family" })).toBeTruthy();
    // The aging bucket's total and the overdue family's balance: both money, both with currency.
    expect(screen.getAllByText("120.000 JOD")).toHaveLength(2);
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
    expect(more.getAttribute("href")).toBe("/portal/finance/families/overdue");
    // The family's name stays text: the list page is where to open one.
    expect(screen.queryByRole("link", { name: "Nour Family" })).toBeNull();
    // Every payment is already shown (none), so there is nothing more to link to.
    expect(screen.queryByRole("link", { name: /View all payments/ })).toBeNull();
  });

  test("gives the finance officer quick actions and a student finder", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");

    const actions = screen.getByRole("region", { name: "Quick actions" });
    expect(
      within(actions).getByRole("link", { name: "Record a payment" }).getAttribute("href"),
    ).toBe("/portal/finance/payments/new");
    expect(
      within(actions).getByRole("link", { name: "Create invoices" }).getAttribute("href"),
    ).toBe("/portal/finance/invoices/batches/new");
    expect(
      within(actions).getByRole("link", { name: "Record an expense" }).getAttribute("href"),
    ).toBe("/portal/finance/expenses/new");
    expect(within(actions).getByRole("combobox", { name: "Find a student" })).toBeTruthy();
  });

  test("gives a school admin the view-only dashboard: no quick actions or student finder", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "ORG_ADMIN");

    await screen.findByRole("heading", { name: "Finance statistics" });
    expect(screen.queryByRole("region", { name: "Quick actions" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Find a student" })).toBeNull();
  });

  test("lists the overdue, invoice-run and unlinked pages among the finance officer's links", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");
    openShortcutGroups();

    for (const [name, href] of [
      ["Overdue families", "/portal/finance/families/overdue"],
      ["Invoice runs", "/portal/finance/invoices/batches"],
      ["Needs linking", "/portal/finance/families/unlinked"],
      ["Staff salaries", "/portal/finance/payroll/staff"],
      ["Payroll settings", "/portal/finance/payroll/settings"],
    ] as const) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
  });

  test("draws the collections, payment methods, class, bank and payroll figures", async () => {
    getMock.mockImplementation(chartResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");

    // Collected each month: this month and the year written out, and the month table.
    const monthly = await screen.findByRole("region", { name: "Collected each month" });
    expect(within(monthly).getAllByText("400.000 JOD").length).toBeGreaterThanOrEqual(2);
    expect(within(monthly).getByRole("table")).toBeTruthy();
    expect(
      within(monthly)
        .getByRole("link", { name: "Open the collections report →" })
        .getAttribute("href"),
    ).toBe("/portal/finance/reports?tab=collections_by_method");

    const methods = screen.getByRole("region", { name: "How families paid" });
    expect(within(methods).getByText("Cash")).toBeTruthy();
    expect(within(methods).getByText("300.000 JOD")).toBeTruthy();
    expect(within(methods).getByText("100.000 JOD")).toBeTruthy();
    expect(within(methods).getByText("· 75%")).toBeTruthy();
    expect(within(methods).getByText("· 25%")).toBeTruthy();

    const byClass = screen.getByRole("region", { name: "Unpaid by grade" });
    expect(within(byClass).getByText("Grade 5")).toBeTruthy();
    expect(within(byClass).getByText("800.000 JOD")).toBeTruthy();
    expect(
      within(byClass).getByRole("link", { name: "See every class →" }).getAttribute("href"),
    ).toBe("/portal/finance/reports?tab=outstanding_by_class");

    const banks = screen.getByRole("region", { name: "Bank balances" });
    expect(within(banks).getByText("Arab Bank")).toBeTruthy();
    expect(within(banks).getByText("15,250.500 JOD")).toBeTruthy();

    const payroll = screen.getByRole("region", { name: /^Payroll for / });
    // Salaries plus the employer's contributions: 9,000 + 1,000.
    expect(within(payroll).getByText("10,000.000 JOD")).toBeTruthy();
    expect(within(payroll).getByText("8,400.000 JOD")).toBeTruthy();
    expect(within(payroll).getByText("Approved, not paid yet")).toBeTruthy();
    expect(
      within(payroll)
        .getByRole("link", { name: "Open this month's payroll →" })
        .getAttribute("href"),
    ).toBe("/portal/finance/payroll/runs/run-1");

    // This month's collections in the headline figures too.
    const strip = screen.getByRole("region", { name: "Summary" });
    expect(within(strip).getByText("Collected this month")).toBeTruthy();
  });

  test("shows the new tiles' empty states", async () => {
    getMock.mockImplementation(emptyResponsesFor);

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");

    expect(await screen.findAllByText("No payments received in the last 12 months.")).toHaveLength(
      2,
    );
    expect(screen.getByText("Nothing is unpaid.")).toBeTruthy();
    expect(screen.getByText("No bank accounts added yet.")).toBeTruthy();
    expect(screen.getByText("This month's payroll has not been started yet.")).toBeTruthy();
  });

  test("a failing report shows the error in its own tiles and leaves the others alone", async () => {
    getMock.mockImplementation((path: string) =>
      path === "/api/finance/reports/collections-by-method" || path === "/api/finance/bank-accounts"
        ? Promise.reject(new Error("down"))
        : chartResponsesFor(path),
    );

    await renderPage(await loadFinanceDashboardPage(), "FINANCE");

    // The tile and the "collected this month" figure share the request, so both say so.
    expect(await screen.findAllByText("Unable to load this year's collections.")).toHaveLength(2);
    expect(screen.getByText("Unable to load payment methods.")).toBeTruthy();
    expect(screen.getByText("Unable to load bank accounts.")).toBeTruthy();
    expect(await screen.findByText("Grade 5")).toBeTruthy();
  });
});
