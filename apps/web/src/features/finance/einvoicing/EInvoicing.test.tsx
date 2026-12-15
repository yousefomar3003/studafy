import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const SETTINGS = {
  configured: true,
  is_enabled: true,
  provider: "jofotara",
  environment: "dry_run",
  taxpayer_tin: "12345678",
  income_source_sequence: "1234567",
  registration_name: "Studafy School",
  payment_method: "receivable",
  exempt_category_code: "Z",
  tax_track: "income",
  client_id_set: true,
  client_id_mask: "•••• 7890",
  secret_key_set: true,
  secret_key_mask: "•••• ijkl",
  enabled_from: "2026-12-01",
  updated_by: null,
  updated_at: null,
};

const FAILED = {
  id: "e-1",
  erpnext_docname: "ACC-SINV-0007",
  document_kind: "invoice",
  original_docname: null,
  student_id: "s-1",
  student_name: "Omar Saleh",
  status: "failed",
  invoice_number: "ACC-SINV-0007",
  document_uuid: "8c4f7b07-1d1c-4b8e-9b55-3f8a3f1e2d10",
  icv: 3,
  attempts: 1,
  next_attempt_at: null,
  last_attempt_at: "2026-12-15T10:00:00Z",
  last_error: "E1: Invalid TIN",
  government_uuid: null,
  qr_payload: null,
  accepted_at: null,
  created_at: "2026-12-15T09:55:00Z",
};

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/einvoicing/settings") return Promise.resolve({ data: SETTINGS });
  if (path === "/api/finance/einvoicing/documents") {
    return Promise.resolve({
      data: { data: [FAILED], total: 1, counts: [{ status: "failed", count: 1 }] },
    });
  }
  return Promise.resolve({ data: undefined });
});
const putMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({ data: { ...SETTINGS, environment: init?.body.environment } }),
);
const postMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/einvoicing/settings/test-connection"
        ? { status: "ok", detail: "" }
        : { ...FAILED, status: "pending", attempts: 0 },
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, PUT: putMock, POST: postMock } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  putMock.mockClear();
  postMock.mockClear();
});

describe("EInvoicingSettingsPage", () => {
  test("the stored credentials show only their masks and are kept when left empty", async () => {
    const Page = (await import("./EInvoicingSettingsPage")).default;
    await renderFinance(<Page />, { roles: ["ORG_ADMIN"] });

    expect(await screen.findByText("Stored: •••• ijkl")).toBeTruthy();
    expect((screen.getByLabelText(/^Secret-Key/) as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const body = callTo(putMock.mock.calls, "/api/finance/einvoicing/settings")?.body as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      is_enabled: true,
      environment: "dry_run",
      taxpayer_tin: "12345678",
      income_source_sequence: "1234567",
      clear_credentials: false,
    });
    expect(body).not.toHaveProperty("client_id");
    expect(body).not.toHaveProperty("secret_key");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("JoFotara accepted the credentials.")).toBeTruthy();
  });

  test("finance reads the settings but cannot change or test them", async () => {
    const Page = (await import("./EInvoicingSettingsPage")).default;
    await renderFinance(<Page />, { roles: ["FINANCE"] });
    expect(await screen.findByText("Only a school admin can change e-invoicing.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  });
});

describe("EInvoicesPage", () => {
  test("lists failed e-invoices with the reason, and finance sends one again", async () => {
    const Page = (await import("./EInvoicesPage")).default;
    await renderFinance(<Page />, { roles: ["FINANCE"] });

    expect(await screen.findByText("E1: Invalid TIN")).toBeTruthy();
    expect(
      callTo(getMock.mock.calls, "/api/finance/einvoicing/documents")?.params?.query,
    ).toMatchObject({ status: "failed" });
    fireEvent.click(screen.getByRole("button", { name: "Send ACC-SINV-0007 again" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(
      callTo(postMock.mock.calls, "/api/finance/einvoicing/documents/{documentId}/retry")?.params
        ?.path,
    ).toEqual({ documentId: "e-1" });
    expect(
      await screen.findByText("ACC-SINV-0007 will be sent again within minutes."),
    ).toBeTruthy();
  });
});
