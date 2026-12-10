import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES, PERMISSIONS } from "@studafy/constants";
import { bodyLimit } from "hono/body-limit";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { STUDENT_IMPORT_TEMPLATE_XLSX_MEDIA_TYPE } from "../../imports/schemas";
import {
  confirmMarksImportResultSchema,
  marksImportParamSchema,
  marksImportSchema,
  marksTemplateQuerySchema,
  uploadMarksImportBodySchema,
} from "../marks-import-schemas";
import {
  buildMarksImportTemplate,
  confirmMarksImport,
  getMarksImport,
  uploadMarksImport,
} from "../marks-import-service";
import { getMarkSheet } from "../marks-service";
import { sectionSubjectParamSchema } from "../schemas";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { Context } from "hono";

const TAGS = ["Marks"];
const security = [{ bearerAuth: [] }];
const BASE = "/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports";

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

const templateRoute = createRoute({
  method: "get",
  path: `${BASE}/template`,
  tags: TAGS,
  operationId: "downloadMarksImportTemplate",
  summary: "Download the Excel template to import a section's marks",
  description:
    "One row per student of the section (hidden student id, admission number, name) and one column per assessment of the term (or of the whole subject), its header showing the name and maximum; the marks already entered are filled in. A Codes sheet lists the codes a cell accepts (ABS / غ absent, EXC / معذور excused, NA / لا ينطبق not applicable; a descriptive subject's descriptors). Headers in the request's language, right-to-left for Arabic. Hidden metadata ties the file to this section, subject and term. Same access as PUT .../marks.",
  security,
  request: { params: sectionSubjectParamSchema, query: marksTemplateQuerySchema },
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
    400: problem("No assessments to list, or a term outside the section's year."),
    401: problem("Authentication is missing or invalid."),
    403: problem("Authenticated, but not permitted to enter this section's marks."),
    404: problem("Section or subject not found."),
    409: problem("The year's grading configuration is not published, or is locked."),
    429: problem("Rate limit exceeded. Back off and retry."),
    500: problem("Unexpected server error."),
  },
});

