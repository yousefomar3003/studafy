import { useQuery } from "@tanstack/react-query";

import { api } from "../../lib/api";

/** No realtime event is routed for user status changes yet, so this polls. */
const ADMIN_HOME_POLL_MS = 60_000;

/** Invited / active / suspended / archived user counts (`GET /api/users/status-counts`). */
export function useUserStatusCountsQuery() {
  return useQuery({
    queryKey: ["user-status-counts"],
    queryFn: async () => {
      const { data } = await api.GET("/api/users/status-counts");
      return data;
    },
    refetchInterval: ADMIN_HOME_POLL_MS,
  });
}
