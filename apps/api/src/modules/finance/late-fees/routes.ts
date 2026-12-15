import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { withStudentIdentityTx } from "../students/service";

import {
  addLateFeeExclusionBodySchema,
  chargeIdParamSchema,
  exclusionIdParamSchema,
  lateFeeChargeListSchema,
  lateFeeChargeQuerySchema,
  lateFeeChargeSchema,
  lateFeePreviewSchema,
  lateFeeSettingsSchema,
  updateLateFeeSettingsBodySchema,
  waiveLateFeeBodySchema,
} from "./schemas";
import {
  addLateFeeExclusion,
  getLateFeeSettings,
  listLateFeeCharges,
  previewLateFees,
  removeLateFeeExclusion,
  saveLateFeeSettings,
  waiveLateFee,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

const BASE = "/api/finance/late-fees";
const SETTINGS = `${BASE}/settings`;
const EXCLUSIONS = `${BASE}/exclusions`;
const EXCLUSION = `${BASE}/exclusions/{exclusionId}`;
const PREVIEW = `${BASE}/preview`;
const CHARGES = `${BASE}/charges`;
const WAIVE = `${BASE}/charges/{chargeId}/waive`;
// Wildcards for .use(), held in constants (tests/security/route-guard-wiring.test.ts).
const EVERYTHING = `${BASE}/*`;
const ONE_EXCLUSION = `${EXCLUSIONS}/*`;
const ONE_CHARGE = `${CHARGES}/*`;

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const getSettingsDef = createRoute({
  method: "get",
  path: SETTINGS,
  tags: ["Finance"],
  operationId: "getLateFeeSettings",
  summary: "Read the school's late fee rule",
  description:
    "Off by default. When on, a nightly job charges each invoice (or plan instalment) still owed " +
    "past its due date plus the grace days a late fee, as a separate ERPNext invoice.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The rule and its exclusions.", schema: lateFeeSettingsSchema } },
    [401, 403, 500],
  ),
});

