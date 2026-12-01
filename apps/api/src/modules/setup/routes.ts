import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../db/tenant-tx";
import { auditAction } from "../../middleware/auditEmitter";
import { requireAuth } from "../../middleware/authContext";
import { requirePermission } from "../../middleware/authz";
import { openApiValidationHook } from "../../openapi/hook";
import { standardResponses } from "../../openapi/responses";

import {
  setupProgressSchema,
  setupRemindersBodySchema,
  setupStepParamsSchema,
  skipSetupStepBodySchema,
} from "./schemas";
import {
  getSetupProgress,
  setMySetupReminders,
  setSchoolSetupReminders,
  setSetupStepSkipped,
} from "./service";

import type { SetupCaller } from "./service";
import type { Database } from "../../db/client";
import type { AppEnv } from "../../middleware/requestId";
import type { Context } from "hono";

const TAGS = ["Setup Guide"];
const security = [{ bearerAuth: [] }];

const progressResponse = {
  200: {
    description: "The caller's checklists and reminder switches.",
    schema: setupProgressSchema,
  },
};

const getProgressRoute = createRoute({
  method: "get",
  path: "/api/setup/progress",
  tags: TAGS,
  operationId: "getSetupProgress",
  summary: "Get the caller's setup checklists",
  description:
    "One checklist per setup role the caller holds (school admin, principal, finance). A step is " +
    "done when the school's data shows it, never by ticking it; a skippable step can be marked " +
    "not needed; steps that do not apply to the school are left out. Progress counts a skipped " +
    "step as finished: (done + skipped) / total.",
  security,
  responses: standardResponses(progressResponse, [401, 403, 429, 500]),
});

const skipStepRoute = createRoute({
  method: "put",
  path: "/api/setup/steps/{stepId}/skip",
  tags: TAGS,
  operationId: "setSetupStepSkipped",
  summary: "Mark a setup step as not needed, or put it back",
  description:
    "Only a skippable step on the checklist of a role the caller holds: 404 for an unknown or " +
    "unskippable step, 403 for another role's step. School-wide: everyone with that role sees it " +
    "skipped. A step the school's data shows done stays done either way.",
  security,
  request: {
    params: setupStepParamsSchema,
    body: { required: true, content: { "application/json": { schema: skipSetupStepBodySchema } } },
  },
  responses: standardResponses(progressResponse, [400, 401, 403, 404, 429, 500]),
});

const myRemindersRoute = createRoute({
  method: "put",
  path: "/api/setup/reminders/me",
  tags: TAGS,
  operationId: "setMySetupReminders",
  summary: "Turn my setup reminder emails on or off",
  description: "The caller's own setting; the email's unsubscribe link turns the same one off.",
  security,
  request: {
    body: { required: true, content: { "application/json": { schema: setupRemindersBodySchema } } },
  },
  responses: standardResponses(progressResponse, [400, 401, 403, 429, 500]),
});

const schoolRemindersRoute = createRoute({
  method: "put",
  path: "/api/setup/reminders/school",
  tags: TAGS,
  operationId: "setSchoolSetupReminders",
  summary: "Turn setup reminder emails on or off for the whole school",
  description: "The school admin's switch (organization:manageSettings). On by default.",
  security,
  request: {
    body: { required: true, content: { "application/json": { schema: setupRemindersBodySchema } } },
  },
  responses: standardResponses(progressResponse, [400, 401, 403, 429, 500]),
});

function callerFrom(c: Context<AppEnv>): SetupCaller & { requestId?: string } {
  const auth = requireAuth(c);
  return {
    schoolId: auth.schoolId,
    userId: auth.userId,
    roles: auth.roles,
    requestId: c.get("requestId"),
  };
}

/**
 * The guided setup (000274). Reading the checklists, skipping a step and the caller's own reminder
 * switch need `setupGuide:use` (school admin, principal, finance); which steps a caller sees and may
 * skip still follows their roles. The school-wide reminder switch needs
 * `organization:manageSettings` (the school admin). The public unsubscribe link is in
 * public-routes.ts.
 */
export function setupGuideRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  const useGuide = requirePermission(PERMISSIONS.SETUP_GUIDE_USE);
  routes.use("/api/setup/progress", useGuide);
  routes.use("/api/setup/steps/:stepId/skip", useGuide);
  routes.use("/api/setup/steps/:stepId/skip", auditAction("update", "school_setup_skips"));
  routes.use("/api/setup/reminders/me", useGuide);
  routes.use("/api/setup/reminders/me", auditAction("update", "setup_reminders"));
  routes.use(
    "/api/setup/reminders/school",
    requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS),
  );
  routes.use("/api/setup/reminders/school", auditAction("update", "school_settings"));

  routes.openapi(getProgressRoute, async (c) => {
    const caller = callerFrom(c);
    const progress = await withTenantTx(database, caller, (tx) => getSetupProgress(tx, caller));
    return c.json(progress, 200);
  });

  routes.openapi(skipStepRoute, async (c) => {
    const caller = callerFrom(c);
    const { stepId } = c.req.valid("param");
    const { skipped } = c.req.valid("json");
    const progress = await withTenantTx(database, caller, async (tx) => {
      await setSetupStepSkipped(tx, caller, stepId, skipped);
      return getSetupProgress(tx, caller);
    });
    return c.json(progress, 200);
  });

  routes.openapi(myRemindersRoute, async (c) => {
    const caller = callerFrom(c);
    const { enabled } = c.req.valid("json");
    const progress = await withTenantTx(database, caller, async (tx) => {
      await setMySetupReminders(tx, caller, enabled);
      return getSetupProgress(tx, caller);
    });
    return c.json(progress, 200);
  });

  routes.openapi(schoolRemindersRoute, async (c) => {
    const caller = callerFrom(c);
    const { enabled } = c.req.valid("json");
    const progress = await withTenantTx(database, caller, async (tx) => {
      await setSchoolSetupReminders(tx, caller.schoolId, enabled);
      return getSetupProgress(tx, caller);
    });
    return c.json(progress, 200);
  });

  return routes;
}
