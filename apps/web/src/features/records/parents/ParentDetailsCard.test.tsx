import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { createTestSessionStore } from "../../../lib/test/session";

/**
 * A parent's contact card: "Edit contact", and for each child "Change relationship" and "Unlink",
 * which find the link's household through the child's guardians and act on the families API.
 */

const PARENT = {
  user_id: "parent-1",
  display_name: "Hassan Ali",
  email: "hassan@example.test",
  phone: null,
  member_code: "PAR-100001",
  status: "active",
  last_login_at: null,
  children: [
    {
      student_id: "student-1",
      first_name: "Ali",
      last_name: "Hassan",
      admission_number: null,
      relationship: "father",
      class_label: null,
    },
  ],
};

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/parents/{parentUserId}") return Promise.resolve<unknown>({ data: PARENT });
  if (path === "/api/students/{studentId}/guardians") {
    return Promise.resolve<unknown>({
      data: [{ family_id: "family-1", parent_user_id: "parent-1", relationship: "father" }],
    });
  }
  return Promise.resolve<unknown>({ data: undefined });
});
const patchMock = mock((_path: string, _init?: unknown) => Promise.resolve<unknown>({ data: {} }));
const deleteMock = mock((_path: string, _init?: unknown) => Promise.resolve<unknown>({}));
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, PATCH: patchMock, DELETE: deleteMock },
}));

async function renderCard(roles: string[] = ["ORG_ADMIN"]) {
  const { ParentDetailsCard } = await import("./ParentDetailsCard");
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter>
            <ParentDetailsCard parentUserId="parent-1" />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

const LINK_PATH = "/api/families/{familyId}/links/{parentUserId}/{studentId}";
const LINK_PARAMS = {
  params: { path: { familyId: "family-1", parentUserId: "parent-1", studentId: "student-1" } },
};

afterEach(() => {
  cleanup();
  getMock.mockClear();
  patchMock.mockClear();
  deleteMock.mockClear();
});

describe("ParentDetailsCard", () => {
  test("edits the parent's contact details", async () => {
    await renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Edit contact" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Phone/), {
      target: { value: "+96550000009" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/users/{userId}", {
        params: { path: { userId: "parent-1" } },
        body: { phone: "+96550000009" },
      }),
    );
  });

  test("changes a child's relationship through the link's household", async () => {
    await renderCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "Change relationship to Ali Hassan" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit link" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Relationship" }));
    fireEvent.click(await screen.findByRole("option", { name: "Guardian" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith(LINK_PATH, {
        ...LINK_PARAMS,
        body: { relationship: "guardian" },
      }),
    );
  });

  test("unlinks a child only after confirmation", async () => {
    await renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Unlink from Ali Hassan" }));
    const dialog = await screen.findByRole("dialog", { name: "Unlink parent" });
    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith(LINK_PATH, LINK_PARAMS));
  });

  test("a principal sees the card without any edit actions", async () => {
    await renderCard(["PRINCIPAL"]);
    expect(await screen.findByText(/Ali Hassan/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit contact" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change relationship/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Unlink/ })).toBeNull();
  });
});
