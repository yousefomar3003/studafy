import { cleanup, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";

import { renderFinance } from "../test-utils";

let overdueTotal = 4;
let summary = { students: 2, parents: 1 };

const getMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/finance/families") {
    return Promise.resolve<unknown>({ data: { families: [], total: overdueTotal } });
  }
  if (path === "/api/finance/unlinked/summary") {
    return Promise.resolve<unknown>({ data: summary });
  }
  return Promise.resolve<unknown>({ data: undefined });
});

mock.module("../../../lib/api", () => ({ api: { GET: getMock, POST: getMock } }));

const loadTabs = async () => (await import("./FamiliesAreaTabs")).FamiliesAreaTabs;

afterEach(() => {
  cleanup();
  getMock.mockClear();
  overdueTotal = 4;
  summary = { students: 2, parents: 1 };
});

function tabNav() {
  return screen.getByRole("navigation", { name: "Families & students sections" });
}

describe("FamiliesAreaTabs", () => {
  test("titles the area and links the four tabs, marking the open one", async () => {
    const Tabs = await loadTabs();
    await renderFinance(<Tabs />, { path: "/portal/finance/families/students" });

    expect(screen.getByRole("heading", { level: 1, name: "Families & students" })).toBeTruthy();
    const links = within(tabNav()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/portal/finance/families",
      "/portal/finance/families/students",
      "/portal/finance/families/overdue",
      "/portal/finance/families/unlinked",
    ]);
    // Only Students is current: Families' own path is a prefix of every tab's, so it matches exactly.
    expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
    expect(links[1]!.getAttribute("aria-current")).toBe("page");
  });

  test("counts the overdue families and the records that need linking", async () => {
    const Tabs = await loadTabs();
    await renderFinance(<Tabs />, { path: "/portal/finance/families" });

    expect(
      // The number on screen is hidden from screen readers, which hear what it counts instead.
      await within(tabNav()).findByRole("link", {
        name: /^Overdue\s*,\s*4 families with overdue fees$/,
      }),
    ).toBeTruthy();
    expect(
      await within(tabNav()).findByRole("link", {
        name: /^Needs linking\s*,\s*3 records to link$/,
      }),
    ).toBeTruthy();
  });

  test("shows no count when there is nothing to act on", async () => {
    overdueTotal = 0;
    summary = { students: 0, parents: 0 };
    const Tabs = await loadTabs();
    await renderFinance(<Tabs />, { path: "/portal/finance/families" });

    await waitFor(() =>
      expect(getMock.mock.calls.some(([path]) => path === "/api/finance/unlinked/summary")).toBe(
        true,
      ),
    );
    expect(within(tabNav()).getByRole("link", { name: "Overdue" })).toBeTruthy();
    expect(within(tabNav()).getByRole("link", { name: "Needs linking" })).toBeTruthy();
  });

  test("hides Overdue, and never asks for its count, without report:viewFinancial", async () => {
    const Tabs = await loadTabs();
    await renderFinance(<Tabs />, { roles: ["SUPPORT_AGENT"], path: "/portal/finance/families" });

    const hrefs = within(tabNav())
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/portal/finance/families",
      "/portal/finance/families/students",
      "/portal/finance/families/unlinked",
    ]);
    await waitFor(() =>
      expect(getMock.mock.calls.some(([path]) => path === "/api/finance/unlinked/summary")).toBe(
        true,
      ),
    );
    expect(getMock.mock.calls.some(([path]) => path === "/api/finance/families")).toBe(false);
  });
});
