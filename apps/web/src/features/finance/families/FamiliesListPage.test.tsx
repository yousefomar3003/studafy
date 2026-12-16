import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

let summary = { students: 3, parents: 1 };
let families: unknown[] = [];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/families") {
    return Promise.resolve<unknown>({ data: { families, total: families.length } });
  }
  if (path === "/api/finance/unlinked/summary") {
    return Promise.resolve<unknown>({ data: summary });
  }
  return Promise.resolve<unknown>({ data: {} });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: getMock } }));

const loadPage = async (): Promise<ComponentType> => (await import("./FamiliesListPage")).default;

async function renderPage() {
  const Page = await loadPage();
  const store = await createTestSessionStore(["FINANCE"]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter>
            <Page />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  summary = { students: 3, parents: 1 };
  families = [];
  getMock.mockClear();
});

describe("FamiliesListPage", () => {
  test("leaves the people no family reaches to the Needs linking tab's count, not a banner", async () => {
    await renderPage();

    await screen.findByRole("heading", { level: 1, name: "Families & students" });
    // The tab carries the count (3 students + 1 parent); the list itself no longer repeats it.
    expect(
      await screen.findByRole("link", { name: /^Needs linking\s*,\s*4 records to link$/ }),
    ).toBeTruthy();
    expect(screen.queryByText(/Not in any family/)).toBeNull();
  });

  test("puts the families tab's explanation under the area title, with Remind in the header", async () => {
    await renderPage();

    await screen.findByRole("heading", { level: 1, name: "Families & students" });
    expect(screen.queryByRole("heading", { level: 2, name: "Families" })).toBeNull();
    expect(screen.getByText(/Every household with its guardians/)).toBeTruthy();
    const header = screen.getByRole("group", { name: "Page actions" });
    expect(
      within(header).getByRole("button", { name: "Remind all overdue families" }),
    ).toBeTruthy();
    const listActions = screen.getByRole("group", { name: "List actions" });
    expect(within(listActions).getByRole("button", { name: "Export to Excel" })).toBeTruthy();
  });

  test("shows the primary guardian's phone as a call link, and no email link without an email", async () => {
    families = [
      {
        id: "family-1",
        display_name: "Family of Bassel Fares",
        guardians: [
          // Signs in with a Studafy ID: no email.
          {
            user_id: "p1",
            name: "Bassel Fares",
            email: null,
            phone: "0791 234 567",
            is_primary: true,
          },
        ],
        children: [],
        balances: [],
        overdue_invoice_count: 0,
        last_payment_date: null,
        last_reminder_at: null,
      },
    ];
    await renderPage();

    const call = await screen.findByRole("link", { name: "0791 234 567" });
    expect(call.getAttribute("href")).toBe("tel:0791234567");
    const cell = call.closest("td") as HTMLElement;
    expect(within(cell).getByText("Bassel Fares")).toBeTruthy();
    expect(cell.innerHTML).not.toContain("mailto:");
    expect(screen.getByLabelText("Search").getAttribute("placeholder")).toBe(
      "Family, child, guardian or phone",
    );
  });
});