const uploadRoute = createRoute({
  method: "post",
  path: BASE,
  tags: TAGS,
  operationId: "uploadMarksImport",
  summary: "Upload a filled-in marks template for preview",
  description:
    "Reads and checks every cell; saves no mark. The preview lists, per student, each change (old -> new), and every error with its row, column and an English and Arabic message (issues). Blank cells keep the recorded mark. The preview is kept for 24 hours for confirm. 400 MARKS_IMPORT_INVALID_FILE (not an .xlsx), 400 MARKS_IMPORT_WRONG_TEMPLATE (no template metadata, or another section, subject or term), 409 MARKS_IMPORT_TEMPLATE_OUTDATED (assessments changed since the download), and PUT .../marks' own 403/404/409.",
  security,
  request: {
    params: sectionSubjectParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: uploadMarksImportBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The preview.", schema: marksImportSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const getRoute = createRoute({
  method: "get",
  path: `${BASE}/{importId}`,
  tags: TAGS,
  operationId: "getMarksImport",
  summary: "Get a marks import's preview",
  description: "Only the user who uploaded it.",
  security,
  request: { params: marksImportParamSchema },
  responses: standardResponses(
    { 200: { description: "The import.", schema: marksImportSchema } },
    [401, 403, 404, 500],
  ),
});

const confirmRoute = createRoute({
  method: "post",
  path: `${BASE}/{importId}/confirm`,
  tags: TAGS,
  operationId: "confirmMarksImport",
  summary: "Save a previewed marks import",
  description:
    "Saves the preview's changes through the same code path as PUT .../marks (permissions, locks, approval rules, audit log), in one transaction. 409 MARKS_IMPORT_HAS_ERRORS while the preview has errors, 409 MARKS_IMPORT_STALE when the marks changed since the preview, 409 MARKS_IMPORT_EXPIRED after 24 hours: upload again. Safe to retry: a confirmed import returns its result and writes nothing.",
  security,
  request: { params: marksImportParamSchema },
  responses: standardResponses(
    { 200: { description: "Saved; the refreshed sheet.", schema: confirmMarksImportResultSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

/** The JSON body's cap: the base64 workbook and its file name. */
const MAX_BODY_BYTES = 3 * 1024 * 1024;

/**
 * Import marks from Excel (000282). Exactly the marks-entry access of PUT .../marks: grade:read and
 * grade:update here, the section and subject a teacher teaches (or leadership) in the service.
 */
export function gradingMarksImportRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use(
    "/api/grading/sections/:sectionId/subjects/:subjectId/mark-imports",
    requirePermission(PERMISSIONS.GRADE_READ),
    requirePermission(PERMISSIONS.GRADE_UPDATE),
  );
  routes.use(
    "/api/grading/sections/:sectionId/subjects/:subjectId/mark-imports/*",
    requirePermission(PERMISSIONS.GRADE_READ),
    requirePermission(PERMISSIONS.GRADE_UPDATE),
  );
  routes.use(
    "/api/grading/sections/:sectionId/subjects/:subjectId/mark-imports",
    async (c, next) =>
      c.req.method === "POST" ? auditAction("insert", "mark_imports")(c, next) : next(),
  );
  routes.use(
    "/api/grading/sections/:sectionId/subjects/:subjectId/mark-imports/:importId/confirm",
    auditAction("update", "student_marks"),
  );
  routes.use(
    "/api/grading/sections/:sectionId/subjects/:subjectId/mark-imports",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new CodedHttpException(
          413,
          ERROR_CODES.IMPORT_FILE_TOO_LARGE,
          "The workbook is larger than the upload limit",
        );
      },
    }),
  );

  // Registered before {importId}: Hono resolves by registration order.
  routes.openapi(templateRoute, async (c) => {
    const { sectionId, subjectId } = c.req.valid("param");
    const { term_id, lang } = c.req.valid("query");
    const tenant = tenantFrom(c);
    const language = lang ?? (c.get("locale") === "ar" ? "ar" : "en");
    const { bytes, fileName } = await withTenantTx(database, tenant, (tx) =>
      buildMarksImportTemplate(
        tx,
        tenant.schoolId,
        sectionId,
        subjectId,
        term_id ?? null,
        language,
      ),
    );
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": STUDENT_IMPORT_TEMPLATE_XLSX_MEDIA_TYPE,
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    }) as never;
  });

  routes.openapi(uploadRoute, async (c) => {
    const { sectionId, subjectId } = c.req.valid("param");
    const body = c.req.valid("json");
    const tenant = tenantFrom(c);
    const view = await withTenantTx(database, tenant, (tx) =>
      uploadMarksImport(tx, tenant.schoolId, tenant.userId, sectionId, subjectId, body),
    );
    return c.json(view, 201);
  });

  routes.openapi(getRoute, async (c) => {
    const { sectionId, subjectId, importId } = c.req.valid("param");
    const tenant = tenantFrom(c);
    const view = await withTenantTx(database, tenant, (tx) =>
      getMarksImport(tx, tenant.schoolId, tenant.userId, sectionId, subjectId, importId),
    );
    return c.json(view, 200);
  });

  routes.openapi(confirmRoute, async (c) => {
    const { sectionId, subjectId, importId } = c.req.valid("param");
    const tenant = tenantFrom(c);
    const result = await withTenantTx(database, tenant, async (tx) => {
      const confirmed = await confirmMarksImport(
        tx,
        tenant.schoolId,
        tenant.userId,
        sectionId,
        subjectId,
        importId,
      );
      return {
        saved: confirmed.saved,
        import: confirmed.import,
        sheet: await getMarkSheet(tx, tenant.schoolId, sectionId, subjectId),
      };
    });
    return c.json(result, 200);
  });

  return routes;
}
