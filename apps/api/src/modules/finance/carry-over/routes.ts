import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";
import { withStudentIdentityTx } from "../students/service";

import { carryOverReportSchema } from "./schemas";
import { carryOverReport } from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";

const summaryRoute = createRoute({
  method: "get",
  path: "/api/finance/carry-over/summary",
  tags: ["Finance"],
  operationId: "getFinanceCarryOverSummary",
  summary: "Year-end summary: what each family carries forward",
  description:
    "Per family, the unpaid amounts carried over from each earlier academic year and from before " +
    "Studafy (opening balances), largest first. Presentation only: ERPNext invoices are not bound " +
    "to a year and nothing is moved in the ledger.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The summary.", schema: carryOverReportSchema } },
    [401, 403, 500],
  ),
});

export function carryOverRoutes(database: Database): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });
  routes.use("/api/finance/carry-over/summary", requirePermission(PERMISSIONS.BILLING_READ));

  routes.openapi(summaryRoute, async (c) => {
    const auth = requireAuth(c);
    // Names students and families: finance's identity-only read.
    const report = await withStudentIdentityTx(database, auth.schoolId, (tx) =>
      carryOverReport(tx, auth.schoolId),
    );
    return c.json(report, 200);
  });

  return routes;
}
