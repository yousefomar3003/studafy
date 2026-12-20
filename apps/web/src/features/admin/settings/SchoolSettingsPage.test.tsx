import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

/**
 * Interaction coverage for the settings hub: each section loads its current value, saves a change
 * through its own `PATCH`, and reflects the response back into the field — the acceptance criterion
 * ("each setting persists and reflects") exercised directly rather than only via e2e. The
 * discipline-visibility toggle additionally confirms the destructive-change dialog fires. Grading
 * is not a school setting any more: a note points to Academic setup.
 */

const USER_ID = "user-1";

let schoolSettings = {
  locale: "en" as const,
  timezone: "Africa/Casablanca",
  grading_scheme: "letter" as const,
  invitation_expiry_days: 7,
  attendance_alert_threshold: 75,
  absence_alert_threshold: 25,
  parent_discipline_visibility: false,
  allow_parent_device_signin: true,
  allow_voice_notes: true,
  attendance_correction_window_hours: 48,
  exam_structure: "midterm" as "midterm" | "periods",
  exam_weights: { midterm: 30, final_exam: 40, quiz: 15, homework: 15 } as Record<string, number>,
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
};

let myUser = {
  id: USER_ID,
  school_id: "school-1",
  email: "admin@example.edu",
  display_name: "Jamie Admin",
  status: "active" as const,
  roles: ["ORG_ADMIN"] as const,
  email_verified_at: "2026-08-01T00:00:00.000Z",
  last_login_at: "2026-08-01T00:00:00.000Z",
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
};

interface IdentityFixture {
  name: string;
  name_ar: string | null;
  email: string;
  address: string | null;
  phone: string | null;
  logo: {
    content_type: string;
    size_bytes: number;
    status: "ready" | "checking" | "rejected";
    url: string | null;
    url_expires_at: string | null;
  } | null;
  updated_at: string | null;
}

const initialIdentity = (): IdentityFixture => ({
  name: "Al Noor School",
  name_ar: null,
  email: "office@alnoor.example",
  address: null,
  phone: null,
  logo: null,
  updated_at: null,
});

let schoolIdentity = initialIdentity();

const SUBSCRIPTION_OVERVIEW = {
  subscription: {
    id: "sub-1",
    status: "active",
    currentPeriodStart: "2026-08-01T00:00:00.000Z",
    currentPeriodEnd: "2026-09-01T00:00:00.000Z",
    cancelAtPeriodEnd: false,
    cancellationRequestedAt: null,
    cancellationReason: null,
    retentionState: "none",
  },
  plan: { id: "plan-1", code: "growth", displayName: "Studafy Growth" },
  seats: { used: 7, cap: 20 },
  storage: { usedBytes: 524_288_000, capBytes: 1_048_576_000, fractionUsed: 0.5 },
};

type Mode = "per_subject" | "daily";
interface GradeLevelModeFixture {
  grade_level_id: string;
  attendance_mode: Mode;
}

interface AttendanceSettingsFixture {
  attendance_mode: Mode;
  school_days: number[];
  grade_level_modes: GradeLevelModeFixture[];
  is_school_day_today: boolean;
  today: string;
  saved_at: string | null;
  school_days_enforced: boolean;
  suggested_school_days: number[] | null;
  pending: {
    attendance_mode: Mode;
    school_days: number[];
    grade_level_modes: GradeLevelModeFixture[];
    effective_from: string;
  } | null;
}

const initialAttendanceSettings = (): AttendanceSettingsFixture => ({
  attendance_mode: "per_subject",
  school_days: [7, 1, 2, 3, 4],
  grade_level_modes: [],
  is_school_day_today: true,
  today: "2026-08-16",
  saved_at: null,
  school_days_enforced: false,
  suggested_school_days: null,
  pending: null,
});

let attendanceSettings = initialAttendanceSettings();

const gradeLevel = (id: string, name: string, archived = false) => ({
  id,
  school_id: "school-1",
  name,
  name_ar: null,
  sort_order: 0,
  archived_at: archived ? "2026-08-01T00:00:00.000Z" : null,
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
});

