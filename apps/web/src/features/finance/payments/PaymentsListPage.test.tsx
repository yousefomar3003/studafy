import { DATE_FILTER_SETTLE_MS } from "@studafy/ui";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { FinanceViewOnly } from "../FinanceViewOnly";
import { callTo, renderFinance } from "../test-utils";

const PAYMENT = {
  id: "payment-1",
  school_id: "school-1",
  student_id: "student-1",
  erpnext_payment_entry_id: "ACC-PAY-0001",
  erpnext_invoice_id: "ACC-SINV-0001",
  amount: "250.000",
  amount_minor: 250_000,
  currency: "JOD",
  currency_minor_unit: 3,
  payment_mode: "cash",
  status: "confirmed",
  erpnext_status: "submitted",
  receipt_url: null,
  payment_date: "2026-10-01",
  confirmed_at: "2026-10-01T09:00:00.000Z",
  last_synced_at: "2026-10-01T09:00:00.000Z",
  reference_no: null,
  reference_date: null,
  drawee_bank: null,
  recorded_by: "user-cashier",
  recorded_by_name: "Sara Mahmoud",
  student_name: "Omar Saleh",
  family_id: null,
  family_name: null,
};

const CHEQUE_PAYMENT = {
  ...PAYMENT,
  id: "payment-2",
  erpnext_payment_entry_id: "ACC-PAY-0002",
  payment_mode: "cheque",
  reference_no: "004512",
  reference_date: "2026-11-30",
  drawee_bank: "Arab Bank",
  receipt_url: "/api/finance/payments/payment-2/receipt",
  student_name: "Layla Haddad",
  family_id: "family-1",
  family_name: "Haddad family",
};

/** The rows the list endpoint answers with; a test may swap in others. */
let listRows: unknown[] = [PAYMENT];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/payments") {
    return Promise.resolve({
      data: {
        payments: listRows,
        total: 1,
        totals: [{ currency: "JOD", amount: "250.000", amount_minor: 250_000, count: 1 }],
      },
    });
  }
  return Promise.resolve({ data: undefined });
});

const postMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/payments/{paymentId}/reversal"
        ? { id: "refund-1", kind: "payment_reversal", status: "pending_approval" }
        : undefined,
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async () => (await import("./PaymentsListPage")).default;

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  listRows = [PAYMENT];
});

function lastQuery(): Record<string, unknown> {
  const calls = getMock.mock.calls.filter(([path]) => path === "/api/finance/payments");
  return (calls.at(-1)?.[1] as { params: { query: Record<string, unknown> } }).params.query;
}

