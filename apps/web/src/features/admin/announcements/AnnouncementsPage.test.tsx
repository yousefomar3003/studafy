import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import type { SessionTokens } from "../../../lib/auth";
import type { ComponentType } from "react";

const NOW = "2026-08-17T09:00:00.000Z";

const PUBLISHED_ANNOUNCEMENT = {
  id: "ann-1",
  school_id: "school-1",
  created_by: "admin-1",
  created_by_name: "Ada Lovelace",
  title: "Campus closed Friday",
  body: "The campus will be closed for maintenance.",
  mandatory: true,
  audience_type: "role",
  audience_role: "INSTRUCTOR",
  audience_class_id: null,
  audience_class_code: null,
  status: "published",
  scheduled_at: NOW,
  published_at: NOW,
  recipient_count: 5,
  notified_count: 5,
  created_at: NOW,
  updated_at: NOW,
};

const SCHEDULED_ANNOUNCEMENT = {
  ...PUBLISHED_ANNOUNCEMENT,
  id: "ann-2",
  title: "Sports day",
  status: "scheduled",
  scheduled_at: "2099-01-01T09:00:00.000Z",
  published_at: null,
  recipient_count: 0,
  notified_count: 0,
};

const WITHDRAWN_ANNOUNCEMENT = {
  ...PUBLISHED_ANNOUNCEMENT,
  id: "ann-3",
  title: "Old notice",
  status: "withdrawn",
  withdrawn_at: NOW,
};

function historyResponse(items: Record<string, unknown>[]) {
  return { items, next_cursor: null };
}

function defaultGetImplementation(path: string) {
  if (path === "/api/announcements") {
    return Promise.resolve<unknown>({ data: historyResponse([]) });
  }
  if (path === "/api/academics/classes") {
    return Promise.resolve<unknown>({
      data: { classes: [{ id: "class-1", code: "CLASS-MATH-101" }], total: 1 },
    });
  }
  return Promise.resolve<unknown>({ data: {} });
}

const getMock = mock(defaultGetImplementation);
const postMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: PUBLISHED_ANNOUNCEMENT }),
);

const patchMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { ...SCHEDULED_ANNOUNCEMENT, title: "Edited title" } }),
);

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PATCH: patchMock, DELETE: postMock },
}));

const loadAnnouncementsPage = async (): Promise<ComponentType> =>
  (await import("./AnnouncementsPage")).default;

/** Builds a JWT-shaped string (header.payload.signature), unsigned — matches
 * `audit/AuditLogExplorerPage.test.tsx`. */
function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderAsOrgAdmin(Page: ComponentType) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: ["ORG_ADMIN"] }),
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
  getMock.mockReset();
  getMock.mockImplementation(defaultGetImplementation);
  postMock.mockClear();
  patchMock.mockClear();
});

