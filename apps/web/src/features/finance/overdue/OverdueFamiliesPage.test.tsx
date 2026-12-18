import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { FinanceViewOnly } from "../FinanceViewOnly";
import { renderFinance } from "../test-utils";

import { OVERDUE_PREVIEW_LIMIT } from "./queries";

function family(overrides: Record<string, unknown> = {}) {
  return {
    id: "family-1",
    display_name: "Saleh Family",
    guardians: [
      {
        id: "guardian-1",
        name: "Huda Saleh",
        email: "huda@example.com",
        phone: "+962 79 123 4567",
        is_primary: true,
      },
    ],
    children: [{ student_id: "student-1", name: "Omar Saleh", admission_number: "A-001" }],
    balances: [
      {
        currency: "JOD",
        currency_minor_unit: 3,
        billed: "500.000",
        billed_minor: 500000,
        outstanding: "300.000",
        outstanding_minor: 300000,
        overdue: "250.000",
        overdue_minor: 250000,
      },
    ],
    overdue_invoice_count: 1,
    oldest_overdue_due_date: "2026-10-31",
    days_overdue: 44,
    last_payment_date: null,
    last_reminder_at: null,
    ...overrides,
  };
}

let families = [family()];

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data: path === "/api/finance/families" ? { families, total: families.length } : undefined,
  }),
);
const postMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/families/{familyId}/reminders"
        ? { status: "sent", delivered: 1, suppressed: 0 }
        : { sent: 1, delivered: 1, recently_reminded: 0, remaining: 0 },
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async () => (await import("./OverdueFamiliesPage")).default;

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  families = [family()];
});

/** The list's own requests: not the area tabs' overdue count, which asks for a short preview. */
function listQueries(): Record<string, unknown>[] {
  return getMock.mock.calls
    .filter(([path]) => path === "/api/finance/families")
    .map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query)
    .filter((query) => query.limit !== OVERDUE_PREVIEW_LIMIT);
}

describe("OverdueFamiliesPage", () => {
  test("lists each overdue family with its children, guardian phone and oldest due date", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);

    expect((await screen.findByRole("link", { name: "Saleh Family" })).getAttribute("href")).toBe(
      "/portal/finance/families/family-1",
    );
    expect(screen.getByRole("link", { name: "Omar Saleh" }).getAttribute("href")).toBe(
      "/portal/finance/students/student-1",
    );
    expect(screen.getByText("Huda Saleh")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+962 79 123 4567" }).getAttribute("href")).toBe(
      "tel:+962791234567",
    );
    expect(screen.getByText("250.000 JOD")).toBeTruthy();
    expect(screen.getByText("2026-10-31 · 44 days")).toBeTruthy();
    expect(listQueries()[0]).toMatchObject({ balance: "overdue", sort: "overdue", offset: 0 });
  });

  test("opens on the aging bucket from the link and re-sorts by age", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />, { path: "/?bucket=range3" });
    await screen.findByRole("link", { name: "Saleh Family" });
    expect(listQueries()[0]).toMatchObject({ overdue_bucket: "range3" });

    fireEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    fireEvent.click(await screen.findByRole("option", { name: "Longest overdue" }));
    await waitFor(() =>
      expect(listQueries().at(-1)).toMatchObject({ sort: "oldest_due", overdue_bucket: "range3" }),
    );
  });

  test("Remind sends the family a reminder and says so", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Send Saleh Family an overdue reminder" }),
    );
    expect(await screen.findByText("Saleh Family reminded")).toBeTruthy();
    const call = postMock.mock.calls.find(
      ([path]) => path === "/api/finance/families/{familyId}/reminders",
    );
    expect(call?.[1]).toMatchObject({ params: { path: { familyId: "family-1" } } });
  });

  test("a family reminded in the last 24 hours cannot be reminded again", async () => {
    families = [family({ last_reminder_at: new Date(Date.now() - 3_600_000).toISOString() })];
    const Page = await loadPage();
    await renderFinance(<Page />);

    const button = await screen.findByRole("button", {
      name: "Send Saleh Family an overdue reminder",
    });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  test("Remind all asks first, then sends the bulk reminder", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);
    await screen.findByRole("link", { name: "Saleh Family" });

    fireEvent.click(screen.getByRole("button", { name: "Remind all overdue families" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Remind every family with overdue fees?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send reminders" }));

    await waitFor(() =>
      expect(postMock.mock.calls.some(([path]) => path === "/api/finance/reminders")).toBe(true),
    );
  });

  test("a viewer without billing:update sees no reminder actions", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />, { roles: ["PRINCIPAL"] });
    await screen.findByRole("link", { name: "Saleh Family" });
    expect(screen.queryByRole("button", { name: /reminder/i })).toBeNull();
  });

  test("an admin outside finance sees the list read-only, with no family links", async () => {
    const Page = await loadPage();
    await renderFinance(
      <FinanceViewOnly>
        <Page />
      </FinanceViewOnly>,
      { roles: ["ORG_ADMIN"] },
    );
    await screen.findByText("Saleh Family");
    expect(screen.getByText(/^View only\./)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Saleh Family" })).toBeNull();
    expect(screen.queryByRole("button", { name: /remind/i })).toBeNull();
  });
});
