import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ERROR_CODES, PERMISSIONS } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { tenantTxRunner, withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { refundReceiptUrlFor } from "../receipts/url";
import { withStudentIdentityTx } from "../students/service";

import { refundLabels, refundSearchStudentIds } from "./labels";
import {
  approveRefundBodySchema,
  correctionInvoiceParamSchema,
  correctionPaymentParamSchema,
  correctionRequestBodySchema,
  initiateRefundBodySchema,
  refundIdParamSchema,
  refundListSchema,
  refundQuerySchema,
  refundSchema,
  rejectRefundBodySchema,
} from "./schemas";
import {
  approveRefund,
  getRefund,
  initiateRefund,
  listRefunds,
  rejectRefund,
  requestInvoiceCancellation,
  requestPaymentReversal,
  type RefundRow,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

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

function toRefundResponse(row: RefundRow) {
  return {
    id: row.id,
    school_id: row.school_id,
    kind: row.kind,
    payment_entry_id: row.payment_entry_id,
    erpnext_invoice_id: row.erpnext_invoice_id,
    erpnext_credit_note_id: row.erpnext_credit_note_id,
    student_id: row.student_id,
    amount: row.amount,
    amount_minor: row.amount_minor,
    currency: row.currency,
    currency_minor_unit: row.currency_minor_unit,
    reason_code: row.reason_code,
    reason_notes: row.reason_notes,
    payout_mode: row.payout_mode,
    settlement: row.settlement,
    paid_out_amount: row.paid_out_amount,
    paid_out_amount_minor: row.paid_out_amount_minor,
    receipt_url: refundReceiptUrlFor(row),
    status: row.status,
    maker_id: row.maker_id,
    checker_id: row.checker_id,
    approved_at: row.approved_at,
    completed_at: row.completed_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const idempotencyHeaderSchema = z.object({
  "idempotency-key": z
    .string()
    .min(1)
    .max(255)
    .openapi({
      description:
        "Client-generated key making this refund safe to retry. Reusing a key with the same body " +
        "replays the original result without posting to ERPNext again; reusing it with a different " +
        "body is a 409.",
    }),
});

// ---------------------------------------------------------------------------
// Route definitions
// ---------------------------------------------------------------------------

const listRouteDef = createRoute({
  method: "get",
  path: "/api/finance/refunds",
  tags: ["Finance"],
  operationId: "listRefunds",
  summary: "List refund requests",
  description:
    "Paginated refund requests for the caller's school from the local read model, newest first, " +
    "each with its student, family, requester and approver by name. Filter by student, status or " +
    "kind, or search by invoice number, student, family or guardian phone.",
  security: [{ bearerAuth: [] }],
  request: { query: refundQuerySchema },
  responses: standardResponses(
    { 200: { description: "Paginated refund requests.", schema: refundListSchema } },
    [400, 401, 403, 500],
  ),
});

const getRouteDef = createRoute({
  method: "get",
  path: "/api/finance/refunds/{refundId}",
  tags: ["Finance"],
  operationId: "getRefund",
  summary: "Get a refund request",
  description: "Returns one refund request by Studafy id.",
  security: [{ bearerAuth: [] }],
  request: { params: refundIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The requested refund.", schema: refundSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const initiateRouteDef = createRoute({
  method: "post",
  path: "/api/finance/refunds/initiate",
  tags: ["Finance"],
  operationId: "initiateRefund",
  summary: "Initiate a refund request (maker step)",
  description:
    "Creates a pending refund request with the given reason code. A second user must approve " +
    "the refund via the approve endpoint before it is forwarded to ERPNext. The initiator and " +
    "approver must be different users.\n\n" +
    "`Idempotency-Key` is required. The same key with the same body returns the original result " +
    "and creates exactly one refund request; the same key with a different body is refused with 409.\n\n" +
    "ERPNext validates that the refund amount does not exceed the paid amount on the target " +
    "invoice. Its refusal is returned as an RFC 9457 problem document.",
  security: [{ bearerAuth: [] }],
  request: {
    headers: idempotencyHeaderSchema,
    body: {
      required: true,
      content: { "application/json": { schema: initiateRefundBodySchema } },
    },
  },
  responses: standardResponses(
    {
      201: {
        description: "The created refund request, awaiting checker approval.",
        schema: refundSchema,
      },
      200: {
        description:
          "An earlier request with this Idempotency-Key already created this refund; its result " +
          "is replayed and no ERPNext call was made.",
        schema: refundSchema,
      },
    },
    [400, 401, 403, 409, 429, 500, 503],
  ),
});

const approveRouteDef = createRoute({
  method: "post",
  path: "/api/finance/refunds/{refundId}/approve",
  tags: ["Finance"],
  operationId: "approveRefund",
  summary: "Approve a refund request (checker step)",
  description:
    "Approves a pending refund request and forwards it to ERPNext as a Credit Note (return " +
    "Sales Invoice). The approving user must differ from the initiating user. " +
    "ERPNext validates that the refund amount does not exceed the net paid amount.",
  security: [{ bearerAuth: [] }],
  request: {
    params: refundIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: approveRefundBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The approved and forwarded refund.", schema: refundSchema } },
    [400, 401, 403, 404, 409, 429, 500, 503],
  ),
});

const rejectRouteDef = createRoute({
  method: "post",
  path: "/api/finance/refunds/{refundId}/reject",
  tags: ["Finance"],
  operationId: "rejectRefund",
  summary: "Reject a refund request (checker step)",
  description:
    "Rejects a pending refund request with mandatory rejection notes. The rejecting user must " +
    "differ from the initiating user. Releases the idempotency key so the caller can correct " +
    "and retry.",
  security: [{ bearerAuth: [] }],
  request: {
    params: refundIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: rejectRefundBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The rejected refund request.", schema: refundSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const cancelInvoiceRouteDef = createRoute({
  method: "post",
  path: "/api/finance/invoices/{invoiceId}/cancellation",
  tags: ["Finance"],
  operationId: "requestInvoiceCancellation",
  summary: "Ask to cancel an invoice (maker step)",
  description:
    "Creates a pending `invoice_cancellation` request in the refund approval queue. Only a " +
    "submitted invoice with nothing against it (no pending or confirmed payment, no credit note " +
    "that is not rejected or failed) can be cancelled; anything else is corrected with a credit " +
    "note. A second user with billing:refund approves it at the refund approve endpoint, which " +
    "cancels the invoice in ERPNext. One open or completed cancellation per invoice (409).",
  security: [{ bearerAuth: [] }],
  request: {
    params: correctionInvoiceParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: correctionRequestBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The pending cancellation request.", schema: refundSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const reversePaymentRouteDef = createRoute({
  method: "post",
  path: "/api/finance/payments/{paymentId}/reversal",
  tags: ["Finance"],
  operationId: "requestPaymentReversal",
  summary: "Ask to reverse a payment (maker step)",
  description:
    "Creates a pending `payment_reversal` request in the refund approval queue for a confirmed " +
    "payment recorded by mistake. Approval cancels the Payment Entry in ERPNext, marks the " +
    "payment `reversed`, and makes its invoice owed again. One open or completed reversal per " +
    "payment (409).",
  security: [{ bearerAuth: [] }],
  request: {
    params: correctionPaymentParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: correctionRequestBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The pending reversal request.", schema: refundSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

export function refundRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/refunds/initiate", auditAction("insert", "refund_requests"));
  routes.use("/api/finance/refunds/:refundId/approve", auditAction("update", "refund_requests"));
  routes.use("/api/finance/refunds/:refundId/reject", auditAction("update", "refund_requests"));
  routes.use(
    "/api/finance/invoices/:invoiceId/cancellation",
    auditAction("insert", "refund_requests"),
  );
  routes.use("/api/finance/payments/:paymentId/reversal", auditAction("insert", "refund_requests"));

  // ST-249: the `/*` slash matters — Hono's `.use()` only propagates a glued "prefix*" pattern
  // through `app.route()` composition when the app is invoked directly, not once mounted into the
  // parent app the way every module here actually is; "prefix*" silently never matches a mounted
  // request, and the guard below would never run. "prefix/*" does not have this gap.
  routes.use("/api/finance/refunds/*", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/refunds/initiate", requirePermission(PERMISSIONS.BILLING_UPDATE));
  routes.use(
    "/api/finance/refunds/:refundId/approve",
    requirePermission(PERMISSIONS.BILLING_REFUND),
  );
  routes.use(
    "/api/finance/refunds/:refundId/reject",
    requirePermission(PERMISSIONS.BILLING_REFUND),
  );
  // Asking is the maker step, the same permission as initiating a refund.
  routes.use(
    "/api/finance/invoices/:invoiceId/cancellation",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use(
    "/api/finance/payments/:paymentId/reversal",
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );

  // --- List refunds ---

  routes.openapi(listRouteDef, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");

    // Finance's role cannot read students or other staff, so the names come from the identity
    // transaction; the refund rows themselves stay under the caller's own.
    const searchStudentIds = query.search
      ? await withStudentIdentityTx(database, auth.schoolId, (tx) =>
          refundSearchStudentIds(tx, auth.schoolId, query.search!),
        )
      : undefined;
    const { rows, total } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listRefunds(tx, auth.schoolId, { ...query, search_student_ids: searchStudentIds }),
    );
    const labels = await withStudentIdentityTx(database, auth.schoolId, (tx) =>
      refundLabels(tx, auth.schoolId, rows),
    );

    return c.json(
      {
        refunds: rows.map((row) => ({
          ...toRefundResponse(row),
          ...(labels.get(row.id) ?? {
            student_name: null,
            admission_number: null,
            family_id: null,
            family_name: null,
            invoice_id: null,
            maker_name: null,
            checker_name: null,
          }),
        })),
        total,
      },
      200,
    );
  });

  // --- Get refund by id ---

  routes.openapi(getRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { refundId } = c.req.valid("param");

    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      getRefund(tx, auth.schoolId, refundId),
    );

    return c.json(toRefundResponse(row), 200);
  });

  // --- Initiate refund (maker) ---

  routes.openapi(initiateRouteDef, async (c) => {
    const body = c.req.valid("json");
    const idempotencyKey = c.req.header("idempotency-key")?.trim();

    if (!idempotencyKey) {
      throw new CodedHttpException(
        400,
        ERROR_CODES.REFUND_IDEMPOTENCY_KEY_REQUIRED,
        "An Idempotency-Key header is required to initiate a refund",
      );
    }

    const { row, replayed } = await initiateRefund(database, tenantFrom(c), body, idempotencyKey);

    return replayed ? c.json(toRefundResponse(row), 200) : c.json(toRefundResponse(row), 201);
  });

  // --- Ask to cancel an invoice / reverse a payment (maker) ---

  routes.openapi(cancelInvoiceRouteDef, async (c) => {
    const { invoiceId } = c.req.valid("param");
    const body = c.req.valid("json");
    const row = await requestInvoiceCancellation(database, tenantFrom(c), invoiceId, body);
    return c.json(toRefundResponse(row), 201);
  });

  routes.openapi(reversePaymentRouteDef, async (c) => {
    const { paymentId } = c.req.valid("param");
    const body = c.req.valid("json");
    const row = await requestPaymentReversal(database, tenantFrom(c), paymentId, body);
    return c.json(toRefundResponse(row), 201);
  });

  // --- Approve refund (checker) ---

  routes.openapi(approveRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { refundId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language") ?? undefined;

    // Claim, call ERPNext with no transaction open, then record (see approveRefund).
    const row = await approveRefund(
      tenantTxRunner(database, tenantFrom(c)),
      (tx) => erpnextFactory.forSchool(tx, auth.schoolId),
      auth.schoolId,
      auth.userId,
      refundId,
      acceptLanguage,
      c.get("log"),
    );

    return c.json(toRefundResponse(row), 200);
  });

  // --- Reject refund (checker) ---

  routes.openapi(rejectRouteDef, async (c) => {
    const auth = requireAuth(c);
    const { refundId } = c.req.valid("param");
    const body = c.req.valid("json");

    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      rejectRefund(tx, auth.schoolId, auth.userId, refundId, body.reason_notes),
    );

    return c.json(toRefundResponse(row), 200);
  });

  return routes;
}
