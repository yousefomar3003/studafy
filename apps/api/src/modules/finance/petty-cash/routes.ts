import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";

import {
  boxIdParamSchema,
  boxStatementSchema,
  countBodySchema,
  countListSchema,
  countSchema,
  createPettyCashBoxBodySchema,
  custodianOptionsSchema,
  journalResultSchema,
  pettyCashBoxListSchema,
  pettyCashBoxSchema,
  statementQuerySchema,
  topUpBodySchema,
  updatePettyCashBoxBodySchema,
} from "./schemas";
import {
  createBox,
  getBox,
  getBoxStatement,
  listBoxes,
  listCounts,
  listCustodianOptions,
  recordCount,
  topUpBox,
  updateBox,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listDef = createRoute({
  method: "get",
  path: "/api/finance/petty-cash/boxes",
  tags: ["Finance"],
  operationId: "listPettyCashBoxes",
  summary: "List petty cash boxes",
  description: "Each box with its custodian, float limit, ERPNext balance today and last count.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The boxes.", schema: pettyCashBoxListSchema } },
    [401, 403, 500],
  ),
});

const createDef = createRoute({
  method: "post",
  path: "/api/finance/petty-cash/boxes",
  tags: ["Finance"],
  operationId: "createPettyCashBox",
  summary: "Open a petty cash box",
  description:
    "Creates the box's own Cash ledger in ERPNext under the company's cash group and records the " +
    "box with its custodian and float limit.",
  security: [{ bearerAuth: [] }],
  request: { body: json(createPettyCashBoxBodySchema) },
  responses: standardResponses(
    { 201: { description: "The box.", schema: pettyCashBoxSchema } },
    [400, 401, 403, 409, 500, 503],
  ),
});

const custodiansDef = createRoute({
  method: "get",
  path: "/api/finance/petty-cash/custodians",
  tags: ["Finance"],
  operationId: "listPettyCashCustodians",
  summary: "Staff who can keep a petty cash box",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The staff.", schema: custodianOptionsSchema } },
    [401, 403, 500],
  ),
});

