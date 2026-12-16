import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../../openapi/responses";

import { listFeeCategories } from "./prerequisites";
import {
  createFeeStructureBodySchema,
  feeCategoryListSchema,
  feeStructureIdParamSchema,
  feeStructureListSchema,
  feeStructureQuerySchema,
  feeStructureSchema,
  updateFeeStructureBodySchema,
} from "./schemas";
import {
  cancelFeeStructure,
  createFeeStructure,
  deleteFeeStructure,
  listFeeStructures,
  publishFeeStructure,
  updateFeeStructure,
  type FeeStructureRow,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { z } from "@hono/zod-openapi";
import type { Context } from "hono";

type FeeStructureResponse = z.infer<typeof feeStructureSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tenantFrom(c: Context<AppEnv>): {
  schoolId: string;
  userId: string;
  requestId?: string;
} {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

/** Dates cross the wire as ISO strings; the schema declares them that way. */
function toResponse(row: FeeStructureRow): FeeStructureResponse {
  return { ...row, last_synced_at: row.last_synced_at.toISOString() };
}

// ---------------------------------------------------------------------------
// Route definitions
// ---------------------------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  path: "/api/finance/fee-structures",
  tags: ["Finance"],
  operationId: "listFeeStructures",
  summary: "List fee structures",
  description:
    "Paginated fee structures for the caller's school, served from the local read model that " +
    "ERPNext webhooks and gateway writes keep current. Reading does not call ERPNext, so the " +
    "list still renders while ERPNext is briefly unavailable.",
  security: [{ bearerAuth: [] }],
  request: { query: feeStructureQuerySchema },
  responses: standardResponses(
    { 200: { description: "Paginated fee structures.", schema: feeStructureListSchema } },
    [400, 401, 403, 500],
  ),
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/finance/fee-structures",
  tags: ["Finance"],
  operationId: "createFeeStructure",
  summary: "Create a fee structure",
  description:
    "Creates the structure in ERPNext as a draft, which stays editable until it is published. " +
    "What ERPNext needs first is created on the school's behalf: the academic year, the grade's " +
    "program, new fee categories (with the company's income account) and the company's " +
    "receivable account. ERPNext owns validation, currency rules, and totals; its own rejection " +
    "message is returned verbatim on 400, in the language of the request's Accept-Language " +
    "header. Send an Idempotency-Key to make retries safe.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createFeeStructureBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The created fee structure.", schema: feeStructureSchema } },
    [400, 401, 403, 404, 429, 500],
  ),
});

const updateRouteDef = createRoute({
  method: "patch",
  path: "/api/finance/fee-structures/{feeStructureId}",
  tags: ["Finance"],
  operationId: "updateFeeStructure",
  summary: "Update a fee structure",
  description:
    "Forwards the change to ERPNext. A submitted structure is immutable there — amending one " +
    "produces a new document and leaves previously issued invoices pointing at the original. " +
    "ERPNext's refusal is surfaced as a 400 rather than worked around.",
  security: [{ bearerAuth: [] }],
  request: {
    params: feeStructureIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateFeeStructureBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The updated fee structure.", schema: feeStructureSchema } },
    [400, 401, 403, 404, 429, 500],
  ),
});

const publishRouteDef = createRoute({
  method: "post",
  path: "/api/finance/fee-structures/{feeStructureId}/publish",
  tags: ["Finance"],
  operationId: "publishFeeStructure",
  summary: "Publish a fee structure",
  description:
    "Submits the draft structure in ERPNext. A published structure can be billed and is no " +
    "longer editable (amending it creates a new one). Publishing an already published structure " +
    "answers it unchanged.",
  security: [{ bearerAuth: [] }],
  request: { params: feeStructureIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The published fee structure.", schema: feeStructureSchema } },
    [400, 401, 403, 404, 429, 500],
  ),
});

const deleteRouteDef = createRoute({
  method: "delete",
  path: "/api/finance/fee-structures/{feeStructureId}",
  tags: ["Finance"],
  operationId: "deleteFeeStructure",
  summary: "Delete a draft fee structure",
  description:
    "Deletes a draft structure from ERPNext and drops it from the school's list, letting go of " +
    "the students it was limited to. A published structure is refused with " +
    "FEE_STRUCTURE_INVALID_STATE: cancel it instead.",
  security: [{ bearerAuth: [] }],
  request: { params: feeStructureIdParamSchema },
  responses: {
    204: { description: "Deleted.", headers: requestIdHeaders },
    ...standardResponses({}, [400, 401, 403, 404, 409, 429, 500]),
  },
});

