import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ERROR_CODES, JOB_NAMES, PERMISSIONS, QUEUE_NAMES } from "@studafy/constants";
import { Queue } from "bullmq";
import { bodyLimit } from "hono/body-limit";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { withStudentIdentityTx } from "../students/service";

import { getLedgerOpening, postLedgerOpening, reverseLedgerOpening } from "./ledger";
import {
  ledgerOpeningEntryIdParamSchema,
  ledgerOpeningEntrySchema,
  ledgerOpeningStateSchema,
  manualOpeningBalanceBodySchema,
  openingBalanceImportDetailSchema,
  openingBalanceImportIdParamSchema,
  openingBalanceImportListSchema,
  openingBalanceListQuerySchema,
  openingBalanceStudentIdParamSchema,
  openingBalanceTemplateStudentsSchema,
  postLedgerOpeningBodySchema,
  reverseLedgerOpeningBodySchema,
  uploadOpeningBalancesBodySchema,
} from "./schemas";
import {
  confirmOpeningBalanceImport,
  createManualOpeningBalance,
  getOpeningBalanceImport,
  listOpeningBalanceImports,
  retryOpeningBalanceImport,
  schoolCurrency,
  stageOpeningBalanceImport,
  templateStudents,
  type Actor,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { RedisClient } from "../../../redis";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

const TAGS = ["Finance"];
const security = [{ bearerAuth: [] }];
const json = <T>(schema: T) => ({ required: true, content: { "application/json": { schema } } });

const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 60 * 60 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
};

function actorOf(c: Context<AppEnv>): Actor {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const templateStudentsRoute = createRoute({
  method: "get",
  path: "/api/finance/opening-balances/template-students",
  tags: TAGS,
  operationId: "listOpeningBalanceTemplateStudents",
  summary: "Students for the opening balance template",
  description:
    "Every current student (admission number and name) and the school's currency, so the web can " +
    "write the Excel template with one row per student for the officer to fill in.",
  security,
  responses: standardResponses(
    { 200: { description: "Students.", schema: openingBalanceTemplateStudentsSchema } },
    [401, 403, 500],
  ),
});

const listImportsRoute = createRoute({
  method: "get",
  path: "/api/finance/opening-balances/imports",
  tags: TAGS,
  operationId: "listOpeningBalanceImports",
  summary: "Opening balance imports, newest first",
  security,
  request: { query: openingBalanceListQuerySchema },
  responses: standardResponses(
    { 200: { description: "Imports.", schema: openingBalanceImportListSchema } },
    [400, 401, 403, 500],
  ),
});

const uploadRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/imports",
  tags: TAGS,
  operationId: "uploadOpeningBalances",
  summary: "Upload an opening balance sheet for preview",
  description:
    "Reads the sheet and classifies every row as create, exists (already posted by an earlier " +
    "import: the same student, amount, due date and description) or error (unknown admission " +
    "number, name that does not match, bad amount, duplicate row, ...). Nothing reaches ERPNext.",
  security,
  request: { body: json(uploadOpeningBalancesBodySchema) },
  responses: standardResponses(
    { 201: { description: "The preview.", schema: openingBalanceImportDetailSchema } },
    [400, 401, 403, 500],
  ),
});

const getImportRoute = createRoute({
  method: "get",
  path: "/api/finance/opening-balances/imports/{importId}",
  tags: TAGS,
  operationId: "getOpeningBalanceImport",
  summary: "An opening balance import and its rows",
  security,
  request: { params: openingBalanceImportIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The import.", schema: openingBalanceImportDetailSchema } },
    [401, 403, 404, 500],
  ),
});

const confirmRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/imports/{importId}/confirm",
  tags: TAGS,
  operationId: "confirmOpeningBalanceImport",
  summary: "Post a previewed opening balance import",
  description:
    "Queues the billing worker, which posts each creatable row to ERPNext as a submitted opening " +
    "Sales Invoice (is_opening = Yes, the Opening Balance item, the Temporary Opening account) for " +
    "the student's Customer. Rows already posted are skipped, so confirming twice, or uploading " +
    "the same file again, charges nobody twice.",
  security,
  request: { params: openingBalanceImportIdParamSchema },
  responses: standardResponses(
    { 202: { description: "Queued.", schema: openingBalanceImportDetailSchema } },
    [401, 403, 404, 409, 500],
  ),
});

const retryRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/imports/{importId}/retry",
  tags: TAGS,
  operationId: "retryOpeningBalanceImport",
  summary: "Retry an import's failed rows",
  security,
  request: { params: openingBalanceImportIdParamSchema },
  responses: standardResponses(
    { 202: { description: "Queued again.", schema: openingBalanceImportDetailSchema } },
    [401, 403, 404, 409, 500],
  ),
});

const manualRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/students/{studentId}",
  tags: TAGS,
  operationId: "createManualOpeningBalance",
  summary: "Add one student's opening balance",
  description:
    "What the student owed before the school moved to Studafy, posted like an uploaded row. The " +
    "same balance entered twice is posted once (its row answers `exists`).",
  security,
  request: {
    params: openingBalanceStudentIdParamSchema,
    body: json(manualOpeningBalanceBodySchema),
  },
  responses: standardResponses(
    { 202: { description: "Queued.", schema: openingBalanceImportDetailSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const ledgerRoute = createRoute({
  method: "get",
  path: "/api/finance/opening-balances/ledger",
  tags: TAGS,
  operationId: "getLedgerOpening",
  summary: "The ledger opening entry and the accounts it may use",
  description:
    "The company's leaf balance-sheet accounts from ERPNext (receivable and payable excluded: " +
    "families' balances are student opening balances), the posted entry if any, and past ones.",
  security,
  responses: standardResponses(
    { 200: { description: "State.", schema: ledgerOpeningStateSchema } },
    [401, 403, 500, 503],
  ),
});

const postLedgerRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/ledger",
  tags: TAGS,
  operationId: "postLedgerOpening",
  summary: "Post the ledger opening entry",
  description:
    "One submitted ERPNext Journal Entry, voucher type Opening Entry, is_opening = Yes. Debits must " +
    "equal credits. Once per school: a second post answers 409 until the first is reversed.",
  security,
  request: { body: json(postLedgerOpeningBodySchema) },
  responses: standardResponses(
    { 201: { description: "Posted.", schema: ledgerOpeningEntrySchema } },
    [400, 401, 403, 409, 500, 503],
  ),
});

const reverseLedgerRoute = createRoute({
  method: "post",
  path: "/api/finance/opening-balances/ledger/{entryId}/reverse",
  tags: TAGS,
  operationId: "reverseLedgerOpening",
  summary: "Reverse the ledger opening entry",
  description:
    "Cancels the Journal Entry in ERPNext and records why; a new entry may then be posted.",
  security,
  request: { params: ledgerOpeningEntryIdParamSchema, body: json(reverseLedgerOpeningBodySchema) },
  responses: standardResponses(
    { 200: { description: "Reversed.", schema: ledgerOpeningEntrySchema } },
    [400, 401, 403, 404, 500, 503],
  ),
});

export function openingBalanceRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
  redis: RedisClient | null,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  const queue = redis ? new Queue(QUEUE_NAMES.BILLING, { connection: redis as never }) : null;

  const enqueue = async (schoolId: string, importId: string): Promise<void> => {
    await queue?.add(
      JOB_NAMES.GENERATE_OPENING_BALANCE_INVOICES,
      { version: 1, schoolId, importId },
      // One job per import at a time: a second confirm or retry while it runs adds nothing.
      { ...JOB_OPTIONS, jobId: `opening-balances-${importId}-${Date.now()}` },
    );
  };

  const read = requirePermission(PERMISSIONS.BILLING_READ);
  const write = requirePermission(PERMISSIONS.BILLING_UPDATE);
  routes.use("/api/finance/opening-balances/template-students", read);
  routes.use("/api/finance/opening-balances/imports", read);
  routes.use("/api/finance/opening-balances/imports", onlyMethods(["POST"], write));
  routes.use(
    "/api/finance/opening-balances/imports",
    onlyMethods(["POST"], auditAction("insert", "opening_balance_imports")),
  );
  routes.use(
    "/api/finance/opening-balances/imports",
    onlyMethods(
      ["POST"],
      bodyLimit({
        maxSize: 3 * 1024 * 1024,
        onError: () => {
          throw new CodedHttpException(
            413,
            ERROR_CODES.IMPORT_FILE_TOO_LARGE,
            "The sheet is larger than the upload limit",
          );
        },
      }),
    ),
  );
  routes.use("/api/finance/opening-balances/imports/:importId", read);
  routes.use("/api/finance/opening-balances/imports/:importId/confirm", write);
  routes.use(
    "/api/finance/opening-balances/imports/:importId/confirm",
    auditAction("update", "opening_balance_imports"),
  );
  routes.use("/api/finance/opening-balances/imports/:importId/retry", write);
  routes.use(
    "/api/finance/opening-balances/imports/:importId/retry",
    auditAction("update", "opening_balance_imports"),
  );
  routes.use("/api/finance/opening-balances/students/:studentId", write);
  routes.use(
    "/api/finance/opening-balances/students/:studentId",
    auditAction("insert", "opening_balance_imports"),
  );
  routes.use("/api/finance/opening-balances/ledger", read);
  routes.use("/api/finance/opening-balances/ledger", onlyMethods(["POST"], write));
  routes.use(
    "/api/finance/opening-balances/ledger",
    onlyMethods(["POST"], auditAction("insert", "ledger_opening_entries")),
  );
  routes.use("/api/finance/opening-balances/ledger/:entryId/reverse", write);
  routes.use(
    "/api/finance/opening-balances/ledger/:entryId/reverse",
    auditAction("update", "ledger_opening_entries"),
  );

  routes.openapi(templateStudentsRoute, async (c) => {
    const actor = actorOf(c);
    const currency = await withStudentIdentityTx(database, actor.schoolId, (tx) =>
      schoolCurrency(tx, actor.schoolId),
    );
    return c.json(
      {
        currency: currency.code,
        currency_minor_unit: currency.minorUnit,
        students: await templateStudents(database, actor.schoolId),
      },
      200,
    );
  });

  routes.openapi(listImportsRoute, async (c) => {
    const actor = actorOf(c);
    const query = c.req.valid("query");
    const result = await withTenantTx(database, actor, (tx) =>
      listOpeningBalanceImports(tx, actor.schoolId, query.limit, query.offset),
    );
    return c.json(result, 200);
  });

  routes.openapi(uploadRoute, async (c) => {
    const detail = await stageOpeningBalanceImport(database, actorOf(c), c.req.valid("json"));
    return c.json(detail, 201);
  });

  routes.openapi(getImportRoute, async (c) => {
    const actor = actorOf(c);
    const { importId } = c.req.valid("param");
    const detail = await withTenantTx(database, actor, (tx) =>
      getOpeningBalanceImport(tx, actor.schoolId, importId),
    );
    return c.json(detail, 200);
  });

  routes.openapi(confirmRoute, async (c) => {
    const actor = actorOf(c);
    const { importId } = c.req.valid("param");
    const result = await withTenantTx(database, actor, (tx) =>
      confirmOpeningBalanceImport(tx, actor, importId),
    );
    if (result.enqueue) await enqueue(actor.schoolId, importId);
    return c.json(result.detail, 202);
  });

  routes.openapi(retryRoute, async (c) => {
    const actor = actorOf(c);
    const { importId } = c.req.valid("param");
    const result = await withTenantTx(database, actor, (tx) =>
      retryOpeningBalanceImport(tx, actor, importId),
    );
    if (result.enqueue) await enqueue(actor.schoolId, importId);
    return c.json(result.detail, 202);
  });

  routes.openapi(manualRoute, async (c) => {
    const actor = actorOf(c);
    const { studentId } = c.req.valid("param");
    const result = await createManualOpeningBalance(
      database,
      actor,
      studentId,
      c.req.valid("json"),
    );
    if (result.enqueue) await enqueue(actor.schoolId, result.detail.id);
    return c.json(result.detail, 202);
  });

  routes.openapi(ledgerRoute, async (c) => {
    const actor = actorOf(c);
    const erpnext = await withTenantTx(database, actor, (tx) =>
      erpnextFactory.forSchool(tx, actor.schoolId),
    );
    return c.json(
      await getLedgerOpening(database, actor, erpnext, c.req.header("Accept-Language")),
      200,
    );
  });

  routes.openapi(postLedgerRoute, async (c) => {
    const actor = actorOf(c);
    const erpnext = await withTenantTx(database, actor, (tx) =>
      erpnextFactory.forSchool(tx, actor.schoolId),
    );
    const entry = await postLedgerOpening(
      database,
      actor,
      erpnext,
      c.req.valid("json"),
      c.req.header("Accept-Language"),
    );
    return c.json(entry, 201);
  });

  routes.openapi(reverseLedgerRoute, async (c) => {
    const actor = actorOf(c);
    const { entryId } = c.req.valid("param");
    const erpnext = await withTenantTx(database, actor, (tx) =>
      erpnextFactory.forSchool(tx, actor.schoolId),
    );
    const entry = await reverseLedgerOpening(
      database,
      actor,
      erpnext,
      entryId,
      c.req.valid("json").reason,
      c.req.header("Accept-Language"),
    );
    return c.json(entry, 200);
  });

  return routes;
}
