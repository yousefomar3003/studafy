import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

function makeRefund(overrides: Record<string, unknown> = {}) {
  return {
    id: "refund-1",
    school_id: "school-1",
    payment_entry_id: null,
    erpnext_invoice_id: "ACC-SINV-2026-00001",
    erpnext_credit_note_id: null,
    student_id: "student-1",
    amount: "100.000",
    amount_minor: 100000,
    currency: "JOD",
    currency_minor_unit: 3,
    kind: "credit_note",
    reason_code: "overpayment",
    reason_notes: null,
    status: "pending_approval",
    maker_id: "user-other",
    checker_id: null,
    approved_at: null,
    completed_at: null,
    created_at: "2026-08-21T00:00:00.000Z",
    updated_at: "2026-08-21T00:00:00.000Z",
    student_name: "Omar Saleh",
    admission_number: "A-001",
    family_id: "family-1",
    family_name: "Saleh Family",
    invoice_id: "invoice-1",
    maker_name: "Lina Haddad",
    checker_name: null,
    ...overrides,
  };
}

let currentRefunds = [makeRefund()];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/refunds") {
    return Promise.resolve({ data: { refunds: currentRefunds, total: currentRefunds.length } });
  }
  return Promise.resolve({ data: undefined });
});

const postMock = mock((path: string) => {
  if (path === "/api/finance/refunds/{refundId}/approve") {
    return Promise.resolve({
      data: makeRefund({ status: "submitted_to_erpnext", checker_id: "user-current" }),
    });
  }
  if (path === "/api/finance/refunds/{refundId}/reject") {
    return Promise.resolve({
      data: makeRefund({ status: "rejected", checker_id: "user-current" }),
    });
  }
  return Promise.resolve({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async (): Promise<ComponentType> => (await import("./RefundsListPage")).default;

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAs(userId: string, Page: ComponentType) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: ["ORG_ADMIN"], sub: userId }),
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
  getMock.mockClear();
  postMock.mockClear();
  currentRefunds = [makeRefund()];
});

describe("RefundsListPage", () => {
  test("approving a pending refund shows the exact amount and calls the approve endpoint", async () => {
    await renderAs("user-current", await loadPage());

    await screen.findByText("ACC-SINV-2026-00001");

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    const dialog = await screen.findByRole("dialog", { name: "Approve refund?" });
    expect(dialog.textContent).toContain("100.000 JOD");
    expect(dialog.textContent).toContain("ACC-SINV-2026-00001");

    fireEvent.click(screen.getByRole("button", { name: "Approve refund" }));

    expect(await screen.findByText("Refund approved")).toBeTruthy();
  });

  test("rejecting a pending refund requires a reason", async () => {
    await renderAs("user-current", await loadPage());

    await screen.findByText("ACC-SINV-2026-00001");

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject refund" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await within(dialog).findByText("A reason is required to reject.")).toBeTruthy();

    fireEvent.change(dialog.querySelector("textarea")!, {
      target: { value: "Duplicate payment" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(await screen.findByText("Refund rejected")).toBeTruthy();
  });

  test("Reject is a danger action, confirmed in a dialog whose button is danger too", async () => {
    await renderAs("user-current", await loadPage());
    await screen.findByText("ACC-SINV-2026-00001");

    const reject = screen.getByRole("button", { name: "Reject" });
    expect(reject.className).toContain("sf-button--danger");
    fireEvent.click(reject);
    const dialog = await screen.findByRole("dialog", { name: "Reject refund" });
    expect(within(dialog).getByRole("button", { name: "Reject" }).className).toContain(
      "sf-button--danger",
    );
    expect(postMock).not.toHaveBeenCalled();
  });

  test("approving a cancellation or a reversal is confirmed in the danger style; a refund is not", async () => {
    currentRefunds = [
      makeRefund({ id: "refund-1", kind: "invoice_cancellation" }),
      makeRefund({ id: "refund-2", erpnext_invoice_id: "ACC-SINV-2026-00002" }),
    ];
    await renderAs("user-current", await loadPage());

    const cancellation = (await screen.findByText("ACC-SINV-2026-00001")).closest("tr")!;
    fireEvent.click(within(cancellation).getByRole("button", { name: "Approve" }));
    let dialog = await screen.findByRole("dialog", { name: "Approve refund?" });
    expect(within(dialog).getByRole("button", { name: "Approve refund" }).className).toContain(
      "sf-button--danger",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    const refund = screen.getByText("ACC-SINV-2026-00002").closest("tr")!;
    fireEvent.click(within(refund).getByRole("button", { name: "Approve" }));
    dialog = await screen.findByRole("dialog", { name: "Approve refund?" });
    expect(within(dialog).getByRole("button", { name: "Approve refund" }).className).toContain(
      "sf-button--primary",
    );
    expect(postMock).not.toHaveBeenCalled();
  });

  test("disables Approve and Reject on a refund the current user requested themselves", async () => {
    currentRefunds = [makeRefund({ maker_id: "user-current" })];

    await renderAs("user-current", await loadPage());

    await screen.findByText("ACC-SINV-2026-00001");

    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
  });

  test("names the student, family and the people who requested and decided each refund", async () => {
    currentRefunds = [
      makeRefund({
        status: "completed",
        checker_id: "user-current",
        checker_name: "Sami Khoury",
      }),
    ];
    await renderAs("user-current", await loadPage());

    expect((await screen.findByRole("link", { name: "Omar Saleh" })).getAttribute("href")).toBe(
      "/portal/finance/students/student-1",
    );
    expect(screen.getByRole("link", { name: "Saleh Family" }).getAttribute("href")).toBe(
      "/portal/finance/families/family-1",
    );
    expect(screen.getByRole("link", { name: "ACC-SINV-2026-00001" }).getAttribute("href")).toBe(
      "/portal/finance/invoices/invoice-1",
    );
    expect(screen.getByText("Lina Haddad")).toBeTruthy();
    expect(screen.getByText("Approved by Sami Khoury")).toBeTruthy();
  });

  test("searching sends the term to the list and says when nothing matches", async () => {
    await renderAs("user-current", await loadPage());
    await screen.findByText("ACC-SINV-2026-00001");

    currentRefunds = [];
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "0791234567" } });
    fireEvent.submit(screen.getByRole("search"));

    expect(await screen.findByText("No refunds match this search.")).toBeTruthy();
    const queries = getMock.mock.calls
      .filter(([path]) => path === "/api/finance/refunds")
      .map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query);
    expect(queries.at(-1)).toMatchObject({ search: "0791234567", offset: 0 });
  });
});
