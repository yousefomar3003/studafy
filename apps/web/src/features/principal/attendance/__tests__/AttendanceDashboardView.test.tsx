import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- Bun provides this virtual test module.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../../lib/auth";
import { expectNoA11yViolations } from "../../../../lib/test/axe";
import { ThresholdBreachList } from "../components/ThresholdBreachList";
import { parseAttendanceFilters, serializeAttendanceFilters } from "../hooks/useAttendanceFilters";

import type { SessionTokens } from "../../../../lib/auth";
import type { AttendanceMatrixRow } from "../types";
import type { ComponentType } from "react";

const METRICS = {
  total_records: 100,
  present_count: 82,
  absent_count: 12,
  late_count: 4,
  excused_count: 2,
  present_percent: 82,
  absent_percent: 12,
  late_percent: 4,
  excused_percent: 2,
};

function studentItem(
  studentId: string,
  name: string,
  admission: string,
  counts: Partial<typeof METRICS>,
) {
  return {
    ...METRICS,
    present_count: 0,
    absent_count: 0,
    late_count: 0,
    excused_count: 0,
    total_records: 1,
    ...counts,
    group_by: "student" as const,
    student_id: studentId,
    student_name: name,
    admission_number: admission,
  };
}

// The range: Omar is over the 10% unexcused-absence threshold, Amina and Lina are not.
const rangeItems = [
  studentItem("stu-1", "Amina Hassan", "ST-1", { absent_percent: 2, total_records: 12 }),
  studentItem("stu-2", "Omar Saleh", "ST-2", { absent_percent: 14, total_records: 12 }),
  studentItem("stu-3", "Lina Nasser", "ST-3", { absent_percent: 5, total_records: 12 }),
];
// The table's day: Lina's section takes subject registers, so her mark comes from the day summary.
const dayItems = [studentItem("stu-3", "Lina Nasser", "ST-3", { late_count: 1 })];

function summary(items: unknown[]) {
  return {
    generated_at: "2026-08-18T08:00:00.000Z",
    period: { term_id: null, start_date: "2026-08-01", end_date: "2026-08-18" },
    group_by: "student",
    attendance_alert_threshold: null,
    totals: METRICS,
    items,
    pagination: { limit: 500, offset: 0, total: items.length },
  };
}

const dailySections = {
  date: "2026-08-18",
  attendance_mode: "daily",
  is_school_day: true,
  class_modes: [],
  sections: [
    {
      section_id: "sec-a",
      name: "9-A",
      name_ar: null,
      grade_level_id: "grade-9",
      grade_level_name: "Grade 9",
      grade_level_name_ar: null,
      homeroom_teacher_id: null,
      homeroom_teacher_name: null,
      effective_attendance_mode: "daily",
      student_count: 2,
      register: {
        id: "reg-a",
        school_id: "school-1",
        section_id: "sec-a",
        session_date: "2026-08-18",
        status: "submitted",
        taken_by_user_id: null,
        created_at: "2026-08-18T07:00:00.000Z",
        updated_at: "2026-08-18T07:30:00.000Z",
      },
    },
    {
      section_id: "sec-b",
      name: "10-B",
      name_ar: null,
      grade_level_id: "grade-10",
      grade_level_name: "Grade 10",
      grade_level_name_ar: null,
      homeroom_teacher_id: null,
      homeroom_teacher_name: null,
      effective_attendance_mode: "per_subject",
      student_count: 1,
      register: null,
    },
  ],
};

// The whole school takes subject registers: no section has a daily register.
const perSubjectSections = {
  ...dailySections,
  attendance_mode: "per_subject",
  sections: dailySections.sections.map((section) => ({
    ...section,
    effective_attendance_mode: "per_subject",
    register: null,
  })),
};

let sectionsResponse: typeof dailySections = dailySections;
let dayItemsResponse: unknown[] = [];

const rosters: Record<string, { id: string; name: string }[]> = {
  "sec-a": [
    { id: "stu-1", name: "Amina Hassan" },
    { id: "stu-2", name: "Omar Saleh" },
  ],
  "sec-b": [{ id: "stu-3", name: "Lina Nasser" }],
};

function record(id: string, studentId: string, status: string) {
  return {
    id,
    attendance_session_id: "reg-a",
    school_id: "school-1",
    student_id: studentId,
    status,
    minutes_late: null,
    reason: null,
    recorded_by_user_id: null,
    created_at: "2026-08-18T07:10:00.000Z",
  };
}

interface GetInit {
  params?: { path?: Record<string, string>; query?: Record<string, unknown> };
}

