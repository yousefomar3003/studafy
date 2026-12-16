import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

/**
 * Interaction coverage for the fee structure builder: build a structure's components, see the
 * invoice preview, then create it. `preview.test.ts` covers the preview math in isolation; this
 * exercises it wired into the actual form and API calls.
 */

const YEAR = {
  id: "year-1",
  school_id: "school-1",
  code: "2025-2026",
  name: "2025-2026",
  starts_on: "2025-09-01",
  ends_on: "2026-06-30",
  status: "active" as const,
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
};

interface State {
  feeStructures: Record<string, unknown>[];
}

function freshState(): State {
  return { feeStructures: [] };
}

let state = freshState();

function getMockImplementation(
  path: string,
  _init?: { params?: { query?: Record<string, unknown> } },
) {
  if (path === "/api/academics/years") {
    return Promise.resolve<unknown>({ data: { academic_years: [YEAR], total: 1 } });
  }
  if (path === "/api/finance/fee-structures") {
    return Promise.resolve<unknown>({
      data: { fee_structures: state.feeStructures, total: state.feeStructures.length },
    });
  }
  if (path === "/api/academics/grade-levels") {
    return Promise.resolve<unknown>({
      data: {
        grade_levels: [
          {
            id: "grade-5",
            school_id: "school-1",
            name: "Grade 5",
            sort_order: 5,
            archived_at: null,
          },
        ],
        total: 1,
      },
    });
  }
  if (path === "/api/finance/fee-categories") {
    return Promise.resolve<unknown>({ data: { fee_categories: [{ name: "Tuition" }] } });
  }
  if (path === "/api/finance/fee-structures/{feeStructureId}/students") {
    return Promise.resolve<unknown>({ data: { students: [] } });
  }
  if (path === "/api/finance/students") {
    return Promise.resolve<unknown>({
      data: { students: [{ id: "student-1", name: "Lina Haddad", admission_number: "A-100" }] },
    });
  }
  if (path === "/api/finance/scholarship-awards") {
    return Promise.resolve<unknown>({
      data: {
        awards: [
          {
            id: "award-1",
            scholarship_name: "Merit",
            scholarship_is_active: true,
            discount_type: "percentage",
            percentage: "25.00",
            amount: null,
            currency: null,
            fee_category: "Tuition",
            status: "approved",
          },
        ],
        total: 1,
      },
    });
  }
  throw new Error(`Unhandled GET ${path}`);
}

function postMockImplementation(path: string, init?: { body?: Record<string, unknown> }) {
  if (path === "/api/finance/fee-structures") {
    const body = init?.body ?? {};
    const structure = {
      erpnext_name: "FS-2026-0001",
      school_id: "school-1",
      academic_year_id: body.academic_year_id ?? null,
      program: body.program ?? null,
      title: body.title,
      total_amount: "1000.000",
      total_amount_minor: 1000000,
      currency: body.currency ?? "JOD",
      currency_minor_unit: 3,
      erpnext_status: "draft",
      is_active: true,
      last_synced_at: "2026-08-16T00:00:00.000Z",
    };
    state.feeStructures = [structure];
    return Promise.resolve<unknown>({ data: structure });
  }
  if (path === "/api/finance/fee-structures/{feeStructureId}/cancel") {
    const cancelled = { ...state.feeStructures[0]!, erpnext_status: "cancelled" };
    state.feeStructures = [cancelled];
    return Promise.resolve<unknown>({ data: cancelled });
  }
  if (path === "/api/finance/fee-structures/{feeStructureId}/publish") {
    const published = { ...state.feeStructures[0]!, erpnext_status: "submitted" };
    state.feeStructures = [published];
    return Promise.resolve<unknown>({ data: published });
  }
  throw new Error(`Unhandled POST ${path}`);
}

const getMock = mock(getMockImplementation);
const postMock = mock(postMockImplementation);
const deleteMock = mock((_path: string, _init?: unknown) => {
  state.feeStructures = [];
  return Promise.resolve<unknown>({ data: undefined });
});
const patchMock = mock((_path: string, _init?: unknown) => Promise.resolve<unknown>({ data: {} }));
const putMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { students: [] } }),
);

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock, PUT: putMock, DELETE: deleteMock },
}));

const loadPage = async (): Promise<ComponentType> =>
  (await import("./FeeStructureBuilderPage")).default;

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAsFinance(Page: ComponentType) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: ["FINANCE"] }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter>
            <Page />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  state = freshState();
  getMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
  deleteMock.mockClear();
});

function structureWithStatus(erpnext_status: string) {
  return {
    erpnext_name: "FS-2026-0001",
    school_id: "school-1",
    academic_year_id: "year-1",
    program: null,
    title: "sabloosh",
    total_amount: "900.000",
    total_amount_minor: 900000,
    currency: "JOD",
    currency_minor_unit: 3,
    erpnext_status,
    is_active: true,
    last_synced_at: "2026-08-16T00:00:00.000Z",
  };
}

