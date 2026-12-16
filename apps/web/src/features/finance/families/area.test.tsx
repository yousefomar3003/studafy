import { PERMISSIONS, ROLE_PERMISSIONS } from "@studafy/constants";
import { act, cleanup, render } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, test } from "bun:test";
import { createMemoryRouter, matchRoutes, RouterProvider, useLocation } from "react-router-dom";

import { routes } from "../../../app/routes";
import { RequirePermission } from "../../../lib/auth";

import {
  FAMILIES_AREA_MOVED,
  FAMILIES_AREA_TABS,
  familiesAreaRedirects,
  visibleFamiliesAreaTabs,
} from "./area";

import type { Permission } from "@studafy/constants";
import type { ReactElement } from "react";
import type { RouteObject } from "react-router-dom";

afterEach(cleanup);

/** The route `pathname` lands on in the real route tree. */
function leafRoute(pathname: string): RouteObject | undefined {
  return matchRoutes([...routes], pathname)?.at(-1)?.route;
}

function gateOf(route: RouteObject | undefined): Permission | undefined {
  const element = route?.element as ReactElement<{ permission?: Permission }> | null | undefined;
  return element?.type === RequirePermission ? element.props.permission : undefined;
}

function holder(rolePermissions: readonly Permission[]) {
  const held = new Set<Permission>(rolePermissions);
  return (permission: Permission) => held.has(permission);
}

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{`${pathname}${search}`}</p>;
}

/** Opens `entry` in a router holding just the redirects and their four tabs. */
async function open(entry: string): Promise<string> {
  const router = createMemoryRouter(
    [
      {
        path: "/portal",
        children: [
          ...familiesAreaRedirects(),
          ...FAMILIES_AREA_TABS.map((tab) => ({
            path: tab.to.replace("/portal/", ""),
            element: <Where />,
          })),
        ],
      },
    ],
    { initialEntries: [entry] },
  );
  const view = render(<RouterProvider router={router} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return (await view.findByTestId("where")).textContent ?? "";
}

describe("Families & students tabs", () => {
  test("each tab is its own route, under the gate its page always had", () => {
    expect(FAMILIES_AREA_TABS.map((tab) => [tab.to, tab.permission])).toEqual([
      ["/portal/finance/families", PERMISSIONS.BILLING_READ],
      ["/portal/finance/families/students", PERMISSIONS.BILLING_READ],
      ["/portal/finance/families/overdue", PERMISSIONS.REPORT_VIEW_FINANCIAL],
      ["/portal/finance/families/unlinked", PERMISSIONS.BILLING_READ],
    ]);
    for (const tab of FAMILIES_AREA_TABS) {
      expect(gateOf(leafRoute(tab.to))).toBe(tab.permission);
    }
  });

  test("a tab's path outranks a family's page, which stays where it was", () => {
    expect(leafRoute("/portal/finance/families/students")?.path).toBe("finance/families/students");
    expect(leafRoute("/portal/finance/families/3f6c0d1e-1111-4a2b-9c3d-000000000001")?.path).toBe(
      "finance/families/:familyId",
    );
    expect(leafRoute("/portal/finance/students/student-1")?.path).toBe(
      "finance/students/:studentId",
    );
  });

  test("the old addresses are forwarding routes in the real route tree", () => {
    for (const { from } of FAMILIES_AREA_MOVED) {
      const route = leafRoute(`/portal/${from}`);
      expect(route?.path).toBe(from);
      expect(route?.loader).toBeDefined();
      expect(route?.element).toBeUndefined();
    }
  });

  test("finance and the school admin see all four tabs", () => {
    for (const role of [ROLE_PERMISSIONS.FINANCE, ROLE_PERMISSIONS.ORG_ADMIN]) {
      expect(visibleFamiliesAreaTabs(holder(role)).map((tab) => tab.key)).toEqual([
        "families",
        "students",
        "overdue",
        "unlinked",
      ]);
    }
  });

  test("a tab the caller can't open is hidden", () => {
    // Support staff read billing but not the financial reports, so no Overdue.
    expect(
      visibleFamiliesAreaTabs(holder(ROLE_PERMISSIONS.SUPPORT_AGENT)).map((tab) => tab.key),
    ).toEqual(["families", "students", "unlinked"]);
    const onlyReports = (permission: Permission) =>
      permission === PERMISSIONS.REPORT_VIEW_FINANCIAL;
    expect(visibleFamiliesAreaTabs(onlyReports).map((tab) => tab.key)).toEqual(["overdue"]);
    expect(visibleFamiliesAreaTabs(() => false)).toEqual([]);
  });
});

describe("old addresses", () => {
  test("Overdue keeps the aging chart's bucket and the year filter", async () => {
    expect(await open("/portal/finance/overdue?bucket=range2&years=previous_years")).toBe(
      "/portal/finance/families/overdue?bucket=range2&years=previous_years",
    );
  });

  test("Students and Unlinked open their tabs", async () => {
    expect(await open("/portal/finance/students")).toBe("/portal/finance/families/students");
    cleanup();
    expect(await open("/portal/finance/unlinked")).toBe("/portal/finance/families/unlinked");
  });
});
