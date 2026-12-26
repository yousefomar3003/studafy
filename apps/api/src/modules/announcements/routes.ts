import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../db/tenant-tx";
import { auditAction } from "../../middleware/auditEmitter";
import { requireAuth } from "../../middleware/authContext";
import { hasPermission, requirePermission, requirePermissionIn } from "../../middleware/authz";
import { openApiValidationHook } from "../../openapi/hook";
import { standardResponses } from "../../openapi/responses";

import {
  announcementIdParamSchema,
  announcementListQuerySchema,
  announcementListSchema,
  announcementSchema,
  createAnnouncementBodySchema,
  updateAnnouncementBodySchema,
} from "./schemas";
import {
  cancelAnnouncement,
  createAnnouncement,
  listAnnouncements,
  updateAnnouncement,
  withdrawAnnouncement,
} from "./service";

import type { Database } from "../../db/client";
import type { AppEnv } from "../../middleware/requestId";
import type { Context, MiddlewareHandler } from "hono";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const listAnnouncementsRoute = createRoute({
  method: "get",
  path: "/api/announcements",
  tags: ["Announcements"],
  operationId: "listAnnouncements",
  summary: "List the school's announcements",
  description:
    "Keyset-paginated history, newest first, with each row's reach stats (recipient_count / " +
    "notified_count) joined in.",
  security: [{ bearerAuth: [] }],
  request: { query: announcementListQuerySchema },
  responses: standardResponses(
    { 200: { description: "A page of announcements.", schema: announcementListSchema } },
    [400, 401, 403, 500],
  ),
});

/**
 * notification:manage or notification:send, checked before the body is validated (QA-086), so an
 * unauthorised caller gets 403 rather than a 400 that describes the schema. Which of the two the
 * caller holds still decides the scope, in the handler.
 */
const canAnnounce: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = requireAuth(c);
  if (!hasPermission(auth.roles, PERMISSIONS.NOTIFICATION_MANAGE)) {
    requirePermissionIn(c, PERMISSIONS.NOTIFICATION_SEND);
  }
  await next();
};

const createAnnouncementRoute = createRoute({
  middleware: [canAnnounce] as const,
  method: "post",
  path: "/api/announcements",
  tags: ["Announcements"],
  operationId: "createAnnouncement",
  summary: "Compose an announcement",
  description:
    "Creates an announcement targeted at a school, role, or class audience. Publishes immediately " +
    "in the same transaction when scheduled_at is omitted or already due; otherwise leaves it for " +
    "the scheduled-publish sweep.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createAnnouncementBodySchema } },
    },
  },
  responses: standardResponses(
    {
      201: {
        description: "The created (and possibly already-published) announcement.",
        schema: announcementSchema,
      },
    },
    [400, 401, 403, 404, 500],
  ),
});

