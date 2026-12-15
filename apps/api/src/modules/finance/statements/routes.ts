import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { schoolToday } from "../../../lib/school-today";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";

import { fiscalYearOf, fiscalYears, ledgerCompany } from "./ledger";
import {
  fiscalYearsResponseSchema,
  statementParamSchema,
  statementQuerySchema,
  statementResponseSchema,
} from "./schemas";
import { runStatement } from "./service";

import type { Database } from "../../../db/client";
import type { SupportedLocale } from "../../../middleware/locale";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";
import type { TransactionSql } from "postgres";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

async function schoolName(tx: TransactionSql, schoolId: string): Promise<string> {
  const [row] = await tx<{ name: string }[]>`
    SELECT name FROM app.schools WHERE id = ${schoolId}::uuid
  `;
  return row?.name ?? "";
}

const fiscalYearsRoute = createRoute({
  method: "get",
  path: "/api/finance/fiscal-years",
  tags: ["Finance"],
  operationId: "listFinanceFiscalYears",
  summary: "The school's ERPNext fiscal years",
  description:
    "The fiscal years of the school's ERPNext site, latest first, and the one today falls in. " +
    "Statements and budgets are filtered by these.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "Fiscal years.", schema: fiscalYearsResponseSchema } },
    [401, 403, 429, 500, 503],
  ),
});

const statementRoute = createRoute({
  method: "get",
  path: "/api/finance/reports/statements/{statement}",
  tags: ["Finance"],
  operationId: "getFinanceStatement",
  summary: "A financial statement from ERPNext",
  description:
    "Runs ERPNext's own Trial Balance, Profit and Loss Statement, Balance Sheet or Cash Flow " +
    "report for the school's company and returns it as a tree of rows (accounts named as ERPNext " +
    "has them, amounts in minor units), with a tie-out checked against the general ledger. A " +
    "trial balance covers one fiscal year; the others take a periodicity.",
  security: [{ bearerAuth: [] }],
  request: { params: statementParamSchema, query: statementQuerySchema },
  responses: standardResponses(
    { 200: { description: "The statement.", schema: statementResponseSchema } },
    [400, 401, 403, 404, 429, 500, 503],
  ),
});

export function financeStatementRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/fiscal-years", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    "/api/finance/reports/statements/:statement",
    requirePermission(PERMISSIONS.REPORT_VIEW_FINANCIAL),
  );

  routes.openapi(fiscalYearsRoute, async (c) => {
    const auth = requireAuth(c);
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const years = await fiscalYears(erpnext);
      const today = await schoolToday(tx);
      return { fiscal_years: years, current: fiscalYearOf(years, today)?.name ?? null, today };
    });
    return c.json(result, 200);
  });

  routes.openapi(statementRoute, async (c) => {
    const auth = requireAuth(c);
    const { statement } = c.req.valid("param");
    const query = c.req.valid("query");
    const locale = c.get("locale") as SupportedLocale;
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      // Resolve the site first: it activates a school whose site is newly ready, which is what
      // records the company id ledgerCompany reads.
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const company = await ledgerCompany(tx, erpnext, auth.schoolId);
      const years = await fiscalYears(erpnext);
      const name = await schoolName(tx, auth.schoolId);
      const report = await runStatement(
        erpnext,
        company,
        years,
        statement,
        query,
        locale,
        c.req.header("Accept-Language"),
      );
      return { ...report, school_name: name };
    });
    return c.json(result, 200);
  });

  return routes;
}
