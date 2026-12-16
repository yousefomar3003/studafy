import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

import { makeRun, RUN_ID } from "./fixtures";

import type { PayrollRunDetail } from "./queries";

let run: PayrollRunDetail = makeRun();

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/payroll/payslip-settings"
        ? {
            configured: false,
            staff_visibility: "paid",
            show_employer_contributions: true,
            show_bank_details: true,
            show_year_to_date: false,
            language: "reader",
            footer_note: null,
            updated_at: null,
          }
        : path === "/api/finance/payroll/ledger"
          ? {
              company: "Studafy School",
              currency: "JOD",
              payroll_accounts: [],
              payment_accounts: [
                { name: "Bank - STUD", account_name: "Bank", account_type: "Bank" },
              ],
              default_payment_account: "Bank - STUD",
            }
          : run,
  }),
);
const postMock = mock((path: string, _init?: unknown) => {
  if (path.endsWith("/approve"))
    run = makeRun({ status: "approved", erpnext_accrual_entry: "ACC-JV-1" });
  if (path.endsWith("/pay")) run = makeRun({ status: "paid", erpnext_payment_entry: "ACC-JV-2" });
  return Promise.resolve({ data: run });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  run = makeRun();
});

const load = async () => (await import("./PayrollRunPage")).default;
const render = async (roles = ["FINANCE"]) => {
  const Page = await load();
  return renderFinance(<Page />, {
    roles,
    path: `/portal/finance/payroll/runs/${RUN_ID}`,
    routePath: "/portal/finance/payroll/runs/:runId",
  });
};

describe("PayrollRunPage", () => {
  test("a draft shows each person, the journal preview and asks before approving", async () => {
    await render();

    expect(await screen.findByText("Payroll for November 2026")).toBeTruthy();
    expect(screen.getByText("Rania Haddad")).toBeTruthy();
    expect(screen.getByText("15 of 30")).toBeTruthy();
    expect(screen.getByText("Salaries and Wages")).toBeTruthy();
    expect(screen.getByText("Payroll Deductions Payable")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Approve payroll for November 2026?")).toBeTruthy();
    // Under the default payslip settings, staff wait for the payment.
    expect(
      await within(dialog).findByText(/Staff see their payslips once the month is marked paid\./),
    ).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(postMock.mock.calls.map((call) => call[0])).toContain(
        "/api/finance/payroll/runs/{runId}/approve",
      ),
    );
  });

  test("an approved run is marked paid from a bank account with a reference", async () => {
    run = makeRun({ status: "approved", erpnext_accrual_entry: "ACC-JV-1" });
    await render();

    expect(await screen.findByText("ACC-JV-1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark as paid" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("combobox");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as paid" }));

    await waitFor(() => {
      const call = postMock.mock.calls.find(
        (args) => args[0] === "/api/finance/payroll/runs/{runId}/pay",
      );
      expect(call?.[1]).toMatchObject({
        params: { path: { runId: RUN_ID } },
        body: { payment_account: "Bank - STUD", reference: "PAYROLL-2026-11" },
      });
    });
  });

  test("cancelling a draft sits behind More and asks first, in danger red", async () => {
    await render();

    await screen.findByText("Payroll for November 2026");
    expect(screen.queryByRole("button", { name: "Cancel this month" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const item = screen.getByRole("button", { name: "Cancel this month" });
    expect(item.getAttribute("data-tone")).toBe("danger");
    fireEvent.click(item);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cancel payroll for November 2026?")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Cancel this month" });
    expect(confirm.className).toContain("sf-button--danger");
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    await waitFor(() =>
      expect(postMock.mock.calls.map((call) => call[0])).toContain(
        "/api/finance/payroll/runs/{runId}/cancel",
      ),
    );
  });

  test("unapproving sits behind More and asks first, in danger red", async () => {
    run = makeRun({ status: "approved", erpnext_accrual_entry: "ACC-JV-1" });
    await render();

    await screen.findByText("ACC-JV-1");
    expect(screen.queryByRole("button", { name: "Unapprove" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Unapprove" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Unapprove payroll for November 2026?")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Unapprove" });
    expect(confirm.className).toContain("sf-button--danger");
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    await waitFor(() =>
      expect(postMock.mock.calls.map((call) => call[0])).toContain(
        "/api/finance/payroll/runs/{runId}/unapprove",
      ),
    );
  });

  test("finance gets the payslips and the three spreadsheets", async () => {
    run = makeRun({ status: "approved" });
    await render();

    expect(await screen.findByRole("button", { name: "Print all payslips" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Payroll register (Excel)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bank transfer file (Excel)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Social security report (Excel)" })).toBeTruthy();
  });
});