const GRADE_LEVELS = [
  gradeLevel("g-kg", "KG 1"),
  gradeLevel("g-1", "Grade 1"),
  gradeLevel("g-10", "Grade 10"),
  gradeLevel("g-old", "Old grade", true),
];

function getMockImplementation(path: string) {
  if (path === "/api/attendance/settings") {
    return Promise.resolve<unknown>({ data: attendanceSettings });
  }
  if (path === "/api/academics/grade-levels") {
    return Promise.resolve<unknown>({
      data: { grade_levels: GRADE_LEVELS, total: GRADE_LEVELS.length },
    });
  }
  if (path === "/api/schools/current/settings") {
    return Promise.resolve<unknown>({ data: schoolSettings });
  }
  if (path === "/api/users/{userId}") {
    return Promise.resolve<unknown>({ data: myUser });
  }
  if (path === "/api/subscriptions/current") {
    return Promise.resolve<unknown>({ data: SUBSCRIPTION_OVERVIEW });
  }
  if (path === "/api/schools/current/identity") {
    return Promise.resolve<unknown>({ data: schoolIdentity });
  }
  throw new Error(`Unhandled GET ${path}`);
}

function patchMockImplementation(path: string, init?: { body?: Record<string, unknown> }) {
  const body = init?.body ?? {};
  if (path === "/api/schools/current/settings") {
    schoolSettings = { ...schoolSettings, ...body, updated_at: "2026-08-16T00:00:00.000Z" };
    return Promise.resolve<unknown>({ data: schoolSettings });
  }
  if (path === "/api/users/{userId}") {
    myUser = { ...myUser, ...body, updated_at: "2026-08-16T00:00:00.000Z" };
    return Promise.resolve<unknown>({ data: myUser });
  }
  if (path === "/api/schools/current/identity") {
    schoolIdentity = { ...schoolIdentity, ...body };
    return Promise.resolve<unknown>({ data: schoolIdentity });
  }
  throw new Error(`Unhandled PATCH ${path}`);
}

const APPLY_RESULT = {
  academic_year_id: "year-1",
  academic_year_name: "2026–2027",
  structure: "midterm",
  updated: [{ config_id: "c-1", subject_name: "Mathematics", section_id: null }],
  skipped: [
    {
      config_id: "c-2",
      subject_name: "Science",
      section_id: null,
      reason: "has_marks",
      detail: null,
    },
  ],
};

function postMockImplementation(path: string) {
  if (path === "/api/grading/exam-structure/apply") {
    return Promise.resolve<unknown>({ data: APPLY_RESULT });
  }
  if (path === "/api/storage/uploads/request-upload") {
    return Promise.resolve<unknown>({
      data: {
        storage_key: "schools/school-1/uploads/staged/logo.png",
        upload_url: "https://storage.example/presigned",
        expires_at: "2026-08-16T00:15:00.000Z",
      },
    });
  }
  throw new Error(`Unhandled POST ${path}`);
}

/** `PUT /api/attendance/settings`: a change always applies from the school's next day. */
function putMockImplementation(path: string, init?: { body?: Record<string, unknown> }) {
  if (path === "/api/attendance/settings") {
    const body = init?.body as {
      attendance_mode: Mode;
      school_days: number[];
      grade_level_modes?: GradeLevelModeFixture[];
    };
    attendanceSettings = {
      ...attendanceSettings,
      saved_at: "2026-08-16T00:00:00.000Z",
      school_days_enforced: true,
      suggested_school_days: null,
      pending: {
        attendance_mode: body.attendance_mode,
        school_days: body.school_days,
        grade_level_modes: body.grade_level_modes ?? attendanceSettings.grade_level_modes,
        effective_from: "2026-08-17",
      },
    };
    return Promise.resolve<unknown>({ data: attendanceSettings });
  }
  if (path === "/api/schools/current/identity/logo") {
    schoolIdentity = {
      ...schoolIdentity,
      logo: {
        content_type: "image/png",
        size_bytes: 1024,
        status: "checking",
        url: null,
        url_expires_at: null,
      },
    };
    return Promise.resolve<unknown>({ data: schoolIdentity });
  }
  throw new Error(`Unhandled PUT ${path}`);
}

