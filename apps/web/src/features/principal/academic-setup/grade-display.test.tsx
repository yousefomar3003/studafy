import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { createTestSessionStore } from "../../../lib/test/session";

import {
  AMAL_ART,
  AMAL_CUMULATIVE,
  AMAL_MATH,
  AMAL_OVERALL,
  AMAL_SCIENCE,
  BADR_MATH,
  BADR_OVERALL,
  CARIM_SO_FAR,
} from "./grade-display-fixtures";

import type { ComponentType } from "react";

/**
 * Plan item 12 on the academic setup screens: results, certificates and top students print the
 * API's ready-to-show grade (`display`) for the setup conformance school (out of 20, 3 decimals
 * rounded down, Distinction / Merit / Pass / Below, a 60% pass mark), colour a fail as failing,
 * mark a provisional value "so far", and keep their old rendering when a response has no display.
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
const TERM_1 = {
  id: "term-1",
  name: "Term 1",
  sequence_number: 1,
  starts_on: "2026-09-01",
  ends_on: "2027-01-31",
  school_id: "school-1",
  academic_year_id: "year-1",
  code: "T1",
  status: "active",
  ...STAMP,
};
const GRADE_7 = { id: "grade-7", school_id: "school-1", name: "Grade 7", sort_order: 7, ...STAMP };
const SECTION_7A = {
  id: "sec-7a",
  school_id: "school-1",
  academic_year_id: "year-1",
  grade_level_id: "grade-7",
  grade_level_name: "Grade 7",
  name: "A",
  student_count: 2,
  ...STAMP,
};
const OVERVIEW = {
  year: { id: "year-1", code: "2026", name: "2026-2027", grading_config_status: "active" },
  grades: [],
  counts: {
    grades: 1,
    subjects_invalid: 0,
    sections: 1,
    sections_with_overrides: 0,
    outdated_overrides: 0,
    missing_teacher_assignments: 0,
    students_with_incomplete_marks: 0,
    mark_sheets_awaiting_approval: 0,
    assessment_releases_awaiting_approval: 0,
    proposed_assessments: 0,
    certificates_ready: 0,
    certificates_blocked: 0,
    certificates_needing_reissue: 0,
  },
  issues: [],
};
const PROGRAM = {
  id: "prog-7",
  academic_year_id: "year-1",
  grade_level_id: "grade-7",
  grade_level_name: "Grade 7",
  grade_scale_id: "scale-conf",
  max_failed_subjects_for_supplementary: 0,
  mark_approval_required: true,
  average_rounding_decimals: 3,
  average_rounding_mode: "floor",
  result_format: "out_of",
  result_scale_max: 20,
  rank_enabled: true,
  rank_basis: "average",
  rank_scope: "grade_level",
  rank_visibility: "staff",
  descriptors: [],
  updated_at: STAMP.updated_at,
};
const FINALIZATION = {
  id: "fin-1",
  academic_year_id: "year-1",
  section_id: "sec-7a",
  term_id: null,
  version: 1,
  status: "finalized",
  finalized_by_user_id: "user-1",
  finalized_at: "2027-06-30T10:00:00.000Z",
  supersedes_id: null,
  correction_reason: null,
  superseded_at: null,
};

/**
 * One student's stored or previewed result. `average_percentage` and `result_display` are what a
 * screen without the display would format itself (2 decimals, half up): never what is shown here.
 */
function result(
  id: string,
  first: string,
  display: unknown,
  raw: { average: number | null; letter: string | null; status: "complete" | "incomplete" },
) {
  return {
    student_id: id,
    first_name: first,
    last_name: "Conf",
    admission_number: `ADM-${id}`,
    status: raw.status,
    average_percentage: raw.average,
    total_obtained: null,
    total_max: null,
    grade_label: raw.letter,
    result_display:
      raw.average === null ? null : { format: "out_of", value: (raw.average / 100) * 20, max: 20 },
    subjects_failed: 0,
    academic_status: raw.status === "complete" ? "promoted" : "incomplete",
    subjects: [],
    credits_attempted: null,
    credits_earned: null,
    weighted_gpa: null,
    diploma: null,
    ...(display ? { display } : {}),
  };
}

const PREVIEW = {
  section_id: "sec-7a",
  term_id: null,
  ready: false,
  unapproved_sheets: [],
  students: [
    result("carim", "Carim", CARIM_SO_FAR, { average: 62.5, letter: null, status: "incomplete" }),
  ],
};

