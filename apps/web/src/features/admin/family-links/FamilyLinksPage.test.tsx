import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, useLocation } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

const UNLINKED_STUDENT = {
  id: "student-1",
  name: "Omar Saleh",
  admission_number: "ADM-002",
  created_at: "2026-08-01T00:00:00.000Z",
};

const UNLINKED_PARENT = {
  user_id: "parent-1",
  name: "Sami Alone",
  email: "sami@example.edu",
  status: "active",
  created_at: "2026-08-01T00:00:00.000Z",
};

const LINKED_PARENT = {
  user_id: "parent-2",
  display_name: "Hassan Ali",
  email: "hassan@example.test",
  phone: null,
  member_code: "PAR-100002",
  status: "active",
  last_login_at: null,
  children: [
    {
      student_id: "student-2",
      first_name: "Ali",
      last_name: "Hassan",
      admission_number: null,
      relationship: "father",
      class_label: null,
    },
  ],
};

const getMock = mock((path: string) => {
  if (path === "/api/parents") {
    return Promise.resolve<unknown>({ data: { parents: [LINKED_PARENT], next_cursor: null } });
  }
  if (path === "/api/students/{studentId}/guardians") {
    return Promise.resolve<unknown>({
      data: [{ family_id: "family-1", parent_user_id: "parent-2", relationship: "father" }],
    });
  }
  if (path === "/api/families") {
    return Promise.resolve<unknown>({
      data: { families: [{ id: "family-2", display_name: "Saleh family" }], total: 1 },
    });
  }
  if (path === "/api/finance/unlinked/students") {
    return Promise.resolve<unknown>({ data: { students: [UNLINKED_STUDENT], total: 1 } });
  }
  if (path === "/api/finance/unlinked/parents") {
    return Promise.resolve<unknown>({ data: { parents: [UNLINKED_PARENT], total: 1 } });
  }
  return Promise.resolve<unknown>({ data: {} });
});

const patchMock = mock((_path: string, _init?: unknown) => Promise.resolve<unknown>({ data: {} }));
const deleteMock = mock((_path: string, _init?: unknown) => Promise.resolve<unknown>({}));

mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: mock(), PATCH: patchMock, DELETE: deleteMock },
}));

const loadPage = async (): Promise<ComponentType> => (await import("./FamilyLinksPage")).default;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

async function renderAt(url: string, roles: string[] = ["ORG_ADMIN"]) {
  const Page = await loadPage();
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[url]}>
            <Page />
            <LocationProbe />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

const STUDENTS = { name: "Enrolled students with no guardian" };
const PARENTS = { name: "Parents with no children" };

afterEach(() => {
  cleanup();
  getMock.mockClear();
  patchMock.mockClear();
  deleteMock.mockClear();
});

const LINK_PATH = "/api/families/{familyId}/links/{parentUserId}/{studentId}";
const LINK_PARAMS = {
  params: { path: { familyId: "family-1", parentUserId: "parent-2", studentId: "student-2" } },
};

