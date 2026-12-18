import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import type { ComponentType } from "react";

const INVOICE = {
  id: "invoice-1",
  school_id: "school-1",
  student_id: "student-1",
  student_name: "Layla Haddad",
  admission_number: "ADM-001",
  family_id: "family-1",
  family_name: "Haddad family",
  erpnext_docname: "ACC-SINV-2026-00001",
  erpnext_status: "submitted",
  total_amount: "1000.000",
  total_amount_minor: 1000000,
  outstanding_amount: "1000.000",
  outstanding_amount_minor: 1000000,
  currency: "JOD",
  currency_minor_unit: 3,
  issued_date: "2026-08-01",
  due_date: "2026-09-01",
  last_synced_at: "2026-08-01T00:00:00.000Z",
};

const CREATED_PAYMENT = {
  id: "payment-1",
  school_id: "school-1",
  student_id: "student-1",
  erpnext_payment_entry_id: null,
  erpnext_invoice_id: "ACC-SINV-2026-00001",
  amount: "500",
  amount_minor: 500000,
  currency: "JOD",
  currency_minor_unit: 3,
  payment_mode: "cash",
  status: "pending",
  erpnext_status: "Draft",
  reference_no: null,
  reference_date: null,
  drawee_bank: null,
  recorded_by: "user-cashier",
  // Printable at once: provisional until ERPNext confirms the payment.
  receipt_url: "/api/finance/payments/payment-1/receipt",
  payment_date: "2026-08-21",
  confirmed_at: null,
  last_synced_at: "2026-08-21T00:00:00.000Z",
};

// The success panel's first poll already sees the payment confirmed — this test covers the
// form -> success -> receipt transition, not the 3s polling interval itself, same shortcut
// `InvoiceBatchPage.test.tsx` takes for its progress panel.
const CONFIRMED_PAYMENT = {
  ...CREATED_PAYMENT,
  status: "confirmed",
  erpnext_status: "Submitted",
  receipt_url: "/api/finance/payments/payment-1/receipt",
  confirmed_at: "2026-08-21T00:01:00.000Z",
};

const getMock = mock((path: string) => {
  if (path === "/api/finance/invoices") {
    return Promise.resolve({ data: { invoices: [INVOICE], next_cursor: null } });
  }
  if (path === "/api/finance/payments/{paymentId}") {
    return Promise.resolve({ data: CONFIRMED_PAYMENT });
  }
  if (path === "/api/finance/payments/{paymentId}/receipt") {
    return Promise.resolve({ data: new Blob(["%PDF-"], { type: "application/pdf" }) });
  }
  return Promise.resolve({ data: undefined });
});

let createPaymentCalls = 0;
const postMock = mock(
  (path: string, _init?: { body: Record<string, unknown>; params?: { header?: unknown } }) => {
    if (path === "/api/finance/payments") {
      createPaymentCalls += 1;
      return Promise.resolve({ data: CREATED_PAYMENT });
    }
    return Promise.resolve({ data: undefined });
  },
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async (): Promise<ComponentType> => (await import("./RecordPaymentPage")).default;

function renderPage(Page: ComponentType) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/portal/finance/payments/new"]}>
          <Page />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function fillOutForm() {
  // `{ exact: false }`: the label text is followed by a `*` required marker with no separating
  // space (see `Input`'s doc comment / markup), so an exact match on "Invoice"/"Amount" alone
  // fails — same workaround `FeeStructureBuilderPage.test.tsx` uses for its own required fields.
  fireEvent.change(screen.getByLabelText("Invoice", { exact: false }), {
    target: { value: "Layla" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /ACC-SINV-2026-00001/ }));

  fireEvent.change(screen.getByLabelText("Amount", { exact: false }), {
    target: { value: "500" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Cash" }));
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  createPaymentCalls = 0;
});

describe("RecordPaymentPage", () => {
  test("looks up an invoice, records a partial payment, and opens the receipt once confirmed", async () => {
    renderPage(await loadPage());

    await fillOutForm();

    // Partial payment math, live: 1000.000 outstanding minus a 500 payment.
    await screen.findByText(/Partial payment — 500.000 JOD will remain outstanding\./);

    fireEvent.click(screen.getByRole("button", { name: "Record a payment" }));

    expect(await screen.findByText("Payment recorded — 500.000 JOD")).toBeTruthy();

    const [, init] = postMock.mock.calls[0] as [
      string,
      { body: Record<string, unknown>; params: { header: Record<string, string> } },
    ];
    expect(init.body).toEqual({
      student_id: "student-1",
      invoice_id: "ACC-SINV-2026-00001",
      amount: 500,
      payment_mode: "cash",
      currency: "JOD",
      reference_no: undefined,
      reference_date: undefined,
      drawee_bank: undefined,
      posting_date: undefined,
      remarks: undefined,
    });
    // The success card names the student and family, not just ERPNext's invoice number.
    expect(screen.getByText("Layla Haddad")).toBeTruthy();
    expect(screen.getByText("Haddad family")).toBeTruthy();
    expect(init.params.header["idempotency-key"]).toBeTruthy();

    // The receipt sits behind the API's bearer auth, so it is fetched, not linked: the button opens
    // a tab inside the click and loads the PDF into it.
    const tab = { location: { href: "" }, close: mock(() => undefined) };
    const openSpy = mock(() => tab);
    const originalOpen = window.open;
    window.open = openSpy as unknown as typeof window.open;
    try {
      fireEvent.click(await screen.findByRole("button", { name: "Print receipt" }));
      await waitFor(() => expect(tab.location.href).toStartWith("blob:"));
      expect(openSpy).toHaveBeenCalledTimes(1);
      const receiptCall = getMock.mock.calls.find(
        ([path]) => path === "/api/finance/payments/{paymentId}/receipt",
      ) as unknown as [string, { params: { path: { paymentId: string } }; parseAs: string }];
      expect(receiptCall[1].params.path.paymentId).toBe("payment-1");
      expect(receiptCall[1].parseAs).toBe("blob");
    } finally {
      window.open = originalOpen;
    }
  });

  test("double-clicking submit records the payment exactly once", async () => {
    renderPage(await loadPage());

    await fillOutForm();

    const submitButton = screen.getByRole("button", { name: "Record a payment" });
    fireEvent.click(submitButton);
    fireEvent.click(submitButton);

    await screen.findByText("Payment recorded — 500.000 JOD");

    expect(createPaymentCalls).toBe(1);
  });

  test("a cheque needs its number and date, and carries the drawee bank", async () => {
    renderPage(await loadPage());

    await fillOutForm();
    fireEvent.click(screen.getByRole("radio", { name: "Cheque" }));
    const submit = screen.getByRole("button", { name: "Record a payment" });
    expect(submit.hasAttribute("disabled")).toBe(true);

    fireEvent.change(screen.getByLabelText("Cheque number", { exact: false }), {
      target: { value: "004512" },
    });
    // Post-dated: later than the day it is received.
    fireEvent.change(screen.getByLabelText("Cheque date", { exact: false }), {
      target: { value: "2026-12-31" },
    });
    fireEvent.change(screen.getByLabelText("Drawn on (bank)", { exact: false }), {
      target: { value: "Arab Bank" },
    });
    expect(submit.hasAttribute("disabled")).toBe(false);
    fireEvent.click(submit);

    await screen.findByText("Payment recorded — 500.000 JOD");
    const [, init] = postMock.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(init.body).toMatchObject({
      payment_mode: "cheque",
      reference_no: "004512",
      reference_date: "2026-12-31",
      drawee_bank: "Arab Bank",
    });
  });
});
