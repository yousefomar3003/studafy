import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import type { ComponentType } from "react";

const FEE_STRUCTURE = {
  erpnext_name: "FS-2026-0001",
  school_id: "school-1",
  academic_year_id: "year-1",
  program: "Grade 5",
  title: "Grade 5 Fees",
  total_amount: "1000.000",
  total_amount_minor: 1000000,
  currency: "JOD",
  currency_minor_unit: 3,
  erpnext_status: "submitted",
  is_active: true,
  last_synced_at: "2026-08-01T00:00:00.000Z",
};

const CREATED_BATCH = {
  id: "batch-1",
  school_id: "school-1",
  created_by: "user-1",
  status: "pending",
  fee_structure_erpnext_name: "FS-2026-0001",
  period_title: "Spring 2026 Term 1",
  due_date: null,
  target_class_ids: null,
  total_count: 2,
  succeeded_count: 0,
  already_existed_count: 0,
  failed_count: 0,
  created_at: "2026-08-19T00:00:00.000Z",
  updated_at: "2026-08-19T00:00:00.000Z",
  completed_at: null,
};

const GRADES = [
  {
    id: "grade-5",
    name: "Grade 5",
    name_ar: "الصف الخامس",
    sections: [
      { id: "section-5a", name: "A", name_ar: "أ" },
      { id: "section-5b", name: "B", name_ar: "ب" },
    ],
  },
  {
    id: "grade-6",
    name: "Grade 6",
    name_ar: "الصف السادس",
    sections: [{ id: "section-6a", name: "A", name_ar: "أ" }],
  },
];

const COMPLETED_BATCH = {
  ...CREATED_BATCH,
  status: "completed",
  succeeded_count: 2,
  completed_at: "2026-08-19T00:01:00.000Z",
};

const ITEMS_RESPONSE = {
  items: [
    {
      id: "item-1",
      batch_id: "batch-1",
      student_id: "student-1",
      student_name: "Layla Haddad",
      admission_number: "ADM-001",
      status: "succeeded",
      erpnext_docname: "ACC-SINV-2026-00001",
      error_message: null,
      created_at: "2026-08-19T00:00:30.000Z",
      updated_at: "2026-08-19T00:00:30.000Z",
    },
  ],
  next_cursor: null,
};

const getMock = mock((path: string) => {
  if (path === "/api/finance/fee-structures") {
    return Promise.resolve({ data: { fee_structures: [FEE_STRUCTURE], total: 1 } });
  }
  if (path === "/api/finance/class-options") {
    return Promise.resolve({ data: { grades: GRADES } });
  }
  // The progress panel's first poll already sees the batch completed — this test covers the
  // form -> progress state transition and the terminal-state rendering, not the 3s polling
  // interval itself.
  if (path === "/api/finance/invoices/batches/{batchId}") {
    return Promise.resolve({ data: COMPLETED_BATCH });
  }
  if (path === "/api/finance/invoices/batches/{batchId}/items") {
    return Promise.resolve({ data: ITEMS_RESPONSE });
  }
  if (path === "/api/finance/students") {
    return Promise.resolve({
      data: {
        students: [
          { id: "student-1", name: "Layla Haddad", admission_number: "ADM-001" },
          { id: "student-2", name: "Omar Saleh", admission_number: "ADM-002" },
        ],
      },
    });
  }
  return Promise.resolve({ data: undefined });
});

const ALL_LINKED = {
  total_count: 2,
  unlinked_count: 0,
  unlinked_students: [],
  pending_scholarship_award_count: 0,
  pending_scholarship_student_count: 0,
};

/** What the preflight answers; a test with unlinked targets swaps it. */
let preflightResult: Record<string, unknown> = ALL_LINKED;

const postMock = mock((path: string, _init?: { body: Record<string, unknown> }) => {
  if (path === "/api/finance/invoices/batches/preflight") {
    return Promise.resolve({ data: preflightResult });
  }
  if (path === "/api/finance/invoices/batches") {
    return Promise.resolve({ data: CREATED_BATCH });
  }
  return Promise.resolve({ data: undefined });
});

/** The bodies sent to one POST path, in order. */
function postedTo(path: string): Record<string, unknown>[] {
  return (postMock.mock.calls as [string, { body: Record<string, unknown> }][])
    .filter(([called]) => called === path)
    .map(([, init]) => init.body);
}

async function fillForm() {
  await screen.findByText("Grade 5 Fees (1000.000 JOD)");
  fireEvent.click(screen.getByRole("combobox", { name: "Fee structure" }));
  fireEvent.click(screen.getByRole("option", { name: "Grade 5 Fees (1000.000 JOD)" }));
  fireEvent.change(screen.getByLabelText(/^Period title/), {
    target: { value: "Spring 2026 Term 1" },
  });
}

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async (): Promise<ComponentType> => (await import("./InvoiceBatchPage")).default;