const getMock = mock(getMockImplementation);
const patchMock = mock(patchMockImplementation);
const postMock = mock(postMockImplementation);
const putMock = mock(putMockImplementation);
const deleteMock = mock((path: string) => {
  if (path === "/api/schools/current/identity/logo") {
    schoolIdentity = { ...schoolIdentity, logo: null };
    return Promise.resolve<unknown>({ data: schoolIdentity });
  }
  throw new Error(`Unhandled DELETE ${path}`);
});
/** The pre-signed PUT goes straight to storage with `fetch`; stubbed per test (not with
 * `mock.module`, which would leak into every other test file in the run). */
const uploadMock = mock(async (_url: string, _init?: RequestInit) => new Response(null));
const originalFetch = globalThis.fetch;

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, PATCH: patchMock, POST: postMock, PUT: putMock, DELETE: deleteMock },
}));

const loadPage = async (): Promise<ComponentType> => (await import("./SchoolSettingsPage")).default;

/** Builds a JWT-shaped string (header.payload.signature), unsigned — matches
 * `access-token-claims.test.ts` and `TimetableBuilderPage.test.tsx`. */
function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAsOrgAdmin(Page: ComponentType, entry = "/portal/admin/settings") {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ sub: USER_ID, roles: ["ORG_ADMIN"] }),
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
          <MemoryRouter initialEntries={[entry]}>
            <Page />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  schoolSettings = {
    locale: "en",
    timezone: "Africa/Casablanca",
    grading_scheme: "letter",
    invitation_expiry_days: 7,
    attendance_alert_threshold: 75,
    absence_alert_threshold: 25,
    parent_discipline_visibility: false,
    allow_parent_device_signin: true,
    allow_voice_notes: true,
    attendance_correction_window_hours: 48,
    exam_structure: "midterm",
    exam_weights: { midterm: 30, final_exam: 40, quiz: 15, homework: 15 },
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
  };
  myUser = {
    id: USER_ID,
    school_id: "school-1",
    email: "admin@example.edu",
    display_name: "Jamie Admin",
    status: "active",
    roles: ["ORG_ADMIN"],
    email_verified_at: "2026-08-01T00:00:00.000Z",
    last_login_at: "2026-08-01T00:00:00.000Z",
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
  };
  attendanceSettings = initialAttendanceSettings();
  schoolIdentity = initialIdentity();
  globalThis.fetch = originalFetch;
  deleteMock.mockClear();
  uploadMock.mockClear();
  getMock.mockClear();
  patchMock.mockClear();
  postMock.mockClear();
  putMock.mockClear();
});

