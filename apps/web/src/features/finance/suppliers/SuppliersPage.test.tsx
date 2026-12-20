import { ApiError } from "@studafy/api-client";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { callTo, renderFinance } from "../test-utils";

const SUPPLIERS = [
  {
    id: "5a5a5a5a-0000-4000-8000-000000000001",
    erpnext_name: "شركة النقل المدرسي",
    supplier_name: "شركة النقل المدرسي",
    tax_id: "1234567",
    disabled: false,
  },
  {
    id: "5a5a5a5a-0000-4000-8000-000000000002",
    erpnext_name: "Amman Stationery Co.",
    supplier_name: "Amman Stationery Co.",
    tax_id: null,
    disabled: false,
  },
];

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/suppliers") return Promise.resolve({ data: { suppliers: SUPPLIERS } });
  return Promise.resolve({ data: undefined });
});
const postMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({
    data: {
      id: "5a5a5a5a-0000-4000-8000-000000000003",
      erpnext_name: init?.body.supplier_name,
      supplier_name: init?.body.supplier_name,
      tax_id: init?.body.tax_id ?? null,
      disabled: false,
    },
  }),
);
const patchMock = mock((_path: string, init?: { body: Record<string, unknown> }) =>
  Promise.resolve({ data: { ...SUPPLIERS[1], ...init?.body } }),
);

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock },
}));

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
});

const load = async () => (await import("./SuppliersPage")).default;

describe("SuppliersPage", () => {
  test("lists the suppliers, Arabic names included, with their tax numbers", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    const arabic = (await screen.findByText("شركة النقل المدرسي")).closest("tr")!;
    expect(within(arabic).getByText("1234567")).toBeTruthy();
    expect(screen.getByText("Amman Stationery Co.")).toBeTruthy();
  });

  test("adds a supplier with an Arabic name and a tax number", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "Add supplier" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a supplier" });
    fireEvent.change(within(dialog).getByLabelText(/Supplier name/), {
      target: { value: "  مؤسسة الحراسة  " },
    });
    fireEvent.change(within(dialog).getByLabelText(/Tax number/), {
      target: { value: "7654321" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add supplier" }));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(callTo(postMock.mock.calls, "/api/finance/suppliers")?.body).toEqual({
      supplier_name: "مؤسسة الحراسة",
      tax_id: "7654321",
    });
  });

  test("disables a supplier", async () => {
    const Page = await load();
    await renderFinance(<Page />);

    const row = (await screen.findByText("Amman Stationery Co.")).closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Disable" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(callTo(patchMock.mock.calls, "/api/finance/suppliers/{supplierId}")).toEqual({
      params: { path: { supplierId: SUPPLIERS[1]!.id } },
      body: { disabled: true },
    });
  });

  test("a viewer without billing:update sees the list but cannot change it", async () => {
    const Page = await load();
    await renderFinance(<Page />, { roles: ["SUPPORT_AGENT"] });

    await screen.findByText("Amman Stationery Co.");
    expect(screen.queryByRole("button", { name: "Add supplier" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disable" })).toBeNull();
  });

  test("a finance system that needs an update says so in plain words", async () => {
    postMock.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          status: 503,
          title: "Service Unavailable",
          code: "ERPNEXT_SETUP_OUTDATED",
          detail: "Your finance system needs an update before you can do this.",
          instance: null,
          type: null,
          request_id: null,
          problem: null,
        }),
      ),
    );
    const Page = await load();
    await renderFinance(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "Add supplier" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a supplier" });
    fireEvent.change(within(dialog).getByLabelText(/Supplier name/), {
      target: { value: "مؤسسة الحراسة" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add supplier" }));

    expect(
      await screen.findByText(
        "Your finance system needs an update before you can add suppliers. Contact Studafy support.",
      ),
    ).toBeTruthy();
    // The dialog stays open with what was typed.
    expect(screen.getByRole("dialog", { name: "Add a supplier" })).toBeTruthy();
  });
});
