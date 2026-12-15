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
  einvoiceDocumentIdParamSchema,
  einvoiceDocumentListSchema,
  einvoiceDocumentQuerySchema,
  einvoiceDocumentSchema,
  einvoicingConnectionCheckSchema,
  einvoicingSettingsSchema,
  updateEInvoicingSettingsBodySchema,
} from "./schemas";
import {
  getEInvoicingSettings,
  getEInvoiceDocument,
  listEInvoiceDocuments,
  retryEInvoiceDocument,
  saveEInvoicingSettings,
  testEInvoicingConnection,
} from "./service";

import type { Database } from "../../../db/client";
import type { SchoolCredentialKeyring } from "../../../lib/security/school-credentials";
import type { AppEnv } from "../../../middleware/requestId";
import type { Context } from "hono";

const BASE = "/api/finance/einvoicing";
const SETTINGS = `${BASE}/settings`;
const TEST = `${BASE}/settings/test-connection`;
const DOCUMENTS = `${BASE}/documents`;
const RETRY = `${BASE}/documents/{documentId}/retry`;
// Wildcards for .use(), held in constants (tests/security/route-guard-wiring.test.ts).
const EVERYTHING = `${BASE}/*`;
const ONE_DOCUMENT = `${DOCUMENTS}/*`;

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const getSettingsDef = createRoute({
  method: "get",
  path: SETTINGS,
  tags: ["Finance"],
  operationId: "getEInvoicingSettings",
  summary: "Read the school's government e-invoicing settings",
  description:
    "Off by default. When on, every invoice and credit note issued from then on is sent to the tax " +
    "authority (Jordan: JoFotara). The API credentials are never returned, only whether each is " +
    "set and its mask.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The settings.", schema: einvoicingSettingsSchema } },
    [401, 403, 500],
  ),
});

const updateSettingsDef = createRoute({
  method: "put",
  path: SETTINGS,
  tags: ["Finance"],
  operationId: "updateEInvoicingSettings",
  summary: "Replace the school's government e-invoicing settings",
  description:
    "Needs `organization:manageSettings` (the school admin): the school's tax registration is its " +
    "legal matter. Omitting `client_id` or `secret_key` keeps the stored one.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: updateEInvoicingSettingsBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The saved settings.", schema: einvoicingSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const testConnectionDef = createRoute({
  method: "post",
  path: TEST,
  tags: ["Finance"],
  operationId: "testEInvoicingConnection",
  summary: "Check the stored e-invoicing credentials",
  description:
    "JoFotara has no sandbox or ping: this sends an empty document, which can never be registered, " +
    "and reads whether the credentials were refused. ISTD does not document this use, so an answer " +
    "it cannot read is reported as inconclusive.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "What the authority said.", schema: einvoicingConnectionCheckSchema } },
    [400, 401, 403, 500],
  ),
});

const listDocumentsDef = createRoute({
  method: "get",
  path: DOCUMENTS,
  tags: ["Finance"],
  operationId: "listEInvoiceDocuments",
  summary: "E-invoices and their status",
  description:
    "Newest first. Filter by `status` (e.g. `failed` for the officer's list to fix and retry) or by " +
    "`erpnext_docname` (one invoice's status, for its badge and printed QR).",
  security: [{ bearerAuth: [] }],
  request: { query: einvoiceDocumentQuerySchema },
  responses: standardResponses(
    { 200: { description: "The documents.", schema: einvoiceDocumentListSchema } },
    [400, 401, 403, 500],
  ),
});

const retryDef = createRoute({
  method: "post",
  path: RETRY,
  tags: ["Finance"],
  operationId: "retryEInvoiceDocument",
  summary: "Send a failed or dry-run e-invoice again",
  description:
    "Queues it for the worker's next run (within minutes), with the same number, UUID and invoice " +
    "counter. A document only validated in the dry run is sent once the school is in production. " +
    "Needs `billing:update`.",
  security: [{ bearerAuth: [] }],
  request: { params: einvoiceDocumentIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The queued document.", schema: einvoiceDocumentSchema } },
    [401, 403, 404, 409, 500],
  ),
});

export function einvoicingRoutes(
  database: Database,
  keyring: SchoolCredentialKeyring,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use(EVERYTHING, requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    SETTINGS,
    onlyMethods(["PUT"], requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS)),
  );
  routes.use(SETTINGS, onlyMethods(["PUT"], auditAction("update", "school_einvoicing_settings")));
  routes.use(TEST, requirePermission(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS));
  routes.use(ONE_DOCUMENT, onlyMethods(["POST"], requirePermission(PERMISSIONS.BILLING_UPDATE)));
  routes.use(ONE_DOCUMENT, onlyMethods(["POST"], auditAction("update", "einvoice_documents")));

  routes.openapi(getSettingsDef, async (c) => {
    const context = tenantFrom(c);
    const settings = await withTenantTx(database, context, (tx) =>
      getEInvoicingSettings(tx, context.schoolId),
    );
    return c.json(settings, 200);
  });

  routes.openapi(updateSettingsDef, async (c) => {
    const context = tenantFrom(c);
    const settings = await withTenantTx(database, context, async (tx) => {
      await saveEInvoicingSettings(
        tx,
        keyring,
        context.schoolId,
        context.userId,
        c.req.valid("json"),
      );
      return getEInvoicingSettings(tx, context.schoolId);
    });
    return c.json(settings, 200);
  });

  routes.openapi(testConnectionDef, async (c) => {
    const context = tenantFrom(c);
    const result = await withTenantTx(database, context, (tx) =>
      testEInvoicingConnection(tx, keyring, context.schoolId),
    );
    return c.json(result, 200);
  });

  routes.openapi(listDocumentsDef, async (c) => {
    const context = tenantFrom(c);
    // The finance identity: the list names each document's student, whom a finance user cannot see
    // under its own role scope (../students/service.ts).
    const list = await withStudentIdentityTx(database, context.schoolId, (tx) =>
      listEInvoiceDocuments(tx, context.schoolId, c.req.valid("query")),
    );
    return c.json(list, 200);
  });

  routes.openapi(retryDef, async (c) => {
    const context = tenantFrom(c);
    const { documentId } = c.req.valid("param");
    await withTenantTx(database, context, (tx) =>
      retryEInvoiceDocument(tx, context.schoolId, documentId),
    );
    const document = await withStudentIdentityTx(database, context.schoolId, (tx) =>
      getEInvoiceDocument(tx, context.schoolId, documentId),
    );
    return c.json(document, 200);
  });

  return routes;
}