const updateSettingsDef = createRoute({
  method: "put",
  path: SETTINGS,
  tags: ["Finance"],
  operationId: "updateLateFeeSettings",
  summary: "Replace the school's late fee rule",
  description:
    "Whether a school charges late fees is its own policy, so saving needs " +
    "`organization:manageSettings` (the school admin). Charges already made never change.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: updateLateFeeSettingsBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The saved rule.", schema: lateFeeSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const addExclusionDef = createRoute({
  method: "post",
  path: EXCLUSIONS,
  tags: ["Finance"],
  operationId: "addLateFeeExclusion",
  summary: "Never charge a student or a family late fees",
  description: "For example a scholarship family. Needs `billing:update`.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: addLateFeeExclusionBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The rule with the new exclusion.", schema: lateFeeSettingsSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const removeExclusionDef = createRoute({
  method: "delete",
  path: EXCLUSION,
  tags: ["Finance"],
  operationId: "removeLateFeeExclusion",
  summary: "Charge a student or family late fees again",
  security: [{ bearerAuth: [] }],
  request: { params: exclusionIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The rule without the exclusion.", schema: lateFeeSettingsSchema } },
    [401, 403, 404, 500],
  ),
});

const previewDef = createRoute({
  method: "get",
  path: PREVIEW,
  tags: ["Finance"],
  operationId: "previewLateFees",
  summary: "What tonight's late fee run would charge",
  description:
    "The same decision the nightly job makes, for the school's date today: each late fee it would " +
    "charge, and the late items it would skip (excluded, another currency, or capped).",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The preview.", schema: lateFeePreviewSchema } },
    [401, 403, 500],
  ),
});

const listChargesDef = createRoute({
  method: "get",
  path: CHARGES,
  tags: ["Finance"],
  operationId: "listLateFeeCharges",
  summary: "Late fees charged (the late fees report)",
  description:
    "Every late fee the job charged, newest first, with what its invoice still owes and any " +
    "waiver; totals per currency over everything the filters match.",
  security: [{ bearerAuth: [] }],
  request: { query: lateFeeChargeQuerySchema },
  responses: standardResponses(
    { 200: { description: "The charges.", schema: lateFeeChargeListSchema } },
    [400, 401, 403, 500],
  ),
});

const waiveDef = createRoute({
  method: "post",
  path: WAIVE,
  tags: ["Finance"],
  operationId: "waiveLateFee",
  summary: "Waive a late fee",
  description:
    "Raises an ERPNext credit note (a return against the late fee's invoice) for what it still " +
    "owes, with the reason, and records the waiver. A late fee already paid is refunded instead. " +
    "Needs `billing:update`.",
  security: [{ bearerAuth: [] }],
  request: {
    params: chargeIdParamSchema,
    body: { required: true, content: { "application/json": { schema: waiveLateFeeBodySchema } } },
  },
  responses: standardResponses(
    { 200: { description: "The waived late fee.", schema: lateFeeChargeSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

export function lateFeeRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use(EVERYTHING, requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(SETTINGS, onlyMethods(["PUT"], auditAction("update", "school_late_fee_settings")));
  routes.use(
    SETTINGS,
    onlyMethods(["PUT"], requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS)),
  );
  routes.use(EXCLUSIONS, onlyMethods(["POST"], requirePermission(PERMISSIONS.BILLING_UPDATE)));
  routes.use(EXCLUSIONS, onlyMethods(["POST"], auditAction("insert", "late_fee_exclusions")));
  routes.use(ONE_EXCLUSION, onlyMethods(["DELETE"], requirePermission(PERMISSIONS.BILLING_UPDATE)));
  routes.use(ONE_EXCLUSION, onlyMethods(["DELETE"], auditAction("delete", "late_fee_exclusions")));
  routes.use(ONE_CHARGE, onlyMethods(["POST"], requirePermission(PERMISSIONS.BILLING_UPDATE)));
  routes.use(ONE_CHARGE, onlyMethods(["POST"], auditAction("update", "late_fee_charges")));

  // Writes run as the caller; reads that name students run as the finance identity, because a
  // finance user cannot see app.students under its own role scope (../students/service.ts).
  const readSettings = (schoolId: string) =>
    withStudentIdentityTx(database, schoolId, (tx) => getLateFeeSettings(tx, schoolId));

  routes.openapi(getSettingsDef, async (c) => {
    const context = tenantFrom(c);
    const settings = await readSettings(context.schoolId);
    return c.json(settings, 200);
  });

  routes.openapi(updateSettingsDef, async (c) => {
    const context = tenantFrom(c);
    await withTenantTx(database, context, (tx) =>
      saveLateFeeSettings(tx, context.schoolId, context.userId, c.req.valid("json")),
    );
    const settings = await readSettings(context.schoolId);
    return c.json(settings, 200);
  });

  routes.openapi(addExclusionDef, async (c) => {
    const context = tenantFrom(c);
    await withTenantTx(database, context, (tx) =>
      addLateFeeExclusion(tx, context.schoolId, context.userId, c.req.valid("json")),
    );
    const settings = await readSettings(context.schoolId);
    return c.json(settings, 201);
  });

  routes.openapi(removeExclusionDef, async (c) => {
    const context = tenantFrom(c);
    const { exclusionId } = c.req.valid("param");
    await withTenantTx(database, context, (tx) =>
      removeLateFeeExclusion(tx, context.schoolId, exclusionId),
    );
    const settings = await readSettings(context.schoolId);
    return c.json(settings, 200);
  });

  routes.openapi(previewDef, async (c) => {
    const context = tenantFrom(c);
    const preview = await withStudentIdentityTx(database, context.schoolId, (tx) =>
      previewLateFees(tx, context.schoolId),
    );
    return c.json(preview, 200);
  });

  routes.openapi(listChargesDef, async (c) => {
    const context = tenantFrom(c);
    const list = await withStudentIdentityTx(database, context.schoolId, (tx) =>
      listLateFeeCharges(tx, context.schoolId, c.req.valid("query")),
    );
    return c.json(list, 200);
  });

  routes.openapi(waiveDef, async (c) => {
    const context = tenantFrom(c);
    const { chargeId } = c.req.valid("param");
    const charge = await waiveLateFee(
      database,
      erpnextFactory,
      context,
      chargeId,
      c.req.valid("json").reason,
    );
    return c.json(charge, 200);
  });

  return routes;
}
