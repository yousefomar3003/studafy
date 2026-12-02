import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES, PERMISSIONS } from "@studafy/constants";
import { bodyLimit } from "hono/body-limit";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { requireChannel } from "../../../middleware/channelGuard";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { AUTH_CHANNELS } from "../../auth/channels";
import { importIdParamSchema, STUDENT_IMPORT_TEMPLATE_XLSX_MEDIA_TYPE } from "../schemas";
import {
  confirmStructureImport,
  getStructureImport,
  listStructureImports,
  uploadStructureImport,
} from "../structure-import-service";
import {
  confirmStructureImportBodySchema,
  structureImportListQuerySchema,
  structureImportListSchema,
  structureImportSchema,
  uploadStructureImportBodySchema,
} from "../structure-schemas";
import { buildStructureImportTemplate } from "../structure-template-workbook";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { StructureImportRecord } from "../structure-import-service";
import type { Context } from "hono";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

function toSummary(record: StructureImportRecord) {
  return {
    id: record.id,
    academic_year_id: record.academic_year_id,
    academic_year_name: record.academic_year_name,
    uploaded_by: record.uploaded_by,
    uploaded_by_name: record.uploaded_by_name,
    confirmed_by: record.confirmed_by,
    status: record.status,
    file_name: record.file_name,
    row_count: record.row_count,
    create_rows: record.create_rows,
    exists_rows: record.exists_rows,
    error_rows: record.error_rows,
    created_rows: record.created_rows,
    skipped_rows: record.skipped_rows,
    failed_rows: record.failed_rows,
    created_at: record.created_at.toISOString(),
    updated_at: record.updated_at.toISOString(),
    confirmed_at: record.confirmed_at?.toISOString() ?? null,
  };
}

const REQUEST_ID_HEADER = {
  required: true,
  schema: { format: "uuid" },
  description: "Server-generated correlation id.",
} as const;

/** A problem+json response, written out because the template's 200 is not JSON. */
function problem(description: string) {
  return {
    description,
    headers: { "X-Request-Id": REQUEST_ID_HEADER },
    content: {
      "application/problem+json": {
        schema: { $ref: "#/components/schemas/ProblemDetails" as const },
      },
    },
  };
}

const downloadStructureTemplateRoute = createRoute({
  method: "get",
  path: "/api/imports/structure/template",
  tags: ["Imports"],
  operationId: "downloadStructureImportTemplate",
  summary: "Download the school structure import template",
  description:
    "An Excel workbook with Grades, Sections, Subjects and Teaching sheets (the school's existing " +
    "grades listed on the first), dropdowns, English and Arabic instructions and an example sheet.",
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: "The template workbook.",
      headers: {
        "X-Request-Id": REQUEST_ID_HEADER,
        "Content-Disposition": { schema: { type: "string" } },
      },
      content: {
        [STUDENT_IMPORT_TEMPLATE_XLSX_MEDIA_TYPE]: { schema: { type: "string", format: "binary" } },
      },
    },
    401: problem("Authentication is missing or invalid."),
    403: problem("Authenticated, but not permitted to perform this operation."),
    429: problem("Rate limit exceeded. Back off and retry."),
    500: problem("Unexpected server error."),
  },
});

const uploadStructureImportRoute = createRoute({
  method: "post",
  path: "/api/imports/structure/upload",
  tags: ["Imports"],
  operationId: "uploadStructureImport",
  summary: "Upload a school structure workbook for preview",
  description:
    "Reads the sheets and classifies every row against the school's live structure as create, " +
    "exists (kept unchanged) or error, for the active year or the planned/active year chosen. " +
    "Nothing is written to grades, sections, subjects or teacher assignments. Max 5,000 rows.",
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: uploadStructureImportBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The staged import and its preview.", schema: structureImportSchema } },
    [400, 401, 403, 404, 409, 429, 500],
  ),
});

const getStructureImportRoute = createRoute({
  method: "get",
  path: "/api/imports/structure/{importId}",
  tags: ["Imports"],
  operationId: "getStructureImport",
  summary: "Get a school structure import and its rows",
  security: [{ bearerAuth: [] }],
  request: { params: importIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The import.", schema: structureImportSchema } },
    [401, 403, 404, 429, 500],
  ),
});

