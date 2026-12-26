import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

/**
 * Parents: each row edits the parent's name and phone, and deactivates or reactivates their
 * account (a parent is never deleted) — for staff holding the permissions, never for a principal.
 */

const CHILD = {
  student_id: "student-1",
  first_name: "Ali",
  last_name: "Hassan",
  admission_number: null,
  relationship: "father",
  class_label: "Grade 1 – A",
};

const HASSAN = {
  user_id: "parent-1",
  display_name: "Hassan Ali",
  email: "hassan@example.test",
  phone: "+96550000001",
  member_code: "PAR-100001",
  status: "active",
  last_login_at: null,
  children: [CHILD],
};

const MONA = {
  ...HASSAN,
  user_id: "parent-2",
  display_name: "Mona Saleh",
  email: "mona@example.test",
  member_code: "PAR-100002",
  status: "suspended",
  children: [],
};

const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve<unknown>(
    path === "/api/parents"
      ? { data: { parents: [HASSAN, MONA], next_cursor: null } }
      : { data: { sessions: [], devices: [] } },
  ),
);
const patchMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { revoked: 0, invitations_revoked: 0 } }),
);
mock.module("../../../lib/api", () => ({ api: { GET: getMock, PATCH: patchMock } }));

async function renderPage(roles: string[] = ["ORG_ADMIN"]) {
  const Page: ComponentType = (await import("./ParentDirectoryPage")).default;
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
  patchMock.mockClear();
});

describe("ParentDirectoryPage", () => {
  test("edits a parent's name and phone, without a role picker", async () => {
    await renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Hassan Ali" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: /Role/ })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Display name/), {
      target: { value: "Hassan Al-Ali" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}", {
        params: { path: { userId: "parent-1" } },
        body: { display_name: "Hassan Al-Ali" },
      }),
    );
  });

  test("deactivates an active parent after confirmation; a suspended one offers Reactivate", async () => {
    await renderPage();
    await screen.findByRole("button", { name: "Deactivate Hassan Ali" });
    expect(screen.queryByRole("button", { name: "Deactivate Mona Saleh" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reactivate Mona Saleh" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Deactivate Hassan Ali" }));
    const dialog = await screen.findByRole("dialog", { name: "Deactivate user" });
    expect(patchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}/deactivate", {
        params: { path: { userId: "parent-1" } },
      }),
    );
  });

  test("reactivates a suspended parent", async () => {
    await renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Reactivate Mona Saleh" }));
    const dialog = await screen.findByRole("dialog", { name: "Reactivate user" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reactivate" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}", {
        params: { path: { userId: "parent-2" } },
        body: { status: "active" },
      }),
    );
  });

  test("a principal (user:read only) sees the parents but no row actions", async () => {
    await renderPage(["PRINCIPAL"]);
    expect(await screen.findByText("Hassan Ali")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Hassan Ali" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deactivate Hassan Ali" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reactivate Mona Saleh" })).toBeNull();
  });
});