const getDef = createRoute({
  method: "get",
  path: "/api/finance/petty-cash/boxes/{boxId}",
  tags: ["Finance"],
  operationId: "getPettyCashBox",
  summary: "Get a petty cash box",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The box.", schema: pettyCashBoxSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const updateDef = createRoute({
  method: "patch",
  path: "/api/finance/petty-cash/boxes/{boxId}",
  tags: ["Finance"],
  operationId: "updatePettyCashBox",
  summary: "Change a box's custodian or float limit, or close it",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema, body: json(updatePettyCashBoxBodySchema) },
  responses: standardResponses(
    { 200: { description: "The box.", schema: pettyCashBoxSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const topUpDef = createRoute({
  method: "post",
  path: "/api/finance/petty-cash/boxes/{boxId}/top-ups",
  tags: ["Finance"],
  operationId: "topUpPettyCashBox",
  summary: "Top up a box from a bank account",
  description:
    "Posts a Journal Entry from the bank account's ledger into the box. Refused when the box " +
    "would then hold more than its float limit.",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema, body: json(topUpBodySchema) },
  responses: standardResponses(
    { 201: { description: "The Journal Entry and the box.", schema: journalResultSchema } },
    [400, 401, 403, 404, 409, 500, 503],
  ),
});

const countsDef = createRoute({
  method: "get",
  path: "/api/finance/petty-cash/boxes/{boxId}/counts",
  tags: ["Finance"],
  operationId: "listPettyCashCounts",
  summary: "A box's cash counts",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The counts, newest first.", schema: countListSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const countDef = createRoute({
  method: "post",
  path: "/api/finance/petty-cash/boxes/{boxId}/counts",
  tags: ["Finance"],
  operationId: "recordPettyCashCount",
  summary: "Record a cash count",
  description:
    "Compares the counted cash with ERPNext's balance of the box on the count date. A difference " +
    "needs a reason and is posted to Cash Over and Short.",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema, body: json(countBodySchema) },
  responses: standardResponses(
    { 201: { description: "The count.", schema: countSchema } },
    [400, 401, 403, 404, 500, 503],
  ),
});

const statementDef = createRoute({
  method: "get",
  path: "/api/finance/petty-cash/boxes/{boxId}/statement",
  tags: ["Finance"],
  operationId: "getPettyCashStatement",
  summary: "A box's statement",
  description:
    "The box's ledger between two dates: opening balance, every movement (top-ups, expenses, count " +
    "differences) with a running balance, and the closing balance.",
  security: [{ bearerAuth: [] }],
  request: { params: boxIdParamSchema, query: statementQuerySchema },
  responses: standardResponses(
    { 200: { description: "The statement.", schema: boxStatementSchema } },
    [400, 401, 403, 404, 500, 503],
  ),
});

/** Petty cash. Reading is billing:read; opening, changing, topping up and counting billing:update. */
export function pettyCashRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/petty-cash/*", requirePermission(PERMISSIONS.BILLING_READ));
  const writes = onlyMethods(["POST", "PATCH"], requirePermission(PERMISSIONS.BILLING_UPDATE));
  routes.use(
    "/api/finance/petty-cash/boxes",
    onlyMethods(["POST"], auditAction("insert", "petty_cash_boxes")),
    writes,
  );
  routes.use("/api/finance/petty-cash/custodians", requirePermission(PERMISSIONS.BILLING_UPDATE));
  routes.use(
    "/api/finance/petty-cash/boxes/:boxId",
    onlyMethods(["PATCH"], auditAction("update", "petty_cash_boxes")),
    writes,
  );
  routes.use(
    "/api/finance/petty-cash/boxes/:boxId/top-ups",
    auditAction("update", "petty_cash_boxes"),
    writes,
  );
  routes.use(
    "/api/finance/petty-cash/boxes/:boxId/counts",
    onlyMethods(["POST"], auditAction("insert", "petty_cash_counts")),
    writes,
  );

  routes.openapi(listDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const boxes = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return listBoxes(tx, erpnext, schoolId, acceptLanguage);
    });
    return c.json({ boxes }, 200);
  });

  routes.openapi(custodiansDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const custodians = await withTenantTx(database, tenantFrom(c), (tx) =>
      listCustodianOptions(tx, schoolId),
    );
    return c.json({ custodians }, 200);
  });

  routes.openapi(createDef, async (c) => {
    const { schoolId, userId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const box = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return createBox(tx, erpnext, schoolId, userId, body, acceptLanguage);
    });
    return c.json(box, 201);
  });

  routes.openapi(getDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const box = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return getBox(tx, erpnext, schoolId, boxId, acceptLanguage);
    });
    return c.json(box, 200);
  });

  routes.openapi(updateDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const box = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return updateBox(tx, erpnext, schoolId, boxId, body, acceptLanguage);
    });
    return c.json(box, 200);
  });

  routes.openapi(topUpDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return topUpBox(tx, erpnext, schoolId, boxId, body, acceptLanguage);
    });
    return c.json(result, 201);
  });

  routes.openapi(countsDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const counts = await withTenantTx(database, tenantFrom(c), (tx) =>
      listCounts(tx, schoolId, boxId),
    );
    return c.json({ counts }, 200);
  });

  routes.openapi(countDef, async (c) => {
    const { schoolId, userId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const count = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return recordCount(tx, erpnext, schoolId, userId, boxId, body, acceptLanguage);
    });
    return c.json(count, 201);
  });

  routes.openapi(statementDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { boxId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const query = c.req.valid("query");
    const statement = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return getBoxStatement(tx, erpnext, schoolId, boxId, query, acceptLanguage);
    });
    return c.json(statement, 200);
  });

  return routes;
}
