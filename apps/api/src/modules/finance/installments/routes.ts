import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";

import { installmentListSchema, installmentSchema, installmentsQuerySchema } from "./schemas";
import { listInstallments, type InstallmentRow } from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { Context } from "hono";

const studentIdParamSchema = z
  .object({
    studentId: z
      .string()
      .uuid()
      .openapi({
        param: { name: "studentId", in: "path" },
        description: "Local student UUID.",
      }),
  })
  .openapi("StudentIdParam");

type InstallmentResponse = z.infer<typeof installmentSchema>;

function tenantFrom(c: Context<AppEnv>): {
  schoolId: string;
  userId: string;
  requestId?: string;
} {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

function toResponse(row: InstallmentRow): InstallmentResponse {
  return { ...row, synced_at: row.synced_at } as InstallmentResponse;
}

const listInstallmentsRoute = createRoute({
  method: "get",
  path: "/api/finance/students/{studentId}/installments",
  tags: ["Finance"],
  operationId: "listStudentInstallments",
  summary: "List student fee schedule installments",
  description:
    "Returns paginated installments for a student from the local read-model cache. " +
    "ERPNext owns all balance computation; this is a projection for fast UI rendering. " +
    "The daily reconciliation job refreshes stale amounts and flags overdue items.",
  security: [{ bearerAuth: [] }],
  request: {
    params: studentIdParamSchema,
    query: installmentsQuerySchema,
  },
  responses: standardResponses(
    { 200: { description: "Paginated installments.", schema: installmentListSchema } },
    [400, 401, 403, 500],
  ),
});

/**
 * A student's instalments: the rows of their invoices' payment schedules (`@studafy/billing`'s
 * invoice-instalments). A payment plan is raised as an invoice batch with `installment_due_dates`
 * (finance/invoices); the earlier `POST /api/finance/fee-schedules/generate`, which posted an ERPNext
 * Fee Schedule per student, is gone: ERPNext's Fee Schedule bills a program or a student group,
 * never one student, so it could not work on a real school's site.
 */
export function installmentRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use(
    "/api/finance/students/:studentId/installments",
    requirePermission(PERMISSIONS.BILLING_READ),
  );

  routes.openapi(listInstallmentsRoute, async (c) => {
    const auth = requireAuth(c);
    const { studentId } = c.req.valid("param");
    const query = c.req.valid("query");

    const { rows, total } = await withTenantTx(database, tenantFrom(c), (tx) =>
      listInstallments(tx, auth.schoolId, studentId, {
        status: query.status,
        dueDateFrom: query.due_date_from,
        dueDateTo: query.due_date_to,
        limit: query.limit,
        offset: query.offset,
      }),
    );

    return c.json({ installments: rows.map(toResponse), total }, 200);
  });

  return routes;
}