const confirmStructureImportRoute = createRoute({
  method: "post",
  path: "/api/imports/structure/{importId}/confirm",
  tags: ["Imports"],
  operationId: "confirmStructureImport",
  summary: "Confirm a school structure import",
  description:
    "Creates, in one transaction, the preview's create rows that are still missing (each is " +
    "re-checked against live data first). Never updates or deletes anything that exists. With an " +
    "idempotency_key the request is safe to retry.",
  security: [{ bearerAuth: [] }],
  request: {
    params: importIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: confirmStructureImportBodySchema } },
    },
  },
  responses: standardResponses(
    {
      200: {
        description: "The confirmed import with each row's outcome.",
        schema: structureImportSchema,
      },
    },
    [400, 401, 403, 404, 409, 429, 500],
  ),
});

const listStructureImportsRoute = createRoute({
  method: "get",
  path: "/api/imports/structure",
  tags: ["Imports"],
  operationId: "listStructureImports",
  summary: "List school structure imports",
  security: [{ bearerAuth: [] }],
  request: { query: structureImportListQuerySchema },
  responses: standardResponses(
    { 200: { description: "Imports, newest first.", schema: structureImportListSchema } },
    [400, 401, 403, 429, 500],
  ),
});

/** The largest upload accepted, in bytes: four sheets of CSV text in a JSON body. */
const STRUCTURE_MAX_UPLOAD_BYTES = Number(process.env.IMPORT_MAX_UPLOAD_BYTES) || 5 * 1024 * 1024;

export function structureImportRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // Web only, and the student import's permission: the school admin's "Import data" page.
  const channelGuard = requireChannel(AUTH_CHANNELS.WEB);
  routes.use("/api/imports/structure", channelGuard);
  routes.use("/api/imports/structure/*", channelGuard);
  routes.use("/api/imports/structure", requirePermission(PERMISSIONS.STUDENT_IMPORT));
  routes.use("/api/imports/structure/*", requirePermission(PERMISSIONS.STUDENT_IMPORT));

  routes.use("/api/imports/structure/upload", auditAction("insert", "structure_imports"));
  routes.use(
    "/api/imports/structure/:importId/confirm",
    auditAction("update", "structure_imports"),
  );

  routes.use(
    "/api/imports/structure/upload",
    bodyLimit({
      maxSize: STRUCTURE_MAX_UPLOAD_BYTES,
      onError: () => {
        throw new CodedHttpException(
          413,
          ERROR_CODES.IMPORT_FILE_TOO_LARGE,
          "The workbook is larger than the upload limit",
        );
      },
    }),
  );

  // Registered before the {importId} route: Hono resolves by registration order.
  routes.openapi(downloadStructureTemplateRoute, async (c) => {
    const { schoolId } = tenantFrom(c);
    const workbook = await withTenantTx(database, tenantFrom(c), (tx) =>
      buildStructureImportTemplate(tx, schoolId),
    );
    return new Response(workbook, {
      status: 200,
      headers: {
        "Content-Type": STUDENT_IMPORT_TEMPLATE_XLSX_MEDIA_TYPE,
        "Content-Disposition": 'attachment; filename="studafy-school-structure.xlsx"',
      },
    }) as never;
  });

  routes.openapi(uploadStructureImportRoute, async (c) => {
    const { schoolId, userId } = tenantFrom(c);
    const body = c.req.valid("json");
    const record = await withTenantTx(database, tenantFrom(c), (tx) =>
      uploadStructureImport(tx, schoolId, userId, body),
    );
    return c.json({ ...toSummary(record), rows: record.rows } as never, 201);
  });

  routes.openapi(confirmStructureImportRoute, async (c) => {
    const { schoolId, userId } = tenantFrom(c);
    const { importId } = c.req.valid("param");
    const body = c.req.valid("json");
    const record = await withTenantTx(database, tenantFrom(c), (tx) =>
      confirmStructureImport(tx, schoolId, userId, importId, body.idempotency_key),
    );
    return c.json({ ...toSummary(record), rows: record.rows } as never, 200);
  });

  routes.openapi(getStructureImportRoute, async (c) => {
    const { schoolId } = tenantFrom(c);
    const { importId } = c.req.valid("param");
    const record = await withTenantTx(database, tenantFrom(c), (tx) =>
      getStructureImport(tx, schoolId, importId),
    );
    return c.json({ ...toSummary(record), rows: record.rows } as never, 200);
  });

  routes.openapi(listStructureImportsRoute, async (c) => {
    const { schoolId } = tenantFrom(c);
    const query = c.req.valid("query");
    const { rows, next_cursor } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listStructureImports(tx, schoolId, query),
    );
    return c.json({ imports: rows.map(toSummary), next_cursor }, 200);
  });

  return routes;
}
