import { DATE_FILTER_SETTLE_MS } from "@studafy/ui";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const INVOICE = {
  id: "invoice-1",
  erpnext_docname: "ACC-SINV-0001",
  student_id: "student-1",
  student_name: "Omar Saleh",
  admission_number: "A-001",
  family_id: null,
  family_name: null,
  erpnext_status: "submitted",
  total_amount: "250.000",
  outstanding_amount: "250.000",
  currency: "JOD",
  issued_date: "2026-10-01",
  due_date: "2026-10-31",
};

const CLASS_OPTIONS = {
  grades: [
    {
      id: "grade-1",
      name: "Grade 1",
      name_ar: "الصف الأول",
      sections: [
        { id: "section-a", name: "A", name_ar: "أ" },
        { id: "section-b", name: "B", name_ar: "ب" },
      ],
    },
  ],
};

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/invoices"
        ? { invoices: [INVOICE], next_cursor: null }
        : path === "/api/finance/class-options"
          ? CLASS_OPTIONS
          : undefined,
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock } }));

const loadPage = async () => (await import("./InvoiceListPage")).default;

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

function listQueries(): Record<string, unknown>[] {
  return getMock.mock.calls
    .filter(([path]) => path === "/api/finance/invoices")
    .map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query);
}

describe("InvoiceListPage", () => {
  test("typing an issue date reloads the list once, and clearing it reloads at once", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);
    await screen.findByText("ACC-SINV-0001");
    const before = listQueries().length;
    const issuedFrom = screen.getByLabelText("Issued from");

    // What the browser reports while the year is typed one digit at a time.
    for (const value of ["0002-10-01", "0020-10-01", "0202-10-01", "2026-10-01"]) {
      fireEvent.change(issuedFrom, { target: { value } });
    }
    await waitFor(() => expect(listQueries()).toHaveLength(before + 1));
    await new Promise((resolve) => setTimeout(resolve, DATE_FILTER_SETTLE_MS));
    expect(listQueries()).toHaveLength(before + 1);
    expect(listQueries().at(-1)).toMatchObject({ issued_from: "2026-10-01" });

    fireEvent.change(issuedFrom, { target: { value: "" } });
    await waitFor(() => expect(listQueries()).toHaveLength(before + 2));
    expect(listQueries().at(-1)?.issued_from).toBeUndefined();
  });

  test("filters by payment status, grade and section", async () => {
    const Page = await loadPage();
    await renderFinance(<Page />);
    await screen.findByText("ACC-SINV-0001");

    fireEvent.click(screen.getByRole("combobox", { name: "Payment status" }));
    fireEvent.click(await screen.findByRole("option", { name: "Overdue" }));
    await waitFor(() => expect(listQueries().at(-1)).toMatchObject({ payment_state: "overdue" }));

    fireEvent.click(screen.getByRole("combobox", { name: "Grade" }));
    fireEvent.click(await screen.findByRole("option", { name: "Grade 1" }));
    await waitFor(() =>
      expect(listQueries().at(-1)).toMatchObject({
        payment_state: "overdue",
        grade_level_id: "grade-1",
      }),
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Section" }));
    fireEvent.click(await screen.findByRole("option", { name: "B" }));
    await waitFor(() =>
      expect(listQueries().at(-1)).toMatchObject({
        grade_level_id: "grade-1",
        section_id: "section-b",
      }),
    );
  });
});
