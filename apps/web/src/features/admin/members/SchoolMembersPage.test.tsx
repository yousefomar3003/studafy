import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import * as realCsv from "../../../lib/csv";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

/**
 * School members: counts of students, teachers and parents with the school's ID range, a list of
 * each role's members with their member IDs, and one-time setup codes (QA-11) in place of a shared
 * starting password.
 */

function user(id: string, name: string, role: string, code: string, status = "active") {
  return {
    id,
    school_id: "00000000-0000-4000-8000-000000000001",
    email: `${name.toLowerCase()}@alpha.test`,
    display_name: name,
    phone: null,
    status,
    email_verified_at: null,
    last_login_at: null,
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    roles: [role],
    member_codes: [code],
  };
}

const SARA = user("11111111-1111-4111-8111-111111111111", "Sara", "STUDENT", "STU-100001");
/** The student rows `GET /api/users` returns; a test may swap them. */
let studentRows: ReturnType<typeof user>[] = [SARA];

const getMock = mock(
  (path: string, init?: { params: { query: { role: string; search?: string } } }) => {
    if (path === "/api/users/member-summary") {
      return Promise.resolve({
        data: {
          school_number: 1,
          students: 120,
          teachers: 12,
          parents: 95,
          attendance_officers: 3,
        },
      });
    }
    if (path === "/api/users") {
      const rows =
        init?.params.query.role === "INSTRUCTOR"
          ? [user("22222222-2222-4222-8222-222222222222", "Omar", "INSTRUCTOR", "TCH-100001")]
          : studentRows;
      return Promise.resolve({ data: { users: rows, next_cursor: null } });
    }
    // The deactivate dialog counts the sessions and devices it will end.
    if (path === "/api/admin/users/{userId}/sessions") {
      return Promise.resolve({ data: { sessions: [] } });
    }
    if (path === "/api/admin/users/{userId}/devices") {
      return Promise.resolve({ data: { devices: [] } });
    }
    throw new Error(`Unhandled GET ${path}`);
  },
);

const SETUP_CODE = "7K3M-Q9TZ-2HXR-B8WD";
const EXPIRES_AT = "2026-11-17T09:00:00.000Z";

const postMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/users/{userId}/password/reset") {
    return Promise.resolve({
      data: { usernames: ["STU-100001"], setup_code: SETUP_CODE, expires_at: EXPIRES_AT },
    });
  }
  if (path === "/api/users/member-setup-codes") {
    return Promise.resolve({
      data: {
        issued: [
          {
            user_id: "11111111-1111-4111-8111-111111111111",
            display_name: "=Sara",
            usernames: ["STU-100001"],
            setup_code: SETUP_CODE,
            expires_at: EXPIRES_AT,
          },
        ],
        remaining: 0,
      },
    });
  }
  throw new Error(`Unhandled POST ${path}`);
});

const downloadMock = mock((_filename: string, _csv: string) => undefined);

const patchMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/users/{userId}/deactivate") {
    return Promise.resolve({ data: { revoked: 1, invitations_revoked: 0 } });
  }
  if (path === "/api/users/{userId}") return Promise.resolve({ data: SARA });
  throw new Error(`Unhandled PATCH ${path}`);
});

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock },
}));
mock.module("../../../lib/csv", () => ({ ...realCsv, downloadCsv: downloadMock }));

const loadPage = async (): Promise<ComponentType> => (await import("./SchoolMembersPage")).default;

/** As an ORG_ADMIN, who holds `user:update` and `user:suspend`. */
async function renderPage(roles: string[] = ["ORG_ADMIN"]) {
  const Page = await loadPage();
  const store = await createTestSessionStore(roles);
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
  getMock.mockClear();
  postMock.mockClear();
  patchMock.mockClear();
  downloadMock.mockClear();
  studentRows = [SARA];
});

