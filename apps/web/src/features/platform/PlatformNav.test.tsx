import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "../../lib/test/axe";

/** What the console has waiting: the badges' two reads. */
let pendingApplications = 0;
let openRequests = 0;

const getMock = mock((path: string) => {
  if (path === "/api/platform/school-applications") {
    return Promise.resolve({
      data: { applications: [], total: pendingApplications, pendingCount: pendingApplications },
    });
  }
  if (path === "/api/platform/licenses/change-requests") {
    return Promise.resolve({
      data: {
        requests: Array.from({ length: openRequests }, (_, i) => ({ id: `request-${i}` })),
      },
    });
  }
  return Promise.reject(new Error(`unexpected GET ${path}`));
});

mock.module("../../lib/api", () => ({ api: { GET: getMock } }));

const { PlatformNav } = await import("./PlatformNav");

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <main>
          <PlatformNav />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  pendingApplications = 0;
  openRequests = 0;
  getMock.mockClear();
});

afterEach(cleanup);

describe("PlatformNav", () => {
  test("groups the sections behind one button each, after a standalone Overview link", async () => {
    const { container } = renderAt("/portal/platform");
    const nav = screen.getByRole("navigation", { name: "Platform console sections" });
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const billing = within(nav).getByRole("button", { name: /Billing/ });
    expect(billing.getAttribute("aria-expanded")).toBe("false");
    // Sections stay out of the page until their group is opened.
    expect(within(nav).queryByRole("link", { name: "Refunds" })).toBeNull();

    fireEvent.click(billing);
    expect(within(nav).getByRole("link", { name: "Refunds" }).getAttribute("href")).toBe(
      "/portal/platform/refunds",
    );
    await expectNoA11yViolations(container);
  });

  test("marks the group holding the current section, and the section inside it", () => {
    renderAt("/portal/platform/refunds/42");
    const nav = screen.getByRole("navigation", { name: "Platform console sections" });
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe(
      null,
    );
    const billing = within(nav).getByRole("button", { name: /Billing/ });
    expect(billing.hasAttribute("data-current")).toBe(true);
    expect(
      within(nav)
        .getByRole("button", { name: /Operations/ })
        .hasAttribute("data-current"),
    ).toBe(false);

    fireEvent.click(billing);
    expect(within(nav).getByRole("link", { name: "Refunds" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  test("matches the Student AI home exactly, apart from its schools and statements", () => {
    renderAt("/portal/platform/ai-programme/schools");
    fireEvent.click(screen.getByRole("button", { name: /^AI/ }));
    expect(screen.getByRole("link", { name: "Student AI" }).getAttribute("aria-current")).toBe(
      null,
    );
    expect(
      screen.getByRole("link", { name: "Student AI schools" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  test("badges Applications and the requests inbox with what is waiting, and their groups", async () => {
    pendingApplications = 3;
    openRequests = 1;
    const { container } = renderAt("/portal/platform");
    const nav = screen.getByRole("navigation", { name: "Platform console sections" });

    // The group buttons show the total with the menu closed, and say what it is.
    const schools = await within(nav).findByRole("button", {
      name: /Schools & accounts.*3 waiting for you/,
    });
    const billing = await within(nav).findByRole("button", { name: /Billing.*1 waiting for you/ });
    expect(schools.querySelector(".home-shortcut-group__badge")?.textContent).toBe("3");
    expect(billing.querySelector(".home-shortcut-group__badge")?.textContent).toBe("1");

    fireEvent.click(schools);
    const applications = within(nav).getByRole("link", {
      name: /^Applications.*, 3 applications waiting for review$/,
    });
    expect(applications.getAttribute("href")).toBe("/portal/platform/applications");
    expect(applications.querySelector(".home-shortcut-group__badge")?.textContent).toBe("3");
    // Sections with nothing waiting carry no badge.
    expect(
      within(nav)
        .getByRole("link", { name: "Inquiries" })
        .querySelector(".home-shortcut-group__badge"),
    ).toBeNull();

    fireEvent.click(billing);
    const licenses = within(nav).getByRole("link", {
      name: /^Licenses.*, 1 licence change request waiting$/,
    });
    expect(licenses.getAttribute("href")).toBe("/portal/platform/licenses");

    // Read from the endpoints the pages already use: pending applications, open requests.
    expect(getMock).toHaveBeenCalledWith("/api/platform/school-applications", {
      params: { query: { status: "pending", limit: 1, offset: 0 } },
    });
    expect(getMock).toHaveBeenCalledWith("/api/platform/licenses/change-requests", {
      params: { query: { status: "open" } },
    });
    await expectNoA11yViolations(container);
  });

  test("shows no badge when nothing is waiting", async () => {
    renderAt("/portal/platform");
    const nav = screen.getByRole("navigation", { name: "Platform console sections" });
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
    // Let both reads settle before looking.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(nav.querySelector(".home-shortcut-group__badge")).toBeNull();
    expect(within(nav).getByRole("button", { name: /Schools & accounts/ }).textContent).not.toMatch(
      /waiting/,
    );
  });
});