const FINALIZED = {
  finalization: FINALIZATION,
  results: [
    result("amal", "Amal", AMAL_OVERALL, { average: 74.7916, letter: "C", status: "complete" }),
    result("badr", "Badr", BADR_OVERALL, { average: 59.21875, letter: "F", status: "complete" }),
    // An older result, finalized before displays existed: shown as before.
    result("dana", "Dana", null, { average: 81.5, letter: "B", status: "complete" }),
  ],
};

function subject(
  code: string,
  name: string,
  display: unknown,
  raw: { obtained: number | null; percentage: number | null; letter: string | null },
  extra: Record<string, unknown> = {},
) {
  return {
    code,
    name,
    requirement: "mandatory",
    marks_obtained: raw.obtained,
    max_marks: 100,
    percentage: raw.percentage,
    grade_label: raw.letter,
    passed: raw.percentage === null ? null : raw.percentage >= 50,
    exempt: false,
    terms: [{ term_id: "term-1", term_name: "Term 1", percentage: raw.percentage, display }],
    ...(display ? { display } : {}),
    ...extra,
  };
}

function certificate(id: string, subjects: unknown[], overall: Record<string, unknown>) {
  return {
    id,
    kind: "annual_certificate",
    serial_number: `2026-${id}`,
    status: "issued",
    academic_year_id: "year-1",
    student_id: "amal",
    finalization_id: "fin-1",
    issued_at: "2027-06-30T09:00:00.000Z",
    supersedes_id: null,
    reissue_reason: null,
    revoked_at: null,
    revoke_reason: null,
    content_sha256: "a".repeat(64),
    needs_reissue: false,
    content: {
      version: 1,
      kind: "annual_certificate",
      serial_number: `2026-${id}`,
      issued_at: "2027-06-30T09:00:00.000Z",
      school: { id: "school-1", name: "Conformance School" },
      academic_year: { id: "year-1", code: "2026", name: "2026-2027" },
      term: null,
      student: { id: "amal", first_name: "Amal", last_name: "Conf", admission_number: "A-1" },
      grade_level_name: "Grade 7",
      section_name: "A",
      subjects,
      overall: {
        total_obtained: null,
        total_max: null,
        subjects_failed: 0,
        academic_status: "promoted",
        ...overall,
      },
      finalization: { id: "fin-1", version: 1, finalized_at: "2027-06-29T09:00:00.000Z" },
      issued_by: { user_id: "user-1", name: "Huda Karim" },
      reissue: null,
    },
  };
}

const CERTIFICATES: Record<string, unknown> = {
  "cert-amal": certificate(
    "cert-amal",
    [
      subject("CMATH", "Mathematics", AMAL_MATH, { obtained: 77.5, percentage: 77.5, letter: "C" }),
      subject("CSCI", "Science", AMAL_SCIENCE, {
        obtained: 66.6667,
        percentage: 66.6667,
        letter: "D",
      }),
      subject(
        "CART",
        "Art",
        AMAL_ART,
        { obtained: null, percentage: null, letter: "Excellent" },
        { descriptive: true },
      ),
    ],
    {
      average_percentage: 74.7916,
      grade_label: "C",
      // A DocumentResultDisplay: the ResultDisplay fields plus the GradeDisplay ones.
      display: AMAL_OVERALL,
    },
  ),
  "cert-badr": certificate(
    "cert-badr",
    [
      subject("CMATH", "Mathematics", BADR_MATH, {
        obtained: 55.625,
        percentage: 55.625,
        letter: "E",
      }),
    ],
    { average_percentage: 59.21875, grade_label: "F", display: BADR_OVERALL },
  ),
  // Issued before plan item 12: no display anywhere, so the certificate reads as it always did.
  "cert-old": certificate(
    "cert-old",
    [subject("CMATH", "Mathematics", null, { obtained: 81.456, percentage: 81.456, letter: "B" })],
    {
      average_percentage: 81.456,
      grade_label: "B",
      display: { format: "out_of", value: 16.29, max: 20 },
    },
  ),
};

