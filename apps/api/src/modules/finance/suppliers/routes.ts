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
  createSupplierBodySchema,
  supplierIdParamSchema,
  supplierListQuerySchema,
  supplierListSchema,
  supplierSchema,
  updateSupplierBodySchema,
} from "./schemas";
import { createSupplier, listSuppliers, updateSupplier } from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const listRoute = createRoute({
  method: "get",
  path: "/api/finance/suppliers",
  tags: ["Finance"],
  operationId: "listFinanceSuppliers",
  summary: "The school's suppliers",
  description:
    "Read from the school's ERPNext site (the record) for supplier bills, each with a stable " +
    "Studafy id. Disabled suppliers only with `include_disabled=true`.",
  security: [{ bearerAuth: [] }],
  request: { query: supplierListQuerySchema },
  responses: standardResponses(
    { 200: { description: "The suppliers.", schema: supplierListSchema } },
    [400, 401, 403, 429, 500, 503],
  ),
});

const createSupplierRoute = createRoute({
  method: "post",
  path: "/api/finance/suppliers",
  tags: ["Finance"],
  operationId: "createFinanceSupplier",
  summary: "Add a supplier",
  description:
    "Creates an ERPNext Supplier a supplier bill can then name. The name may be Arabic; the tax " +
    "number is optional. A supplier with the same name answers 409. A school's ERPNext site that " +
    "does not yet let Studafy write Suppliers answers 503 ERPNEXT_SETUP_OUTDATED.",
  security: [{ bearerAuth: [] }],
  request: {
    body: { required: true, content: { "application/json": { schema: createSupplierBodySchema } } },
  },
  responses: standardResponses(
    { 201: { description: "The supplier.", schema: supplierSchema } },
    [400, 401, 403, 409, 429, 500, 503],
  ),
});

const updateSupplierRoute = createRoute({
  method: "patch",
  path: "/api/finance/suppliers/{supplierId}",
  tags: ["Finance"],
  operationId: "updateFinanceSupplier",
  summary: "Rename, change the tax number of, or disable a supplier",
  description:
    "Changes the ERPNext Supplier. Its docname stays, so bills already raised keep pointing at " +
    "it. A disabled supplier is no longer offered for new bills. 503 ERPNEXT_SETUP_OUTDATED as " +
    "for adding one.",
  security: [{ bearerAuth: [] }],
  request: {
    params: supplierIdParamSchema,
    body: { required: true, content: { "application/json": { schema: updateSupplierBodySchema } } },
  },
  responses: standardResponses(
    { 200: { description: "The supplier.", schema: supplierSchema } },
    [400, 401, 403, 404, 409, 429, 500, 503],
  ),
});

/** Suppliers for supplier bills (000309): billing:read to list, billing:update to change. */
export function financeSupplierRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/suppliers", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    "/api/finance/suppliers",
    onlyMethods(["POST"], auditAction("insert", "supplier_cache")),
  );
  routes.use(
    "/api/finance/suppliers",
    onlyMethods(["POST"], requirePermission(PERMISSIONS.BILLING_UPDATE)),
  );
  routes.use("/api/finance/suppliers/:supplierId", auditAction("update", "supplier_cache"));
  routes.use("/api/finance/suppliers/:supplierId", requirePermission(PERMISSIONS.BILLING_UPDATE));

  routes.openapi(listRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const acceptLanguage = c.req.header("Accept-Language");
    const suppliers = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return listSuppliers(
        tx,
        erpnext,
        auth.schoolId,
        { includeDisabled: query.include_disabled },
        acceptLanguage,
      );
    });
    return c.json({ suppliers }, 200);
  });

  routes.openapi(createSupplierRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");
    const supplier = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return createSupplier(
        tx,
        erpnext,
        auth.schoolId,
        auth.userId,
        body,
        acceptLanguage,
        c.get("log"),
      );
    });
    return c.json(supplier, 201);
  });

  routes.openapi(updateSupplierRoute, async (c) => {
    const auth = requireAuth(c);
    const { supplierId } = c.req.valid("param");
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");
    const supplier = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      return updateSupplier(
        tx,
        erpnext,
        auth.schoolId,
        supplierId,
        body,
        acceptLanguage,
        c.get("log"),
      );
    });
    return c.json(supplier, 200);
  });

  return routes;
}
