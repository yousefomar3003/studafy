import { cleanup, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

let configured = false;
let profiles: unknown[] = [];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/payroll/settings") {
    return Promise.resolve({
      data: {
        configured,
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
  if (path === "/api/finance/payroll/staff") return Promise.resolve({ data: { profiles } });
  return Promise.resolve({ data: { runs: [] } });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: mock() } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  configured = false;
  profiles = [];
});

const load = async () => (await import("./PayrollRunsPage")).default;

describe("PayrollRunsPage", () => {
  test("a school new to payroll is shown each next step, as a button", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    expect(await screen.findByRole("region", { name: "Set up payroll" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open payroll settings" }).getAttribute("href")).toBe(
      "/portal/finance/payroll/settings",
    );
    expect(await screen.findByRole("region", { name: "Add your staff" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add staff to payroll" }).getAttribute("href")).toBe(
      "/portal/finance/payroll/staff?add=1",
    );
    expect(
      (screen.getByRole("button", { name: "Prepare payroll" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // One main button: the first step still to do.
    expect(primaryNames()).toEqual(["Open payroll settings"]);
  });

  test("with settings saved but no staff, adding staff is the main button", async () => {
    configured = true;
    const Page = await load();
    await renderFinance(<Page />);

    expect(await screen.findByRole("region", { name: "Add your staff" })).toBeTruthy();
    expect(primaryNames()).toEqual(["Add staff to payroll"]);
  });

  test("once set up with staff, only the first month is left to prepare", async () => {
    configured = true;
    profiles = [{ id: "p1" }];
    const Page = await load();
    await renderFinance(<Page />);

    expect(
      await screen.findByText(
        "No payroll months yet. Choose a month above and press Prepare payroll.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Set up payroll" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Add your staff" })).toBeNull();
    expect(primaryNames()).toEqual(["Prepare payroll"]);
  });
});

function primaryNames(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".sf-button--primary")).map(
    (element) => element.textContent?.trim() ?? "",
  );
}
