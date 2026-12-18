import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";
import { TEST_PROFILE, createTestSessionStore } from "../../lib/test/session";

const getMock = mock((path: string) =>
  Promise.resolve({
    data: path === "/api/account/profile" ? TEST_PROFILE : { sessions: [], devices: [] },
  }),
);
const patchMock = mock((_path: string, init: { body: { display_name: string } }) =>
  Promise.resolve({ data: { id: "user-1", display_name: init.body.display_name } }),
);
mock.module("../../lib/api", () => ({
  api: { GET: getMock, DELETE: getMock, PATCH: patchMock },
}));

async function renderSettings(roles: readonly string[]) {
  const { AuthProvider } = await import("../../lib/auth");
  const { default: SettingsPage } = await import("./SettingsPage");
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider store={store}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/portal/settings"]}>
            <SettingsPage />
          </MemoryRouter>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const field = (name: string) => screen.getByLabelText(name, { exact: false }) as HTMLInputElement;

afterEach(async () => {
  cleanup();
  getMock.mockClear();
  patchMock.mockClear();
  const { setThemePreference } = await import("../../lib/theme");
  setThemePreference("system");
});

describe("SettingsPage", () => {
  test("shows who is signed in, read-only for those who cannot edit users", async () => {
    await renderSettings(["STUDENT"]);

    await waitFor(() => expect(field("Display name").value).toBe("Fatima Al-Sabah"));
    expect(field("Display name").disabled).toBe(true);
    expect(field("Email").value).toBe("fatima@example.edu");
    expect(field("School").value).toBe("Al-Noor Academy");
    const profile = screen.getByRole("region", { name: "Profile" });
    expect(within(profile).queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  test("an admin edits their display name and saves it", async () => {
    await renderSettings(["ORG_ADMIN"]);

    await waitFor(() => expect(field("Display name").value).toBe("Fatima Al-Sabah"));
    fireEvent.change(field("Display name"), { target: { value: "  Fatima S.  " } });
    const profile = screen.getByRole("region", { name: "Profile" });
    fireEvent.click(within(profile).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchMock.mock.calls[0]?.[1].body).toEqual({ display_name: "Fatima S." });
    expect(await screen.findByText("Profile updated")).toBeTruthy();
  });

  test("an empty name is refused before saving", async () => {
    await renderSettings(["ORG_ADMIN"]);

    await waitFor(() => expect(field("Display name").value).toBe("Fatima Al-Sabah"));
    fireEvent.change(field("Display name"), { target: { value: "   " } });
    const profile = screen.getByRole("region", { name: "Profile" });
    fireEvent.click(within(profile).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Enter your name.")).toBeTruthy();
    expect(patchMock).not.toHaveBeenCalled();
  });

  test("the theme changes only when its section is saved", async () => {
    await renderSettings(["STUDENT"]);

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();

    const appearance = screen.getByRole("region", { name: "Appearance" });
    fireEvent.click(within(appearance).getByRole("button", { name: "Save changes" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  test("links to notification preferences and opens devices & sessions", async () => {
    await renderSettings(["STUDENT"]);

    expect(
      screen.getByRole("link", { name: "Manage notification preferences" }).getAttribute("href"),
    ).toBe("/portal/notifications/preferences");

    fireEvent.click(screen.getByRole("button", { name: "Devices & sessions" }));
    expect(await screen.findByRole("dialog", { name: "Devices & sessions" })).toBeTruthy();
  });

  test("staff see their staff record and payslips; students do not", async () => {
    await renderSettings(["INSTRUCTOR"]);
    const staffAccount = screen.getByRole("region", { name: "Account" });
    expect(within(staffAccount).getAllByRole("link")).toHaveLength(4);
    cleanup();

    await renderSettings(["STUDENT"]);
    const studentAccount = screen.getByRole("region", { name: "Account" });
    expect(within(studentAccount).getAllByRole("link")).toHaveLength(2);
  });

  test("has no accessibility violations", async () => {
    const { container } = await renderSettings(["ORG_ADMIN"]);
    await waitFor(() => expect(field("Display name").value).toBe("Fatima Al-Sabah"));
    await expectNoA11yViolations(container);
  });
});