describe("FamilyLinksPage", () => {
  test("lists students without parents and parents without children, with the admin's fixes", async () => {
    await renderAt("/portal/admin/family-links");

    expect(screen.getByRole("heading", { level: 1, name: "Family links" })).toBeTruthy();
    const students = await screen.findByRole("region", STUDENTS);
    expect(await within(students).findByText("Omar Saleh")).toBeTruthy();
    const parents = screen.getByRole("region", PARENTS);
    expect(await within(parents).findByText("Sami Alone")).toBeTruthy();

    // The school admin can fix both from here, through finance's own components.
    expect((await screen.findByRole("link", { name: "Add a guardian" })).getAttribute("href")).toBe(
      "/portal/admin/students/student-1?tab=guardians",
    );
    expect(screen.getByRole("button", { name: "Link children to Sami Alone" })).toBeTruthy();
    expect(screen.queryByText("Ask a school admin to link them")).toBeNull();
  });

  test("?show=students shows only students without parents, and asks for nothing else", async () => {
    await renderAt("/portal/admin/family-links?show=students");

    const students = await screen.findByRole("region", STUDENTS);
    expect(await within(students).findByText("Omar Saleh")).toBeTruthy();
    expect(screen.queryByRole("region", PARENTS)).toBeNull();
    expect(getMock.mock.calls.some(([path]) => path === "/api/finance/unlinked/parents")).toBe(
      false,
    );
  });

  test("?show=parents shows only parents without children", async () => {
    await renderAt("/portal/admin/family-links?show=parents");

    const parents = await screen.findByRole("region", PARENTS);
    expect(await within(parents).findByText("Sami Alone")).toBeTruthy();
    expect(screen.queryByRole("region", STUDENTS)).toBeNull();
  });

  test("an unknown ?show= falls back to everyone unlinked", async () => {
    await renderAt("/portal/admin/family-links?show=bogus");

    expect(await screen.findByRole("region", STUDENTS)).toBeTruthy();
    expect(screen.getByRole("region", PARENTS)).toBeTruthy();
  });

  test("the filter narrows the page and keeps the choice in the URL", async () => {
    await renderAt("/portal/admin/family-links");
    await screen.findByRole("region", STUDENTS);

    fireEvent.click(screen.getByRole("combobox", { name: "Show" }));
    fireEvent.click(await screen.findByRole("option", { name: "Parents without children" }));

    await waitFor(() => expect(screen.queryByRole("region", STUDENTS)).toBeNull());
    expect(screen.getByRole("region", PARENTS)).toBeTruthy();
    expect(screen.getByTestId("location").textContent).toBe(
      "/portal/admin/family-links?show=parents",
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Show" }));
    fireEvent.click(await screen.findByRole("option", { name: "Students without parents" }));
    await waitFor(() => expect(screen.queryByRole("region", PARENTS)).toBeNull());
    expect(screen.getByRole("region", STUDENTS)).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: "Show" }));
    fireEvent.click(await screen.findByRole("option", { name: "Everyone unlinked" }));
    await waitFor(() => expect(screen.getByRole("region", PARENTS)).toBeTruthy());
    expect(screen.getByTestId("location").textContent).toBe("/portal/admin/family-links");
  });

  test("the Linked tab lists existing links and keeps the tab in the URL", async () => {
    await renderAt("/portal/admin/family-links");
    await screen.findByRole("region", STUDENTS);

    fireEvent.click(screen.getByRole("tab", { name: "Linked" }));

    const table = await screen.findByRole("table", { name: "Parent–child links" });
    expect(await within(table).findByText("Hassan Ali")).toBeTruthy();
    expect(within(table).getByText("Ali Hassan")).toBeTruthy();
    expect(within(table).getByText("Father")).toBeTruthy();
    expect(screen.getByTestId("location").textContent).toBe(
      "/portal/admin/family-links?tab=linked",
    );
  });

  test("a link moves to another household and changes relationship in one save", async () => {
    await renderAt("/portal/admin/family-links?tab=linked");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Edit the link between Hassan Ali and Ali Hassan",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit link" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Relationship" }));
    fireEvent.click(await screen.findByRole("option", { name: "Guardian" }));
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search families" }), {
      target: { value: "Saleh" },
    });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Saleh family" }));
    expect(within(dialog).getByText("Moves to the Saleh family household.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith(LINK_PATH, {
        ...LINK_PARAMS,
        body: { relationship: "guardian", target_family_id: "family-2" },
      }),
    );
  });

  test("a link is removed only after confirmation", async () => {
    await renderAt("/portal/admin/family-links?tab=linked");
    fireEvent.click(
      await screen.findByRole("button", { name: "Unlink Hassan Ali from Ali Hassan" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Unlink parent" });
    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith(LINK_PATH, LINK_PARAMS));
  });
});
