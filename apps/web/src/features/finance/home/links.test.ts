import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  FINANCE_LINK_GROUPS,
  FINANCE_QUICK_ACTIONS,
  visibleLinkGroups,
  visibleQuickActions,
} from "./links";

import type { Permission } from "@studafy/constants";

const routesFile = join(import.meta.dir, "..", "..", "..", "app", "routes.tsx");
// eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed path inside this repo, resolved against this file
const routesSource = readFileSync(routesFile, "utf8");

/** Every `finance/...` route in routes.tsx that is a page of its own: no `:id`, no `/new`. */
function topLevelFinanceRoutes(): string[] {
  const paths = [...routesSource.matchAll(/path: "(finance\/[^"]+)"/gu)].map((match) => match[1]!);
  return paths
    .filter((path) => !path.includes(":") && !path.endsWith("/new"))
    .map((path) => `/portal/${path}`);
}

function holder(role: "FINANCE" | "ORG_ADMIN") {
  const held = new Set<Permission>(
    role === "FINANCE" ? ROLE_PERMISSIONS.FINANCE : ROLE_PERMISSIONS.ORG_ADMIN,
  );
  return (permission: Permission) => held.has(permission);
}

const allLinks = FINANCE_LINK_GROUPS.flatMap((group) => group.links);

describe("finance home links", () => {
  test("every top-level finance page has a link on the home", () => {
    const linked = new Set(allLinks.map((link) => link.to));
    const routes = topLevelFinanceRoutes();
    expect(routes.length).toBeGreaterThan(20);
    expect(routes.filter((route) => !linked.has(route))).toEqual([]);
  });

  test("every quick action opens a page that exists", () => {
    for (const action of FINANCE_QUICK_ACTIONS) {
      expect(routesSource).toContain(`path: "${action.to.replace("/portal/", "")}"`);
    }
  });

  test("no page is linked twice", () => {
    const targets = allLinks.map((link) => link.to);
    expect(new Set(targets).size).toBe(targets.length);
  });

  test("the finance officer sees every link", () => {
    const groups = visibleLinkGroups(true, holder(ROLES.FINANCE));
    expect(groups.flatMap((group) => group.links)).toHaveLength(allLinks.length);
  });

  test("a school admin gets the read-only set: no management links", () => {
    const links = visibleLinkGroups(false, holder(ROLES.ORG_ADMIN)).flatMap((group) => group.links);
    const keys = links.map((link) => link.key);
    expect(links.some((link) => link.managementOnly)).toBe(false);
    for (const key of ["families", "overdue", "refunds", "scholarships", "reports", "tax"]) {
      expect(keys).toContain(key);
    }
    for (const key of ["fees", "invoices", "payments", "expenses", "unlinked", "invoiceBatches"]) {
      expect(keys).not.toContain(key);
    }
  });

  test("payroll and the activity log follow their own permission", () => {
    const none = () => false;
    const keys = visibleLinkGroups(true, none)
      .flatMap((group) => group.links)
      .map((link) => link.key);
    for (const key of ["payroll", "payrollStaff", "payrollSettings", "activity"]) {
      expect(keys).not.toContain(key);
    }
    const onlyPayroll = (permission: Permission) => permission === PERMISSIONS.PAYROLL_MANAGE;
    const withPayroll = visibleLinkGroups(false, onlyPayroll)
      .flatMap((group) => group.links)
      .map((link) => link.key);
    expect(withPayroll).toContain("payroll");
    expect(withPayroll).not.toContain("activity");
  });

  test("quick actions: all three for finance, none for an admin or without billing:update", () => {
    expect(visibleQuickActions(true, holder(ROLES.FINANCE)).map((action) => action.key)).toEqual([
      "recordPayment",
      "createInvoices",
      "recordExpense",
    ]);
    expect(visibleQuickActions(false, holder(ROLES.ORG_ADMIN))).toEqual([]);
    expect(visibleQuickActions(true, () => false)).toEqual([]);
  });
});
