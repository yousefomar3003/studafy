import { cleanup, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { AuthProvider, createSessionStore } from "../../../lib/auth";

import ImportDataPage from "./ImportDataPage";

import type { SessionTokens } from "../../../lib/auth";

function fakeJwt(payload: unknown): string {
  const segment = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.signature`;
}

/** Signed in as `role`, through the real session store, so permissions come from the role. */
async function renderAs(role: string) {
  const store = createSessionStore({
    refreshClient: {
      refresh: async (): Promise<SessionTokens> => ({
        accessToken: fakeJwt({ roles: [role], sub: "user-current" }),
        expiresAt: Date.now() + 3_600_000,
        sessionId: "session-1",
      }),
      logout: async () => undefined,
    },
  });
  await store.restore();
  return render(
    <AuthProvider store={store}>
      <MemoryRouter>
        <ImportDataPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("ImportDataPage", () => {
  test("offers the school structure import first to the school admin", async () => {
    await renderAs("ORG_ADMIN");
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles[0]).toBe("School structure");
    expect(screen.getByRole("link", { name: /Import school structure/ }).getAttribute("href")).toBe(
      "/portal/admin/import/structure",
    );
  });

  test("hides it from a role without the import permission", async () => {
    await renderAs("PRINCIPAL");
    expect(screen.queryByText("School structure")).toBeNull();
  });
});