const updateAnnouncementRoute = createRoute({
  middleware: [canAnnounce] as const,
  method: "patch",
  path: "/api/announcements/{announcementId}",
  tags: ["Announcements"],
  operationId: "updateAnnouncement",
  summary: "Edit a scheduled announcement",
  description:
    "Replaces a scheduled announcement's title, message, mandatory flag, audience and schedule, " +
    "validated as compose validates them. Publishes it now when scheduled_at is omitted or already " +
    "due. 409 once it has been published (the sweep may have just sent it), cancelled or withdrawn. " +
    "A caller with notification:send but not notification:manage may only edit their own.",
  security: [{ bearerAuth: [] }],
  request: {
    params: announcementIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateAnnouncementBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The edited announcement.", schema: announcementSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const cancelAnnouncementRoute = createRoute({
  middleware: [canAnnounce] as const,
  method: "post",
  path: "/api/announcements/{announcementId}/cancel",
  tags: ["Announcements"],
  operationId: "cancelAnnouncement",
  summary: "Cancel a scheduled announcement",
  description:
    "Stops a scheduled announcement before it is published; it stays in the history as " +
    "'cancelled' and is never sent. 409 if it has already been published.",
  security: [{ bearerAuth: [] }],
  request: { params: announcementIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The cancelled announcement.", schema: announcementSchema } },
    [401, 403, 404, 409, 500],
  ),
});

const withdrawAnnouncementRoute = createRoute({
  middleware: [canAnnounce] as const,
  method: "post",
  path: "/api/announcements/{announcementId}/withdraw",
  tags: ["Announcements"],
  operationId: "withdrawAnnouncement",
  summary: "Withdraw a published announcement",
  description:
    "Removes a published announcement from every recipient's notifications (list, unread count, " +
    "search); it stays in the history as 'withdrawn' with its reach. Push notifications already " +
    "delivered to devices cannot be recalled. 409 unless it is published.",
  security: [{ bearerAuth: [] }],
  request: { params: announcementIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The withdrawn announcement.", schema: announcementSchema } },
    [401, 403, 404, 409, 500],
  ),
});

/**
 * Announcement management (ST-194): compose/publish with audience targeting (school/role/class) and
 * a mandatory flag, scheduled publishing, and history with reach stats.
 *
 * `GET` (history) is gated on `notification:manage` — only SUPER_ADMIN and ORG_ADMIN hold it
 * (`packages/constants/src/permissions.ts`), the same narrower-than-the-admin-dashboard-default
 * pattern the audit explorer uses (see `apps/api/src/modules/audit/routes.ts`).
 *
 * `PATCH /{id}` (edit), `POST /{id}/cancel` and `POST /{id}/withdraw` take compose's permission.
 *
 * `POST` (compose) additionally accepts the scoped teacher path (ST-238): a caller holding
 * `notification:send` but not `notification:manage` may compose, but only a non-mandatory notice to
 * a class they teach — enforced in `createAnnouncement` via `restrictToTaughtClass`, because the
 * rule needs the parsed body. An admin holding `notification:manage` keeps the full surface.
 */
export function announcementRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // History is admin-only; compose has its own per-request gate in the handler below.
  const manageOnly = requirePermission(PERMISSIONS.NOTIFICATION_MANAGE);
  routes.use("/api/announcements", (c, next) =>
    c.req.method === "GET" ? manageOnly(c, next) : next(),
  );
  routes.use("/api/announcements", auditAction("insert", "announcements"));
  routes.use("/api/announcements/:announcementId", auditAction("update", "announcements"));
  routes.use("/api/announcements/:announcementId/cancel", auditAction("update", "announcements"));
  routes.use("/api/announcements/:announcementId/withdraw", auditAction("update", "announcements"));

  routes.openapi(listAnnouncementsRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");

    const { items, next_cursor } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listAnnouncements(tx, auth.schoolId, {
        limit: query.limit,
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
      }),
    );

    return c.json({ items, next_cursor }, 200);
  });

  routes.openapi(createAnnouncementRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");

    // notification:manage => full authority (any audience, mandatory allowed). Otherwise the caller
    // must hold notification:send and createAnnouncement applies the scoped teacher rules.
    // canAnnounce has checked the caller holds one of them.
    const scoped = !hasPermission(auth.roles, PERMISSIONS.NOTIFICATION_MANAGE);

    const announcement = await withTenantTx(database, tenantFrom(c), (tx) =>
      createAnnouncement(tx, auth.schoolId, auth.userId, body, new Date(), {
        restrictToTaughtClass: scoped,
      }),
    );

    return c.json(announcement, 201);
  });

  // Edit, cancel and withdraw take the same permission as compose; the scoped teacher path may only
  // change its own announcements (checked in the service, under the row lock).
  routes.openapi(updateAnnouncementRoute, async (c) => {
    const auth = requireAuth(c);
    const { announcementId } = c.req.valid("param");
    const body = c.req.valid("json");
    const scoped = !hasPermission(auth.roles, PERMISSIONS.NOTIFICATION_MANAGE);

    const announcement = await withTenantTx(database, tenantFrom(c), (tx) =>
      updateAnnouncement(tx, auth.schoolId, auth.userId, announcementId, body, new Date(), {
        restrictToTaughtClass: scoped,
      }),
    );
    return c.json(announcement, 200);
  });

  routes.openapi(cancelAnnouncementRoute, async (c) => {
    const auth = requireAuth(c);
    const { announcementId } = c.req.valid("param");
    const scoped = !hasPermission(auth.roles, PERMISSIONS.NOTIFICATION_MANAGE);

    const announcement = await withTenantTx(database, tenantFrom(c), (tx) =>
      cancelAnnouncement(tx, auth.schoolId, auth.userId, announcementId, {
        restrictToTaughtClass: scoped,
      }),
    );
    return c.json(announcement, 200);
  });

  routes.openapi(withdrawAnnouncementRoute, async (c) => {
    const auth = requireAuth(c);
    const { announcementId } = c.req.valid("param");
    const scoped = !hasPermission(auth.roles, PERMISSIONS.NOTIFICATION_MANAGE);

    const announcement = await withTenantTx(database, tenantFrom(c), (tx) =>
      withdrawAnnouncement(tx, auth.schoolId, auth.userId, announcementId, {
        restrictToTaughtClass: scoped,
      }),
    );
    return c.json(announcement, 200);
  });

  return routes;
}
