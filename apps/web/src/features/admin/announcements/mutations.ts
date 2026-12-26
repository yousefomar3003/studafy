import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { Announcement, CreateAnnouncementBody } from "./queries";

/** `POST /api/announcements` — creates the announcement and, when its instant is already due,
 * publishes it in the same request (see the route's own doc comment in
 * apps/api/src/modules/announcements/routes.ts). The caller refreshes the history list on success
 * rather than this hook owning a query-cache invalidation, matching `audit`'s export mutation. */
export function useCreateAnnouncement() {
  return useMutation({
    mutationFn: async (body: CreateAnnouncementBody) => {
      const { data } = await api.POST("/api/announcements", { body });
      if (!data) throw new Error("Announcement creation returned no data.");
      return data as Announcement;
    },
  });
}

/** Other announcement lists (the principal dashboard's recent tile) refetch after a change. */
function useInvalidateAnnouncements() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["announcements"] });
}

/** `PATCH /api/announcements/{id}` — edits a scheduled announcement; publishes it now when the new
 * schedule is blank or already due. 409 once it has been published. */
export function useUpdateAnnouncement() {
  const invalidate = useInvalidateAnnouncements();
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: CreateAnnouncementBody }) => {
      const { data } = await api.PATCH("/api/announcements/{announcementId}", {
        params: { path: { announcementId: id } },
        body,
      });
      if (!data) throw new Error("Announcement update returned no data.");
      return data as Announcement;
    },
    onSuccess: invalidate,
  });
}

/** `POST /api/announcements/{id}/cancel` — stops a scheduled announcement before it is sent. */
export function useCancelAnnouncement() {
  const invalidate = useInvalidateAnnouncements();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.POST("/api/announcements/{announcementId}/cancel", {
        params: { path: { announcementId: id } },
      });
      if (!data) throw new Error("Announcement cancel returned no data.");
      return data as Announcement;
    },
    onSuccess: invalidate,
  });
}

/** `POST /api/announcements/{id}/withdraw` — removes a published announcement from recipients'
 * notifications. Pushes already delivered can't be recalled. */
export function useWithdrawAnnouncement() {
  const invalidate = useInvalidateAnnouncements();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.POST("/api/announcements/{announcementId}/withdraw", {
        params: { path: { announcementId: id } },
      });
      if (!data) throw new Error("Announcement withdraw returned no data.");
      return data as Announcement;
    },
    onSuccess: invalidate,
  });
}
