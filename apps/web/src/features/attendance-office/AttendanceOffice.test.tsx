import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../lib/auth";
import { expectNoA11yViolations } from "../../lib/test/axe";
import { todayIso } from "../principal/school/queries";

import type { SessionTokens } from "../../lib/auth";
import type { ComponentType } from "react";

const TODAY = todayIso();
const now = new Date();
const day = (offset: number) =>
  todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));

const session = (id: string, classId: string, status: string) => ({
  id,
  school_id: "school-1",
  class_id: classId,
  session_date: TODAY,
  period: null,
  status,
  taken_by_user_id: "user-1",
  created_at: `${TODAY}T08:00:00.000Z`,
  updated_at: `${TODAY}T08:00:00.000Z`,
});

/** Per-test API state the GET mock reads from. */
let sessions: ReturnType<typeof session>[] = [];
let records: { id: string; student_id: string; status: string; minutes_late: number | null }[] = [];
/** `GET /api/attendance/daily-sections`; undefined answers with no data (the class flow). */
let dailySections: unknown;

const dailyRegister = (id: string, sectionId: string, status: string) => ({
  id,
  school_id: "school-1",
  section_id: sectionId,
  session_date: TODAY,
  status,
  taken_by_user_id: "user-1",
  created_at: `${TODAY}T08:00:00.000Z`,
  updated_at: `${TODAY}T08:00:00.000Z`,
});

const dailySection = (
  sectionId: string,
  name: string,
  register: ReturnType<typeof dailyRegister> | null,
  homeroom: string | null = null,
) => ({
  section_id: sectionId,
  name,
  name_ar: null,
  grade_level_id: "g10",
  grade_level_name: "Grade 10",
  grade_level_name_ar: null,
  homeroom_teacher_id: homeroom ? "tp-1" : null,
  homeroom_teacher_name: homeroom,
  student_count: 2,
  effective_attendance_mode: "daily" as const,
  register,
});

interface ClassMode {
  class_id: string;
  effective_attendance_mode: "per_subject" | "daily";
}

const dailyDay = (
  mode: "per_subject" | "daily",
  isSchoolDay: boolean,
  sections: ReturnType<typeof dailySection>[] = [],
  classModes: ClassMode[] = [],
) => ({
  attendance_mode: mode,
  date: TODAY,
  is_school_day: isSchoolDay,
  sections,
  class_modes: classModes,
});

const metrics = (present: number, absent: number, late: number, excused: number) => {
  const total = present + absent + late + excused;
  const pct = (count: number) => (total === 0 ? 0 : (count / total) * 100);
  return {
    total_records: total,
    present_count: present,
    absent_count: absent,
    late_count: late,
    excused_count: excused,
    present_percent: pct(present),
    absent_percent: pct(absent),
    late_percent: pct(late),
    excused_percent: pct(excused),
  };
};

function summaryResponse(groupBy: string) {
  const items =
    groupBy === "student"
      ? [
          {
            group_by: "student",
            student_id: "s1",
            student_name: "Adam Saleh",
            admission_number: "ADM-1",
            ...metrics(5, 5, 0, 0),
          },
          {
            group_by: "student",
            student_id: "s2",
            student_name: "Bana Khoury",
            admission_number: "ADM-2",
            ...metrics(9, 0, 1, 0),
          },
        ]
      : [];
  return {
    generated_at: `${TODAY}T08:00:00.000Z`,
    period: { term_id: null, start_date: TODAY, end_date: TODAY },
    group_by: groupBy,
    attendance_alert_threshold: 75,
    totals: metrics(14, 5, 1, 0),
    items,
    pagination: { limit: 500, offset: 0, total: items.length },
  };
}