function renderPage(Page: ComponentType, url = "/portal/finance/invoices/batches/new") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <Page />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  preflightResult = ALL_LINKED;
  getMock.mockClear();
  postMock.mockClear();
});

describe("InvoiceBatchPage", () => {
  test("submitting the form starts a batch and shows its completed progress", async () => {
    renderPage(await loadPage());

    await screen.findByText("Grade 5 Fees (1000.000 JOD)");

    fireEvent.click(screen.getByRole("combobox", { name: "Fee structure" }));
    fireEvent.click(screen.getByRole("option", { name: "Grade 5 Fees (1000.000 JOD)" }));

    fireEvent.change(screen.getByLabelText(/^Period title/), {
      target: { value: "Spring 2026 Term 1" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    expect(await screen.findByText(/Completed — Spring 2026 Term 1/)).toBeTruthy();
    // Everyone has a family, so the preflight raises no warning and the batch starts straight away.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(postedTo("/api/finance/invoices/batches/preflight")).toEqual([
      {
        target_grade_level_ids: undefined,
        target_section_ids: undefined,
        target_student_ids: undefined,
      },
    ]);
    const created = postedTo("/api/finance/invoices/batches");
    expect(created.length).toBe(1);
    expect(created[0]).toEqual({
      fee_structure_erpnext_name: "FS-2026-0001",
      period_title: "Spring 2026 Term 1",
      due_date: undefined,
      target_student_ids: undefined,
    });
    expect("target_class_ids" in created[0]!).toBe(false);

    // Terminal-state summary and per-row results.
    const totalStat = screen.getByText("Total").closest("div") as HTMLElement;
    expect(within(totalStat).getByText("2")).toBeTruthy();
    await screen.findByText("Layla Haddad");
    await screen.findByText("ACC-SINV-2026-00001");
    expect(screen.getByRole("button", { name: "Start another batch" })).toBeTruthy();
  });

  test("bills hand-picked students, with the structure preselected from the builder's link", async () => {
    renderPage(await loadPage(), "/portal/finance/invoices/batches/new?feeStructure=FS-2026-0001");

    // Preselected: the select already shows the structure.
    expect((await screen.findByRole("combobox", { name: "Fee structure" })).textContent).toContain(
      "Grade 5 Fees (1000.000 JOD)",
    );
    fireEvent.change(screen.getByLabelText(/^Period title/), { target: { value: "Term 2" } });
    fireEvent.click(screen.getByRole("radio", { name: "Specific students" }));

    // Open the list and pick two students; typing a name narrows the list.
    const field = screen.getByRole("combobox", { name: "Students to bill" });
    fireEvent.click(field);
    fireEvent.click(await screen.findByRole("option", { name: "Layla Haddad" }));
    fireEvent.change(field, { target: { value: "Omar" } });
    fireEvent.click(await screen.findByRole("option", { name: "Omar Saleh" }));

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    await screen.findByText(/Completed/);
    expect(postedTo("/api/finance/invoices/batches")[0]).toMatchObject({
      fee_structure_erpnext_name: "FS-2026-0001",
      period_title: "Term 2",
      target_student_ids: ["student-1", "student-2"],
    });
  });

  test("bills chosen grades and sections, from finance's own grade list", async () => {
    preflightResult = { total_count: 3, unlinked_count: 0, unlinked_students: [] };
    renderPage(await loadPage());
    await fillForm();

    fireEvent.click(screen.getByRole("radio", { name: "Chosen grades or sections" }));
    const picker = await screen.findByRole("group", { name: "Grades and sections" });

    // A whole grade ticks and locks its sections; a single section of another grade adds to it.
    fireEvent.click(await within(picker).findByRole("checkbox", { name: "All of Grade 5" }));
    const fiveB = within(picker).getByRole("checkbox", {
      name: "Grade 5, section B",
    }) as HTMLInputElement;
    expect(fiveB.checked).toBe(true);
    expect(fiveB.disabled).toBe(true);
    fireEvent.click(within(picker).getByRole("checkbox", { name: "Grade 6, section A" }));

    // How many the choice bills, from the batch's own preview.
    expect(await within(picker).findByText("3 students will be billed.")).toBeTruthy();
    expect(postedTo("/api/finance/invoices/batches/preflight").at(-1)).toEqual({
      target_grade_level_ids: ["grade-5"],
      target_section_ids: ["section-6a"],
    });

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    await screen.findByText(/Completed/);
    expect(postedTo("/api/finance/invoices/batches")[0]).toMatchObject({
      target_grade_level_ids: ["grade-5"],
      target_section_ids: ["section-6a"],
    });
    expect("target_class_ids" in postedTo("/api/finance/invoices/batches")[0]!).toBe(false);
    // Finance holds no academics read: the teaching-class list is never asked for.
    const paths = (getMock.mock.calls as [string][]).map(([path]) => path);
    expect(paths).toContain("/api/finance/class-options");
    expect(paths).not.toContain("/api/academics/classes");
  });

  test("unticking a whole grade frees its sections to be chosen one by one", async () => {
    renderPage(await loadPage());
    await fillForm();
    fireEvent.click(screen.getByRole("radio", { name: "Chosen grades or sections" }));
    const picker = await screen.findByRole("group", { name: "Grades and sections" });
    const start = screen.getByRole("button", { name: "Start batch" }) as HTMLButtonElement;
    // Nothing chosen yet: nothing to bill.
    expect(start.disabled).toBe(true);

    const whole = await within(picker).findByRole("checkbox", { name: "All of Grade 5" });
    fireEvent.click(whole);
    fireEvent.click(whole);
    const fiveA = within(picker).getByRole("checkbox", {
      name: "Grade 5, section A",
    }) as HTMLInputElement;
    expect(fiveA.checked).toBe(false);
    expect(fiveA.disabled).toBe(false);
    fireEvent.click(fiveA);
    expect(start.disabled).toBe(false);
    expect(await within(picker).findByText("2 students will be billed.")).toBeTruthy();
  });

  test("warns who has no family before starting, and starts the batch on confirm", async () => {
    preflightResult = {
      total_count: 2,
      unlinked_count: 1,
      unlinked_students: [{ id: "student-2", name: "Omar Saleh", admission_number: "ADM-002" }],
    };
    renderPage(await loadPage());
    await fillForm();

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Some students in this batch have no family",
    });
    expect(
      within(dialog).getByText("1 of the 2 students to bill has no guardian linked."),
    ).toBeTruthy();
    expect(within(dialog).getByText(/no sibling discount/)).toBeTruthy();
    const listed = within(dialog).getByRole("list", { name: "Students with no guardian" });
    expect(within(listed).getByText("Omar Saleh")).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "Review unlinked students" }).getAttribute("href"),
    ).toBe("/portal/finance/families/unlinked");
    // A warning, not yet a batch.
    expect(postedTo("/api/finance/invoices/batches")).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Generate anyway" }));

    expect(await screen.findByText(/Completed — Spring 2026 Term 1/)).toBeTruthy();
    expect(postedTo("/api/finance/invoices/batches").length).toBe(1);
  });

  test("going back from the warning starts nothing", async () => {
    preflightResult = {
      total_count: 2,
      unlinked_count: 2,
      unlinked_students: [
        { id: "student-1", name: "Layla Haddad", admission_number: "ADM-001" },
        { id: "student-2", name: "Omar Saleh", admission_number: "ADM-002" },
      ],
    };
    renderPage(await loadPage());
    await fillForm();

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Some students in this batch have no family",
    });
    expect(
      within(dialog).getByText("2 of the 2 students to bill have no guardian linked."),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Go back" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(postedTo("/api/finance/invoices/batches")).toEqual([]);
    expect(screen.getByRole("button", { name: "Start batch" })).toBeTruthy();
  });

  test("warns that scholarship awards still wait for approval, with where to approve them", async () => {
    preflightResult = {
      ...ALL_LINKED,
      pending_scholarship_award_count: 3,
      pending_scholarship_student_count: 2,
    };
    renderPage(await loadPage());
    await fillForm();

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Some scholarships are not approved yet",
    });
    expect(
      within(dialog).getByText(
        "3 scholarship awards wait for the school admin's approval; those students would be billed without the discount.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("link", { name: "Review awards waiting for approval" })
        .getAttribute("href"),
    ).toBe("/portal/finance/scholarships?status=pending_approval");
    // Not the family warning.
    expect(within(dialog).queryByRole("list", { name: "Students with no guardian" })).toBeNull();
    expect(postedTo("/api/finance/invoices/batches")).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Generate anyway" }));
    expect(await screen.findByText(/Completed — Spring 2026 Term 1/)).toBeTruthy();
    expect(postedTo("/api/finance/invoices/batches").length).toBe(1);
  });

  test("shows both warnings together when both apply", async () => {
    preflightResult = {
      total_count: 2,
      unlinked_count: 1,
      unlinked_students: [{ id: "student-2", name: "Omar Saleh", admission_number: "ADM-002" }],
      pending_scholarship_award_count: 1,
      pending_scholarship_student_count: 1,
    };
    renderPage(await loadPage());
    await fillForm();

    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));

    const dialog = await screen.findByRole("dialog", { name: "Check this batch before you start" });
    const family = within(dialog).getByRole("region", {
      name: "Some students in this batch have no family",
    });
    expect(within(family).getByText("Omar Saleh")).toBeTruthy();
    expect(
      within(family).getByRole("link", { name: "Review unlinked students" }).getAttribute("href"),
    ).toBe("/portal/finance/families/unlinked");
    const scholarships = within(dialog).getByRole("region", {
      name: "Some scholarships are not approved yet",
    });
    expect(
      within(scholarships).getByText(
        "1 scholarship award waits for the school admin's approval; that student would be billed without the discount.",
      ),
    ).toBeTruthy();
  });
});
