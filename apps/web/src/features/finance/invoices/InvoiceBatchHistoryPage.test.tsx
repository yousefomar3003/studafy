import { cleanup, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

const BATCH = {
  id: "batch-1",
  school_id: "school-1",
  created_by: "user-1",
  status: "completed",
  fee_structure_erpnext_name: "FS-2026-0001",
  fee_structure_title: "Grade 5 tuition",
  period_title: "Term 1",
  due_date: null,
  target_class_ids: null,
  target_grades: null,
  target_sections: null,
  total_count: 30,
  succeeded_count: 28,
  already_existed_count: 0,
  failed_count: 2,
  created_at: "2026-09-01T08:00:00.000Z",
  updated_at: "2026-09-01T08:05:00.000Z",
  completed_at: "2026-09-01T08:05:00.000Z",
};

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve({
    data:
      path === "/api/finance/invoices/batches"
        ? {
            invoice_batches: [
              BATCH,
              {
                ...BATCH,
                id: "batch-2",
                period_title: "Term 2",
                fee_structure_erpnext_name: "FS-UNCACHED",
                fee_structure_title: null,
                target_grades: [{ id: "grade-5", name: "Grade 5", name_ar: null }],
                target_sections: [
                  {
                    id: "section-6a",
                    name: "A",
                    name_ar: null,
                    grade_name: "Grade 6",
                    grade_name_ar: null,
                  },
                ],
              },
            ],
            next_cursor: null,
          }
        : undefined,
  }),
);

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: mock() } }));

afterEach(() => {
  cleanup();
  getMock.mockClear();
});

describe("InvoiceBatchHistoryPage", () => {
  test("lists past runs with their results, each opening its own page", async () => {
    const Page = (await import("./InvoiceBatchHistoryPage")).default;
    await renderFinance(<Page />);

    expect(await screen.findByText("Term 1")).toBeTruthy();
    expect(screen.getAllByText("28 of 30 billed · 2 failed")).toHaveLength(2);
    // The structure's own name, and ERPNext's document name only when the title is not known.
    expect(screen.getByText("Grade 5 tuition")).toBeTruthy();
    expect(screen.queryByText("FS-2026-0001")).toBeNull();
    expect(screen.getByText("FS-UNCACHED")).toBeTruthy();
    // Who each run billed: grades and sections by name; a whole-school run stores no target.
    expect(screen.getByText("Grades: Grade 5 · Sections: Grade 6 A")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    const link = screen
      .getAllByRole("link")
      .find((a) => a.getAttribute("href")?.endsWith("/batch-1"));
    expect(link?.getAttribute("href")).toBe("/portal/finance/invoices/batches/batch-1");
  });
});