const TOP_STUDENTS = {
  academic_year_id: "year-1",
  grade_level_id: "grade-7",
  grade_level_name: "Grade 7",
  term_id: null,
  enabled: true,
  basis: "average",
  scope: "grade_level",
  visibility: "staff",
  groups: [
    {
      section_id: null,
      section_name: null,
      status: "ranked",
      pending_sections: [],
      cohort_size: 3,
      students: [
        { id: "amal", first: "Amal", rank: 1, value: 81.5104, display: AMAL_CUMULATIVE },
        { id: "badr", first: "Badr", rank: 2, value: 61.375, display: undefined },
      ].map((row) => ({
        student_id: row.id,
        first_name: row.first,
        last_name: "Conf",
        admission_number: `ADM-${row.id}`,
        section_id: "sec-7a",
        section_name: "A",
        rank: row.rank,
        percentile: 100 - row.rank,
        value: row.value,
        ...(row.display ? { display: row.display } : {}),
      })),
    },
  ],
};

const FINALIZATIONS = {
  finalizations: [
    { ...FINALIZATION, section_name: "A", grade_level_name: "Grade 7", term_name: null },
  ],
};

const GET_RESPONSES = new Map<string, unknown>(
  Object.entries({
    "/api/academics/years": { academic_years: [YEAR], total: 1 },
    "/api/academics/years/{yearId}/terms": { terms: [TERM_1], total: 1 },
    "/api/academics/grade-levels": { grade_levels: [GRADE_7], total: 1 },
    "/api/academics/sections": { sections: [SECTION_7A], total: 1 },
    "/api/academics/subjects": { subjects: [], total: 0 },
    "/api/grading/years/{yearId}/overview": OVERVIEW,
    "/api/grading/years/{yearId}/programs": { programs: [PROGRAM] },
    "/api/grading/years/{yearId}/programs/{gradeLevelId}/top-students": TOP_STUDENTS,
    "/api/grading/sections/{sectionId}/results/preview": PREVIEW,
    "/api/grading/finalizations": FINALIZATIONS,
    "/api/grading/finalizations/{finalizationId}": FINALIZED,
    "/api/grading/finalizations/{finalizationId}/certificates/readiness": { students: [] },
    "/api/grading/certificates": { certificates: [] },
    "/api/grading/report-card-settings": null,
  }),
);
const getMock = mock((path: string, init?: { params?: { path?: Record<string, string> } }) => {
  if (path === "/api/grading/certificates/{certificateId}") {
    const id = init?.params?.path?.certificateId ?? "";
    return Promise.resolve<unknown>({ data: CERTIFICATES[id] });
  }
  return Promise.resolve<unknown>({ data: GET_RESPONSES.get(path) });
});
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: mock(), PUT: mock(), PATCH: mock(), DELETE: mock() },
}));