describe("PaymentsListPage", () => {
  test("filters by method, dates and search, and shows the confirmed total", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);

    expect(await screen.findByText("Confirmed: 250.000 JOD from 1 payment")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Omar Saleh" }).getAttribute("href")).toBe(
      "/portal/finance/students/student-1",
    );

    fireEvent.change(screen.getByLabelText("Paid from"), { target: { value: "2026-10-01" } });
    fireEvent.change(screen.getByLabelText("Paid to"), { target: { value: "2026-10-31" } });
    fireEvent.click(screen.getByRole("combobox", { name: "Method" }));
    fireEvent.click(await screen.findByRole("option", { name: "Bank transfer" }));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: " haddad " } });

    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        date_from: "2026-10-01",
        date_to: "2026-10-31",
        payment_mode: "bank_transfer",
        search: "haddad",
        offset: 0,
      }),
    );
  });

  test("typing a date reloads the list once, and clearing it reloads at once", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);
    await screen.findByText("Omar Saleh");
    const listCalls = () =>
      getMock.mock.calls.filter(([path]) => path === "/api/finance/payments").length;
    const before = listCalls();
    const from = screen.getByLabelText("Paid from");

    // What the browser reports while the year is typed one digit at a time.
    for (const value of ["0002-10-01", "0020-10-01", "0202-10-01", "2026-10-01"]) {
      fireEvent.change(from, { target: { value } });
    }
    await waitFor(() => expect(lastQuery()).toMatchObject({ date_from: "2026-10-01" }));
    await new Promise((resolve) => setTimeout(resolve, DATE_FILTER_SETTLE_MS));
    expect(listCalls()).toBe(before + 1);

    fireEvent.change(from, { target: { value: "" } });
    await waitFor(() => expect(listCalls()).toBe(before + 2));
    expect(lastQuery().date_from).toBeUndefined();
  });

  test("finance asks to reverse a confirmed payment, with a reason", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "Reverse" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask to reverse this payment?" });
    // Named by whose payment it is, not by ERPNext's document number.
    expect(dialog.textContent).toContain("Omar Saleh · 250.000 JOD · Cash · 2026-10-01");
    expect(dialog.textContent).not.toContain("ACC-PAY-0001");
    // Only a cheque can be reversed as bounced.
    expect(within(dialog).queryByRole("radio", { name: /cheque bounced/ })).toBeNull();

    // A reason is required.
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask to reverse" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/Why/), {
      target: { value: "Recorded against the wrong family" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask to reverse" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(callTo(postMock.mock.calls, "/api/finance/payments/{paymentId}/reversal")).toEqual({
      params: { path: { paymentId: "payment-1" } },
      body: { reason_code: "error_correction", reason_notes: "Recorded against the wrong family" },
    });
    expect(await screen.findByText("Reversal sent for approval")).toBeTruthy();
  });

  test("each row names its cashier, and a cheque shows its number and a receipt at once", async () => {
    listRows = [CHEQUE_PAYMENT, { ...PAYMENT, recorded_by: null, recorded_by_name: null }];
    const Page = await loadPage();
    await renderFinance(<Page />);

    // Who recorded it sits under the date, not in a column of its own.
    expect(await screen.findByText("by Sara Mahmoud")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Recorded by" })).toBeNull();
    expect(screen.getByText("No. 004512")).toBeTruthy();
    // The cheque's receipt link is there while ERPNext's confirmation is pending; the other row has none.
    expect(screen.getAllByRole("button", { name: "Open receipt" })).toHaveLength(1);
  });

  test("a bounced cheque is reversed with its own reason", async () => {
    listRows = [CHEQUE_PAYMENT];
    const Page = await loadPage();
    await renderFinance(<Page />);

    const reverse = await screen.findByRole("button", { name: "Reverse" });
    expect(reverse.className).toContain("sf-button--danger");
    fireEvent.click(reverse);
    const dialog = await screen.findByRole("dialog", { name: "Ask to reverse this payment?" });
    expect(dialog.textContent).toContain(
      "Layla Haddad (Haddad family) · 250.000 JOD · Cheque No. 004512",
    );

    fireEvent.click(within(dialog).getByRole("radio", { name: /cheque bounced/ }));
    fireEvent.change(within(dialog).getByLabelText(/Why/), {
      target: { value: "Returned unpaid: insufficient funds" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask to reverse" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(callTo(postMock.mock.calls, "/api/finance/payments/{paymentId}/reversal")).toEqual({
      params: { path: { paymentId: "payment-2" } },
      body: { reason_code: "bounced_cheque", reason_notes: "Returned unpaid: insufficient funds" },
    });
  });

  test("a read-only role sees no reverse action", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />, { roles: ["SUPPORT_AGENT"] });

    await screen.findByText("Omar Saleh");
    expect(screen.queryByRole("button", { name: "Reverse" })).toBeNull();
  });

  test("an admin outside finance sees payments read-only: no recording or reversing", async () => {
    const Page = await loadPage();
    await renderFinance(
      <FinanceViewOnly>
        <Page />
      </FinanceViewOnly>,
      { roles: ["ORG_ADMIN"] },
    );
    await screen.findByText("Omar Saleh");
    expect(screen.getByText(/^View only\./)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Omar Saleh" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reverse" })).toBeNull();
    expect(screen.queryByRole("link", { name: /record payment/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /record payment/i })).toBeNull();
  });
});