const getMock = mock((path: string, init?: GetInit) => {
  const params = init?.params ?? {};
  if (path === "/api/attendance/reports/summary") {
    const query = params.query ?? {};
    const isDay = query.start_date !== undefined && query.start_date === query.end_date;
    return Promise.resolve({ data: summary(isDay ? dayItemsResponse : rangeItems) });
  }
  if (path === "/api/attendance/daily-sections") {
    // As the API answers: without all_modes, only the sections that take a daily register.
    const all = params.query?.all_modes === "true";
    const data = { ...sectionsResponse };
    data.sections = all
      ? data.sections
      : data.sections.filter((section) => section.effective_attendance_mode === "daily");
    return Promise.resolve({ data });
  }
  if (path === "/api/attendance/sections/{sectionId}/roster") {
    const sectionId = params.path!.sectionId!;
    return Promise.resolve({ data: { section_id: sectionId, students: rosters[sectionId] } });
  }
  if (path === "/api/attendance/daily-registers/{registerId}/records") {
    return Promise.resolve({
      data: {
        attendance_session_id: "reg-a",
        records: [record("rec-1", "stu-1", "present"), record("rec-2", "stu-2", "absent")],
      },
    });
  }
  if (path === "/api/attendance/students/{studentId}/days") {
    const studentId = params.path!.studentId!;
    return Promise.resolve({
      data: {
        student_id: studentId,
        days: [
          {
            date: "2026-08-18",
            status: studentId === "stu-2" ? "absent" : "present",
            source: "daily",
            section_id: "sec-a",
            registers: 1,
            absent_from_any: studentId === "stu-2",
          },
          {
            date: "2026-08-17",
            status: "present",
            source: "daily",
            section_id: "sec-a",
            registers: 1,
            absent_from_any: false,
          },
        ],
      },
    });
  }
  if (path.includes("/history"))
    return Promise.resolve({
      data: {
        record_id: "rec-2",
        student_id: "stu-2",
        attendance_session_id: "reg-a",
        entries: [],
      },
    });
  if (path.includes("/export/")) return Promise.resolve({ data: exportJob });
  return Promise.resolve({ data: undefined });
});
const patchMock = mock(
  (
    _path: string,
    _init?: { params?: { path?: Record<string, string> }; body?: Record<string, unknown> },
  ) => Promise.resolve({ data: { id: "rec-2", status: "present" } }),
);
const exportJob = {
  id: "55555555-5555-4555-8555-555555555555",
  report_type: "attendance_summary",
  file_format: "xlsx",
  status: "completed",
  created_at: "2026-08-18T08:00:00.000Z",
  completed_at: "2026-08-18T08:00:01.000Z",
  download_url: "https://example.test/attendance.xlsx",
  download_url_expires_at: "2026-08-18T09:00:00.000Z",
  failure_message: null,
};
const postMock = mock((_path: string, _init?: { body?: Record<string, unknown> }) =>
  Promise.resolve({ data: exportJob }),
);

mock.module("../../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock },
}));

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

const PAGE = "/portal/principal/attendance?start=2026-08-01&end=2026-08-18";

async function renderWithRole(Page: ComponentType, role = "ORG_ADMIN", entry = PAGE) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: [role] }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Page />
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  sectionsResponse = dailySections;
  dayItemsResponse = dayItems;
});

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
});

describe("attendance filters", () => {
  test("round-trips bookmarkable dashboard state", () => {
    const filters = parseAttendanceFilters(
      new URLSearchParams(
        "view=class&start=2026-08-01&end=2026-08-18&grade=9&section_id=s1&status=late&interval=week&breaches=1",
      ),
    );
    expect(filters).toMatchObject({
      view: "class",
      grade: "9",
      sectionId: "s1",
      status: "late",
      interval: "week",
      breachesOnly: true,
    });
    expect(serializeAttendanceFilters(filters).get("status")).toBe("late");
  });
});

describe("ThresholdBreachList", () => {
  test("uses a strict unexcused absence threshold", () => {
    const row = (studentName: string, absentPercent: number): AttendanceMatrixRow => ({
      recordId: null,
      studentId: studentName,
      studentName,
      admissionNumber: null,
      gradeId: "grade-9",
      gradeName: "Grade 9",
      sectionId: "sec-a",
      sectionName: "9-A",
      sessionDate: "2026-08-18",
      status: null,
      minutesLate: null,
      absentPercent,
      excusedPercent: 0,
      attendancePercent: null,
    });
    render(
      <ThresholdBreachList
        rows={[row("Omar Saleh", 14), row("Lina Nasser", 10), row("Yousef Ali", 2)]}
        onSelectStudent={() => undefined}
      />,
    );
    expect(screen.getByText("Omar Saleh")).toBeTruthy();
    expect(screen.queryByText("Lina Nasser")).toBeNull();
    expect(screen.queryByText("Yousef Ali")).toBeNull();
  });
});

