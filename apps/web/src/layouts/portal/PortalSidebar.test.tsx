import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";

const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: { total: 0 } }));
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

const loadDeps = async () => {
  const { AuthProvider } = await import("../../lib/auth");
  const { createSessionStore } = await import("../../lib/auth");
  const { PortalSidebar } = await import("./PortalSidebar");
  return { AuthProvider, createSessionStore, PortalSidebar };
};

/** Builds a JWT-shaped string (header.payload.signature), unsigned — matches access-token-claims.test.ts. */
function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

async function renderSidebarAs(roles: readonly string[]) {
  const { AuthProvider, createSessionStore, PortalSidebar } = await loadDeps();

  const store = createSessionStore({
    refreshClient: {
      refresh: async () => ({
        accessToken: fakeJwt({ roles }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider store={store}>
        <MemoryRouter>
          <PortalSidebar navId="portal-nav" open={false} />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  getMock.mockReset();
});

/** The exact, per-role visible menu — the "snapshot per role" this ticket's AC calls for. */
describe.each<[string, string[]]>([
  // A role with a home page of its own sees it as "Home", not as a second item (`withRoleHome`).
  ["SUPER_ADMIN", ["Home", "Notifications", "Settings", "Account"]],
  [
    "ORG_ADMIN",
    [
      "Home",
      "Notifications",
      "Staff accounts",
      "School members",
      "License",
      "Attendance",
      "Finance",
      "Lists",
      "Approvals",
      "Setup guide",
      "Settings",
      "Account",
    ],
  ],
  [
    "PRINCIPAL",
    [
      "Home",
      "Notifications",
      "License",
      "Attendance",
      "Lists",
      "Approvals",
      "Setup guide",
      "Settings",
      "Account",
    ],
  ],
  ["ATTENDANCE_OFFICER", ["Home", "Notifications", "Attendance", "Lists", "Settings", "Account"]],
  ["INSTRUCTOR", ["Home", "Notifications", "Attendance", "Lists", "Settings", "Account"]],
  ["STUDENT", ["Home", "Notifications", "Settings", "Account"]],
  ["PARENT", ["Home", "Notifications", "Settings", "Account"]],
  ["GUEST", ["Home", "Notifications", "Settings", "Account"]],
  ["FINANCE", ["Home", "Notifications", "Lists", "Setup guide", "Settings", "Account"]],
  ["SUPPORT_AGENT", ["Home", "Notifications", "Settings", "Account"]],
])("PortalSidebar for %s", (role, expectedLabels) => {
  test(`renders exactly ${expectedLabels.join(", ")}`, async () => {
    await renderSidebarAs([role]);

    const nav = await screen.findByRole("navigation", { name: "Portal" });
    const links = within(nav).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual(expectedLabels);
  });
});

describe("PortalSidebar", () => {
  test("marks the item matching the current route as the current page", async () => {
    const { AuthProvider, createSessionStore, PortalSidebar } = await loadDeps();
    const store = createSessionStore({
      refreshClient: {
        refresh: async () => ({
          accessToken: fakeJwt({ roles: ["STUDENT"] }),
          expiresAt: Date.now() + 3_600_000,
          sessionId: "session-1",
        }),
        logout: async () => undefined,
      },
    });
    await store.restore();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider store={store}>
          <MemoryRouter initialEntries={["/portal"]}>
            <PortalSidebar navId="portal-nav" open={false} />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const home = await screen.findByRole("link", { name: "Home" });
    expect(home.getAttribute("aria-current")).toBe("page");

    const account = screen.getByRole("link", { name: "Account" });
    expect(account.getAttribute("aria-current")).toBeNull();
  });

  test.each([
    // An org admin's home is the admin console, so its sub-pages keep Home lit.
    ["/portal/admin/timetable", "Home", "/portal/admin"],
    // Any other section stays lit on its own sub-pages, without also marking Home.
    ["/portal/finance/invoices", "Finance", "/portal/finance"],
  ])("on %s, marks %s as the current page", async (path, current, href) => {
    const { AuthProvider, createSessionStore, PortalSidebar } = await loadDeps();
    const store = createSessionStore({
      refreshClient: {
        refresh: async () => ({
          accessToken: fakeJwt({ roles: ["ORG_ADMIN"] }),
          expiresAt: Date.now() + 3_600_000,
          sessionId: "session-1",
        }),
        logout: async () => undefined,
      },
    });
    await store.restore();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider store={store}>
          <MemoryRouter initialEntries={[path]}>
            <PortalSidebar navId="portal-nav" open={false} />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const active = await screen.findByRole("link", { name: current });
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.getAttribute("href")).toBe(href);
    expect(active.className).toContain("portal-nav__link--active");

    const others = screen
      .getAllByRole("link")
      .filter((link) => link !== active && link.getAttribute("aria-current") === "page");
    expect(others).toEqual([]);
  });

  test("has no accessibility violations for the fullest nav (SUPER_ADMIN)", async () => {
    const { container } = await renderSidebarAs(["SUPER_ADMIN"]);
    await screen.findByRole("navigation", { name: "Portal" });

    await expectNoA11yViolations(container);
  });
});