async function renderAt(tab: string) {
  const Page: ComponentType = (await import("./AcademicSetupPage")).default;
  const store = await createTestSessionStore(["PRINCIPAL"]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/portal/principal/academic-setup${tab}?year=year-1`]}>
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

function rowOf(text: string | RegExp): HTMLElement {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`No table row contains "${String(text)}"`);
  return row;
}

/** The grade element (`GradeValue`) around a shown text, with its tone. */
function toneOf(element: HTMLElement): string | null {
  return element.closest(".ag-grade")?.getAttribute("data-tone") ?? null;
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  GET_RESPONSES.set("/api/grading/finalizations", FINALIZATIONS);
});

describe("academic setup screens show the setup's grade display", () => {
  test("results: the text and letter as sent, a fail styled as failing, an older result as before", async () => {
    await renderAt("/results");

    const amal = await screen.findByText("14.958 / 20");
    expect(within(amal.closest("tr")!).getByText("74.791%")).toBeTruthy();
    expect(within(amal.closest("tr")!).getByText("Merit")).toBeTruthy();
    // Not what the browser would have made of 74.7916% (2 decimals, half up, its own letter).
    expect(screen.queryByText("14.96 / 20")).toBeNull();
    expect(toneOf(amal)).toBe("success");

    const badr = screen.getByText("11.843 / 20");
    expect(toneOf(badr)).toBe("danger");
    expect(badr.closest(".ag-grade")!.classList.contains("ag-grade--danger")).toBe(true);
    expect(within(badr.closest("tr")!).getByText("Below")).toBeTruthy();
    expect(within(badr.closest("tr")!).getByText("(Fail)")).toBeTruthy();

    // No display: the result is formatted as before from the raw numbers and its own letter.
    const dana = rowOf("Dana Conf");
    expect(within(dana).getByText("16.3 / 20")).toBeTruthy();
    expect(within(dana).getByText("B")).toBeTruthy();
    expect(dana.querySelector(".ag-grade")).toBeNull();
  });

  test("results: a preview still missing marks is marked so far", async () => {
    // Nothing finalized for the year yet: the page previews it.
    GET_RESPONSES.set("/api/grading/finalizations", { finalizations: [] });
    await renderAt("/results");

    const carim = await screen.findByText("12.5 / 20");
    const grade = carim.closest(".ag-grade")!;
    expect(within(grade as HTMLElement).getByText("so far")).toBeTruthy();
    expect(toneOf(carim)).toBe("warning");
  });

  test("certificate: subjects, terms and the overall result as sent, Art by its descriptor", async () => {
    await renderAt("/certificates/cert-amal");

    const document = await screen.findByRole("article");
    const math = within(document).getByRole("rowheader", { name: "Mathematics" }).closest("tr")!;
    // The term column and the result column both carry the setup's text.
    expect(within(math).getAllByText("15.5 / 20")).toHaveLength(2);
    expect(within(math).getByText("77.5%")).toBeTruthy();
    expect(within(math).getByText("Merit")).toBeTruthy();
    expect(within(math).getByText("Pass")).toBeTruthy();

    const science = within(document).getByRole("rowheader", { name: "Science" }).closest("tr")!;
    expect(within(science).getAllByText("13.333 / 20")).toHaveLength(2);
    // Floored to 3 decimals by the setup, not rounded up to 66.67% here.
    expect(within(science).getByText("66.666%")).toBeTruthy();
    expect(within(science).queryByText("66.67%")).toBeNull();
    // Its letter (the setup's "Pass" band) and its outcome (passed).
    expect(within(science).getAllByText("Pass")).toHaveLength(2);

    const art = within(document).getByRole("rowheader", { name: "Art" }).closest("tr")!;
    // The term's descriptor and the subject's: no marks or percentage for a descriptive subject.
    expect(within(art).getAllByText("Excellent")).toHaveLength(2);
    expect(within(art).queryByText(/%/)).toBeNull();

    const average = within(document).getByText("Overall average").closest("div")!;
    expect(within(average).getByText("14.958 / 20")).toBeTruthy();
    expect(within(average).getByText("74.791%")).toBeTruthy();
    const overall = within(document).getByText("Overall grade").closest("div")!;
    expect(within(overall).getByText("Merit")).toBeTruthy();
  });

  test("certificate: a failed subject reads Fail and is styled as failing", async () => {
    await renderAt("/certificates/cert-badr");

    const document = await screen.findByRole("article");
    const math = within(document).getByRole("rowheader", { name: "Mathematics" }).closest("tr")!;
    const marks = within(math).getAllByText("11.125 / 20");
    expect(marks.every((element) => toneOf(element) === "danger")).toBe(true);
    expect(within(math).getByText("Below")).toBeTruthy();
    expect(within(math).getByText("Fail")).toBeTruthy();
    const average = within(document).getByText("Overall average").closest("div")!;
    expect(toneOf(within(average).getByText("11.843 / 20"))).toBe("danger");
  });

  test("certificate: a document issued before displays existed reads as it always did", async () => {
    await renderAt("/certificates/cert-old");

    const document = await screen.findByRole("article");
    const math = within(document).getByRole("rowheader", { name: "Mathematics" }).closest("tr")!;
    expect(within(math).getAllByText("81.46%")).toHaveLength(2);
    expect(within(math).getByText("B")).toBeTruthy();
    expect(within(math).getByText("Pass")).toBeTruthy();
    expect(document.querySelector(".ag-grade")).toBeNull();
    const average = within(document).getByText("Overall average").closest("div")!;
    expect(within(average).getByText("16.29 / 20")).toBeTruthy();
  });

  test("has no accessibility violations on a certificate with displays", async () => {
    const { container } = await renderAt("/certificates/cert-badr");
    await screen.findByRole("article");
    await expectNoA11yViolations(container);
  });

  test("top students: each result in the grade's format, the ranked average otherwise", async () => {
    await renderAt("/top-students");

    expect(await screen.findByText("3 students ranked")).toBeTruthy();
    const amal = rowOf("Amal Conf");
    expect(within(amal).getByText("16.302 / 20")).toBeTruthy();
    expect(within(amal).getByText("81.51%")).toBeTruthy();
    // Without a display (an older response): the ranked average, as before.
    expect(within(rowOf("Badr Conf")).getByText("61.38%")).toBeTruthy();
  });
});
