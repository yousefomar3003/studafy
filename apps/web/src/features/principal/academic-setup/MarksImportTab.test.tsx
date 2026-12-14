import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { createTestSessionStore } from "../../../lib/test/session";

import { fileToBase64 } from "./marks-import";

import type { ComponentType } from "react";

/**
 * Academic setup's "Import marks": choose a section, subject and term, download the template,
 * upload it, see every error and change, and save. Only for holders of grade:update.
 */

const STAMP = { created_at: "2026-08-01T00:00:00.000Z", updated_at: "2026-08-01T00:00:00.000Z" };
const YEAR = {
  id: "year-1",
  school_id: "school-1",
  code: "2026",
  name: "2026-2027",
  status: "active",
  starts_on: "2026-09-01",
  ends_on: "2027-06-30",
  ...STAMP,
};
const SECTION = {
  id: "sec-10c",
  school_id: "school-1",
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  name: "C",
  student_count: 2,
  ...STAMP,
};
const OVERVIEW = {
  year: { id: "year-1", code: "2026", name: "2026-2027", grading_config_status: "active" },
  grades: [],
  counts: {},
  issues: [],
};
const SECTION_SUBJECTS = {
  section: {
    id: "sec-10c",
    name: "C",
    academic_year_id: "year-1",
    grade_level_id: "grade-10",
    grade_level_name: "Grade 10",
  },
  subjects: [
    {
      subject_id: "sub-math",
      subject_code: "MATH",
      subject_name: "Mathematics",
      source: "inherited",
      config_id: "cfg-math",
    },
    {
      subject_id: "sub-art",
      subject_code: "ART",
      subject_name: "Art",
      source: "excluded",
      config_id: null,
    },
  ],
};
const MARK_SHEET = {
  terms: [
    { id: "term-1", name: "Term 1", sequence_number: 1, weight: 50 },
    { id: "term-2", name: "Term 2", sequence_number: 2, weight: 50 },
  ],
  assessments: [{ id: "as-quiz", term_id: "term-1", name: "Quiz 1", max_marks: 20 }],
};

const PREVIEW_BASE = {
  id: "imp-1",
  section_id: "sec-10c",
  subject_id: "sub-math",
  term_id: "term-1",
  status: "previewed",
  file_name: "marks-10c.xlsx",
  uploaded_by: "user-1",
  created_at: "2026-12-10T08:00:00.000Z",
  expires_at: "2026-12-11T08:00:00.000Z",
  confirmed_at: null,
  saved_count: null,
  assessments: [
    {
      id: "as-quiz",
      name: "Quiz 1",
      term_id: "term-1",
      max_marks: 20,
      column: "D",
      locked: false,
    },
  ],
  students: [
    {
      student_id: "stu-amal",
      name: "Amal Haddad",
      admission_number: "A-1",
      row: 2,
      changes: [
        {
          assessment_id: "as-quiz",
          cell: "D2",
          old_status: "graded",
          old_score: 15,
          old_descriptor_id: null,
          old_text: "15",
          new_status: "graded",
          new_score: 18,
          new_descriptor_id: null,
          new_text: "18",
        },
      ],
    },
    {
      student_id: "stu-badr",
      name: "Badr Nasser",
      admission_number: "A-2",
      row: 3,
      changes: [
        {
          assessment_id: "as-quiz",
          cell: "D3",
          old_status: null,
          old_score: null,
          old_descriptor_id: null,
          old_text: null,
          new_status: "absent",
          new_score: null,
          new_descriptor_id: null,
          new_text: "ABS",
        },
      ],
    },
  ],
};
const WITH_ERRORS = {
  ...PREVIEW_BASE,
  can_confirm: false,
  counts: { rows: 3, students_with_changes: 2, changes: 2, unchanged: 0, errors: 1 },
  issues: [
    {
      code: "score_above_max",
      row: 4,
      column: "D",
      cell: "D4",
      student_id: "stu-carim",
      assessment_id: "as-quiz",
      value: "25",
      message_en: "D4: 25 is above the maximum of 20 for Quiz 1.",
      message_ar: "D4: 25 أعلى من العلامة القصوى 20 في Quiz 1.",
    },
  ],
};
const CLEAN = {
  ...PREVIEW_BASE,
  id: "imp-2",
  can_confirm: true,
  counts: { rows: 2, students_with_changes: 2, changes: 2, unchanged: 0, errors: 0 },
  issues: [],
};

const GET_RESPONSES = new Map<string, unknown>(
  Object.entries({
    "/api/academics/years": { academic_years: [YEAR], total: 1 },
    "/api/grading/years/{yearId}/overview": OVERVIEW,
    "/api/academics/sections": { sections: [SECTION], total: 1 },
    "/api/grading/sections/{sectionId}/subjects": SECTION_SUBJECTS,
    "/api/grading/sections/{sectionId}/subjects/{subjectId}/marks": MARK_SHEET,
  }),
);
const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports/template") {
    return Promise.resolve<unknown>({
      data: new Blob(["xlsx"]),
      response: new Response(null, {
        headers: { "Content-Disposition": 'attachment; filename="marks-MATH-Grade-10-C.xlsx"' },
      }),
    });
  }
  return Promise.resolve<unknown>({ data: GET_RESPONSES.get(path) });
});
let nextPreview: unknown = WITH_ERRORS;
const postMock = mock((path: string, _init?: unknown) => {
  if (path.endsWith("/confirm")) {
    return Promise.resolve<unknown>({
      data: {
        saved: 2,
        import: { ...CLEAN, status: "confirmed", can_confirm: false, saved_count: 2 },
        sheet: MARK_SHEET,
      },
    });
  }
  return Promise.resolve<unknown>({ data: nextPreview });
});
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PUT: mock(), DELETE: mock() },
}));