describe("SchoolSettingsPage — Attendance", () => {
  test("shows the mode and school days in force, and that changes apply from tomorrow", async () => {
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const perSubject = within(card).getByRole("radio", { name: "One register per subject" });
    await waitFor(() => expect((perSubject as HTMLInputElement).checked).toBe(true));
    expect(
      (within(card).getByRole("radio", { name: "Once a day per section" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    for (const day of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]) {
      expect((within(card).getByRole("checkbox", { name: day }) as HTMLInputElement).checked).toBe(
        true,
      );
    }
    expect(
      (within(card).getByRole("checkbox", { name: "Friday" }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(within(card).getByText(/Changes apply from tomorrow/)).toBeTruthy();
    expect(within(card).queryByTestId("attendance-mode-pending")).toBeNull();
  });

  test("saves the mode and days with one PUT, then shows the pending change", async () => {
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const daily = within(card).getByRole("radio", { name: "Once a day per section" });
    await waitFor(() => expect((daily as HTMLInputElement).disabled).toBe(false));
    await within(card).findByRole("group", { name: "Attendance by grade" });
    fireEvent.click(daily);
    fireEvent.click(within(card).getByRole("checkbox", { name: "Thursday" }));
    fireEvent.click(within(card).getByRole("checkbox", { name: "Saturday" }));
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith("/api/attendance/settings", {
        body: { attendance_mode: "daily", school_days: [7, 1, 2, 3, 6], grade_level_modes: [] },
      }),
    );
    const pending = await within(card).findByTestId("attendance-mode-pending");
    expect(pending.textContent).toBe(
      "From 2026-08-17: Once a day per section, Sunday, Monday, Tuesday, Wednesday, Saturday.",
    );
  });

  test("refuses to save with no school day", async () => {
    attendanceSettings = { ...initialAttendanceSettings(), school_days: [1] };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const monday = within(card).getByRole("checkbox", { name: "Monday" }) as HTMLInputElement;
    await waitFor(() => expect(monday.checked).toBe(true));
    fireEvent.click(monday);
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));

    expect(await within(card).findByText("Choose at least one school day.")).toBeTruthy();
    expect(putMock).not.toHaveBeenCalled();
  });

  test("a pending change is what the form edits, and is listed", async () => {
    attendanceSettings = {
      ...initialAttendanceSettings(),
      pending: {
        attendance_mode: "daily",
        school_days: [1, 2],
        grade_level_modes: [],
        effective_from: "2026-08-17",
      },
    };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const daily = within(card).getByRole("radio", { name: "Once a day per section" });
    await waitFor(() => expect((daily as HTMLInputElement).checked).toBe(true));
    expect(within(card).getByTestId("attendance-mode-pending").textContent).toBe(
      "From 2026-08-17: Once a day per section, Monday, Tuesday.",
    );
  });

  test("until the first save it says school days aren't enforced; once saved it doesn't", async () => {
    await renderAsOrgAdmin(await loadPage());
    const card = screen.getByRole("region", { name: "Attendance" });
    expect((await within(card).findByTestId("attendance-days-not-enforced")).textContent).toBe(
      "School days aren't enforced until you save these settings.",
    );
    cleanup();

    attendanceSettings = {
      ...initialAttendanceSettings(),
      saved_at: "2026-08-10T00:00:00.000Z",
      school_days_enforced: true,
    };
    await renderAsOrgAdmin(await loadPage());
    const savedCard = screen.getByRole("region", { name: "Attendance" });
    const sunday = within(savedCard).getByRole("checkbox", { name: "Sunday" }) as HTMLInputElement;
    await waitFor(() => expect(sunday.disabled).toBe(false));
    expect(within(savedCard).queryByTestId("attendance-days-not-enforced")).toBeNull();
  });

  test("before the first save the suggested week fills the school days, with a hint", async () => {
    attendanceSettings = { ...initialAttendanceSettings(), suggested_school_days: [1, 2, 3, 4, 5] };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const friday = within(card).getByRole("checkbox", { name: "Friday" }) as HTMLInputElement;
    await waitFor(() => expect(friday.checked).toBe(true));
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday"]) {
      expect((within(card).getByRole("checkbox", { name: day }) as HTMLInputElement).checked).toBe(
        true,
      );
    }
    expect(
      (within(card).getByRole("checkbox", { name: "Sunday" }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(within(card).getByTestId("attendance-days-suggested").textContent).toBe(
      "Suggested for your school's country. Check it and save.",
    );
  });

  test("no hint when there is no suggested week", async () => {
    await renderAsOrgAdmin(await loadPage());
    const card = screen.getByRole("region", { name: "Attendance" });
    await within(card).findByTestId("attendance-days-not-enforced");
    expect(within(card).queryByTestId("attendance-days-suggested")).toBeNull();
  });

  test("each grade's select starts from its override, else 'Same as school'", async () => {
    attendanceSettings = {
      ...initialAttendanceSettings(),
      grade_level_modes: [{ grade_level_id: "g-kg", attendance_mode: "daily" }],
    };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const group = await within(card).findByRole("group", { name: "Attendance by grade" });
    await waitFor(() =>
      expect(within(group).getByRole("combobox", { name: "KG 1" }).textContent).toContain(
        "Once a day per section",
      ),
    );
    expect(within(group).getByRole("combobox", { name: "Grade 1" }).textContent).toContain(
      "Same as school",
    );
    expect(within(group).getByRole("combobox", { name: "Grade 10" }).textContent).toContain(
      "Same as school",
    );
    // An archived grade isn't offered.
    expect(within(group).queryByRole("combobox", { name: "Old grade" })).toBeNull();
  });

  test("a pending change's grade overrides are what the selects edit", async () => {
    attendanceSettings = {
      ...initialAttendanceSettings(),
      grade_level_modes: [{ grade_level_id: "g-kg", attendance_mode: "daily" }],
      pending: {
        attendance_mode: "per_subject",
        school_days: [7, 1, 2, 3, 4],
        grade_level_modes: [{ grade_level_id: "g-1", attendance_mode: "daily" }],
        effective_from: "2026-08-17",
      },
    };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const group = await within(card).findByRole("group", { name: "Attendance by grade" });
    await waitFor(() =>
      expect(within(group).getByRole("combobox", { name: "Grade 1" }).textContent).toContain(
        "Once a day per section",
      ),
    );
    expect(within(group).getByRole("combobox", { name: "KG 1" }).textContent).toContain(
      "Same as school",
    );
  });

  test("saving sends only the grades that don't follow the school", async () => {
    attendanceSettings = {
      ...initialAttendanceSettings(),
      grade_level_modes: [
        { grade_level_id: "g-kg", attendance_mode: "daily" },
        { grade_level_id: "g-10", attendance_mode: "daily" },
      ],
    };
    await renderAsOrgAdmin(await loadPage());

    const card = screen.getByRole("region", { name: "Attendance" });
    const group = await within(card).findByRole("group", { name: "Attendance by grade" });
    const grade10 = within(group).getByRole("combobox", { name: "Grade 10" });
    await waitFor(() => expect(grade10.textContent).toContain("Once a day per section"));

    // Grade 1 now takes attendance once a day; Grade 10 goes back to following the school.
    fireEvent.click(within(group).getByRole("combobox", { name: "Grade 1" }));
    fireEvent.click(within(group).getByRole("option", { name: "Once a day per section" }));
    fireEvent.click(grade10);
    fireEvent.click(within(group).getByRole("option", { name: "Same as school" }));
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith("/api/attendance/settings", {
        body: {
          attendance_mode: "per_subject",
          school_days: [7, 1, 2, 3, 4],
          grade_level_modes: [
            { grade_level_id: "g-kg", attendance_mode: "daily" },
            { grade_level_id: "g-1", attendance_mode: "daily" },
          ],
        },
      }),
    );
  });
});

describe("SchoolSettingsPage", () => {
  test("loads current values into every section", async () => {
    await renderAsOrgAdmin(await loadPage());

    expect(await screen.findByDisplayValue("Jamie Admin")).toBeTruthy();
    expect(screen.getByDisplayValue("admin@example.edu")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Timezone" }).textContent).toContain(
      "Casablanca — Africa/Casablanca",
    );
    expect(screen.getByDisplayValue("75")).toBeTruthy();
    expect(screen.getByDisplayValue("25")).toBeTruthy();
    expect(screen.getByDisplayValue("48")).toBeTruthy();
  });

  test("saves the profile display name and reflects it back", async () => {
    await renderAsOrgAdmin(await loadPage());

    // `getByLabelText` would match the required-field asterisk into the label text; `getByRole`
    // with an accessible name doesn't (see packages/ui/src/components/input/input.test.tsx).
    const nameInput = await screen.findByRole("textbox", { name: "Display name" });
    fireEvent.change(nameInput, { target: { value: "Jamie Principal" } });

    const profileCard = screen.getByRole("region", { name: "Profile" });
    fireEvent.click(within(profileCard).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/users/{userId}",
        expect.objectContaining({
          params: { path: { userId: USER_ID } },
          body: { display_name: "Jamie Principal" },
        }),
      );
    });
    await screen.findByDisplayValue("Jamie Principal");
  });

  test("saves locale and timezone directly, without a confirm dialog", async () => {
    await renderAsOrgAdmin(await loadPage());

    const timezone = screen.getByRole("combobox", { name: "Timezone" });
    await waitFor(() => expect(timezone.textContent).toContain("Africa/Casablanca"));
    fireEvent.click(screen.getByRole("combobox", { name: "Default language" }));
    fireEvent.click(screen.getByRole("option", { name: "Français" }));
    // The time zone is picked from a list, not typed.
    fireEvent.click(timezone);
    fireEvent.click(screen.getByRole("option", { name: /^Amman — Asia\/Amman/ }));

    const localeCard = screen.getByRole("region", { name: "Locale and timezone" });
    fireEvent.click(within(localeCard).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({ body: { locale: "fr", timezone: "Asia/Amman" } }),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("grading is not a school setting: a note points to Academic setup instead", async () => {
    await renderAsOrgAdmin(await loadPage());

    const note = await screen.findByRole("region", { name: "Grades and letters" });
    expect(
      within(note).getByText("Grades, letters and pass marks are set in Academic setup."),
    ).toBeTruthy();
    expect(
      within(note).getByRole("link", { name: "Open Academic setup" }).getAttribute("href"),
    ).toBe("/portal/principal/academic-setup");
    expect(within(note).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Grading scheme" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Grading scheme" })).toBeNull();
  });

  test("toggling parent discipline visibility asks for confirmation before saving", async () => {
    await renderAsOrgAdmin(await loadPage());

    const toggle = await screen.findByLabelText(
      "Parents can view their child's resolved discipline incidents",
    );
    fireEvent.click(toggle);

    const alertsCard = screen.getByRole("region", { name: "Attendance alerts" });
    fireEvent.click(within(alertsCard).getByRole("button", { name: "Save changes" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Show discipline incidents to parents?",
    });
    expect(patchMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save anyway" }));

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({
          body: expect.objectContaining({ parent_discipline_visibility: true }),
        }),
      );
    });
  });

  test("parents adding a child to their phone is on by default and can be turned off", async () => {
    await renderAsOrgAdmin(await loadPage());

    const toggle = (await screen.findByLabelText(
      "Parents can add their child's account to their phone",
    )) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(true));
    fireEvent.click(toggle);

    const card = screen.getByRole("region", { name: "Parent app" });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({
          body: { allow_parent_device_signin: false, allow_voice_notes: true },
        }),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("voice messages in chats are on by default and can be turned off", async () => {
    await renderAsOrgAdmin(await loadPage());

    const toggle = (await screen.findByLabelText(
      "Parents and teachers can send voice messages in chats",
    )) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(true));
    fireEvent.click(toggle);

    const card = screen.getByRole("region", { name: "Parent app" });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({
          body: { allow_parent_device_signin: true, allow_voice_notes: false },
        }),
      );
    });
  });

  test("invitation link validity loads, refuses out-of-range days, and saves", async () => {
    await renderAsOrgAdmin(await loadPage());

    const field = (await screen.findByLabelText(/Invitation link valid for/)) as HTMLInputElement;
    await waitFor(() => expect(field.value).toBe("7"));
    const card = screen.getByRole("region", { name: "Invitations" });

    fireEvent.change(field, { target: { value: "400" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    expect(
      await within(card).findByText("Enter a whole number of days from 1 to 365."),
    ).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "14" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({ body: { invitation_expiry_days: 14 } }),
      );
    });
  });

  test("exam system: switching to periods shows its parts with defaults and saves them", async () => {
    await renderAsOrgAdmin(await loadPage());

    const examCard = await screen.findByRole("region", { name: "Exam system" });
    await waitFor(() =>
      expect(within(examCard).getByRole("spinbutton", { name: "Midterm exam" })).toHaveProperty(
        "value",
        "30",
      ),
    );
    fireEvent.click(
      within(examCard).getByLabelText(
        "First period exam, second period exam and final exam, plus quizzes and homework",
      ),
    );
    expect(within(examCard).queryByRole("spinbutton", { name: "Midterm exam" })).toBeNull();
    expect(within(examCard).getByRole("spinbutton", { name: "Second period exam" })).toHaveProperty(
      "value",
      "20",
    );
    // Applying is only offered for what is saved.
    expect(within(examCard).getByRole("button", { name: "Apply to all subjects" })).toHaveProperty(
      "disabled",
      true,
    );

    fireEvent.click(within(examCard).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/settings",
        expect.objectContaining({
          body: {
            exam_structure: "periods",
            exam_weights: {
              first_period: 20,
              second_period: 20,
              final_exam: 30,
              quiz: 15,
              homework: 15,
            },
          },
        }),
      );
    });
  });

  test("exam system: weights that do not total 100 are not saved", async () => {
    await renderAsOrgAdmin(await loadPage());

    const examCard = await screen.findByRole("region", { name: "Exam system" });
    const final = await within(examCard).findByRole("spinbutton", { name: "Final exam" });
    fireEvent.change(final, { target: { value: "50" } });
    expect(within(examCard).getByText("Total: 110% (must be 100%)")).toBeTruthy();

    fireEvent.click(within(examCard).getByRole("button", { name: "Save changes" }));
    expect(patchMock).not.toHaveBeenCalled();
  });

  test("exam system: apply to all subjects confirms, then reports what changed", async () => {
    await renderAsOrgAdmin(await loadPage());

    const examCard = await screen.findByRole("region", { name: "Exam system" });
    const apply = await within(examCard).findByRole("button", { name: "Apply to all subjects" });
    await waitFor(() => expect(apply).toHaveProperty("disabled", false));
    fireEvent.click(apply);

    const dialog = await screen.findByRole("dialog", {
      name: "Apply the exam system to all subjects?",
    });
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply to all subjects" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/api/grading/exam-structure/apply"));
    expect(
      await within(examCard).findByText("1 subjects in 2026–2027 now use this system."),
    ).toBeTruthy();
    expect(
      within(examCard).getByText("Not changed because they already have marks: Science."),
    ).toBeTruthy();
  });
});