function getResponse(path: string, init?: unknown): { data?: unknown } {
  const query = (init as { params?: { query?: Record<string, unknown> } } | undefined)?.params
    ?.query;
  switch (path) {
    case "/api/attendance/reports/summary":
      return { data: summaryResponse(String(query?.group_by ?? "class")) };
    case "/api/attendance/reports/trends":
      return {
        data: {
          generated_at: `${TODAY}T08:00:00.000Z`,
          period: { term_id: "t1", start_date: day(-30), end_date: day(30) },
          interval: "week",
          points: [],
        },
      };
    case "/api/students/{studentId}":
      return {
        data: {
          id: "s1",
          first_name: "Adam",
          last_name: "Saleh",
          preferred_name: null,
          admission_number: "ADM-1",
        },
      };
    case "/api/attendance/students/{studentId}/records":
      return {
        data: {
          student_id: "s1",
          records: [
            {
              id: "r9",
              attendance_session_id: "sess-9",
              session_date: TODAY,
              period: null,
              class_id: "c1",
              class_code: "MATH-A",
              status: "absent",
              minutes_late: null,
              reason: "Sick",
            },
          ],
        },
      };
    case "/api/academics/years":
      return {
        data: {
          academic_years: [
            { id: "y1", name: "2026", status: "active", starts_on: day(-60), ends_on: day(60) },
          ],
          total: 1,
        },
      };
    case "/api/academics/years/{yearId}/terms":
      return {
        data: {
          terms: [{ id: "t1", name: "Term 1", starts_on: day(-30), ends_on: day(30) }],
          total: 1,
        },
      };
    case "/api/academics/classes":
      return {
        data: {
          classes: [
            { id: "c1", code: "MATH-A", status: "active" },
            { id: "c2", code: "SCI-B", status: "active" },
            { id: "c3", code: "ART-C", status: "active" },
          ],
          total: 3,
        },
      };
    case "/api/academics/classes/{classId}":
      return { data: { id: "c1", code: "MATH-A", status: "active" } };
    case "/api/attendance/sessions":
      return { data: { attendance_sessions: sessions, total: sessions.length } };
    case "/api/academics/classes/{classId}/enrollments":
      return {
        data: {
          enrollments: [
            { student_id: "s1", class_id: "c1", status: "active" },
            { student_id: "s2", class_id: "c1", status: "active" },
          ],
          total: 2,
        },
      };
    case "/api/students":
      return {
        data: {
          students: [
            { id: "s1", first_name: "Adam", last_name: "Saleh", preferred_name: null },
            { id: "s2", first_name: "Bana", last_name: "Khoury", preferred_name: null },
          ],
          next_cursor: null,
        },
      };
    case "/api/attendance/sessions/{sessionId}/records":
      return { data: { attendance_session_id: "sess-1", records } };
    case "/api/attendance/daily-sections":
      return { data: dailySections };
    case "/api/attendance/sections/{sectionId}/roster":
      return {
        data: {
          section_id: "sec-a",
          students: [
            { id: "s1", name: "Adam Saleh" },
            { id: "s2", name: "Bana Khoury" },
          ],
        },
      };
    case "/api/attendance/daily-registers/{registerId}/records":
      return { data: { attendance_session_id: "reg-1", records } };
    default:
      return { data: undefined };
  }
}

const getMock = mock((path: string, init?: unknown) => Promise.resolve(getResponse(path, init)));
const postMock = mock((path: string, _init?: unknown) =>
  Promise.resolve(
    path === "/api/attendance/sessions"
      ? { data: session("sess-new", "c1", "open") }
      : path === "/api/attendance/daily-registers"
        ? { data: dailyRegister("reg-new", "sec-a", "open") }
        : { data: {} },
  ),
);
const patchMock = mock((_path: string, _init?: unknown) => Promise.resolve({ data: {} }));
mock.module("../../lib/api", () => ({ api: { GET: getMock, POST: postMock, PATCH: patchMock } }));

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAt(url: string, role = "ATTENDANCE_OFFICER") {
  const OfficePage: ComponentType = (await import("./AttendanceOfficePage")).default;
  const RegisterPage: ComponentType = (await import("./RegisterPage")).default;
  const StudentPage: ComponentType = (await import("./StudentAttendancePage")).default;
  const SectionPage: ComponentType = (await import("./SectionRegisterPage")).default;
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
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[url]}>
            <main>
              <Routes>
                <Route path="/portal/attendance" element={<OfficePage />} />
                <Route path="/portal/attendance/register/:classId" element={<RegisterPage />} />
                <Route path="/portal/attendance/students/:studentId" element={<StudentPage />} />
                <Route
                  path="/portal/attendance/sections/:sectionId/register"
                  element={<SectionPage />}
                />
              </Routes>
            </main>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  sessions = [];
  records = [];
  dailySections = undefined;
  getMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
});

afterEach(cleanup);