describe("AttendanceDashboardView", () => {
  test("lists the school's real students with the day's marks", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    await renderWithRole(Page);
    expect(await screen.findByText("82.0%")).toBeTruthy();
    expect(await screen.findByText("3 students in the active view")).toBeTruthy();
    // Omar's mark is his section's daily-register record; Lina's comes from the day's summary.
    expect(screen.getAllByRole("button", { name: "Omar Saleh" }).length).toBeGreaterThan(0);
    const marks = [...document.querySelectorAll(".attendance-status")].map((el) =>
      el.getAttribute("data-status"),
    );
    expect(marks.sort()).toEqual(["absent", "late", "present"]);
    expect(screen.getByText("ST-3")).toBeTruthy();
    const roster = getMock.mock.calls.filter(
      ([path]) => path === "/api/attendance/sections/{sectionId}/roster",
    );
    expect(roster.length).toBe(2);
  });

  test("lists every student in a school that takes subject registers", async () => {
    // The day as the reports fold each student's subject registers.
    sectionsResponse = perSubjectSections;
    dayItemsResponse = [
      studentItem("stu-1", "Amina Hassan", "ST-1", { present_count: 1 }),
      studentItem("stu-2", "Omar Saleh", "ST-2", { absent_count: 1 }),
      studentItem("stu-3", "Lina Nasser", "ST-3", { late_count: 1 }),
    ];
    const Page = (await import("../views/AttendanceDashboardView")).default;
    await renderWithRole(Page, "PRINCIPAL");
    expect(await screen.findByText("3 students in the active view")).toBeTruthy();
    const marks = [...document.querySelectorAll(".attendance-status")].map((el) =>
      el.getAttribute("data-status"),
    );
    expect(marks.sort()).toEqual(["absent", "late", "present"]);
    expect(screen.getAllByRole("button", { name: "Omar Saleh" }).length).toBeGreaterThan(0);
    // The grade and section filters offer the school's sections.
    fireEvent.click(screen.getByRole("combobox", { name: "Grade" }));
    expect(screen.getByRole("option", { name: "Grade 10" })).toBeTruthy();
    const sectionCalls = getMock.mock.calls.filter(
      ([path]) => path === "/api/attendance/daily-sections",
    );
    expect(sectionCalls.length).toBeGreaterThan(0);
    for (const [, init] of sectionCalls) expect(init?.params?.query?.all_modes).toBe("true");
    // No daily register was taken, so no register records are read.
    expect(
      getMock.mock.calls.some(
        ([path]) => path === "/api/attendance/daily-registers/{registerId}/records",
      ),
    ).toBe(false);
  });

  test("filters the day's rows from the URL", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    await renderWithRole(Page, "ORG_ADMIN", `${PAGE}&status=absent&grade=grade-9`);
    expect(await screen.findByText("1 student in the active view")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Amina Hassan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lina Nasser" })).toBeNull();
  });

  test("opens student history and submits an authorized correction", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    // Corrections belong to the principal and the attendance officer, not the school admin.
    await renderWithRole(Page, "PRINCIPAL");
    fireEvent.click((await screen.findAllByRole("button", { name: "Omar Saleh" }))[0]!);
    expect(await screen.findByRole("dialog", { name: "Omar Saleh" })).toBeTruthy();
    // Only the day backed by a daily-register record can be corrected from here.
    await screen.findByText("2026-08-17");
    const corrections = screen.getAllByRole("button", { name: "Request correction" });
    expect(corrections.length).toBe(1);
    fireEvent.click(corrections[0]!);
    expect(
      await screen.findByRole("dialog", { name: "Request attendance correction" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Corrected status" }));
    fireEvent.click(screen.getByRole("option", { name: "Present" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
      target: { value: "Teacher verified the student was present." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit correction" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(patchMock.mock.calls[0]?.[1]?.params?.path).toEqual({ recordId: "rec-2" });
    expect(patchMock.mock.calls[0]?.[1]?.body).toMatchObject({
      status: "present",
      reason: "Teacher verified the student was present.",
    });
  });

  test("hides correction and export actions from a view-only role", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    await renderWithRole(Page, "SUPPORT_AGENT");
    expect(await screen.findByText("Export unavailable")).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Amina Hassan" }))[0]!);
    expect(await screen.findAllByText("Read only")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request correction" })).toBeNull();
  });

  test("starts a typed XLSX export with active filters", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    await renderWithRole(
      Page,
      "ORG_ADMIN",
      `${PAGE}&class_id=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Export XLSX" }));
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0]?.[1]?.body).toMatchObject({
      file_format: "xlsx",
      class_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(await screen.findByRole("link", { name: "Download report" })).toBeTruthy();
  });

  test("has no automated accessibility violations in the populated dashboard", async () => {
    const Page = (await import("../views/AttendanceDashboardView")).default;
    const { container } = await renderWithRole(Page);
    await screen.findByRole("heading", { name: "Attendance monitoring" });
    await expectNoA11yViolations(container);
  });
});
