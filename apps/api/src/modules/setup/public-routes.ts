import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../coded-http-exception";
import { withTenantTx } from "../../db/tenant-tx";
import { auditAction } from "../../middleware/auditEmitter";
import { openApiValidationHook } from "../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../openapi/responses";

import { unsubscribeSetupRemindersBodySchema } from "./schemas";
import { resolveSetupReminderToken, unsubscribeSetupReminders } from "./service";

import type { Database } from "../../db/client";
import type { AppEnv } from "../../middleware/requestId";

const unsubscribeRoute = createRoute({
  method: "post",
  path: "/api/setup/reminders/unsubscribe",
  tags: ["Setup Guide"],
  operationId: "unsubscribeSetupReminders",
  summary: "Stop setup reminder emails from the email's link",
  description:
    "Public; the token from the reminder email's unsubscribe link is the credential. Turns that " +
    "person's setup reminders off. Idempotent: a token already used answers 204 again. An " +
    "unknown token is 404, and nothing else about the token or its owner is returned.",
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: unsubscribeSetupRemindersBodySchema } },
    },
  },
  responses: {
    204: { description: "Reminders are off.", headers: requestIdHeaders },
    ...standardResponses({}, [400, 404, 429, 500]),
  },
});

/**
 * The setup reminder email's unsubscribe link (000274). Public (jwtAuth.ts DEFAULT_PUBLIC_PATHS,
 * csrf.ts exemption, auth-strict rate class): the person may not be signed in, and the link must
 * work from any mail client. The token is resolved across schools by a SECURITY DEFINER lookup,
 * then the change runs in a tenant transaction armed as the token's owner, so the audit row names
 * them.
 */
export function setupGuidePublicRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/setup/reminders/unsubscribe", auditAction("update", "setup_reminders"));

  routes.openapi(unsubscribeRoute, async (c) => {
    const { token } = c.req.valid("json");
    const owner = await resolveSetupReminderToken(database, token);
    if (!owner) {
      throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Unknown unsubscribe link");
    }
    await withTenantTx(
      database,
      { schoolId: owner.schoolId, userId: owner.userId, requestId: c.get("requestId") },
      (tx) => unsubscribeSetupReminders(tx, owner),
    );
    return c.body(null, 204);
  });

  return routes;
}