describe("AttendanceOfficePage", () => {
  test("shows each class's register state for the day and counts what is outstanding", async () => {
    sessions = [session("sess-2", "c2", "open"), session("sess-3", "c3", "submitted")];
    await renderAt("/portal/attendance");

    const mathRow = (await screen.findByText("MATH-A")).closest("tr")!;
    expect(within(mathRow).getByText("Not started")).toBeTruthy();
    expect(within(mathRow).getByRole("link", { name: "Take attendance for MATH-A" })).toBeTruthy();

    const scienceRow = screen.getByText("SCI-B").closest("tr")!;
    expect(within(scienceRow).getByText("In progress")).toBeTruthy();

    const artRow = screen.getByText("ART-C").closest("tr")!;
    expect(within(artRow).getByText("Submitted")).toBeTruthy();

    expect(screen.getByText("1 not started")).toBeTruthy();
    expect(screen.getByText("1 in progress")).toBeTruthy();
    expect(screen.getByText("1 submitted")).toBeTruthy();
  });
});

describe("AttendanceOfficePage — attendance mode", () => {
  test("in per-subject mode it lists the term's classes", async () => {
    dailySections = dailyDay("per_subject", true);
    await renderAt("/portal/attendance");

    const mathRow = (await screen.findByText("MATH-A")).closest("tr")!;
    expect(within(mathRow).getByRole("link", { name: "Take attendance for MATH-A" })).toBeTruthy();
    expect(screen.queryByRole("table", { name: `Daily registers by section for ${TODAY}` })).toBe(
      null,
    );
  });

  test("in daily mode it lists sections, not classes, and links to each section's register", async () => {
    dailySections = dailyDay("daily", true, [
      dailySection("sec-a", "A", null, "Huda Nasser"),
      dailySection("sec-b", "B", dailyRegister("reg-b", "sec-b", "submitted")),
    ]);
    await renderAt("/portal/attendance");

    const table = await screen.findByRole("table", {
      name: `Daily registers by section for ${TODAY}`,
    });
    const rowA = (await within(table).findByText("Grade 10 – A")).closest("tr")!;
    expect(within(rowA).getByText("Huda Nasser")).toBeTruthy();
    expect(within(rowA).getByText("Not started")).toBeTruthy();
    const take = within(rowA).getByRole("link", { name: "Take attendance for Grade 10 – A" });
    expect(take.getAttribute("href")).toBe(
      `/portal/attendance/sections/sec-a/register?date=${TODAY}`,
    );

    const rowB = within(table).getByText("Grade 10 – B").closest("tr")!;
    expect(within(rowB).getByText("Submitted")).toBeTruthy();
    expect(screen.queryByText("MATH-A")).toBeNull();
    expect(screen.getByText("1 not started")).toBeTruthy();
    expect(screen.getByText("1 submitted")).toBeTruthy();
  });

  test("on a day that is not a school day it says so and offers no register to take", async () => {
    dailySections = dailyDay("daily", false, [
      dailySection("sec-a", "A", null),
      dailySection("sec-b", "B", dailyRegister("reg-b", "sec-b", "submitted")),
    ]);
    await renderAt("/portal/attendance");

    expect(
      await screen.findByText(`${TODAY} is not a school day, so no registers are taken.`),
    ).toBeTruthy();
    await screen.findByText("Grade 10 – A");
    expect(screen.queryByRole("link", { name: /Take attendance/ })).toBeNull();
    // A register that exists can still be viewed.
    expect(screen.getByRole("link", { name: "View the register for Grade 10 – B" })).toBeTruthy();
  });

  test("a mixed school lists its daily sections and the classes that take a register per subject", async () => {
    sessions = [session("sess-3", "c3", "submitted")];
    dailySections = dailyDay(
      "per_subject",
      true,
      [dailySection("sec-a", "A", null, "Huda Nasser")],
      [
        { class_id: "c1", effective_attendance_mode: "per_subject" },
        // SCI-B belongs to a grade that takes attendance once a day: its section's register counts.
        { class_id: "c2", effective_attendance_mode: "daily" },
        // ART-C is missing from the day's modes, so it follows the school.
      ],
    );
    await renderAt("/portal/attendance");

    const sections = await screen.findByRole("table", {
      name: `Daily registers by section for ${TODAY}`,
    });
    const rowA = (await within(sections).findByText("Grade 10 – A")).closest("tr")!;
    expect(
      within(rowA).getByRole("link", { name: "Take attendance for Grade 10 – A" }),
    ).toBeTruthy();

    const classes = screen.getByRole("table", { name: `Daily registers for ${TODAY}` });
    const mathRow = (await within(classes).findByText("MATH-A")).closest("tr")!;
    expect(within(mathRow).getByRole("link", { name: "Take attendance for MATH-A" })).toBeTruthy();
    const artRow = within(classes).getByText("ART-C").closest("tr")!;
    expect(within(artRow).getByText("Submitted")).toBeTruthy();
    expect(screen.queryByText("SCI-B")).toBeNull();

    expect(
      screen.getByText(
        "Some grades take attendance once a day for each section, and the others take one register per subject.",
      ),
    ).toBeTruthy();
    // One section and MATH-A not started; ART-C submitted.
    await waitFor(() => expect(screen.getByText("2 not started")).toBeTruthy());
    expect(screen.getByText("0 in progress")).toBeTruthy();
    expect(screen.getByText("1 submitted")).toBeTruthy();
  });

  test("a school that is all daily hides classes in daily mode, even with no section to list", async () => {
    dailySections = dailyDay(
      "daily",
      true,
      [],
      [
        { class_id: "c1", effective_attendance_mode: "daily" },
        { class_id: "c2", effective_attendance_mode: "daily" },
        { class_id: "c3", effective_attendance_mode: "daily" },
      ],
    );
    await renderAt("/portal/attendance");

    expect(await screen.findByText("No sections to take a register for.")).toBeTruthy();
    expect(screen.queryByRole("table", { name: `Daily registers for ${TODAY}` })).toBeNull();
    expect(screen.queryByText("MATH-A")).toBeNull();
  });

  test("a closed day also blocks taking class registers in per-subject mode", async () => {
    dailySections = dailyDay("per_subject", false);
    await renderAt("/portal/attendance");

    await screen.findByText("MATH-A");
    expect(
      screen.getByText(`${TODAY} is not a school day, so no registers are taken.`),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Take attendance/ })).toBeNull();
  });
});