async function renderPage(roles: string[], path = "import-marks") {
  const Page: ComponentType = (await import("./AcademicSetupPage")).default;
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/portal/principal/academic-setup/${path}?year=year-1`]}>
            <main>
              <Routes>
                <Route path="/portal/principal/academic-setup/*" element={<Page />} />
              </Routes>
            </main>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

async function choose(label: string, option: string) {
  const select = screen.getByRole("combobox", { name: label });
  await waitFor(() =>
    expect(select.hasAttribute("disabled") || select.getAttribute("aria-disabled") === "true").toBe(
      false,
    ),
  );
  fireEvent.click(select);
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

async function chooseTarget() {
  await choose("Section", "Grade 10 – C");
  await choose("Subject", "Mathematics");
  await choose("Term", "Term 1");
}

function uploadFile() {
  const input = screen.getByLabelText("Upload the filled-in template (.xlsx)");
  fireEvent.change(input, {
    target: { files: [new File(["PK-xlsx"], "marks-10c.xlsx", { type: "application/xlsx" })] },
  });
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  nextPreview = WITH_ERRORS;
});

describe("MarksImportTab", () => {
  test("only holders of grade:update see the tab", async () => {
    // The tab sits in the "Marks & results" menu of the section nav.
    await renderPage(["PRINCIPAL"], "");
    fireEvent.click(await screen.findByRole("button", { name: /Marks & results/ }));
    await screen.findByRole("link", { name: "Approvals" });
    expect(screen.queryByRole("link", { name: "Import marks" })).toBeNull();
    cleanup();
    await renderPage(["ORG_ADMIN"], "");
    fireEvent.click(await screen.findByRole("button", { name: /Marks & results/ }));
    expect(await screen.findByRole("link", { name: "Import marks" })).toBeTruthy();
  });

  test("downloads the template for the chosen section, subject and term", async () => {
    const created: Blob[] = [];
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob) => {
      created.push(blob);
      return "blob:marks";
    };
    URL.revokeObjectURL = () => undefined;
    try {
      await renderPage(["ORG_ADMIN"]);
      await screen.findByRole("heading", { name: "Import marks from Excel" });
      // An excluded subject is not offered.
      await choose("Section", "Grade 10 – C");
      await choose("Subject", "Mathematics");
      fireEvent.click(screen.getByRole("combobox", { name: "Subject" }));
      await screen.findByRole("option", { name: "Mathematics" });
      expect(screen.queryByRole("option", { name: "Art" })).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "Mathematics" }));
      // Term 2 has no assessments in this subject.
      await choose("Term", "Term 1");
      fireEvent.click(screen.getByRole("combobox", { name: "Term" }));
      await screen.findByRole("option", { name: "All terms" });
      expect(screen.queryByRole("option", { name: "Term 2" })).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "Term 1" }));

      fireEvent.click(screen.getByRole("button", { name: "Download template" }));
      await waitFor(() => expect(created).toHaveLength(1));
      const call = getMock.mock.calls.find(([path]) => path.endsWith("/mark-imports/template")) as [
        string,
        { params: unknown; parseAs: string },
      ];
      expect(call[1].parseAs).toBe("blob");
      expect(call[1].params).toEqual({
        path: { sectionId: "sec-10c", subjectId: "sub-math" },
        query: { term_id: "term-1", lang: "en" },
      });
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  test("shows the errors and changes; saving waits until the file is clean", async () => {
    const { container } = await renderPage(["ORG_ADMIN"]);
    await screen.findByRole("heading", { name: "Import marks from Excel" });
    await chooseTarget();
    uploadFile();

    const errors = await screen.findByRole("table", { name: "Errors to fix in the file" });
    expect(within(errors).getByText("D4")).toBeTruthy();
    expect(within(errors).getByText("D4: 25 is above the maximum of 20 for Quiz 1.")).toBeTruthy();
    const changes = screen.getByRole("table", { name: "Changes" });
    const amal = within(changes).getByText("Amal Haddad").closest("tr")!;
    expect(within(amal).getByText("15")).toBeTruthy();
    expect(within(amal).getByText("18")).toBeTruthy();
    const badr = within(changes).getByText("Badr Nasser").closest("tr")!;
    expect(within(badr).getByText("None")).toBeTruthy();
    expect(within(badr).getByText("Absent")).toBeTruthy();
    expect(screen.getByText("1 error")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save 2 marks" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await expectNoA11yViolations(container);

    const [path, init] = postMock.mock.calls[0] as [
      string,
      { params: unknown; body: { file_name: string; content_base64: string } },
    ];
    expect(path).toBe("/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports");
    expect(init.body.file_name).toBe("marks-10c.xlsx");
    expect(atob(init.body.content_base64)).toBe("PK-xlsx");

    // The fixed file uploads clean and is saved.
    nextPreview = CLEAN;
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    uploadFile();
    const save = await screen.findByRole("button", { name: "Save 2 marks" });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("table", { name: "Errors to fix in the file" })).toBeNull();
    fireEvent.click(save);
    await waitFor(() =>
      expect(postMock.mock.calls.some(([p]) => p.endsWith("/confirm"))).toBe(true),
    );
    const confirm = postMock.mock.calls.find(([p]) => p.endsWith("/confirm")) as [
      string,
      { params: unknown },
    ];
    expect(confirm[1].params).toEqual({
      path: { sectionId: "sec-10c", subjectId: "sub-math", importId: "imp-2" },
    });
    expect((await screen.findAllByText("2 marks saved")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Save 2 marks" })).toBeNull();
  });

  test("encodes the file as base64", async () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(await fileToBase64(new Blob([bytes]))).toBe(btoa(String.fromCharCode(...bytes)));
  });
});
