import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { PortalBackLink, PortalBackProvider } from "../../../layouts/portal/PortalBackLink";
import { AuthProvider, createSessionStore } from "../../../lib/auth";
import {
  AMAL_CUMULATIVE,
  AMAL_MATH,
  AMAL_OVERALL,
  AMAL_YEAR,
  BADR_MATH,
  BADR_OVERALL,
  CARIM_SO_FAR,
} from "../academic-setup/grade-display-fixtures";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

const STUDENT: Record<string, unknown> = {
  id: "student-1",
  school_id: "school-1",
  user_id: "user-1",
  first_name: "Amara",
  middle_name: null,
  last_name: "Chen",
  preferred_name: null,
  date_of_birth: null,
  nationality_country_id: null,
  // What a principal receives: admission data is masked server-side (no billing:read).
  admission_number: "",
  admission_date: null,
  status: "enrolled",
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
};

const PARENT: Record<string, unknown> = {
  id: "parent-1",
  school_id: "school-1",
  email: "morgan@example.edu",
  display_name: "Morgan Lee",
  status: "active",
  roles: ["PARENT"],
  email_verified_at: null,
  last_login_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

function recordsFor(kind: "student" | "parent", value: string | null) {
  return {
    subject_kind: kind,
    subject_id: kind === "student" ? "student-1" : "parent-1",
    template_version: 1,
    missing_required: value === null ? 1 : 0,
    entries: [
      {
        field: {
          id: kind === "student" ? "field-allergies" : "field-employer",
          field_type: "short_text",
          label_en: kind === "student" ? "Allergies" : "Employer",
          label_ar: kind === "student" ? "الحساسية" : "جهة العمل",
          help_en: null,
          help_ar: null,
          required: true,
          options: [],
          sort_order: 0,
          visibility: "teachers",
          sensitivity: "standard",
          has_expiry: false,
        },
        archived: false,
        value,
        masked: false,
        mask: null,
        answered: value !== null,
        missing: value === null,
        answered_in_version: value === null ? null : 1,
        answered_field: null,
        document: null,
        updated_at: null,
      },
    ],
  };
}

const RESULT = {
  finalization_id: "fin-1",
  academic_year_id: "year-1",
  academic_year_name: "2025–2026",
  section_name: "C",
  grade_level_name: "Grade 9",
  term_id: null,
  term_name: null,
  version: 1,
  finalized_at: "2026-06-30T10:00:00.000Z",
  result: {
    student_id: "student-1",
    first_name: "Amara",
    last_name: "Chen",
    admission_number: "",
    status: "complete",
    average_percentage: 84.5,
    total_obtained: 845,
    total_max: 1000,
    grade_label: "B+",
    subjects_failed: 1,
    academic_status: "supplementary",
    subjects: [],
  },
};
const CERTIFICATE = {
  id: "cert-1",
  kind: "annual_certificate",
  serial_number: "2026-0042",
  status: "issued",
  academic_year_id: "year-1",
  student_id: "student-1",
  finalization_id: "fin-1",
  issued_at: "2026-07-01T10:00:00.000Z",
};
const INCIDENT = {
  id: "incident-1",
  student_id: "student-1",
  incident_type: "behavioral",
  severity: "minor",
  status: "resolved",
  title: "Late to class",
  incident_at: "2026-09-10T08:00:00.000Z",
};

const TRANSCRIPT_CONTENT = {
  version: 1,
  kind: "transcript",
  serial_number: "TR-7K2M9QX4PB",
  issued_at: "2026-07-02T10:00:00.000Z",
  school: { id: "school-1", name: "Al Noor School" },
  student: { id: "student-1", first_name: "Amara", last_name: "Chen", admission_number: "" },
  years: [
    {
      academic_year: { id: "year-0", code: "2024", name: "2024–2025" },
      grade_level_name: "Grade 8",
      section_name: "B",
      finalization: { id: "fin-0", version: 1, finalized_at: "2025-06-30T10:00:00.000Z" },
      subjects: [
        {
          code: "MATH",
          name: "Mathematics",
          requirement: "mandatory",
          marks_obtained: 90,
          max_marks: 100,
          percentage: 90,
          grade_label: "A",
          gpa_points: 4,
          passed: true,
          exempt: false,
          include_in_average: true,
          average_weight: 3,
        },
      ],
      overall: {
        average_percentage: 90,
        total_obtained: 90,
        total_max: 100,
        grade_label: "A",
        subjects_failed: 0,
        academic_status: "promoted",
        // The grade shows results out of 20: 90% is 18 / 20.
        display: { format: "out_of", value: 18, max: 20 },
      },
    },
  ],
  cumulative: {
    average_percentage: 81.25,
    gpa: 3.13,
    gpa_unavailable_reason: null,
    subjects_without_gpa_points: [],
    years_covered: 2,
    subjects_counted: 3,
  },
  issued_by: { user_id: "principal-1", name: "Principal Noor" },
  reissue: null,
};
const TRANSCRIPT = {
  id: "transcript-1",
  serial_number: "TR-7K2M9QX4PB",
  status: "issued",
  student_id: "student-1",
  issued_at: "2026-07-02T10:00:00.000Z",
  supersedes_id: null,
  reissue_reason: null,
  revoked_at: null,
  revoke_reason: null,
  content_sha256: "0".repeat(64),
  needs_reissue: false,
  stale_reasons: [],
  content: TRANSCRIPT_CONTENT,
};
const TRANSCRIPT_READY = {
  state: "ready",
  reasons: [],
  current_transcript_id: null,
  years: [
    {
      academic_year_id: "year-0",
      academic_year_name: "2024–2025",
      grade_level_name: "Grade 8",
      section_name: "B",
      status: "complete",
    },
    {
      academic_year_id: "year-1",
      academic_year_name: "2025–2026",
      grade_level_name: "Grade 9",
      section_name: "C",
      status: "complete",
    },
  ],
  cumulative: TRANSCRIPT_CONTENT.cumulative,
};

const SAT_RESULT = {
  id: "ext-result-1",
  student_id: "student-1",
  exam: {
    id: "exam-sat",
    code: "SAT",
    name: "SAT",
    total_mode: "sum",
    total_min: 400,
    total_max: 1600,
    per_subject: false,
    archived: false,
  },
  subject: null,
  entry_id: null,
  sat_on: "2026-10-04",
  total_score: 1480,
  note: null,
  scores: [
    {
      component_id: "c-rw",
      component_name: "Reading and Writing",
      score_type: "numeric",
      numeric_score: 720,
      label_score: null,
      max_score: 800,
    },
    {
      component_id: "c-math",
      component_name: "Math",
      score_type: "numeric",
      numeric_score: 760,
      label_score: null,
      max_score: 800,
    },
  ],
  recorded_by_user_id: "principal-1",
  created_at: "2026-10-20T10:00:00.000Z",
  updated_at: "2026-10-20T10:00:00.000Z",
};

const SAT_ENTRY = {
  id: "entry-sat",
  exam: { id: "exam-sat", code: "SAT", name: "SAT" },
  session: {
    id: "session-sat",
    series: "October 2026",
    entry_deadline: null,
    starts_on: "2026-10-04",
    ends_on: null,
    results_date: null,
  },
  candidate_number: "40112",
  status: "entered",
  subjects: [],
  entered_at: "2026-09-01T00:00:00.000Z",
  withdrawn_at: null,
};

const PREDICTED = {
  student_id: "student-1",
  years: [
    {
      academic_year_id: "year-2",
      academic_year_name: "2026–2027",
      section_id: "section-1",
      section_name: "A",
      grade_level_name: "Year 13",
      enabled: true,
      visibility: "staff",
      can_edit: true,
      subjects: [
        { subject_id: "subject-math", subject_name: "Mathematics", labels: ["A*", "A", "B"] },
        { subject_id: "subject-phys", subject_name: "Physics", labels: [] },
      ],
      terms: [{ term_id: "term-1", term_name: "Term 1" }],
      grades: [
        {
          term_id: null,
          term_name: null,
          subject_id: "subject-math",
          subject_name: "Mathematics",
          grade_label: "A",
          note: "Strong mocks",
          updated_at: "2026-11-01T10:00:00.000Z",
        },
      ],
    },
  ],
};

let studentRecords = recordsFor("student", null);
let transcripts: (typeof TRANSCRIPT)[] = [];
/** The document GET /api/grading/transcripts/{transcriptId} answers with (TRANSCRIPT when null). */
let transcriptDocument: unknown = null;
/** The student's finalized results ([RESULT] when null). */
let studentResults: unknown[] | null = null;
/** What issuing a transcript would cover (TRANSCRIPT_READY when null). */
let transcriptReadiness: unknown = null;

interface RequestInit {
  params?: { path?: Record<string, string> };
  body?: {
    answers?: { field_id: string; value: string }[];
    term_id?: string | null;
    grades?: { student_id: string; grade_label: string | null; note: string | null }[];
  };
}

const PARENT_SUMMARY = {
  user_id: "parent-1",
  display_name: "Morgan Lee",
  email: "morgan@example.edu",
  phone: "+965 5000 1234",
  status: "active",
  member_code: "PAR-100001",
  last_login_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
  children: [
    {
      student_id: "student-1",
      first_name: "Ali",
      last_name: "Hassan",
      admission_number: null,
      relationship: "mother",
      class_label: "Grade 1 – A",
    },
  ],
};

const GRADUATION_CHECKLIST = {
  student_id: "student-1",
  grade_level: { id: "grade-12", name: "Grade 12" },
  current_year_pending: true,
  years_counted: 3,
  sets: [
    {
      set: { id: "set-1", name: "High school diploma", visible_to_students_and_parents: false },
      status: "pending",
      rules_met: 1,
      rules_total: 3,
      rules: [
        {
          id: "r1",
          type: "total_credits",
          min_value: 24,
          group_name: null,
          subjects: [],
          external_exam: null,
          status: "pending",
          current: 18.5,
          required: 24,
          missing_subjects: [],
        },
        {
          id: "r2",
          type: "subjects_passed",
          min_value: null,
          group_name: "Core sciences",
          subjects: [
            { id: "bio", code: "BIO", name: "Biology" },
            { id: "chem", code: "CHEM", name: "Chemistry" },
          ],
          external_exam: null,
          status: "pending",
          current: 1,
          required: 2,
          missing_subjects: [{ id: "chem", code: "CHEM", name: "Chemistry" }],
        },
        {
          id: "r3",
          type: "external_exam",
          min_value: 1200,
          group_name: null,
          subjects: [],
          external_exam: { id: "sat", code: "SAT", name: "SAT" },
          status: "met",
          current: 1480,
          required: 1200,
          missing_subjects: [],
        },
      ],
    },
  ],
};

const getMock = mock((path: string, _init?: RequestInit) => {
  if (path === "/api/grading/students/{studentId}/graduation-requirements") {
    return Promise.resolve<unknown>({ data: GRADUATION_CHECKLIST });
  }
  if (path === "/api/students") {
    return Promise.resolve<unknown>({ data: { students: [STUDENT], next_cursor: null } });
  }
  if (path === "/api/students/{studentId}") return Promise.resolve<unknown>({ data: STUDENT });
  if (path === "/api/students/{studentId}/guardians") {
    return Promise.resolve<unknown>({
      data: [{ parent_user_id: "parent-1", relationship: "mother", family_id: "family-1" }],
    });
  }
  if (path === "/api/users/{userId}") return Promise.resolve<unknown>({ data: PARENT });
  if (path === "/api/parents/{parentUserId}")
    return Promise.resolve<unknown>({ data: PARENT_SUMMARY });
  if (path === "/api/parents") {
    return Promise.resolve<unknown>({ data: { parents: [PARENT_SUMMARY], next_cursor: null } });
  }
  if (path === "/api/students/{studentId}/records") {
    return Promise.resolve<unknown>({ data: studentRecords });
  }
  if (path === "/api/parents/{parentUserId}/records") {
    return Promise.resolve<unknown>({ data: recordsFor("parent", "Al Noor Clinic") });
  }
  if (path === "/api/grading/students/{studentId}/results") {
    return Promise.resolve<unknown>({ data: { results: studentResults ?? [RESULT] } });
  }
  if (path === "/api/grading/students/{studentId}/certificates") {
    return Promise.resolve<unknown>({ data: { certificates: [CERTIFICATE] } });
  }
  if (path === "/api/discipline/incidents") {
    return Promise.resolve<unknown>({ data: { incidents: [INCIDENT], total: 3 } });
  }
  if (path === "/api/grading/students/{studentId}/transcript-readiness") {
    return Promise.resolve<unknown>({
      data:
        transcriptReadiness ??
        (transcripts.length > 0
          ? { ...TRANSCRIPT_READY, state: "issued", current_transcript_id: "transcript-1" }
          : TRANSCRIPT_READY),
    });
  }
  if (path === "/api/grading/students/{studentId}/transcripts") {
    return Promise.resolve<unknown>({ data: { transcripts } });
  }
  if (path === "/api/grading/students/{studentId}/external-exam-results") {
    return Promise.resolve<unknown>({ data: { results: [SAT_RESULT] } });
  }
  if (path === "/api/grading/students/{studentId}/external-exam-entries") {
    return Promise.resolve<unknown>({ data: { entries: [SAT_ENTRY] } });
  }
  if (path === "/api/grading/transcripts/{transcriptId}") {
    return Promise.resolve<unknown>({ data: transcriptDocument ?? TRANSCRIPT });
  }
  if (path === "/api/grading/students/{studentId}/predicted-grades") {
    return Promise.resolve<unknown>({ data: PREDICTED });
  }
  return Promise.resolve<unknown>({ data: {} });
});

const postMock = mock((path: string, _init?: RequestInit) => {
  if (path === "/api/grading/students/{studentId}/transcripts") {
    transcripts = [TRANSCRIPT];
    return Promise.resolve<unknown>({ data: TRANSCRIPT });
  }
  return Promise.resolve<unknown>({ data: {} });
});

const putMock = mock((path: string, init?: RequestInit) => {
  if (path === "/api/students/{studentId}/records") {
    studentRecords = recordsFor("student", init?.body?.answers?.[0]?.value ?? null);
    return Promise.resolve<unknown>({ data: studentRecords });
  }
  if (path === "/api/grading/sections/{sectionId}/subjects/{subjectId}/predicted-grades") {
    return Promise.resolve<unknown>({ data: { students: [] } });
  }
  return Promise.resolve<unknown>({ data: {} });
});

const deleteMock = mock((_path: string, _init?: RequestInit) =>
  Promise.resolve<unknown>({ data: undefined }),
);

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, PUT: putMock, POST: postMock, PATCH: mock(), DELETE: deleteMock },
}));

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAsPrincipal(url: string) {
  const [StudentsPage, StudentPage, ParentPage, ParentsPage, TranscriptPage] = (await Promise.all([
    import("./PrincipalStudentsPage"),
    import("./PrincipalStudentPage"),
    import("./PrincipalParentPage"),
    import("../../records/parents/ParentDirectoryPage"),
    import("./transcripts/TranscriptPage"),
  ]).then((modules) => modules.map((module) => module.default))) as ComponentType[];
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: ["PRINCIPAL"] }),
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
          <MemoryRouter initialEntries={[url]}>
            <PortalBackProvider>
              <PortalBackLink routes={() => []} />
              <Routes>
                <Route path="/portal/principal/students" element={<StudentsPage />} />
                <Route path="/portal/principal/students/:studentId" element={<StudentPage />} />
                <Route path="/portal/principal/parents" element={<ParentsPage />} />
                <Route path="/portal/principal/parents/:parentUserId" element={<ParentPage />} />
                <Route
                  path="/portal/principal/students/:studentId/transcripts/:transcriptId"
                  element={<TranscriptPage />}
                />
              </Routes>
            </PortalBackProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  studentRecords = recordsFor("student", null);
  transcripts = [];
  transcriptDocument = null;
  studentResults = null;
  transcriptReadiness = null;
  getMock.mockClear();
  putMock.mockClear();
  postMock.mockClear();
  deleteMock.mockClear();
});

