import { PERMISSIONS } from "@studafy/constants";
import { redirect } from "react-router-dom";

import type { Permission } from "@studafy/constants";
import type { RouteObject } from "react-router-dom";

/**
 * "Families & students" (`/portal/finance/families`): the one place finance answers "who owes
 * what", as four tabs routed as pages of their own, each under the gate it always had:
 *
 * - Families  `/portal/finance/families`           `billing:read`
 * - Students  `/portal/finance/families/students`  `billing:read`
 * - Overdue   `/portal/finance/families/overdue`   `report:viewFinancial` (keeps `?bucket=`, `?years=`)
 * - Needs linking `/portal/finance/families/unlinked` `billing:read`
 *
 * The detail pages stay where they were (`/portal/finance/families/:familyId`, its payment form,
 * `/portal/finance/students/:studentId`); a tab's static path outranks `:familyId`.
 */
export const FAMILIES_AREA_PATH = "/portal/finance/families";

export type FamiliesAreaTabKey = "families" | "students" | "overdue" | "unlinked";

export interface FamiliesAreaTab {
  readonly key: FamiliesAreaTabKey;
  readonly to: string;
  readonly permission: Permission;
}

export const FAMILIES_AREA_TABS: readonly FamiliesAreaTab[] = [
  { key: "families", to: FAMILIES_AREA_PATH, permission: PERMISSIONS.BILLING_READ },
  { key: "students", to: `${FAMILIES_AREA_PATH}/students`, permission: PERMISSIONS.BILLING_READ },
  {
    key: "overdue",
    to: `${FAMILIES_AREA_PATH}/overdue`,
    permission: PERMISSIONS.REPORT_VIEW_FINANCIAL,
  },
  { key: "unlinked", to: `${FAMILIES_AREA_PATH}/unlinked`, permission: PERMISSIONS.BILLING_READ },
];

/** A tab's address, for links from elsewhere in the app. */
export function familiesAreaPath(key: FamiliesAreaTabKey): string {
  return FAMILIES_AREA_TABS.find((tab) => tab.key === key)?.to ?? FAMILIES_AREA_PATH;
}

/** The tabs a caller can open; a tab whose page would turn them away is not shown. */
export function visibleFamiliesAreaTabs(
  has: (permission: Permission) => boolean,
): FamiliesAreaTab[] {
  return FAMILIES_AREA_TABS.filter((tab) => has(tab.permission));
}

/**
 * The tabs' old addresses (their own pages before the area), relative to `/portal`. Bookmarks,
 * emails and older links still open them.
 */
export const FAMILIES_AREA_MOVED: readonly { readonly from: string; readonly to: string }[] = [
  { from: "finance/students", to: familiesAreaPath("students") },
  { from: "finance/overdue", to: familiesAreaPath("overdue") },
  { from: "finance/unlinked", to: familiesAreaPath("unlinked") },
];

/** Nothing to show while an old address forwards. */
function Forwarding() {
  return null;
}

/**
 * One route per old address that forwards to its tab, query string kept (the aging chart's
 * `?bucket=`). A loader redirect, not a `<Navigate>`: the old address is never rendered, so it never
 * lands in history or in the portal's Back trail, where Back would only bounce off it.
 */
export function familiesAreaRedirects(): RouteObject[] {
  return FAMILIES_AREA_MOVED.map(({ from, to }) => ({
    path: from,
    loader: ({ request }) => redirect(`${to}${new URL(request.url).search}`),
    HydrateFallback: Forwarding,
  }));
}