describe("SectionRegisterPage", () => {
  test("submits a section's register: opens it, records every student, submits it", async () => {
    dailySections = dailyDay("daily", true, [dailySection("sec-a", "A", null)]);
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${TODAY}`);

    const absent = await screen.findByRole("radiogroup", { name: "Attendance for Bana Khoury" });
    fireEvent.click(within(absent).getByRole("radio", { name: "Absent" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit register (2 students)" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0]).toEqual([
      "/api/attendance/daily-registers",
      { body: { section_id: "sec-a", session_date: TODAY } },
    ]);
    expect(postMock.mock.calls[1]).toEqual([
      "/api/attendance/daily-registers/{registerId}/records",
      {
        params: { path: { registerId: "reg-new" } },
        body: {
          records: [
            { student_id: "s1", status: "present" },
            { student_id: "s2", status: "absent" },
          ],
        },
      },
    ]);
    expect(patchMock.mock.calls[0]).toEqual([
      "/api/attendance/daily-registers/{registerId}",
      { params: { path: { registerId: "reg-new" } }, body: { status: "submitted" } },
    ]);
  });

  test("on its own day a submitted register stays editable and re-posts only the changed marks", async () => {
    dailySections = dailyDay("daily", true, [
      dailySection("sec-a", "A", dailyRegister("reg-a", "sec-a", "submitted")),
    ]);
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "absent", minutes_late: null },
    ];
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${TODAY}`);

    const bana = await screen.findByRole("radiogroup", { name: "Attendance for Bana Khoury" });
    expect(within(bana).getByRole("radio", { name: "Absent" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    const save = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    const adam = screen.getByRole("radiogroup", { name: "Attendance for Adam Saleh" });
    fireEvent.click(within(adam).getByRole("radio", { name: "Excused" }));
    fireEvent.click(save);

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0]).toEqual([
      "/api/attendance/daily-registers/{registerId}/records",
      {
        params: { path: { registerId: "reg-a" } },
        body: { records: [{ student_id: "s1", status: "excused" }] },
      },
    ]);
    expect(patchMock).not.toHaveBeenCalled();
    expect(await screen.findByText("Changes saved.")).toBeTruthy();
  });

  test("a same-day edit the API refuses shows its message", async () => {
    postMock.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          status: 409,
          title: "Conflict",
          code: "ATTENDANCE_EDIT_WINDOW_CLOSED",
          detail: "Only on the register's day. Ask the attendance office for a correction.",
          instance: null,
          type: null,
          request_id: null,
          problem: null,
        }),
      ),
    );
    dailySections = dailyDay("daily", true, [
      dailySection("sec-a", "A", dailyRegister("reg-a", "sec-a", "submitted")),
    ]);
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "absent", minutes_late: null },
    ];
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${TODAY}`);

    const bana = await screen.findByRole("radiogroup", { name: "Attendance for Bana Khoury" });
    fireEvent.click(within(bana).getByRole("radio", { name: "Present" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Couldn't save the changes.")).toBeTruthy();
    expect(
      screen.getByText("Only on the register's day. Ask the attendance office for a correction."),
    ).toBeTruthy();
  });

  test("without the API's message, the refused edit falls back to a translated one", async () => {
    postMock.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          status: 409,
          title: "Conflict",
          code: "ATTENDANCE_EDIT_WINDOW_CLOSED",
          detail: null,
          instance: null,
          type: null,
          request_id: null,
          problem: null,
        }),
      ),
    );
    dailySections = dailyDay("daily", true, [
      dailySection("sec-a", "A", dailyRegister("reg-a", "sec-a", "submitted")),
    ]);
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "absent", minutes_late: null },
    ];
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${TODAY}`);

    const bana = await screen.findByRole("radiogroup", { name: "Attendance for Bana Khoury" });
    fireEvent.click(within(bana).getByRole("radio", { name: "Present" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText(
        "This register can only be changed on its own day. Ask the attendance office for a correction.",
      ),
    ).toBeTruthy();
  });

  test("a submitted register from another day stays read-only with a correction per record", async () => {
    const yesterday = day(-1);
    dailySections = {
      ...dailyDay("daily", true, [
        dailySection("sec-a", "A", {
          ...dailyRegister("reg-a", "sec-a", "submitted"),
          session_date: yesterday,
        }),
      ]),
      date: yesterday,
    };
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "absent", minutes_late: null },
    ];
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${yesterday}`);

    expect(
      await screen.findByRole("button", { name: "Correct the record for Bana Khoury" }),
    ).toBeTruthy();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  test("on a day that is not a school day the register cannot be taken", async () => {
    dailySections = dailyDay("daily", false, [dailySection("sec-a", "A", null)]);
    await renderAt(`/portal/attendance/sections/sec-a/register?date=${TODAY}`);

    expect(
      await screen.findByText(`${TODAY} is not a school day. Registers can't be taken on it.`),
    ).toBeTruthy();
    await screen.findByText("Adam Saleh");
    expect(screen.queryByRole("button", { name: /Submit register/ })).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });
});

