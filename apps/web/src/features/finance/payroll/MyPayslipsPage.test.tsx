import { cleanup, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const PAYSLIP = {
  id: "0b0c1d2e-0000-4000-8000-0000000000a1",
  run_id: "0b0c1d2e-0000-4000-8000-000000000001",
  period: "2026-11",
  status: "paid",
  currency: "JOD",
  currency_minor_unit: 3,
  gross_minor: 1_125_000,
  deductions_minor: 73_125,
  net_minor: 1_051_875,
  paid_on: "2026-12-01",
};

let response: { payslips: unknown[]; visibility?: string } = {
  payslips: [PAYSLIP],
  visibility: "paid",
};
const getMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: response }));

mock.module("../../../lib/api", () => ({ api: { GET: getMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  response = { payslips: [PAYSLIP], visibility: "paid" };
});

const load = async () => (await import("./MyPayslipsPage")).default;

describe("MyPayslipsPage", () => {
  test("a member of staff sees their own payslips", async () => {
    const Page = await load();
    await renderFinance(<Page />, { roles: ["ATTENDANCE_OFFICER"] });

    expect(await screen.findByText("November 2026")).toBeTruthy();
    expect(screen.getByText("Paid on 2026-12-01")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open payslip" })).toBeTruthy();
    expect(getMock.mock.calls[0]?.[0]).toBe("/api/me/payslips");
  });

  test("with none yet, it says when they will appear under the school's rule", async () => {
    response = { payslips: [], visibility: "paid" };
    const Page = await load();
    await renderFinance(<Page />, { roles: ["INSTRUCTOR"] });

    expect(await screen.findByText("No payslips yet")).toBeTruthy();
    expect(
      screen.getByText("Your payslips will appear here once the school pays a payroll month."),
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("a school that does not share payslips in Studafy says whom to ask", async () => {
    response = { payslips: [], visibility: "hidden" };
    const Page = await load();
    await renderFinance(<Page />, { roles: ["INSTRUCTOR"] });

    expect(
      await screen.findByText(
        "Your school does not share payslips in Studafy. Ask the finance office for a copy.",
      ),
    ).toBeTruthy();
  });

  test("an older API without the rule is read as the default", async () => {
    response = { payslips: [] };
    const Page = await load();
    await renderFinance(<Page />, { roles: ["INSTRUCTOR"] });

    expect(
      await screen.findByText(
        "Your payslips will appear here once the school pays a payroll month.",
      ),
    ).toBeTruthy();
  });

  test("a parent is told payslips are for staff, and nothing is fetched", async () => {
    const Page = await load();
    await renderFinance(<Page />, { roles: ["PARENT"] });

    expect(await screen.findByText("Payslips are for school staff.")).toBeTruthy();
    expect(getMock).not.toHaveBeenCalled();
  });
});
