import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const SETTINGS = {
  configured: false,
  is_enabled: false,
  method: "fixed",
  fixed_amount: null,
  percentage: null,
  currency: "JOD",
  currency_minor_unit: 3,
  grace_days: 0,
  recurrence: "once",
  max_per_invoice: null,
  exclusions: [
    {
      id: "x-1",
      kind: "family",
      student_id: null,
      family_id: "f-1",
      name: "Family of Maha Saleh",
      reason: "Staff",
      created_at: "2026-12-01T00:00:00Z",
    },
  ],
  updated_by: null,
  updated_at: null,
};

const PREVIEW = {
  today: "2026-12-15",
  is_enabled: true,
  currency: "JOD",
  currency_minor_unit: 3,
  total_amount: "5.000",
  charges: [
    {
      student_id: "s-1",
      student_name: "Omar Saleh",
      admission_number: "ADM-1",
      source_invoice: "ACC-SINV-0001",
      source_item: "ACC-SINV-0001#2",
      due_date: "2026-11-01",
      period: "once",
      overdue_amount: "250.000",
      amount: "5.000",
      capped: false,
      skip_reason: null,
    },
  ],
  skipped: [],
};

const CHARGE = {
  id: "c-1",
  student_id: "s-1",
  student_name: "Omar Saleh",
  admission_number: "ADM-1",
  source_invoice: "ACC-SINV-0001",
  source_item: "ACC-SINV-0001",
  period: "once",
  due_date: "2026-10-01",
  charged_on: "2026-10-09",
  overdue_amount: "250.000",
  amount: "5.000",
  amount_minor: 5000,
  currency: "JOD",
  currency_minor_unit: 3,
  erpnext_invoice: "ACC-SINV-0042",
  outstanding_amount: "5.000",
  status: "charged",
  waived_at: null,
  waived_by: null,
  waive_reason: null,
  waiver_credit_note: null,
};

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/late-fees/settings") return Promise.resolve({ data: SETTINGS });
  if (path === "/api/finance/late-fees/preview") return Promise.resolve({ data: PREVIEW });
  if (path === "/api/finance/late-fees/charges") {
    return Promise.resolve({
      data: {
        data: [CHARGE],
        total: 1,
        totals: [
          {
            currency: "JOD",
            currency_minor_unit: 3,
            charged_count: 1,
            charged_amount: "5.000",
            waived_count: 0,
            waived_amount: "0.000",
            outstanding_amount: "5.000",
          },
        ],
      },
    });
  }
  return Promise.resolve({ data: undefined });
});
const putMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({ data: { ...SETTINGS, configured: true, is_enabled: init?.body.is_enabled } }),
);
const postMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({
    data: {
      ...CHARGE,
      status: "waived",
      waive_reason: init?.body.reason,
      waiver_credit_note: "ACC-SINV-0043",
    },
  }),
);
const deleteMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve({ data: { ...SETTINGS, exclusions: [] } }),
);

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, PUT: putMock, POST: postMock, DELETE: deleteMock },
}));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  putMock.mockClear();
  postMock.mockClear();
  deleteMock.mockClear();
});

describe("LateFeeSettingsPage", () => {
  test("a school admin turns on a fixed late fee after 7 grace days, monthly, capped", async () => {
    const Page = (await import("./LateFeeSettingsPage")).default;
    await renderFinance(<Page />, { roles: ["ORG_ADMIN"] });

    fireEvent.click(await screen.findByLabelText("Charge late fees"));
    fireEvent.change(screen.getByLabelText(/Amount per late invoice/), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText(/Grace days/), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText(/Most per invoice/), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    expect(callTo(putMock.mock.calls, "/api/finance/late-fees/settings")?.body).toEqual({
      is_enabled: true,
      method: "fixed",
      fixed_amount: 5,
      percentage: null,
      currency: "JOD",
      grace_days: 7,
      recurrence: "once",
      max_per_invoice: 20,
    });
    expect(await screen.findByText("Late fee settings saved.")).toBeTruthy();
  });

  test("finance reads the rule, cannot change it, but manages the exclusions", async () => {
    const Page = (await import("./LateFeeSettingsPage")).default;
    await renderFinance(<Page />, { roles: ["FINANCE"] });
    expect(
      await screen.findByText("Only a school admin can change the late fee rule."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("Family of Maha Saleh")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Charge Family of Maha Saleh late fees again" }),
    );
    // Removing an exclusion is confirmed first, like every other destructive action.
    expect(deleteMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Charge Family of Maha Saleh late fees again?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Charge again" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledTimes(1));
    expect(
      callTo(deleteMock.mock.calls, "/api/finance/late-fees/exclusions/{exclusionId}")?.params
        ?.path,
    ).toEqual({ exclusionId: "x-1" });
  });
});

describe("LateFeesPage", () => {
  test("shows tonight's charges and the report, and waives a late fee with a reason", async () => {
    const Page = (await import("./LateFeesPage")).default;
    await renderFinance(<Page />, { roles: ["FINANCE"] });

    expect(
      await screen.findByText("1 late fee of 5.000 JOD would be charged tonight (2026-12-15)."),
    ).toBeTruthy();
    expect(await screen.findByText("ACC-SINV-0001#2")).toBeTruthy();
    expect(
      await screen.findByText("JOD: 5.000 charged (1), 0.000 waived (0), 5.000 still owed"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Waive the late fee for Omar Saleh" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive the late fee" }));
    expect(await within(dialog).findByText("Give a reason of at least 3 characters.")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Family hardship" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive the late fee" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const call = callTo(postMock.mock.calls, "/api/finance/late-fees/charges/{chargeId}/waive");
    expect(call?.params?.path).toEqual({ chargeId: "c-1" });
    expect(call?.body).toEqual({ reason: "Family hardship" });
    expect(await screen.findByText("Late fee waived (credit note ACC-SINV-0043).")).toBeTruthy();
  });

  test("a read-only role cannot waive", async () => {
    const Page = (await import("./LateFeesPage")).default;
    await renderFinance(<Page />, { roles: ["SUPPORT_AGENT"] });
    await screen.findByText("ACC-SINV-0042");
    expect(screen.queryByRole("button", { name: /Waive the late fee for/ })).toBeNull();
  });
});
