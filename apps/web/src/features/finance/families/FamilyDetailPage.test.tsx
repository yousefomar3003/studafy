import { cleanup, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const FAMILY = {
  id: "family-1",
  display_name: "Family of Bassel Fares",
  guardians: [
    { user_id: "p1", name: "Bassel Fares", email: null, phone: "0791 234 567", is_primary: true },
  ],
  children: [],
  balances: [
    {
      currency: "JOD",
      currency_minor_unit: 3,
      billed: "500.000",
      billed_minor: 500000,
      outstanding: "250.000",
      outstanding_minor: 250000,
      overdue: "0.000",
      overdue_minor: 0,
      previous_years_outstanding: "0.000",
      previous_years_outstanding_minor: 0,
    },
  ],
  overdue_invoice_count: 0,
  oldest_overdue_due_date: null,
  days_overdue: null,
  last_payment_date: null,
  last_reminder_at: null,
  communications: [],
};

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/families/{familyId}/profile") {
    return Promise.resolve<unknown>({ data: FAMILY });
  }
  if (path === "/api/finance/families/{familyId}") {
    return Promise.resolve<unknown>({ data: { students: [] } });
  }
  return Promise.resolve<unknown>({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: getMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

const load = async () => (await import("./FamilyDetailPage")).default;

describe("FamilyDetailPage", () => {
  test("records a payment with the same words as every other finance page", async () => {
    const Page = await load();
    await renderFinance(<Page />, {
      path: "/portal/finance/families/family-1",
      routePath: "/portal/finance/families/:familyId",
    });

    await screen.findByRole("heading", { level: 1, name: "Family of Bassel Fares" });
    const header = screen.getByRole("group", { name: "Page actions" });
    const record = within(header).getByRole("link", { name: "Record a payment" });
    expect(record.getAttribute("href")).toBe("/portal/finance/families/family-1/payments/new");
    expect(screen.queryByText("Record family payment")).toBeNull();
  });
});
