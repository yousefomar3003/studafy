import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, useLocation } from "react-router-dom";

import { i18next } from "../../../lib/i18n/i18next";

import type { ComponentType } from "react";

/**
 * Admin, principal & finance accounts: the admin invites by email and role (Principal, Finance or
 * another school admin), the list merges every role's invitations, and pending/expired invitations
 * can be resent.
 */

const PENDING_ID = "11111111-1111-4111-8111-111111111111";
const ACCEPTED_ID = "22222222-2222-4222-8222-222222222222";

function invitation(
  id: string,
  email: string,
  role: string,
  status: string,
  createdAt: string,
  fullName: string | null = null,
) {
  return {
    id,
    email,
    full_name: fullName,
    role,
    status,
    expires_at: "2026-12-01T00:00:00.000Z",
    revoked_at: null,
    consumed_at: status === "consumed" ? createdAt : null,
    invited_by_user_id: null,
    created_at: createdAt,
  };
}

const getMock = mock((path: string, init: { params: { query: { role: string } } }) => {
  if (path !== "/api/invitations") throw new Error(`Unhandled GET ${path}`);
  const { role } = init.params.query;
  const rows =
    role === "ORG_ADMIN"
      ? []
      : role === "PRINCIPAL"
        ? [
            invitation(
              ACCEPTED_ID,
              "head@alpha.test",
              "PRINCIPAL",
              "consumed",
              "2026-09-01T00:00:00.000Z",
            ),
          ]
        : [
            invitation(
              PENDING_ID,
              "money@alpha.test",
              "FINANCE",
              "pending",
              "2026-10-01T00:00:00.000Z",
              "Mona Saleh",
            ),
          ];
  return Promise.resolve({ data: { invitations: rows, next_cursor: null } });
});
const postMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/invitations") return Promise.resolve({ data: { token: "t" } });
  if (path === "/api/invitations/{id}/regenerate") return Promise.resolve({ data: { token: "t" } });
  throw new Error(`Unhandled POST ${path}`);
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: postMock } }));

const loadPage = async (): Promise<ComponentType> => (await import("./StaffAccountsPage")).default;

/** Renders the router's current `search`, so a test can see a query parameter being dropped. */
function LocationProbe() {
  return <output data-testid="location-search">{useLocation().search}</output>;
}

async function renderPage(initialEntry = "/portal/accounts") {
  const Page = await loadPage();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Page />
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** The 409 the API answers an email the school already has with. */
function conflict(code: string) {
  return new ApiError({
    status: 409,
    title: "Conflict",
    code: code as ApiError["code"],
    detail: "refused",
    instance: null,
    type: null,
    request_id: null,
    problem: null,
  });
}

async function submitInvite(email: string) {
  const form = await screen.findByRole("form", {
    name: /Invite an admin, principal or finance staff member|دعوة مسؤول/,
  });
  // The list must have loaded for a refused invite to find the invitation it collided with.
  await screen.findByText("money@alpha.test");
  const [name, emailField] = within(form).getAllByRole("textbox");
  fireEvent.change(name!, { target: { value: "Sara Haddad" } });
  fireEvent.change(emailField!, { target: { value: email } });
  fireEvent.submit(form);
  return form;
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
});