describe("attendance dashboard", () => {
  test("a school admin sees registers read-only: no taking, only viewing what exists", async () => {
    sessions = [session("sess-3", "c3", "submitted")];
    await renderAt("/portal/attendance", "ORG_ADMIN");

    const mathRow = (await screen.findByText("MATH-A")).closest("tr")!;
    expect(within(mathRow).getByText("Not taken yet")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Take attendance/ })).toBeNull();
    expect(screen.getByRole("link", { name: "View the register for ART-C" })).toBeTruthy();
  });

  test("shows the day's numbers and lists students below the alert threshold", async () => {
    await renderAt("/portal/attendance");

    // The day's tiles: 14 present, 5 absent, 1 late out of 20 records.
    const dayHeading = await screen.findByRole("heading", { name: `Attendance on ${TODAY}` });
    const daySection = dayHeading.closest("section")!;
    expect(await within(daySection).findByText("14")).toBeTruthy();
    expect(within(daySection).getByText("5")).toBeTruthy();
    const atRisk = await screen.findByRole("table", { name: "Students below the alert threshold" });
    await within(atRisk).findByRole("link", { name: "Adam Saleh" });
    expect(within(atRisk).queryByRole("link", { name: "Bana Khoury" })).toBeNull();
  });

  test("searching for a student links to their attendance profile", async () => {
    await renderAt("/portal/attendance");
    const searchbox = await screen.findByRole("searchbox", { name: "Search students" });
    fireEvent.change(searchbox, { target: { value: "Adam" } });
    const results = searchbox.closest(".attendance-office__search") as HTMLElement;
    const link = await within(results).findByRole("link", { name: "Adam Saleh" });
    expect(link.getAttribute("href")).toBe("/portal/attendance/students/s1");
  });
});

