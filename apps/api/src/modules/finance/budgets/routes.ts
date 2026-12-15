import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../../openapi/responses";
import { fiscalYearOf } from "../statements/ledger";

import {
  budgetCheckQuerySchema,
  budgetCheckSchema,
  budgetIdParamSchema,
  budgetListQuerySchema,
  budgetListSchema,
  budgetOptionsSchema,
  budgetSchema,
  createBudgetBodySchema,
  updateBudgetBodySchema,
  varianceQuerySchema,
  varianceReportSchema,
} from "./schemas";
import {
  budgetAccounts,
  budgetSetup,
  budgetVsActual,
  checkExpenseAgainstBudget,
  chosenYear,
  deleteBudget,
  fiscalMonths,
  getBudget,
  listBudgets,
  saveBudget,
} from "./service";

import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

const BASE = "/api/finance/budgets";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const listRoute = createRoute({
  method: "get",
  path: BASE,
  tags: ["Finance"],
  operationId: "listFinanceBudgets",
  summary: "The budgets of one fiscal year",
  description:
    "Each budgeted ERPNext account's amount for the year and its twelve months (minor units). " +
    "Defaults to the fiscal year the school's today is in.",
  security: [{ bearerAuth: [] }],
  request: { query: budgetListQuerySchema },
  responses: standardResponses(
    { 200: { description: "The year's budgets.", schema: budgetListSchema } },
    [400, 401, 403, 429, 500, 503],
  ),
});

const optionsRoute = createRoute({
  method: "get",
  path: `${BASE}/options`,
  tags: ["Finance"],
  operationId: "getFinanceBudgetOptions",
  summary: "What a budget can be set on",
  description:
    "ERPNext's fiscal years and the company's leaf expense and income accounts, with the " +
    "company's currency.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "Budget form options.", schema: budgetOptionsSchema } },
    [401, 403, 429, 500, 503],
  ),
});

const varianceRoute = createRoute({
  method: "get",
  path: `${BASE}/variance`,
  tags: ["Finance"],
  operationId: "getFinanceBudgetVariance",
  summary: "Budget vs actual",
  description:
    "Per budgeted account: budget, actual from ERPNext's general ledger, variance and the share " +
    "used, for one month, the year to that month and the whole year; an expense over its " +
    "budget is flagged.",
  security: [{ bearerAuth: [] }],
  request: { query: varianceQuerySchema },
  responses: standardResponses(
    { 200: { description: "Budget vs actual.", schema: varianceReportSchema } },
    [400, 401, 403, 429, 500, 503],
  ),
});

const checkRoute = createRoute({
  method: "get",
  path: `${BASE}/check`,
  tags: ["Finance"],
  operationId: "checkFinanceBudget",
  summary: "Would this expense go over its account's budget?",
  description:
    "For the expense form's warning: the account's budget for the fiscal year of the date, what " +
    "is posted to it so far, and whether this amount would take it over the year's budget or " +
    "the budget accumulated to the expense's month. Never refuses anything.",
  security: [{ bearerAuth: [] }],
  request: { query: budgetCheckQuerySchema },
  responses: standardResponses(
    { 200: { description: "The budget check.", schema: budgetCheckSchema } },
    [400, 401, 403, 429, 500, 503],
  ),
});

const createBudgetRoute = createRoute({
  method: "post",
  path: BASE,
  tags: ["Finance"],
  operationId: "createFinanceBudget",
  summary: "Set an account's budget for a fiscal year",
  description:
    "Saved in Studafy and mirrored to a submitted ERPNext Budget on the company's default cost " +
    "center (a custom split as a Monthly Distribution), set to warn, never stop, when exceeded. " +
    "One budget per account and year: a second answers 409.",
  security: [{ bearerAuth: [] }],
  request: {
    body: { required: true, content: { "application/json": { schema: createBudgetBodySchema } } },
  },
  responses: standardResponses(
    { 201: { description: "The budget.", schema: budgetSchema } },
    [400, 401, 403, 409, 429, 500, 503],
  ),
});

const updateBudgetRoute = createRoute({
  method: "put",
  path: `${BASE}/{budgetId}`,
  tags: ["Finance"],
  operationId: "updateFinanceBudget",
  summary: "Change a budget's amounts",
  description:
    "Replaces the year's amount and split. ERPNext's Budget is cancelled and amended with the " +
    "new amounts.",
  security: [{ bearerAuth: [] }],
  request: {
    params: budgetIdParamSchema,
    body: { required: true, content: { "application/json": { schema: updateBudgetBodySchema } } },
  },
  responses: standardResponses(
    { 200: { description: "The budget.", schema: budgetSchema } },
    [400, 401, 403, 404, 429, 500, 503],
  ),
});