describe("SchoolSettingsPage — School identity", () => {
  test("loads the school's details; the registration email is read-only", async () => {
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    await waitFor(() =>
      expect(
        (within(card).getByRole("textbox", { name: "School name" }) as HTMLInputElement).value,
      ).toBe("Al Noor School"),
    );
    const email = within(card).getByDisplayValue("office@alnoor.example") as HTMLInputElement;
    expect(email.readOnly).toBe(true);
    expect(within(card).getByText("No logo yet.")).toBeTruthy();
  });

  test("sends only the changed fields, and refuses a bad phone number", async () => {
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    const name = within(card).getByRole("textbox", { name: "School name" }) as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe("Al Noor School"));

    fireEvent.change(within(card).getByRole("textbox", { name: "School name in Arabic" }), {
      target: { value: "مدرسة النور" },
    });
    fireEvent.change(within(card).getByRole("textbox", { name: "Phone" }), {
      target: { value: "call us" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    expect(
      await within(card).findByText(
        "Enter a phone number using digits, with an optional + at the start.",
      ),
    ).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();

    fireEvent.change(within(card).getByRole("textbox", { name: "Phone" }), {
      target: { value: "+962 6 555 1234" },
    });
    fireEvent.change(within(card).getByRole("textbox", { name: "Address" }), {
      target: { value: "Khalda, Amman" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/identity",
        expect.objectContaining({
          body: { name_ar: "مدرسة النور", address: "Khalda, Amman", phone: "+962 6 555 1234" },
        }),
      );
    });
  });

  test("an emptied field is sent as null, and a blank name is refused", async () => {
    schoolIdentity = { ...schoolIdentity, address: "Old street 1" };
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    const address = within(card).getByRole("textbox", { name: "Address" }) as HTMLInputElement;
    await waitFor(() => expect(address.value).toBe("Old street 1"));

    fireEvent.change(within(card).getByRole("textbox", { name: "School name" }), {
      target: { value: "  " },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    expect(await within(card).findByText("Name is required")).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();

    fireEvent.change(within(card).getByRole("textbox", { name: "School name" }), {
      target: { value: "Al Noor School" },
    });
    fireEvent.change(address, { target: { value: "" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(patchMock).toHaveBeenCalledWith(
        "/api/schools/current/identity",
        expect.objectContaining({ body: { address: null } }),
      );
    });
  });

  test("uploads a logo through the storage gateway, then says it is being checked", async () => {
    globalThis.fetch = uploadMock as unknown as typeof fetch;
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    const input = (await within(card).findByLabelText("Upload a logo")) as HTMLInputElement;

    const tooBig = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    fireEvent.change(input, { target: { files: [tooBig] } });
    expect(await within(card).findByText("The logo must be 2 MB or smaller.")).toBeTruthy();
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    fireEvent.change(input, { target: { files: [svg] } });
    expect(await within(card).findByText("Choose a PNG, JPEG or WebP image.")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();

    const logo = new File([new Uint8Array(1024)], "logo.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [logo] } });
    await waitFor(() => {
      expect(postMock).toHaveBeenCalledWith(
        "/api/storage/uploads/request-upload",
        expect.objectContaining({
          body: {
            content_class: "school.logo",
            file_name: "logo.png",
            content_type: "image/png",
            size_bytes: 1024,
          },
        }),
      );
    });
    expect(uploadMock).toHaveBeenCalledWith(
      "https://storage.example/presigned",
      expect.objectContaining({ method: "PUT", body: logo }),
    );
    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith(
        "/api/schools/current/identity/logo",
        expect.objectContaining({
          body: { upload_key: "schools/school-1/uploads/staged/logo.png" },
        }),
      );
    });
    expect(await within(card).findByText(/We are checking the new logo/)).toBeTruthy();
  });

  test("shows a scanned logo and removes it", async () => {
    schoolIdentity = {
      ...schoolIdentity,
      logo: {
        content_type: "image/png",
        size_bytes: 1024,
        status: "ready",
        url: "https://storage.example/logo.png",
        url_expires_at: "2026-08-16T00:15:00.000Z",
      },
    };
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    const image = (await within(card).findByAltText("School logo")) as HTMLImageElement;
    expect(image.src).toBe("https://storage.example/logo.png");

    fireEvent.click(within(card).getByRole("button", { name: "Remove logo" }));
    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith("/api/schools/current/identity/logo");
    });
    expect(await within(card).findByText("No logo yet.")).toBeTruthy();
  });

  test("a logo that failed its scan asks for another file", async () => {
    schoolIdentity = {
      ...schoolIdentity,
      logo: {
        content_type: "image/png",
        size_bytes: 1024,
        status: "rejected",
        url: null,
        url_expires_at: null,
      },
    };
    await renderAsOrgAdmin(await loadPage());

    const card = await screen.findByRole("region", { name: "School identity" });
    expect(await within(card).findByText(/did not pass our safety check/)).toBeTruthy();
    expect(within(card).queryByAltText("School logo")).toBeNull();
  });
});

describe("SchoolSettingsPage — links to a card", () => {
  test("the setup guide's #exam-system lands on the exam system card once the settings load", async () => {
    const scrolled: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.id);
    };
    try {
      await renderAsOrgAdmin(await loadPage(), "/portal/admin/settings#exam-system");
      const card = await screen.findByRole("region", { name: "Exam system" });
      expect(card.id).toBe("exam-system");
      await waitFor(() => expect(scrolled).toContain("exam-system"));
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});
