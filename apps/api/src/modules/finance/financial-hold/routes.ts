import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { parseStudentIds } from "../reports/service";

import {
  financialHoldSettingsSchema,
  holdStudentIdParamSchema,
  overrideFinancialHoldBodySchema,
  studentHoldsQuerySchema,
  studentHoldsSchema,
  updateFinancialHoldSettingsBodySchema,
} from "./schemas";
import {
  getFinancialHoldSettings,
  overrideFinancialHold,
  revokeFinancialHoldOverride,
  saveFinancialHoldSettings,
  studentHoldsWithOverrides,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { Context } from "hono";

const TAGS = ["Finance"];
const security = [{ bearerAuth: [] }];
const json = <T>(schema: T) => ({ required: true, content: { "application/json": { schema } } });

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const getSettingsRoute = createRoute({
  method: "get",
  path: "/api/finance/financial-hold/settings",
  tags: TAGS,
  operationId: "getFinancialHoldSettings",
  summary: "The school's financial hold settings",
  description:
    "Off by default. When on, a student owing at least the amount (counting only invoices at " +
    "least the given days past due) is held: not placed in the next year and/or no report cards " +
    "in the parent app, unless finance or an admin overrides it for them.",
  security,
  responses: standardResponses(
    { 200: { description: "Settings.", schema: financialHoldSettingsSchema } },
    [401, 403, 500],
  ),
});

const updateSettingsRoute = createRoute({
  method: "put",
  path: "/api/finance/financial-hold/settings",
  tags: TAGS,
  operationId: "updateFinancialHoldSettings",
  summary: "Replace the school's financial hold settings",
  description:
    "Holding back a child's year or report cards is school policy, so saving needs " +
    "`organization:manageSettings` (the school admin). Turning it on needs a threshold and at " +
    "least one blocked action.",
  security,
  request: { body: json(updateFinancialHoldSettingsBodySchema) },
  responses: standardResponses(
    { 200: { description: "Saved.", schema: financialHoldSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const studentHoldsRoute = createRoute({
  method: "get",
  path: "/api/finance/financial-hold/students",
  tags: TAGS,
  operationId: "listStudentFinancialHolds",
  summary: "Financial hold of each student",
  description: "For the Financial hold badge on finance and admin student views.",
  security,
  request: { query: studentHoldsQuerySchema },
  responses: standardResponses(
    { 200: { description: "Holds.", schema: studentHoldsSchema } },
    [400, 401, 403, 500],
  ),
});

const overrideRoute = createRoute({
  method: "post",
  path: "/api/finance/financial-hold/students/{studentId}/override",
  tags: TAGS,
  operationId: "overrideFinancialHold",
  summary: "Let a student through the financial hold",
  description:
    "Finance or an admin, with a reason (audit-logged). Stays until revoked; a new reason " +
    "replaces the old one.",
  security,
  request: { params: holdStudentIdParamSchema, body: json(overrideFinancialHoldBodySchema) },
  responses: standardResponses(
    { 200: { description: "The student's hold now.", schema: studentHoldsSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const revokeRoute = createRoute({
  method: "delete",
  path: "/api/finance/financial-hold/students/{studentId}/override",
  tags: TAGS,
  operationId: "revokeFinancialHoldOverride",
  summary: "End a student's financial hold override",
  security,
  request: { params: holdStudentIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The student's hold now.", schema: studentHoldsSchema } },
    [401, 403, 404, 500],
  ),
});

export function financialHoldRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/financial-hold/settings", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    "/api/finance/financial-hold/settings",
    onlyMethods(["PUT"], auditAction("update", "financial_hold_settings")),
  );
  routes.use(
    "/api/finance/financial-hold/settings",
    onlyMethods(["PUT"], requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS)),
  );
  routes.use("/api/finance/financial-hold/students", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    "/api/finance/financial-hold/students/:studentId/override",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use(
    "/api/finance/financial-hold/students/:studentId/override",
    onlyMethods(["POST"], auditAction("insert", "financial_hold_overrides")),
  );
  routes.use(
    "/api/finance/financial-hold/students/:studentId/override",
    onlyMethods(["DELETE"], auditAction("update", "financial_hold_overrides")),
  );

  routes.openapi(getSettingsRoute, async (c) => {
    const tenant = tenantFrom(c);
    return c.json(
      await withTenantTx(database, tenant, (tx) => getFinancialHoldSettings(tx, tenant.schoolId)),
      200,
    );
  });

  routes.openapi(updateSettingsRoute, async (c) => {
    const tenant = tenantFrom(c);
    const body = c.req.valid("json");
    const settings = await withTenantTx(database, tenant, async (tx) => {
      await saveFinancialHoldSettings(tx, tenant.schoolId, tenant.userId, body);
      return getFinancialHoldSettings(tx, tenant.schoolId);
    });
    return c.json(settings, 200);
  });

  const holdsOf = (tenant: ReturnType<typeof tenantFrom>, studentIds: string[]) =>
    withTenantTx(database, tenant, async (tx) => ({
      enabled: (await getFinancialHoldSettings(tx, tenant.schoolId)).is_enabled,
      holds: await studentHoldsWithOverrides(tx, tenant.schoolId, studentIds),
    }));

  routes.openapi(studentHoldsRoute, async (c) => {
    const tenant = tenantFrom(c);
    const ids = parseStudentIds(c.req.valid("query").student_ids).slice(0, 1000);
    return c.json(await holdsOf(tenant, ids), 200);
  });

  routes.openapi(overrideRoute, async (c) => {
    const tenant = tenantFrom(c);
    const { studentId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    await withTenantTx(database, tenant, (tx) =>
      overrideFinancialHold(tx, tenant.schoolId, tenant.userId, studentId, reason),
    );
    return c.json(await holdsOf(tenant, [studentId]), 200);
  });

  routes.openapi(revokeRoute, async (c) => {
    const tenant = tenantFrom(c);
    const { studentId } = c.req.valid("param");
    await withTenantTx(database, tenant, (tx) =>
      revokeFinancialHoldOverride(tx, tenant.schoolId, tenant.userId, studentId),
    );
    return c.json(await holdsOf(tenant, [studentId]), 200);
  });

  return routes;
}