describe("StudentAttendancePage", () => {
  test("shows the student's term numbers and session history", async () => {
    await renderAt("/portal/attendance/students/s1", "PRINCIPAL");

    expect(await screen.findByRole("heading", { name: "Adam Saleh", level: 1 })).toBeTruthy();
    const history = await screen.findByRole("table", { name: "Attendance history" });
    const row = (await within(history).findByText("MATH-A")).closest("tr")!;
    expect(within(row).getByText("Absent")).toBeTruthy();
    expect(within(row).getByText("Sick")).toBeTruthy();
  });
});

describe("RegisterPage", () => {
  test("a school admin sees the register read-only, without taking or correcting", async () => {
    sessions = [{ ...session("sess-1", "c1", "submitted") }];
    records = [{ id: "r1", student_id: "s1", status: "present", minutes_late: null }];
    await renderAt(`/portal/attendance/register/c1?date=${TODAY}`, "ORG_ADMIN");

    await screen.findByText("Adam Saleh");
    expect(
      screen.getByText("View-only. Registers are taken by the attendance office."),
    ).toBeTruthy();
    expect(screen.getByText("Not recorded")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Correct the record/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Submit register/ })).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  test("submits a fresh register: opens the session, records every student, submits it", async () => {
    await renderAt(`/portal/attendance/register/c1?date=${TODAY}`);

    const banaRow = (await screen.findByText("Bana Khoury")).closest("tr")!;
    fireEvent.click(within(banaRow).getByRole("radio", { name: "Absent" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit register (2 students)" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0]).toEqual([
      "/api/attendance/sessions",
      { body: { class_id: "c1", session_date: TODAY } },
    ]);
    expect(postMock.mock.calls[1]).toEqual([
      "/api/attendance/records/batch",
      {
        body: {
          attendance_session_id: "sess-new",
          records: [
            { student_id: "s1", status: "present" },
            { student_id: "s2", status: "absent" },
          ],
        },
      },
    ]);
    expect(patchMock.mock.calls[0]).toEqual([
      "/api/attendance/sessions/{sessionId}",
      { params: { path: { sessionId: "sess-new" } }, body: { status: "submitted" } },
    ]);
  });

  test("refuses to submit a late mark without minutes", async () => {
    await renderAt(`/portal/attendance/register/c1?date=${TODAY}`);

    const adamRow = (await screen.findByText("Adam Saleh")).closest("tr")!;
    fireEvent.click(within(adamRow).getByRole("radio", { name: "Late" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit register (2 students)" }));

    expect(
      await screen.findByText("Enter minutes late for every student marked late."),
    ).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("a submitted register is read-only with a correction per record", async () => {
    sessions = [{ ...session("sess-1", "c1", "submitted") }];
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "late", minutes_late: 10 },
    ];
    await renderAt(`/portal/attendance/register/c1?date=${TODAY}`);

    expect(
      await screen.findByRole("button", { name: "Correct the record for Bana Khoury" }),
    ).toBeTruthy();
    expect(screen.getByText("10 minutes late")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Submit register/ })).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });
});

describe("RegisterPage — fully recorded but not submitted", () => {
  test("offers to submit an open register whose students are all recorded", async () => {
    sessions = [{ ...session("sess-1", "c1", "open") }];
    records = [
      { id: "r1", student_id: "s1", status: "present", minutes_late: null },
      { id: "r2", student_id: "s2", status: "absent", minutes_late: null },
    ];
    await renderAt(`/portal/attendance/register/c1?date=${TODAY}`);

    fireEvent.click(await screen.findByRole("button", { name: "Submit register" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(postMock).not.toHaveBeenCalled();
    expect(patchMock.mock.calls[0]).toEqual([
      "/api/attendance/sessions/{sessionId}",
      { params: { path: { sessionId: "sess-1" } }, body: { status: "submitted" } },
    ]);
  });
});

describe("attendance office accessibility", () => {
  test("the overview has no axe violations", async () => {
    const { container } = await renderAt("/portal/attendance");
    await screen.findByText("MATH-A");
    await expectNoA11yViolations(container);
  });

  test("an open register has no axe violations", async () => {
    const { container } = await renderAt(`/portal/attendance/register/c1?date=${TODAY}`);
    await screen.findByText("Bana Khoury");
    await expectNoA11yViolations(container);
  });
});