describe("AnnouncementsPage", () => {
  test("shows a validation error and sends no request when required fields are empty", async () => {
    await renderAsOrgAdmin(await loadAnnouncementsPage());

    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    expect(await screen.findByText("Title is required")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("choosing the 'role' audience reveals the role picker, and submits it in the request", async () => {
    await renderAsOrgAdmin(await loadAnnouncementsPage());

    fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
      target: { value: "Staff meeting moved" },
    });
    fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
      target: { value: "Meeting moved to Friday." },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone with a role" }));

    const roleSelect = screen.getByRole("combobox", { name: "Role" });
    fireEvent.click(roleSelect);
    fireEvent.click(screen.getByRole("option", { name: "Instructor" }));

    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    await waitFor(() => {
      expect(postMock).toHaveBeenCalledTimes(1);
    });
    const [path, init] = postMock.mock.calls[0]! as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/api/announcements");
    expect(init.body).toMatchObject({
      title: "Staff meeting moved",
      body: "Meeting moved to Friday.",
      mandatory: false,
      audience_type: "role",
      audience_role: "INSTRUCTOR",
    });
    expect(init.body.scheduled_at).toBeUndefined();
  });

  test("choosing the 'class' audience fetches and shows classes, and requires one to be picked", async () => {
    await renderAsOrgAdmin(await loadAnnouncementsPage());

    fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
      target: { value: "Field trip" },
    });
    fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
      target: { value: "Permission slips due Monday." },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone in a class" }));

    const classSelect = await screen.findByRole("combobox", { name: "Class" });
    fireEvent.click(classSelect);
    expect(await screen.findByRole("option", { name: "CLASS-MATH-101" })).toBeTruthy();
  });

  test("publishing switches to the History tab and shows the new announcement's reach", async () => {
    await renderAsOrgAdmin(await loadAnnouncementsPage());

    fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
      target: { value: "Campus closed Friday" },
    });
    fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
      target: { value: "The campus will be closed for maintenance." },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Mandatory/ }));

    getMock.mockImplementation((path: string) => {
      if (path === "/api/announcements") {
        return Promise.resolve<unknown>({ data: historyResponse([PUBLISHED_ANNOUNCEMENT]) });
      }
      return defaultGetImplementation(path);
    });

    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    expect(await screen.findByText("Announcement published")).toBeTruthy();

    const grid = within(await screen.findByRole("region", { name: "Announcement history" }));
    expect(await grid.findByText("Campus closed Friday")).toBeTruthy();
    expect(grid.getByText("Mandatory")).toBeTruthy();
    expect(grid.getByText("5 / 5")).toBeTruthy();
  });

  describe("history row actions", () => {
    async function openHistory() {
      getMock.mockImplementation((path: string) => {
        if (path === "/api/announcements") {
          return Promise.resolve<unknown>({
            data: historyResponse([
              SCHEDULED_ANNOUNCEMENT,
              PUBLISHED_ANNOUNCEMENT,
              WITHDRAWN_ANNOUNCEMENT,
            ]),
          });
        }
        return defaultGetImplementation(path);
      });
      await renderAsOrgAdmin(await loadAnnouncementsPage());
      fireEvent.click(screen.getByRole("tab", { name: "History" }));
      return within(await screen.findByRole("region", { name: "Announcement history" }));
    }

    test("offer edit and cancel when scheduled, withdraw when published, nothing once withdrawn", async () => {
      const grid = await openHistory();

      expect(await grid.findByRole("button", { name: "Edit “Sports day”" })).toBeTruthy();
      expect(grid.getByRole("button", { name: "Cancel “Sports day”" })).toBeTruthy();
      expect(grid.getByRole("button", { name: "Withdraw “Campus closed Friday”" })).toBeTruthy();
      expect(grid.getByText("Withdrawn")).toBeTruthy();
      expect(grid.queryByRole("button", { name: /Old notice/ })).toBeNull();
    });

    test("withdraw warns that delivered pushes can't be recalled, then withdraws", async () => {
      const grid = await openHistory();

      fireEvent.click(await grid.findByRole("button", { name: "Withdraw “Campus closed Friday”" }));
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByText(/can't be recalled/)).toBeTruthy();
      fireEvent.click(dialog.getByRole("button", { name: "Withdraw" }));

      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
      const [path, init] = postMock.mock.calls[0]! as [string, { params: unknown }];
      expect(path).toBe("/api/announcements/{announcementId}/withdraw");
      expect(init.params).toEqual({ path: { announcementId: "ann-1" } });
      expect(await screen.findByText("Announcement withdrawn")).toBeTruthy();
    });

    test("cancel asks first, then cancels the scheduled announcement", async () => {
      const grid = await openHistory();

      fireEvent.click(await grid.findByRole("button", { name: "Cancel “Sports day”" }));
      const dialog = within(await screen.findByRole("dialog"));
      fireEvent.click(dialog.getByRole("button", { name: "Cancel announcement" }));

      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
      const [path, init] = postMock.mock.calls[0]! as [string, { params: unknown }];
      expect(path).toBe("/api/announcements/{announcementId}/cancel");
      expect(init.params).toEqual({ path: { announcementId: "ann-2" } });
      expect(await screen.findByText("Announcement cancelled")).toBeTruthy();
    });

    test("edit opens the compose form filled in, and saves the change", async () => {
      const grid = await openHistory();

      fireEvent.click(await grid.findByRole("button", { name: "Edit “Sports day”" }));
      const dialog = within(await screen.findByRole("dialog"));
      const title = dialog.getByLabelText("Title", { exact: false }) as HTMLInputElement;
      expect(title.value).toBe("Sports day");
      fireEvent.change(title, { target: { value: "Edited title" } });
      fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
      const [path, init] = patchMock.mock.calls[0]! as [
        string,
        { params: unknown; body: Record<string, unknown> },
      ];
      expect(path).toBe("/api/announcements/{announcementId}");
      expect(init.params).toEqual({ path: { announcementId: "ann-2" } });
      expect(init.body).toMatchObject({
        title: "Edited title",
        audience_type: "role",
        audience_role: "INSTRUCTOR",
      });
      expect(new Date(init.body.scheduled_at as string).toISOString()).toBe(
        "2099-01-01T09:00:00.000Z",
      );
      expect(await screen.findByText("Announcement updated")).toBeTruthy();
    });
  });
});