const deleteBudgetRoute = createRoute({
  method: "delete",
  path: `${BASE}/{budgetId}`,
  tags: ["Finance"],
  operationId: "deleteFinanceBudget",
  summary: "Remove a budget",
  description: "Deletes it in Studafy and cancels its ERPNext Budget (which stays on record).",
  security: [{ bearerAuth: [] }],
  request: { params: budgetIdParamSchema },
  responses: {
    ...standardResponses({}, [401, 403, 404, 429, 500, 503]),
    204: { description: "Removed.", headers: requestIdHeaders },
  },
});

export function financeBudgetRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/budgets", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use(
    "/api/finance/budgets",
    onlyMethods(["POST"], auditAction("insert", "finance_budgets")),
  );
  routes.use(
    "/api/finance/budgets",
    onlyMethods(["POST"], requirePermission(PERMISSIONS.BILLING_UPDATE)),
  );
  routes.use("/api/finance/budgets/options", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/budgets/check", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/budgets/variance", requirePermission(PERMISSIONS.REPORT_VIEW_FINANCIAL));
  routes.use(
    "/api/finance/budgets/:budgetId",
    onlyMethods(["PUT"], auditAction("update", "finance_budgets")),
  );
  routes.use(
    "/api/finance/budgets/:budgetId",
    onlyMethods(["DELETE"], auditAction("delete", "finance_budgets")),
  );
  routes.use(
    "/api/finance/budgets/:budgetId",
    onlyMethods(["PUT", "DELETE"], requirePermission(PERMISSIONS.BILLING_UPDATE)),
  );

  routes.openapi(optionsRoute, async (c) => {
    const auth = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      const accounts = await budgetAccounts(erpnext, setup.company.name, acceptLanguage);
      return {
        fiscal_years: setup.years,
        current: fiscalYearOf(setup.years, setup.today)?.name ?? null,
        currency: setup.company.currency,
        currency_minor_unit: setup.company.minorUnit,
        accounts: accounts.map((account) => ({
          name: account.name,
          account_name: account.account_name,
          root_type: account.root_type as "Expense" | "Income",
          parent_account: account.parent_account,
        })),
      };
    });
    return c.json(result, 200);
  });

  routes.openapi(varianceRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const acceptLanguage = c.req.header("Accept-Language");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      const year = chosenYear(setup, query.fiscal_year);
      return budgetVsActual(
        { tx, erpnext, schoolId: auth.schoolId, acceptLanguage },
        setup,
        year,
        query.through_month,
      );
    });
    return c.json(result, 200);
  });

  routes.openapi(checkRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      return checkExpenseAgainstBudget({ tx, erpnext, schoolId: auth.schoolId }, setup, {
        account: query.account,
        amount: Number(query.amount),
        ...(query.date ? { date: query.date } : {}),
        ...(query.currency ? { currency: query.currency } : {}),
      });
    });
    return c.json(result, 200);
  });

  routes.openapi(listRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      const year = chosenYear(setup, query.fiscal_year);
      return {
        fiscal_year: year,
        months: fiscalMonths(year),
        currency: setup.company.currency,
        currency_minor_unit: setup.company.minorUnit,
        budgets: await listBudgets(tx, auth.schoolId, year.name),
      };
    });
    return c.json(result, 200);
  });

  routes.openapi(createBudgetRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");
    const budget = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      return saveBudget(
        { tx, erpnext, schoolId: auth.schoolId, userId: auth.userId, acceptLanguage },
        setup,
        body,
      );
    });
    return c.json(budget, 201);
  });

  routes.openapi(updateBudgetRoute, async (c) => {
    const auth = requireAuth(c);
    const { budgetId } = c.req.valid("param");
    const body = c.req.valid("json");
    const acceptLanguage = c.req.header("Accept-Language");
    const budget = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const before = await getBudget(tx, auth.schoolId, budgetId);
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      return saveBudget(
        { tx, erpnext, schoolId: auth.schoolId, userId: auth.userId, acceptLanguage },
        setup,
        { fiscal_year: before.fiscal_year, account: before.account, ...body },
        budgetId,
      );
    });
    return c.json(budget, 200);
  });

  routes.openapi(deleteBudgetRoute, async (c) => {
    const auth = requireAuth(c);
    const { budgetId } = c.req.valid("param");
    await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, auth.schoolId);
      const setup = await budgetSetup(tx, erpnext, auth.schoolId);
      await deleteBudget(
        { tx, erpnext, schoolId: auth.schoolId, userId: auth.userId },
        setup,
        budgetId,
      );
    });
    return c.body(null, 204);
  });

  return routes;
}
