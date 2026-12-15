import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { routes } from "../../../app/routes";
import { RequirePermission } from "../../../lib/auth";

import type { ReactElement } from "react";
import type { RouteObject } from "react-router-dom";

/** Every leaf route with its full path and its `RequirePermission`, if any. */
function leaves(
  tree: readonly RouteObject[],
  parent = "",
): { path: string; permission?: string }[] {
  return tree.flatMap((route) => {
    const path = route.index
      ? parent
      : route.path?.startsWith("/")
        ? route.path
        : `${parent.replace(/\/$/, "")}/${route.path ?? ""}`;
    if (route.children?.length) return leaves(route.children, path);
    const element = route.element as ReactElement<{ permission?: string }> | undefined;
    return [
      {
        path,
        permission: element?.type === RequirePermission ? element.props.permission : undefined,
      },
    ];
  });
}

describe("payroll access", () => {
  const all = leaves(routes);
  const payroll = all.filter((route) => route.path.startsWith("/portal/finance/payroll"));

  test("every payroll page needs payroll:manage", () => {
    expect(payroll.map((route) => route.path).sort()).toEqual([
      "/portal/finance/payroll",
      "/portal/finance/payroll/runs/:runId",
      "/portal/finance/payroll/settings",
      "/portal/finance/payroll/staff",
      "/portal/finance/payroll/staff/:profileId",
    ]);
    for (const route of payroll) expect(route.permission).toBe(PERMISSIONS.PAYROLL_MANAGE);
  });

  test("only finance and the school admins hold it", () => {
    const holders = Object.entries(ROLE_PERMISSIONS)
      .filter(([, permissions]) => permissions.includes(PERMISSIONS.PAYROLL_MANAGE))
      .map(([role]) => role)
      .sort();
    expect(holders).toEqual([ROLES.FINANCE, ROLES.ORG_ADMIN, ROLES.SUPER_ADMIN].sort());
  });

  test("my payslips sits under /account with no permission gate (the API checks the staff role)", () => {
    expect(all.find((route) => route.path === "/account/payslips")?.permission).toBeUndefined();
  });
});
