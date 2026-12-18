import { ROLES } from "@studafy/constants";

import { ViewOnlyProvider } from "../../components/ViewOnly";
import { useAuth } from "../../lib/auth";

import type { ReactNode } from "react";

/**
 * Finance's detail pages that the view-only finance dashboard links to (overdue families,
 * payments, budgets): someone without the FINANCE role (the school admin) follows the figures
 * there but does not work them, so the pages leave out their actions and links deeper into
 * finance. The FINANCE role sees them unchanged. A display choice like the dashboard's own: the
 * API keeps its permission checks.
 */
export function FinanceViewOnly({ children }: { children: ReactNode }) {
  const { roles } = useAuth();
  return <ViewOnlyProvider value={!roles.includes(ROLES.FINANCE)}>{children}</ViewOnlyProvider>;
}
