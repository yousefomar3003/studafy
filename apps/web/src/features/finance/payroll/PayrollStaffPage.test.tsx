import { cleanup, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/payroll/settings") {
    return Promise.resolve({
      data: {
        configured: true,
        currency: "JOD",
        currency_minor_unit: 3,
        statutory_preset: "none",
        default_payment_account: null,
        rules: [],
        presets: [],
        updated_at: null,
      },
    });
  }
  if (path === "/api/finance/payroll/staff") return Promise.resolve({ data: { profiles: [] } });
  return Promise.resolve({ data: { candidates: [] } });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: mock() } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

const load = async () => (await import("./PayrollStaffPage")).default;

describe("PayrollStaffPage", () => {
  test("with no staff yet, says what to do and keeps one Add button, in the header", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    const empty = await screen.findByRole("region", { name: "No one is on payroll yet" });
    expect(within(empty).queryByRole("button")).toBeNull();
    const header = screen.getByRole("group", { name: "Page actions" });
    expect(within(header).getByRole("button", { name: "Add a staff member" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add a staff member" })).toHaveLength(1);
  });
});