describe("StaffAccountsPage", () => {
  test("lists principal and finance invitations newest first", async () => {
    await renderPage();
    const table = await screen.findByRole("table", {
      name: "Admin, principal and finance invitations",
    });
    await within(table).findByText("money@alpha.test");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("Mona Saleh");
    expect(rows[0]!.textContent).toContain("money@alpha.test");
    expect(rows[0]!.textContent).toContain("Waiting for sign-in");
    expect(rows[1]!.textContent).toContain("head@alpha.test");
    expect(rows[1]!.textContent).toContain("Active");
  });

  test("the search box finds people by name or email", async () => {
    await renderPage();
    const table = await screen.findByRole("table", {
      name: "Admin, principal and finance invitations",
    });
    await within(table).findByText("money@alpha.test");
    const search = screen.getByRole("searchbox", { name: "Search" });

    fireEvent.change(search, { target: { value: "  mona " } });
    expect(within(table).queryByText("money@alpha.test")).not.toBeNull();
    expect(within(table).queryByText("head@alpha.test")).toBeNull();

    fireEvent.change(search, { target: { value: "HEAD@" } });
    expect(within(table).queryByText("head@alpha.test")).not.toBeNull();
    expect(within(table).queryByText("money@alpha.test")).toBeNull();

    fireEvent.change(search, { target: { value: "nobody" } });
    expect(await screen.findByText("No one matches that search.")).toBeDefined();

    fireEvent.change(search, { target: { value: "" } });
    expect(within(table).queryByText("money@alpha.test")).not.toBeNull();
    expect(within(table).queryByText("head@alpha.test")).not.toBeNull();
  });

  test("invites a finance staff member by email", async () => {
    await renderPage();
    const form = await screen.findByRole("form", {
      name: "Invite an admin, principal or finance staff member",
    });
    fireEvent.change(within(form).getByLabelText(/Full name/), {
      target: { value: " Omar Khalil " },
    });
    fireEvent.change(within(form).getByLabelText(/Email/), {
      target: { value: " new@alpha.test " },
    });
    fireEvent.click(within(form).getByRole("combobox", { name: /Role/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Finance" }));
    fireEvent.click(within(form).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0]).toEqual([
      "/api/invitations",
      { body: { email: "new@alpha.test", full_name: "Omar Khalil", role: "FINANCE" } },
    ]);
  });

  test("invites another school admin by email", async () => {
    await renderPage();
    const form = await screen.findByRole("form", {
      name: "Invite an admin, principal or finance staff member",
    });
    fireEvent.change(within(form).getByLabelText(/Full name/), {
      target: { value: "Lina Odeh" },
    });
    fireEvent.change(within(form).getByLabelText(/Email/), {
      target: { value: "deputy@alpha.test" },
    });
    fireEvent.click(within(form).getByRole("combobox", { name: /Role/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Org admin" }));
    fireEvent.click(within(form).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0]).toEqual([
      "/api/invitations",
      { body: { email: "deputy@alpha.test", full_name: "Lina Odeh", role: "ORG_ADMIN" } },
    ]);
  });

  test("asks for the person's name before sending", async () => {
    await renderPage();
    const form = await screen.findByRole("form", {
      name: "Invite an admin, principal or finance staff member",
    });
    fireEvent.change(within(form).getByLabelText(/Email/), {
      target: { value: "new@alpha.test" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Send invitation" }));
    expect(await within(form).findByText("Name is required")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("rejects an invalid email without calling the API", async () => {
    await renderPage();
    const form = await screen.findByRole("form", {
      name: "Invite an admin, principal or finance staff member",
    });
    fireEvent.change(within(form).getByLabelText(/Email/), { target: { value: "not-an-email" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send invitation" }));
    expect(await within(form).findByText(/valid email/i)).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test("resends a pending invitation", async () => {
    await renderPage();
    const table = await screen.findByRole("table", {
      name: "Admin, principal and finance invitations",
    });
    fireEvent.click(await within(table).findByRole("button", { name: "Resend" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/invitations/{id}/regenerate", {
        params: { path: { id: PENDING_ID } },
      }),
    );
  });

  test("?invite=1 focuses the invite form's first field, then drops the parameter", async () => {
    await renderPage("/portal/accounts?invite=1");

    const name = await screen.findByRole("textbox", { name: /full name/i });
    await waitFor(() => expect(document.activeElement).toBe(name));
    await waitFor(() => expect(screen.getByTestId("location-search").textContent).toBe(""));
  });

  test("without ?invite the form is not focused", async () => {
    await renderPage();

    const name = await screen.findByRole("textbox", { name: /full name/i });
    expect(document.activeElement).not.toBe(name);
  });

  describe("an email the school already has", () => {
    test("an existing member is explained on the field, with no resend offered", async () => {
      postMock.mockImplementationOnce(() => Promise.reject(conflict("USER_EMAIL_DUPLICATE")));
      await renderPage();
      const form = await submitInvite("head@alpha.test");

      expect(
        await within(form).findByText(
          "Someone in your school already uses this email, so there is no one to invite. Manage their account from Manage users on Home instead.",
        ),
      ).toBeTruthy();
      expect(within(form).queryByRole("button", { name: "Resend invitation" })).toBeNull();
      expect(screen.queryByText("Couldn't send the invitation.")).toBeNull();
    });

    test("a pending invitation offers to resend it instead", async () => {
      postMock.mockImplementationOnce(() => Promise.reject(conflict("INVITATION_ALREADY_PENDING")));
      await renderPage();
      const form = await submitInvite("Money@Alpha.test");

      expect(
        await within(form).findByText(
          "This email has already been invited and hasn't accepted yet.",
        ),
      ).toBeTruthy();
      fireEvent.click(within(form).getByRole("button", { name: "Resend invitation" }));
      await waitFor(() =>
        expect(postMock).toHaveBeenCalledWith("/api/invitations/{id}/regenerate", {
          params: { path: { id: PENDING_ID } },
        }),
      );
      await waitFor(() =>
        expect(within(form).queryByRole("button", { name: "Resend invitation" })).toBeNull(),
      );
    });

    test("a pending invitation not in this list is still explained, without a resend", async () => {
      postMock.mockImplementationOnce(() => Promise.reject(conflict("INVITATION_ALREADY_PENDING")));
      await renderPage();
      const form = await submitInvite("teacher@alpha.test");

      expect(
        await within(form).findByText(
          "This email has already been invited and hasn't accepted yet.",
        ),
      ).toBeTruthy();
      expect(within(form).queryByRole("button", { name: "Resend invitation" })).toBeNull();
    });

    test("in Arabic, both messages and the resend action are translated", async () => {
      await i18next.changeLanguage("ar");
      try {
        postMock.mockImplementationOnce(() => Promise.reject(conflict("USER_EMAIL_DUPLICATE")));
        await renderPage();
        let form = await submitInvite("head@alpha.test");
        expect(
          await within(form).findByText(
            "يستخدم أحد أعضاء مدرستك هذا البريد الإلكتروني بالفعل، فلا حاجة إلى دعوته. يمكنك إدارة حسابه من «إدارة المستخدمين» في الصفحة الرئيسية.",
          ),
        ).toBeTruthy();
        cleanup();

        postMock.mockImplementationOnce(() =>
          Promise.reject(conflict("INVITATION_ALREADY_PENDING")),
        );
        await renderPage();
        form = await submitInvite("money@alpha.test");
        expect(
          await within(form).findByText(
            "تمت دعوة هذا البريد الإلكتروني بالفعل ولم تُقبل الدعوة بعد.",
          ),
        ).toBeTruthy();
        expect(within(form).getByRole("button", { name: "إعادة إرسال الدعوة" })).toBeTruthy();
      } finally {
        await i18next.changeLanguage("en");
      }
    });
  });
});
