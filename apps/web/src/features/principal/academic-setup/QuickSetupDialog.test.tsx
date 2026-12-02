import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { expectNoA11yViolations } from "../../../lib/test/axe";

import type { SetupContext } from "./context";
import type { QuickSetupPlan } from "./mutations";

/**
 * The school quick setup: pick grades, sections and subjects, preview what would
 * be created and what already exists, then create — nothing is sent to apply before the preview.
 */

const PLAN: QuickSetupPlan = {
  setup_id: "jordan_private",
  setup_name: "School quick setup",
  academic_year_id: "year-1",
  academic_year_name: "2026-2027",
  locale: "en",
  applied: false,
  terms: { action: "create", names: ["First semester", "Second semester"] },
  scale: { action: "create", name: "National percentage" },
  grades: [
    {
      key: "g4",
      name: "Grade 4",
      grade_level_id: null,
      action: "create",
      grading: "marks",
      program: "create",
      sections: { existing: [], create: ["A", "B"] },
      subjects: [
        {
          key: "mathematics",
          name: "Mathematics",
          catalog: "create",
          action: "create",
          requirement: "mandatory",
          error: null,
        },
      ],
    },
    {
      key: "g5",
      name: "Grade 5",
      grade_level_id: "grade-5",
      action: "reuse",
      grading: "marks",
      program: "keep",
      sections: { existing: ["1"], create: [] },
      subjects: [
        {
          key: "islamic_education",
          name: "Islamic Education",
          catalog: "reuse",
          action: "keep",
          requirement: "elective",
          error: null,
        },
      ],
    },
  ],
  totals: { grades: 1, sections: 2, catalog_subjects: 1, grade_subjects: 1 },
};

const postMock = mock((path: string, _init?: unknown) =>
  Promise.resolve<unknown>({
    data: path.endsWith("/apply") ? { ...PLAN, applied: true } : PLAN,
  }),
);
mock.module("../../../lib/api", () => ({
  api: { GET: mock(), POST: postMock, PUT: mock(), DELETE: mock() },
}));

const CTX = {
  year: { id: "year-1", name: "2026-2027" },
  years: [],
  overview: undefined,
  status: "draft",
  configEditable: true,
  can: { manage: true, finalize: true, certify: true, review: true, reportNotes: true },
  search: "?year=year-1",
} as unknown as SetupContext;

async function renderDialog() {
  const { QuickSetupDialog } = await import("./QuickSetupDialog");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <QuickSetupDialog ctx={CTX} onClose={mock()} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  postMock.mockClear();
});

interface Body {
  grades: { key: string; sections: number }[];
  subjects: string[];
}
const sentBody = (call: number) => (postMock.mock.calls.at(call)![1] as { body: Body }).body;

describe("QuickSetupDialog", () => {
  test("starts with every grade, the usual subjects and the default weights", async () => {
    await renderDialog();

    expect(screen.getByRole("checkbox", { name: "KG1" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "Grade 12" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "Physics (Grade 9–Grade 12)" })).toHaveProperty(
      "checked",
      true,
    );
    // A subject that skips grades lists each run of grades it is studied in.
    expect(
      screen.getByRole("checkbox", { name: "History (Grade 9–Grade 10, Grade 12)" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("checkbox", {
        name: "Computer and Digital Skills (Grade 1–Grade 10, Grade 12)",
      }),
    ).toBeTruthy();
    // Optional subjects start unticked.
    expect(screen.getByRole("checkbox", { name: "French (Grade 1–Grade 12)" })).toHaveProperty(
      "checked",
      false,
    );
    expect(
      screen.getByText(
        /First exam 20% · Second exam 20% · Participation, homework and projects 20% · Final exam 40%/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Excellent · Very good · Good · Needs support/)).toBeTruthy();
    expect(screen.getByText(/nothing you already set up is changed/)).toBeTruthy();
  });

  test("previews the chosen grades and sections, then creates only after confirming", async () => {
    await renderDialog();

    // Only Grade 4, with two sections, and without Art.
    for (const grade of ["KG1", "KG2", ...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`)]) {
      if (grade !== "Grade 4") fireEvent.click(screen.getByRole("checkbox", { name: grade }));
    }
    fireEvent.change(screen.getByRole("spinbutton", { name: "Sections in Grade 4" }), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Art (KG1–Grade 10)" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0]![0]).toBe("/api/grading/years/{yearId}/quick-setup/preview");
    expect(sentBody(0).grades).toEqual([{ key: "g4", sections: 2 }]);
    expect(sentBody(0).subjects).not.toContain("art");
    expect(sentBody(0).subjects).toContain("mathematics");

    expect(
      await screen.findByText("To create — grades: 1 · sections: 2 · grade subjects: 1."),
    ).toBeTruthy();
    expect(
      screen.getByText(/Creates two semesters: First semester · Second semester/),
    ).toBeTruthy();
    expect(screen.getByText("Adds sections A · B.")).toBeTruthy();
    expect(screen.getByText("Keeps the grade's own grading settings.")).toBeTruthy();
    expect(screen.getByText("Elective")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(2));
    expect(postMock.mock.calls[1]![0]).toBe("/api/grading/years/{yearId}/quick-setup/apply");
    expect(sentBody(1)).toEqual(sentBody(0));
    expect(await screen.findByText(/Your school is set up/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  test("has no accessibility violations", async () => {
    const { baseElement } = await renderDialog();
    await expectNoA11yViolations(baseElement);
  });
});
