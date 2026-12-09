import { useQuery } from "@tanstack/react-query";

import { api } from "../../lib/api";

import { applicationsPendingCountKey } from "./applications";
import { useChangeRequestsQuery } from "./licensing/queries";

/**
 * What is waiting for the platform team, for the badges in the console's section menu: school
 * sign-up applications still pending a decision, and licence change requests from schools still
 * open. Both read endpoints the console already has (the application list's `pendingCount`, and the
 * open change requests the license console's inbox lists), so the badge and the page agree.
 *
 * New applications and requests arrive without anyone here acting, and there is no realtime event
 * for them, so both are polled, like the notification bell's unread count. A decision or a closed
 * request refreshes them at once: their mutations invalidate everything under PLATFORM_KEY and
 * LICENSING_KEY, which these keys sit under, and the requests query shares its key with the inbox.
 */
const PENDING_POLL_MS = 60_000;

export interface PlatformPendingCounts {
  /** Undefined until loaded, or when the read failed: no badge rather than a wrong one. */
  applications: number | undefined;
  requests: number | undefined;
}

export function usePlatformPendingCounts(): PlatformPendingCounts {
  const applications = useQuery({
    queryKey: applicationsPendingCountKey(),
    queryFn: async () => {
      const { data } = await api.GET("/api/platform/school-applications", {
        params: { query: { status: "pending", limit: 1, offset: 0 } },
      });
      const pendingCount = (data as { pendingCount?: unknown } | undefined)?.pendingCount;
      if (typeof pendingCount !== "number") throw new Error("Application list returned no count.");
      return pendingCount;
    },
    refetchInterval: PENDING_POLL_MS,
  });
  const requests = useChangeRequestsQuery("open", true, { refetchInterval: PENDING_POLL_MS });
  return { applications: applications.data, requests: requests.data?.length };
}
