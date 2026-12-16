import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const SETTINGS = {
  configured: false,
  staff_visibility: "paid",
  show_employer_contributions: true,
  show_bank_details: true,
  show_year_to_date: false,
  language: "reader",
  footer_note: null,
  updated_at: null,
};

const getMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: SETTINGS }));
const putMock = mock((_path: string, init?: { body?: object }) =>
  Promise.resolve({
    data: { ...SETTINGS, ...init?.body, configured: true, updated_at: "2026-12-16T10:00:00Z" },
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, PUT: putMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  putMock.mockClear();
});

const load = async () => (await import("./PayslipSettingsSection")).PayslipSettingsSection;

describe("PayslipSettingsSection", () => {
  test("shows the defaults: paid months only, everything printed, the reader's language", async () => {
    const Section = await load();
    await renderFinance(<Section />);

    const paid = await screen.findByRole("radio", {
      name: "Once the month is marked paid (recommended)",
    });
    expect((paid as HTMLInputElement).checked).toBe(true);
    expect(
      (
        screen.getByRole("checkbox", {
          name: "The school's social security contribution",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Totals since January (year to date)",
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
    expect(getMock.mock.calls[0]?.[0]).toBe("/api/finance/payroll/payslip-settings");
  });

  test("saves the school's choices as one set, a blank note as none", async () => {
    const Section = await load();
    await renderFinance(<Section />);

    fireEvent.click(
      await screen.findByRole("radio", { name: "Once the month is approved, before it is paid" }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "The school's social security contribution" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Totals since January (year to date)" }));
    fireEvent.change(screen.getByLabelText("Note at the foot of the payslip (optional)"), {
      target: { value: "  Contact HR on extension 204.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save payslip settings" }));

    await waitFor(() =>
      expect(callTo(putMock.mock.calls, "/api/finance/payroll/payslip-settings")?.body).toEqual({
        staff_visibility: "approved",
        show_employer_contributions: false,
        show_bank_details: true,
        show_year_to_date: true,
        language: "reader",
        footer_note: "Contact HR on extension 204.",
      }),
    );
    expect(await screen.findByText("Payslip settings saved.")).toBeTruthy();
  });
});
