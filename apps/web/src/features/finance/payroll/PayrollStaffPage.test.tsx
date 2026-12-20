import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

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
  if (path === "/api/finance/payroll/staff") return Promise.resolve({ data: { profiles } });
  return Promise.resolve({ data: { candidates: [] } });
});
const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve({ data: { id: "profile-9", salary_history: [] } }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

let profiles: unknown[] = [];

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  profiles = [];
});

const DRIVER = {
  id: "0b0c1d2e-0000-4000-8000-0000000000d1",
  user_id: null,
  has_account: false,
  staff_name: "Khaled Haddad",
  email: null,
  full_name: "Khaled Haddad",
  full_name_ar: "خالد حداد",
  national_id: "9871234567",
  job_title: "Bus driver",
  phone: null,
  employee_number: "DRV-01",
  nationality: null,
  bank_name: null,
  iban: null,
  start_date: "2025-09-01",
  end_date: null,
  is_active: true,
  current_salary: null,
};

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

  test("adds someone with no Studafy account by name, with no account to choose", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "Add staff without an account" }));
    const form = await screen.findByRole("region", {
      name: "Add someone without a Studafy account",
    });
    expect(within(form).queryByRole("combobox", { name: /Staff member/ })).toBeNull();
    const save = within(form).getByRole("button", { name: "Add to payroll" });

    fireEvent.change(within(form).getByLabelText(/Employee number/), {
      target: { value: "DRV-01" },
    });
    fireEvent.change(within(form).getByLabelText(/Start date/), {
      target: { value: "2025-09-01" },
    });
    fireEvent.change(within(form).getByLabelText(/Monthly basic salary/), {
      target: { value: "350" },
    });
    // No name yet: nothing to save.
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(within(form).getByLabelText(/Name in Arabic/), {
      target: { value: "خالد حداد" },
    });
    fireEvent.change(within(form).getByLabelText(/Job title/), {
      target: { value: "Bus driver" },
    });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    const body = callTo(postMock.mock.calls, "/api/finance/payroll/staff")?.body as Record<
      string,
      unknown
    >;
    expect(body).not.toHaveProperty("user_id");
    expect(body).toMatchObject({
      full_name: null,
      full_name_ar: "خالد حداد",
      job_title: "Bus driver",
      employee_number: "DRV-01",
      start_date: "2025-09-01",
      salary: { basic_minor: 350_000 },
    });
  });

  test("marks people with no account in the list", async () => {
    profiles = [DRIVER];
    const Page = await load();
    await renderFinance(<Page />);

    const row = (await screen.findByRole("link", { name: "Khaled Haddad" })).closest("tr")!;
    expect(within(row).getByText(/No account/)).toBeTruthy();
    expect(within(row).getByText("Bus driver")).toBeTruthy();
  });
});