describe("Principal > Students", () => {
  test("a principal opens a student from the roll and fills in their record", async () => {
    await renderAsPrincipal("/portal/principal/students");

    fireEvent.click(await screen.findByRole("link", { name: "Amara Chen" }));
    expect(await screen.findByRole("heading", { name: "Amara Chen" })).toBeTruthy();
    // Read-only on everything else: no admission data on the page.
    expect(screen.queryByText(/Admission/)).toBeNull();

    const records = await screen.findByRole("region", { name: "Records" });
    expect(within(records).getByText("1 required field is missing")).toBeTruthy();
    fireEvent.click(within(records).getByRole("button", { name: "Edit record" }));
    fireEvent.change(within(records).getByLabelText(/Allergies/), { target: { value: "Peanuts" } });
    fireEvent.click(within(records).getByRole("button", { name: "Save record" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [path, init] = putMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/students/{studentId}/records");
    expect(init.params?.path).toEqual({ studentId: "student-1" });
    expect(init.body).toEqual({ answers: [{ field_id: "field-allergies", value: "Peanuts" }] });
    expect(await within(records).findByText("Peanuts")).toBeTruthy();
  });

  test("each guardian opens that parent's record", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    fireEvent.click(await screen.findByRole("link", { name: "Open Morgan Lee's records" }));
    expect(await screen.findByRole("heading", { name: "Morgan Lee: records" })).toBeTruthy();
    expect(await screen.findByText("Al Noor Clinic")).toBeTruthy();
    // The principal (user:read) sees how to reach the parent, and their children.
    const details = await screen.findByRole("region", { name: "Contact details" });
    expect(await within(details).findByText("+965 5000 1234")).toBeTruthy();
    expect(within(details).getByText("PAR-100001")).toBeTruthy();
    expect(within(details).getByRole("link", { name: "Ali Hassan (Grade 1 – A)" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      "/portal/principal/students/student-1",
    );
  });
  test("Parents lists every parent with their phone, children and Studafy ID", async () => {
    await renderAsPrincipal("/portal/principal/parents");

    const link = await screen.findByRole("link", { name: "Morgan Lee" });
    expect(link.getAttribute("href")).toBe("/portal/principal/parents/parent-1");
    expect(screen.getByText("+965 5000 1234")).toBeTruthy();
    expect(screen.getByText("Ali Hassan (Grade 1 – A) · Mother")).toBeTruthy();
    expect(screen.getByText("PAR-100001")).toBeTruthy();
  });

  test("the student page sums up results, certificates, discipline and attendance", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const results = await screen.findByRole("region", { name: "Results" });
    expect(await within(results).findByText("Whole year 2025–2026")).toBeTruthy();
    expect(within(results).getByText("B+")).toBeTruthy();
    expect(within(results).getByText(/1 subject failed/)).toBeTruthy();

    const certificates = screen.getByRole("region", { name: "Report cards & certificates" });
    expect(
      (
        await within(certificates).findByRole("link", { name: /^Certificate 2026-0042/ })
      ).getAttribute("href"),
    ).toBe("/portal/principal/academic-setup/certificates/cert-1?year=year-1");

    const discipline = screen.getByRole("region", { name: "Discipline" });
    expect(await within(discipline).findByRole("link", { name: "Late to class" })).toBeTruthy();
    expect(within(discipline).getByText("And 2 older incidents.")).toBeTruthy();
    expect(getMock).toHaveBeenCalledWith("/api/discipline/incidents", {
      params: { query: { student_id: "student-1", limit: 10, offset: 0 } },
    });

    expect(
      screen
        .getByRole("link", { name: "Open this student's attendance history" })
        .getAttribute("href"),
    ).toBe("/portal/attendance/students/student-1");
  });

  test("a principal reads a student's predicted grades and sets one from the scale", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const panel = await screen.findByRole("region", { name: "Predicted grades" });
    expect(
      await within(panel).findByRole("heading", { name: "2026–2027 · Year 13 A" }),
    ).toBeTruthy();
    expect(within(panel).getByText("Seen by staff only.")).toBeTruthy();
    expect(within(panel).getByText("Strong mocks")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Add a predicted grade" }));
    const form = within(panel).getByRole("group", { name: "Predicted grade" });
    fireEvent.click(within(form).getByRole("combobox", { name: "Period" }));
    fireEvent.click(within(form).getByRole("option", { name: "Term 1" }));
    fireEvent.click(within(form).getByRole("combobox", { name: "Predicted grade" }));
    fireEvent.click(within(form).getByRole("option", { name: "A*" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [path, init] = putMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/grading/sections/{sectionId}/subjects/{subjectId}/predicted-grades");
    expect(init.params?.path).toEqual({ sectionId: "section-1", subjectId: "subject-math" });
    expect(init.body).toEqual({
      term_id: "term-1",
      grades: [{ student_id: "student-1", grade_label: "A*", note: null }],
    });
  });

  test("a principal sees what a transcript would cover and issues it", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const panel = await screen.findByRole("region", { name: "Transcript" });
    expect(await within(panel).findByText("Ready to issue")).toBeTruthy();
    expect(
      within(panel).getByText("Covers 2 years: Grade 8 (2024–2025), Grade 9 (2025–2026)."),
    ).toBeTruthy();
    expect(within(panel).getByText("81.25%")).toBeTruthy();
    expect(within(panel).getByText("3.13")).toBeTruthy();
    expect(within(panel).getByText("No transcript issued yet.")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Issue transcript" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [path, init] = postMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/grading/students/{studentId}/transcripts");
    expect(init.params?.path).toEqual({ studentId: "student-1" });
    const link = await within(panel).findByRole("link", { name: /^Transcript TR-7K2M9QX4PB/ });
    expect(link.getAttribute("href")).toBe(
      "/portal/principal/students/student-1/transcripts/transcript-1",
    );
    expect(await within(panel).findByText("Issued and up to date")).toBeTruthy();
  });

  test("the transcript prints every year and the cumulative figures as issued", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1/transcripts/transcript-1");

    const document = await screen.findByRole("article", { name: "Academic Transcript" });
    expect(within(document).getByText("Al Noor School")).toBeTruthy();
    expect(within(document).getByText("TR-7K2M9QX4PB")).toBeTruthy();
    expect(within(document).getByRole("heading", { name: "2024–2025 — Grade 8, B" })).toBeTruthy();
    expect(within(document).getByRole("rowheader", { name: "Mathematics" })).toBeTruthy();
    expect(within(document).getByText("18 / 20")).toBeTruthy();
    expect(within(document).getByText("81.25%")).toBeTruthy();
    expect(within(document).getByText("3.13")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
    // Issued without external exams (or before they existed): no such section.
    expect(within(document).queryByRole("heading", { name: "External examinations" })).toBeNull();
  });

  test("the student page lists test scores and leadership can delete one", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const panel = await screen.findByRole("region", { name: "Test scores" });
    expect(await within(panel).findByText("Reading and Writing: 720 · Math: 760")).toBeTruthy();
    expect(within(panel).getByText("1,480 / 1,600")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Record a result" })).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Delete the SAT result" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledTimes(1));
    const [path, init] = deleteMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/grading/external-exam-results/{resultId}");
    expect(init.params?.path).toEqual({ resultId: "ext-result-1" });
  });

  test("a result can be linked to the student's entry for that exam", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const panel = await screen.findByRole("region", { name: "Test scores" });
    fireEvent.click(await within(panel).findByRole("button", { name: "Edit the SAT result" }));
    const entry = await screen.findByRole("combobox", { name: "Exam entry" });
    fireEvent.click(entry);
    expect(await screen.findByRole("option", { name: "October 2026 · 40112" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Not linked to an entry" })).toBeTruthy();
  });

  test("the student page shows the graduation requirements checklist", async () => {
    await renderAsPrincipal("/portal/principal/students/student-1");

    const panel = await screen.findByRole("region", { name: "Graduation requirements" });
    expect(await within(panel).findByText("High school diploma")).toBeTruthy();
    expect(within(panel).getByText("1 of 3 met")).toBeTruthy();
    expect(within(panel).getByText(/This year is not finalized yet/)).toBeTruthy();
    const credits = within(panel).getByText("Total credits").closest("tr")!;
    expect(within(credits).getByText("18.5 of 24")).toBeTruthy();
    expect(within(credits).getByText("In progress")).toBeTruthy();
    const sciences = within(panel).getByText("Pass Core sciences").closest("tr")!;
    expect(within(sciences).getByText("Not passed yet: Chemistry")).toBeTruthy();
    const sat = within(panel).getByText("SAT").closest("tr")!;
    expect(within(sat).getByText("At least 1,200")).toBeTruthy();
    expect(within(sat).getByText("Met")).toBeTruthy();
  });

  test("a transcript says whether the graduation requirements were met, as issued", async () => {
    transcriptDocument = {
      ...TRANSCRIPT,
      content: {
        ...TRANSCRIPT_CONTENT,
        graduation_requirements: [
          { name: "High school diploma", status: "met", rules_met: 5, rules_total: 5 },
        ],
      },
    };
    await renderAsPrincipal("/portal/principal/students/student-1/transcripts/transcript-1");

    const document = await screen.findByRole("article", { name: "Academic Transcript" });
    const section = within(document).getByRole("region", { name: "Graduation requirements" });
    expect(within(section).getByText("Graduation requirements met")).toBeTruthy();
    expect(within(section).getByText("(5 of 5 requirements met)")).toBeTruthy();
  });

  test("a transcript shows its external examinations as issued", async () => {
    transcriptDocument = {
      ...TRANSCRIPT,
      content: {
        ...TRANSCRIPT_CONTENT,
        external_exams: [
          {
            code: "IGCSE",
            name: "IGCSE (A*-G)",
            total_max: null,
            results: [
              {
                subject: { code: "MATH", name: "Mathematics" },
                sat_on: "2026-06-15",
                total_score: null,
                scores: [
                  { component: "Grade", numeric_score: null, label_score: "A*", max_score: null },
                ],
              },
            ],
          },
          {
            code: "SAT",
            name: "SAT",
            total_max: 1600,
            results: [
              {
                subject: null,
                sat_on: "2026-10-04",
                total_score: 1480,
                scores: [
                  {
                    component: "Reading and Writing",
                    numeric_score: 720,
                    label_score: null,
                    max_score: 800,
                  },
                  { component: "Math", numeric_score: 760, label_score: null, max_score: 800 },
                ],
              },
            ],
          },
        ],
      },
    };
    await renderAsPrincipal("/portal/principal/students/student-1/transcripts/transcript-1");

    const document = await screen.findByRole("article", { name: "Academic Transcript" });
    const section = within(document).getByRole("region", { name: "External examinations" });
    expect(
      within(section).getByRole("rowheader", { name: "IGCSE (A*-G) — Mathematics" }),
    ).toBeTruthy();
    expect(within(section).getByText("Grade: A*")).toBeTruthy();
    expect(within(section).getByText("1,480 / 1,600")).toBeTruthy();
  });

  test("a transcript lists a descriptive subject's skills and explains a GPA it cannot give", async () => {
    const [year] = TRANSCRIPT_CONTENT.years;
    transcriptDocument = {
      ...TRANSCRIPT,
      content: {
        ...TRANSCRIPT_CONTENT,
        years: [
          {
            ...year!,
            subjects: [
              ...year!.subjects,
              {
                code: "RD",
                name: "Reading",
                requirement: "mandatory",
                marks_obtained: null,
                max_marks: 100,
                percentage: null,
                grade_label: "Very good",
                gpa_points: null,
                passed: true,
                exempt: false,
                include_in_average: false,
                average_weight: 1,
                descriptive: true,
                skills: [
                  {
                    name: "Reads fluently",
                    category_name: "Reading",
                    descriptor_label: "Excellent",
                  },
                ],
              },
            ],
          },
        ],
        cumulative: {
          ...TRANSCRIPT_CONTENT.cumulative,
          gpa: null,
          gpa_unavailable_reason: "mixed_gpa_scales",
          gpa_scale_max: null,
          mixed_gpa_scales: [
            { academic_year_name: "2024–2025", max: 4 },
            { academic_year_name: "2025–2026", max: 5 },
          ],
        },
      },
    };
    await renderAsPrincipal("/portal/principal/students/student-1/transcripts/transcript-1");

    const document = await screen.findByRole("article", { name: "Academic Transcript" });
    const reading = within(document).getByRole("rowheader", { name: /^Reading/ });
    expect(within(reading).getByText("Reads fluently: Excellent")).toBeTruthy();
    expect(within(document).getByText("Very good")).toBeTruthy();
    expect(
      within(document).getByText(
        "No cumulative GPA: the years use different GPA scales (2024–2025: out of 4, 2025–2026: out of 5), so their points can't be averaged.",
      ),
    ).toBeTruthy();
  });

  describe("grades follow the academic setup (plan item 12)", () => {
    // The conformance school: out of 20, 3 decimals rounded down, Distinction / Merit / Pass /
    // Below, a 60% pass mark. RESULT's raw numbers would show as 84.5% and "B+" without a display.
    const withDisplay = (
      id: string,
      term: string,
      display: unknown,
      overrides: Record<string, unknown> = {},
    ) => ({
      ...RESULT,
      finalization_id: id,
      term_id: `term-${id}`,
      term_name: term,
      result: { ...RESULT.result, subjects_failed: 0, display, ...overrides },
    });

    test("the results show the setup's text and letter, a fail as failing, so far as provisional", async () => {
      studentResults = [
        withDisplay("fin-amal", "Term 1", AMAL_OVERALL),
        withDisplay("fin-badr", "Term 2", BADR_OVERALL, { academic_status: "retained" }),
        withDisplay("fin-carim", "Term 3", CARIM_SO_FAR, { academic_status: "incomplete" }),
      ];
      await renderAsPrincipal("/portal/principal/students/student-1");

      const results = await screen.findByRole("region", { name: "Results" });
      const amal = (await within(results).findByText("14.958 / 20")).closest("tr")!;
      expect(within(amal).getByText("74.791%")).toBeTruthy();
      expect(within(amal).getByText("Merit")).toBeTruthy();
      expect(within(amal).queryByText("B+")).toBeNull();
      expect(within(amal).queryByText("84.5%")).toBeNull();

      const badr = within(results).getByText("11.843 / 20");
      expect(badr.closest(".ag-grade")!.getAttribute("data-tone")).toBe("danger");
      expect(within(badr.closest("tr")!).getByText("Below")).toBeTruthy();

      const carim = within(results).getByText("12.5 / 20").closest(".ag-grade") as HTMLElement;
      expect(within(carim).getByText("so far")).toBeTruthy();
    });

    test("a result without a display reads as before", async () => {
      await renderAsPrincipal("/portal/principal/students/student-1");

      const results = await screen.findByRole("region", { name: "Results" });
      expect(await within(results).findByText("84.5%")).toBeTruthy();
      expect(within(results).getByText("B+")).toBeTruthy();
      expect(results.querySelector(".ag-grade")).toBeNull();
    });

    test("the transcript readiness shows the cumulative average in the grade's format", async () => {
      transcriptReadiness = {
        ...TRANSCRIPT_READY,
        cumulative: { ...TRANSCRIPT_READY.cumulative, display: AMAL_CUMULATIVE },
      };
      await renderAsPrincipal("/portal/principal/students/student-1");

      const panel = await screen.findByRole("region", { name: "Transcript" });
      expect(await within(panel).findByText("16.302 / 20")).toBeTruthy();
      expect(within(panel).getByText("81.51%")).toBeTruthy();
      expect(within(panel).queryByText("81.25%")).toBeNull();
    });

    test("the transcript prints subjects, years and the cumulative average as the setup shows them", async () => {
      const [year] = TRANSCRIPT_CONTENT.years;
      const [math] = year!.subjects;
      transcriptDocument = {
        ...TRANSCRIPT,
        content: {
          ...TRANSCRIPT_CONTENT,
          years: [
            {
              ...year!,
              subjects: [
                { ...math!, display: AMAL_MATH },
                { ...math!, code: "PHY", name: "Physics", grade_label: "C", display: BADR_MATH },
              ],
              overall: { ...year!.overall, display: { ...year!.overall.display, ...AMAL_YEAR } },
            },
          ],
          cumulative: { ...TRANSCRIPT_CONTENT.cumulative, display: AMAL_CUMULATIVE },
        },
      };
      await renderAsPrincipal("/portal/principal/students/student-1/transcripts/transcript-1");

      const document = await screen.findByRole("article", { name: "Academic Transcript" });
      const mathRow = within(document)
        .getByRole("rowheader", { name: "Mathematics" })
        .closest("tr")!;
      expect(within(mathRow).getByText("15.5 / 20")).toBeTruthy();
      expect(within(mathRow).getByText("77.5%")).toBeTruthy();
      expect(within(mathRow).getByText("Merit")).toBeTruthy();
      expect(within(mathRow).queryByText("90%")).toBeNull();

      const physics = within(document).getByRole("rowheader", { name: "Physics" }).closest("tr")!;
      const failing = within(physics).getByText("11.125 / 20");
      expect(failing.closest(".ag-grade")!.getAttribute("data-tone")).toBe("danger");
      expect(within(physics).getByText("Below")).toBeTruthy();

      const overall = within(document).getByText("Overall grade").closest("div")!;
      expect(within(overall).getByText("Merit")).toBeTruthy();
      // The year's result and the cumulative average, both out of 20 as the setup gives them.
      expect(within(document).getAllByText("16.302 / 20")).toHaveLength(2);
      expect(within(document).queryByText("18 / 20")).toBeNull();
    });
  });
});