describe("SchoolMembersPage", () => {
  test("shows how many students, teachers and parents with the school's ID range", async () => {
    await renderPage();
    const summary = await screen.findByRole("group", { name: "Members by role" });
    const students = within(summary).getByRole("region", { name: "Students" });
    expect(await within(students).findByText("120")).toBeTruthy();
    expect(within(students).getByText("IDs STU-1xxxxx")).toBeTruthy();
    const teachers = within(summary).getByRole("region", { name: "Teachers" });
    expect(within(teachers).getByText("12")).toBeTruthy();
    expect(within(teachers).getByText("IDs TCH-1xxxxx")).toBeTruthy();
    const parents = within(summary).getByRole("region", { name: "Parents" });
    expect(within(parents).getByText("95")).toBeTruthy();
    expect(within(parents).getByText("IDs PAR-1xxxxx")).toBeTruthy();
    const officers = within(summary).getByRole("region", { name: "Attendance officers" });
    expect(within(officers).getByText("3")).toBeTruthy();
    expect(within(officers).getByText("IDs ATT-1xxxxx")).toBeTruthy();
    expect(screen.getByText(/one-time setup code/)).toBeTruthy();
    expect(screen.queryByText(/pass@1234/)).toBeNull();
  });

  test("resets a member's password after confirmation and shows the new setup code", async () => {
    await renderPage();
    const table = await screen.findByRole("table", { name: "Students" });
    fireEvent.click(await within(table).findByRole("button", { name: "Reset password" }));
    const dialog = await screen.findByRole("dialog");
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset password" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/users/{userId}/password/reset", {
        params: { path: { userId: "11111111-1111-4111-8111-111111111111" } },
      }),
    );
    // Shown in the dialog, where it can be copied, because it cannot be fetched again.
    expect(await within(dialog).findByText(SETUP_CODE)).toBeTruthy();
    expect(within(dialog).getByText("STU-100001")).toBeTruthy();
  });

  test("issues codes to the role's members who cannot sign in yet and downloads them", async () => {
    await renderPage();
    await screen.findByRole("table", { name: "Students" });
    fireEvent.click(screen.getByRole("button", { name: "Issue codes to students not signed up" }));
    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith("/api/users/member-setup-codes", {
      body: { role: "STUDENT" },
    });
    const [filename, csv] = downloadMock.mock.calls[0]!;
    expect(filename).toMatch(/^setup-codes-student-\d{4}-\d{2}-\d{2}\.csv$/);
    // A name that looks like a formula is neutralised for spreadsheets.
    expect(csv).toContain(`'=Sara,STU-100001,${SETUP_CODE},2026-11-17`);
  });

  test("lists students with their IDs, and switches to teachers", async () => {
    await renderPage();
    const table = await screen.findByRole("table", { name: "Students" });
    expect(await within(table).findByText("STU-100001")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show teachers" }));
    await waitFor(() =>
      expect(
        getMock.mock.calls.some(
          ([path, init]) => path === "/api/users" && init?.params.query.role === "INSTRUCTOR",
        ),
      ).toBe(true),
    );
    const teachers = await screen.findByRole("table", { name: "Teachers" });
    expect(await within(teachers).findByText("TCH-100001")).toBeTruthy();
  });

  test("edits a member's name", async () => {
    await renderPage();
    const table = await screen.findByRole("table", { name: "Students" });
    fireEvent.click(await within(table).findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    // Only the name and phone: the member's role is not changed from here.
    expect(within(dialog).queryByRole("combobox", { name: /Role/ })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Display name/), {
      target: { value: "Sara Ali" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}", {
        params: { path: { userId: "11111111-1111-4111-8111-111111111111" } },
        body: { display_name: "Sara Ali" },
      }),
    );
  });

  test("deactivates a member only after confirmation", async () => {
    await renderPage();
    const table = await screen.findByRole("table", { name: "Students" });
    fireEvent.click(await within(table).findByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog");
    expect(patchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}/deactivate", {
        params: { path: { userId: "11111111-1111-4111-8111-111111111111" } },
      }),
    );
  });

  test("reactivates a suspended member after confirmation", async () => {
    studentRows = [
      user("33333333-3333-4333-8333-333333333333", "Lina", "STUDENT", "STU-100002", "suspended"),
    ];
    await renderPage();
    const table = await screen.findByRole("table", { name: "Students" });
    fireEvent.click(await within(table).findByRole("button", { name: "Reactivate" }));
    expect(within(table).queryByRole("button", { name: "Deactivate" })).toBeNull();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reactivate" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}", {
        params: { path: { userId: "33333333-3333-4333-8333-333333333333" } },
        body: { status: "active" },
      }),
    );
  });
});