describe("FeeStructureBuilderPage", () => {
  test("builds components, previews the full-price invoice, and creates it", async () => {
    await renderAsFinance(await loadPage());

    await screen.findByText("No fee structures yet for this filter.");

    // --- Fill in metadata ---
    fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
      target: { value: "Grade 5 Fees" },
    });

    // --- Compose the one starting component row ---
    fireEvent.change(screen.getByLabelText("Fee category", { exact: false }), {
      target: { value: "Tuition" },
    });
    fireEvent.change(screen.getByLabelText("Amount", { exact: false }), {
      target: { value: "1000" },
    });

    await screen.findByText("Subtotal: 1000.000 JOD");

    // --- For a grade, picked from the school's grades rather than typed ---
    fireEvent.click(screen.getByRole("combobox", { name: "Grade" }));
    fireEvent.click(await screen.findByRole("option", { name: "Grade 5" }));

    // No scholarships or discounts: the previewed invoice is the components at full price.
    await waitFor(() => {
      const totalRow = screen.getByText("Total").closest("tr");
      expect(totalRow?.textContent).toMatch(/1,000\.000\sJOD/);
    });
    expect(screen.queryByLabelText("Sample student", { exact: false })).toBeNull();

    // --- Create it ---
    fireEvent.click(screen.getByRole("button", { name: "Create fee structure" }));

    await waitFor(() => {
      const call = postMock.mock.calls.find(([path]) => path === "/api/finance/fee-structures");
      expect(call).toBeDefined();
    });
    const [, createInit] = postMock.mock.calls.find(
      ([path]) => path === "/api/finance/fee-structures",
    )!;
    expect((createInit as { body: Record<string, unknown> }).body).toMatchObject({
      title: "Grade 5 Fees",
      grade_level_id: "grade-5",
      currency: "JOD",
      components: [{ fee_category: "Tuition", amount: 1000 }],
    });

    await screen.findByText("Grade 5 Fees", { selector: "button" });
  });

  test("shows an inline error instead of submitting when no components are filled in", async () => {
    await renderAsFinance(await loadPage());
    await screen.findByText("No fee structures yet for this filter.");

    fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
      target: { value: "Empty structure" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create fee structure" }));

    await screen.findByRole("alert");
    expect(postMock.mock.calls.some(([path]) => path === "/api/finance/fee-structures")).toBe(
      false,
    );
  });

  test("picking a student names the structure, previews their scholarships, and saves them", async () => {
    await renderAsFinance(await loadPage());
    await screen.findByText("No fee structures yet for this filter.");

    fireEvent.click(screen.getByRole("combobox", { name: "Student (optional)" }));
    fireEvent.click(await screen.findByRole("option", { name: "Lina Haddad" }));

    // The structure is named after its student.
    expect((screen.getByLabelText("Title", { exact: false }) as HTMLInputElement).value).toBe(
      "Lina Haddad",
    );

    fireEvent.change(screen.getByLabelText("Fee category", { exact: false }), {
      target: { value: "Tuition" },
    });
    fireEvent.change(screen.getByLabelText("Amount", { exact: false }), {
      target: { value: "1000" },
    });

    // Their 25% Tuition scholarship comes off the preview.
    const discountRow = (await screen.findByText("Scholarships (Merit)")).closest("tr");
    expect(discountRow?.textContent).toMatch(/250\.000\sJOD/);
    const studentTotal = screen.getByText("Total for Lina Haddad").closest("tr");
    expect(studentTotal?.textContent).toMatch(/750\.000\sJOD/);

    fireEvent.click(screen.getByRole("button", { name: "Create fee structure" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    expect(putMock).toHaveBeenCalledWith("/api/finance/fee-structures/{feeStructureId}/students", {
      params: { path: { feeStructureId: "FS-2026-0001" } },
      body: { student_ids: ["student-1"] },
    });
  });

  test("a draft is published only after confirming", async () => {
    state.feeStructures = [
      {
        erpnext_name: "FS-2026-0001",
        school_id: "school-1",
        academic_year_id: "year-1",
        program: "Grade 5",
        title: "Grade 5 Fees",
        total_amount: "1000.000",
        total_amount_minor: 1000000,
        currency: "JOD",
        currency_minor_unit: 3,
        erpnext_status: "draft",
        is_active: true,
        last_synced_at: "2026-08-16T00:00:00.000Z",
      },
    ];
    await renderAsFinance(await loadPage());
    fireEvent.click(await screen.findByText("Grade 5 Fees", { selector: "button" }));

    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(screen.getByText(/can no longer be changed/)).toBeTruthy();
    expect(postMock.mock.calls.some(([path]) => path.endsWith("/publish"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Publish structure" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/finance/fee-structures/{feeStructureId}/publish",
        {
          params: { path: { feeStructureId: "FS-2026-0001" } },
        },
      ),
    );
    await screen.findByText("Published “Grade 5 Fees”");
  });

  test("a draft is deleted from the list only after confirming", async () => {
    state.feeStructures = [structureWithStatus("draft")];
    await renderAsFinance(await loadPage());

    fireEvent.click(await screen.findByRole("button", { name: "Delete sabloosh" }));
    expect(screen.getByText(/removed for good/)).toBeTruthy();
    expect(deleteMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith("/api/finance/fee-structures/{feeStructureId}", {
        params: { path: { feeStructureId: "FS-2026-0001" } },
      }),
    );
    await screen.findByText("sabloosh was deleted.");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Delete sabloosh" })).toBeNull(),
    );
  });

  test("a published structure is cancelled, not deleted, after confirming", async () => {
    state.feeStructures = [structureWithStatus("submitted")];
    await renderAsFinance(await loadPage());

    expect(screen.queryByRole("button", { name: "Delete sabloosh" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel sabloosh" }));
    expect(screen.getByText(/Invoices already made from it stay/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel fee structure" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/finance/fee-structures/{feeStructureId}/cancel", {
        params: { path: { feeStructureId: "FS-2026-0001" } },
      }),
    );
    await screen.findByText("sabloosh was cancelled.");
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