const cancelRouteDef = createRoute({
  method: "post",
  path: "/api/finance/fee-structures/{feeStructureId}/cancel",
  tags: ["Finance"],
  operationId: "cancelFeeStructure",
  summary: "Cancel a published fee structure",
  description:
    "Cancels the published structure in ERPNext, so it can no longer be billed; invoices already " +
    "made from it keep naming it. A draft is refused with FEE_STRUCTURE_INVALID_STATE: delete it " +
    "instead. Cancelling an already cancelled structure answers it unchanged.",
  security: [{ bearerAuth: [] }],
  request: { params: feeStructureIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The cancelled fee structure.", schema: feeStructureSchema } },
    [400, 401, 403, 404, 409, 429, 500],
  ),
});

const listCategoriesRoute = createRoute({
  method: "get",
  path: "/api/finance/fee-categories",
  tags: ["Finance"],
  operationId: "listFeeCategories",
  summary: "List fee categories",
  description:
    "The school's fee categories, read from ERPNext, for the fee structure builder's picker. A " +
    "structure may also name a new category; it is created when the structure is saved.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The school's fee categories.", schema: feeCategoryListSchema } },
    [401, 403, 500],
  ),
});

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

export function feeStructureRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // Audit declarations
  routes.use("/api/finance/fee-structures", auditAction("insert", "fee_structure_cache"));
  routes.use(
    "/api/finance/fee-structures/:feeStructureId",
    onlyMethods(["PATCH"], auditAction("update", "fee_structure_cache")),
  );
  routes.use(
    "/api/finance/fee-structures/:feeStructureId",
    onlyMethods(["DELETE"], auditAction("delete", "fee_structure_cache")),
  );

  // Permission guards. BILLING_READ / BILLING_UPDATE already exist and FINANCE_PERMISSIONS
  // already holds both, so the FINANCE role gains this surface without a matrix change.
  routes.use("/api/finance/fee-structures", requirePermission(PERMISSIONS.BILLING_UPDATE));
  routes.use(
    "/api/finance/fee-structures/:feeStructureId",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use(
    "/api/finance/fee-structures/:feeStructureId/publish",
    auditAction("update", "fee_structure_cache"),
  );
  routes.use(
    "/api/finance/fee-structures/:feeStructureId/publish",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use(
    "/api/finance/fee-structures/:feeStructureId/cancel",
    auditAction("update", "fee_structure_cache"),
  );
  routes.use(
    "/api/finance/fee-structures/:feeStructureId/cancel",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use("/api/finance/fee-categories", requirePermission(PERMISSIONS.BILLING_UPDATE));

  // --- List ---

  routes.openapi(listRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");

    const { rows, total } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listFeeStructures(tx, auth.schoolId, query),
    );

    return c.json({ fee_structures: rows.map(toResponse), total }, 200);
  });

  // --- Create ---

  routes.openapi(createRouteDef, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");

    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return createFeeStructure(
        tx,
        erpnext,
        auth.schoolId,
        {
          title: body.title,
          academic_year_id: body.academic_year_id,
          grade_level_id: body.grade_level_id,
          program: body.program,
          currency: body.currency,
          components: body.components,
        },
        acceptLanguage,
      );
    });

    return c.json(toResponse(row), 201);
  });

  // --- Update ---

  routes.openapi(updateRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { feeStructureId } = c.req.valid("param");
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");

    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return updateFeeStructure(tx, erpnext, auth.schoolId, feeStructureId, body, acceptLanguage);
    });

    return c.json(toResponse(row), 200);
  });

  // --- Publish ---

  routes.openapi(publishRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { feeStructureId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");

    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return publishFeeStructure(tx, erpnext, auth.schoolId, feeStructureId, acceptLanguage);
    });

    return c.json(toResponse(row), 200);
  });

  // --- Delete (a draft) ---

  routes.openapi(deleteRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { feeStructureId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");

    await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      await deleteFeeStructure(tx, erpnext, auth.schoolId, feeStructureId, acceptLanguage);
    });

    return c.body(null, 204);
  });

  // --- Cancel (a published one) ---

  routes.openapi(cancelRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { feeStructureId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");

    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return cancelFeeStructure(tx, erpnext, auth.schoolId, feeStructureId, acceptLanguage);
    });

    return c.json(toResponse(row), 200);
  });

  // --- Fee categories ---

  routes.openapi(listCategoriesRoute, async (c) => {
    const auth = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");

    const names = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      try {
        return await listFeeCategories(erpnext, { acceptLanguage });
      } catch (error) {
        // The picker also takes a typed name, so an unreachable ERPNext must not block the form.
        c.get("log")?.warn({ err: error }, "fee categories could not be read from ERPNext");
        return [];
      }
    });

    return c.json({ fee_categories: names.map((name) => ({ name })) }, 200);
  });

  return routes;
}
