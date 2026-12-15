import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const SETTINGS = {
  configured: false,
  is_enabled: false,
  min_outstanding: null,
  min_outstanding_minor: null,
  currency: "JOD",
  currency_minor_unit: 3,
  min_days_overdue: null,
  blocks_promotion: true,
  blocks_report_cards: false,
  updated_by: null,
  updated_at: null,
};

const getMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: SETTINGS }));
const putMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({ data: { ...SETTINGS, ...init?.body, configured: true } }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, PUT: putMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  putMock.mockClear();
});

const load = async () => (await import("./FinancialHoldSettingsPage")).default;

describe("FinancialHoldSettingsPage", () => {
  test("off by default; a school admin turns it on with a threshold", async () => {
    const Page = await load();
    await renderFinance(<Page />, { roles: ["ORG_ADMIN"] });

    const toggle = await screen.findByLabelText("Turn on the financial hold");
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    // On without an amount or days is refused here first.
    expect(screen.getByText("Set an amount, a number of days, or both.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Hold when a student owes at least/), {
      target: { value: "200" },
    });
    fireEvent.change(screen.getByLabelText(/overdue by at least/), { target: { value: "30" } });
    fireEvent.click(screen.getByLabelText(/Hold back report cards/));
    fireEvent.click(screen.getByRole("button", { name: "Save financial hold" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    expect(callTo(putMock.mock.calls, "/api/finance/financial-hold/settings")?.body).toEqual({
      is_enabled: true,
      min_outstanding: 200,
      min_days_overdue: 30,
      blocks_promotion: true,
      blocks_report_cards: true,
    });
    expect(await screen.findByText("Financial hold saved")).toBeTruthy();
  });

  test("finance reads the settings but cannot change them", async () => {
    const Page = await load();
    await renderFinance(<Page />, { roles: ["FINANCE"] });
    expect(await screen.findByText("Only a school admin can change these settings.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save financial hold" })).toBeNull();
  });
});
