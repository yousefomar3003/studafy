import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";

/**
 * Platform settings warns when the onboarding inbox is empty: new school applications and licence
 * change requests are emailed there, so an empty one means nobody gets those emails.
 */

let inboxValue = "";

function settings() {
  return [
    {
      key: "onboarding.application_notification_email",
      description: "Email address that receives a notification for every new application.",
      valueType: "text",
      value: inboxValue,
      sensitivity: "internal",
      isMutable: true,
      requiresRestart: false,
      updatedAt: "2026-12-01T09:00:00.000Z",
    },
  ];
}

const getMock = mock((path: string) => {
  if (path === "/api/platform/settings") return Promise.resolve({ data: { settings: settings() } });
  if (path === "/api/platform/school-applications") {
    return Promise.resolve({ data: { applications: [], total: 0, pendingCount: 0 } });
  }
  if (path === "/api/platform/licenses/change-requests") {
    return Promise.resolve({ data: { requests: [] } });
  }
  return Promise.reject(new Error(`unexpected GET ${path}`));
});

mock.module("../../lib/api", () => ({ api: { GET: getMock, PUT: mock() } }));

const { default: PlatformSettingsPage } = await import("./PlatformSettingsPage");

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/portal/platform/settings"]}>
          <main>
            <PlatformSettingsPage />
          </main>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("PlatformSettingsPage", () => {
  test("warns that nobody is emailed while the onboarding inbox is empty", async () => {
    inboxValue = "  ";
    const { container } = renderPage();

    expect(await screen.findByText("No onboarding inbox is set")).toBeTruthy();
    expect(screen.getByText(/licence change requests are emailed to/).textContent).toContain(
      "onboarding.application_notification_email",
    );
    fireEvent.click(screen.getByRole("button", { name: "Set the address" }));
    expect(await screen.findByRole("dialog", { name: "Edit setting" })).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  test("says nothing once the inbox has an address", async () => {
    inboxValue = "onboarding@studafy.com";
    renderPage();

    await waitFor(() => expect(screen.getAllByText("onboarding@studafy.com").length).toBe(1));
    expect(screen.queryByText("No onboarding inbox is set")).toBeNull();
  });
});
