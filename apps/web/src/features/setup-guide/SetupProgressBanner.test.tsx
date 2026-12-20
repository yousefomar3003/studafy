import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider } from "../../lib/auth";
import { createTestSessionStore } from "../../lib/test/session";

import { allSteps, progressFixture } from "./progress-fixtures";

import type { SetupProgress } from "./queries";

/** The dashboards' setup banner. `../../lib/api` is stubbed. */

let current: SetupProgress = progressFixture(["ORG_ADMIN"]);
const getMock = mock((_path: string) => Promise.resolve<unknown>({ data: current }));
mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

async function renderBanner(roles: readonly string[]) {
  const { SetupProgressBanner } = await import("./SetupProgressBanner");
  const store = await createTestSessionStore(roles);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SetupProgressBanner />
          <p>rendered</p>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
  await screen.findByText("rendered");
  return queryClient;
}

/** Lets the stubbed request settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => {
  cleanup();
  getMock.mockReset();
  getMock.mockImplementation(() => Promise.resolve({ data: current }));
  current = progressFixture(["ORG_ADMIN"]);
});

describe("SetupProgressBanner", () => {
  test("shows how far setup is and continues to the setup guide", async () => {
    current = progressFixture(["ORG_ADMIN"], {
      school_profile: "done",
      academic_year: "done",
      attendance_settings: "done",
      grades_sections: "done",
      finance_access: "done",
    });
    await renderBanner(["ORG_ADMIN"]);

    const banner = await screen.findByRole("region", { name: "Setup progress" });
    // 5 of the school admin's 21 counted steps are done (the extras never count).
    expect(banner.textContent).toContain("Setup 23% done");
    // The guide's own next step: the earliest phase first.
    expect(banner.textContent).toContain("Next: Invite the principal");
    expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe(
      "/portal/setup",
    );
    expect(getMock).toHaveBeenCalledWith("/api/setup/progress");
  });

  test("is hidden once everything is done or not needed", async () => {
    current = progressFixture(["FINANCE"], {
      ...allSteps(["FINANCE"], "done"),
      discounts: "skipped",
    });
    await renderBanner(["FINANCE"]);
    await settle();

    expect(getMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Setup progress" })).toBeNull();
  });

  test("is hidden, quietly, when the request fails", async () => {
    getMock.mockImplementation(() => Promise.reject(new Error("offline")));
    await renderBanner(["PRINCIPAL"]);
    await settle();

    expect(getMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Setup progress" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("asks nothing for a role without a setup checklist", async () => {
    await renderBanner(["ATTENDANCE_OFFICER"]);
    await settle();

    expect(getMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Setup progress" })).toBeNull();
  });

  test("asks nothing for a Studafy platform operator", async () => {
    await renderBanner(["SUPER_ADMIN"]);
    await settle();

    expect(getMock).not.toHaveBeenCalled();
  });
});
