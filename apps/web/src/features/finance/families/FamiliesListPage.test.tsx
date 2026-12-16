import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
  test("counts the students and parents no family reaches, linking to where they are fixed", async () => {
    await renderPage();

    const notice = await screen.findByText(/Not in any family/);
    expect(notice.textContent).toContain("enrolled students with no guardian: 3");
    expect(notice.textContent).toContain("parents with no children: 1");
    const banner = notice.closest("[role=status]") as HTMLElement;
    expect(
      within(banner).getByRole("link", { name: "Review and link them" }).getAttribute("href"),
    ).toBe("/portal/finance/families/unlinked");
  });

  test("shows no count when everyone is linked", async () => {
    summary = { students: 0, parents: 0 };
    await renderPage();

    await screen.findByRole("heading", { name: "Families" });
    await waitFor(() => expect(getMock).toHaveBeenCalledWith("/api/finance/unlinked/summary"));
    // Let the summary's response render before asserting it shows nothing.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/Not in any family/)).toBeNull();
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
