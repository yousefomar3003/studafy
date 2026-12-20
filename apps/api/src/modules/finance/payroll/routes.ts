import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ERROR_CODES, PERMISSIONS, SCHOOL_STAFF_ROLES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { openApiValidationHook } from "../../../openapi/hook";
import { requestIdHeaders, standardResponses } from "../../../openapi/responses";
import { buildLetterhead, readLetterheadSource } from "../../tenancy/identity/letterhead";

import { renderPayslipsPdf } from "./payslip-render";
import { getPayslipSettings, savePayslipSettings } from "./payslip-settings";
import {
  listOwnPayslips,
  getOwnPayslip,
  loadOwnPayslipDocument,
  loadRunPayslips,
} from "./payslips";
import {
  approveRun,
  cancelRun,
  createRun,
  getLedgerStatus,
  getRun,
  listRuns,
  markRunPaid,
  recalculateRun,
  unapproveRun,
  updateLine,
} from "./runs";
import {
  createRunBodySchema,
  createStaffProfileBodySchema,
  lineIdParamSchema,
  ownPayslipIdParamSchema,
  ownPayslipListSchema,
  ownPayslipSchema,
  payRunBodySchema,
  payrollLedgerStatusSchema,
  payrollRunDetailSchema,
  payrollRunListSchema,
  payrollSettingsSchema,
  payslipSettingsSchema,
  payslipsQuerySchema,
  profileIdParamSchema,
  runIdParamSchema,
  runListQuerySchema,
  salaryBodySchema,
  savePayrollSettingsBodySchema,
  savePayslipSettingsBodySchema,
  staffCandidateListSchema,
  staffListQuerySchema,
  staffProfileDetailSchema,
  staffProfileListSchema,
  updateLineBodySchema,
  updateStaffProfileBodySchema,
} from "./schemas";
import { getPayrollSettings, savePayrollSettings } from "./settings";
import {
  addSalaryVersion,
  createStaffProfile,
  getStaffProfile,
  listPayrollCandidates,
  listStaffProfiles,
  updateStaffProfile,
} from "./staff";

import type { Database } from "../../../db/client";
import type { StorageService } from "../../../lib/storage";
import type { SupportedLocale } from "../../../middleware/locale";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNext, TenantErpNextFactory } from "../client/tenant-client";
import type { Role } from "@studafy/constants";
import type { Context } from "hono";
import type { TransactionSql } from "postgres";

const TAGS = ["Finance"];
const SECURITY = [{ bearerAuth: [] }];
const PDF_RESPONSE = {
  description: "The payslips, one page per person.",
  headers: requestIdHeaders,
  content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) } },
};

const MANAGE_NOTE =
  " Salary data: needs `payroll:manage` (finance and the school admin), never `billing:*` alone.";

// --- Settings ---------------------------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/settings",
  tags: TAGS,
  operationId: "getPayrollSettings",
  summary: "Payroll settings",
  description:
    "The payroll currency, the school's statutory contribution rules, and the presets they can be " +
    "filled from (Jordan social security, Saudi GOSI). Rates are the school's to check." +
    MANAGE_NOTE,
  security: SECURITY,
  responses: standardResponses(
    { 200: { description: "The settings.", schema: payrollSettingsSchema } },
    [401, 403, 409, 500],
  ),
});

const saveSettingsRoute = createRoute({
  method: "put",
  path: "/api/finance/payroll/settings",
  tags: TAGS,
  operationId: "savePayrollSettings",
  summary: "Save payroll settings",
  description:
    "Replaces the settings and the statutory rules as a set. A run already approved keeps the " +
    "amounts it was approved with; a draft picks the new rules up when it is recalculated." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: savePayrollSettingsBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The saved settings.", schema: payrollSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const getPayslipSettingsRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/payslip-settings",
  tags: TAGS,
  operationId: "getPayslipSettings",
  summary: "Payslip settings",
  description:
    "When staff see their own payslips (once the month is paid, once it is approved, or never) " +
    "and what a printed payslip shows. The defaults apply until finance first saves them." +
    MANAGE_NOTE,
  security: SECURITY,
  responses: standardResponses(
    { 200: { description: "The settings.", schema: payslipSettingsSchema } },
    [401, 403, 500],
  ),
});

const savePayslipSettingsRoute = createRoute({
  method: "put",
  path: "/api/finance/payroll/payslip-settings",
  tags: TAGS,
  operationId: "savePayslipSettings",
  summary: "Save payslip settings",
  description:
    "Replaces the payslip settings as a set. They apply at once, to every payslip already issued " +
    "as well as new ones: the amounts never change, only who sees them and what is printed." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: savePayslipSettingsBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The saved settings.", schema: payslipSettingsSchema } },
    [400, 401, 403, 500],
  ),
});

const ledgerRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/ledger",
  tags: TAGS,
  operationId: "getPayrollLedgerStatus",
  summary: "Payroll accounts in ERPNext",
  description:
    "Which of the accounts a payroll journal posts to the school's ERPNext company has (a missing " +
    "one is created by re-running the site setup), and the bank and cash accounts salaries can be " +
    "paid from." +
    MANAGE_NOTE,
  security: SECURITY,
  responses: standardResponses(
    { 200: { description: "The ledger status.", schema: payrollLedgerStatusSchema } },
    [401, 403, 409, 500, 502, 503],
  ),
});

// --- Staff ------------------------------------------------------------------------------------

const listStaffRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/staff",
  tags: TAGS,
  operationId: "listPayrollStaff",
  summary: "Staff on payroll",
  description: "Salary profiles with the salary in effect today." + MANAGE_NOTE,
  security: SECURITY,
  request: { query: staffListQuerySchema },
  responses: standardResponses(
    { 200: { description: "The profiles.", schema: staffProfileListSchema } },
    [400, 401, 403, 500],
  ),
});

const candidatesRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/staff/candidates",
  tags: TAGS,
  operationId: "listPayrollCandidates",
  summary: "Staff not yet on payroll",
  description: "Users holding a school staff role who have no salary profile yet." + MANAGE_NOTE,
  security: SECURITY,
  responses: standardResponses(
    { 200: { description: "The candidates.", schema: staffCandidateListSchema } },
    [401, 403, 500],
  ),
});

const createStaffRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/staff",
  tags: TAGS,
  operationId: "createPayrollStaffProfile",
  summary: "Put a member of staff on payroll",
  description:
    "Creates the salary profile (employee number, bank, IBAN, dates) and the first salary. The " +
    "person is a user holding a staff role (`user_id`), or someone with no Studafy account at " +
    "all (a bus driver, cleaner, guard), named by `full_name` and/or `full_name_ar`: runs pay " +
    "them alike, and finance prints their payslips since they cannot sign in to see them." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createStaffProfileBodySchema } },
    },
  },
  responses: standardResponses(
    { 201: { description: "The profile.", schema: staffProfileDetailSchema } },
    [400, 401, 403, 409, 500],
  ),
});

const getStaffRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/staff/{profileId}",
  tags: TAGS,
  operationId: "getPayrollStaffProfile",
  summary: "A salary profile and its history",
  description: "The profile and every salary version, newest first." + MANAGE_NOTE,
  security: SECURITY,
  request: { params: profileIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The profile.", schema: staffProfileDetailSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const updateStaffRoute = createRoute({
  method: "patch",
  path: "/api/finance/payroll/staff/{profileId}",
  tags: TAGS,
  operationId: "updatePayrollStaffProfile",
  summary: "Change a salary profile",
  description:
    "Employee number, nationality, bank details, dates, active. A salary change is a new version " +
    "(`POST .../salary`), never an edit." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    params: profileIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateStaffProfileBodySchema } },
    },
  },
  responses: standardResponses(
    { 200: { description: "The profile.", schema: staffProfileDetailSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const addSalaryRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/staff/{profileId}/salary",
  tags: TAGS,
  operationId: "addPayrollSalaryVersion",
  summary: "Change a salary from a date",
  description:
    "A new salary effective from a date. Runs for earlier months, and every payslip already " +
    "approved, keep the salary they used." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    params: profileIdParamSchema,
    body: { required: true, content: { "application/json": { schema: salaryBodySchema } } },
  },
  responses: standardResponses(
    { 201: { description: "The profile.", schema: staffProfileDetailSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

// --- Runs -------------------------------------------------------------------------------------

const listRunsRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/runs",
  tags: TAGS,
  operationId: "listPayrollRuns",
  summary: "Payroll runs",
  description: "Monthly runs, newest month first." + MANAGE_NOTE,
  security: SECURITY,
  request: { query: runListQuerySchema },
  responses: standardResponses(
    { 200: { description: "The runs.", schema: payrollRunListSchema } },
    [400, 401, 403, 500],
  ),
});

const createRunRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs",
  tags: TAGS,
  operationId: "createPayrollRun",
  summary: "Start a month's payroll",
  description:
    "Creates a draft run with a line for every active member of staff employed in the month, " +
    "prorated by days for a joiner or leaver. One live run per month (409 otherwise)." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    body: { required: true, content: { "application/json": { schema: createRunBodySchema } } },
  },
  responses: standardResponses(
    { 201: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 409, 500],
  ),
});

const getRunRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/runs/{runId}",
  tags: TAGS,
  operationId: "getPayrollRun",
  summary: "A payroll run",
  description: "The run, every line, and the journal it posts on approval." + MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const updateLineRoute = createRoute({
  method: "patch",
  path: "/api/finance/payroll/runs/{runId}/lines/{lineId}",
  tags: TAGS,
  operationId: "updatePayrollLine",
  summary: "One person's one-off amounts and days",
  description:
    "Overtime, bonus, absence, salary advance recovery and other one-off amounts for the month, " +
    "and the days paid. Draft runs only." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    params: lineIdParamSchema,
    body: { required: true, content: { "application/json": { schema: updateLineBodySchema } } },
  },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const recalculateRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs/{runId}/recalculate",
  tags: TAGS,
  operationId: "recalculatePayrollRun",
  summary: "Recalculate a draft run",
  description:
    "Picks up new staff, salary changes and statutory rule changes, keeping one-off amounts." +
    MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500],
  ),
});

const approveRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs/{runId}/approve",
  tags: TAGS,
  operationId: "approvePayrollRun",
  summary: "Approve a run",
  description:
    "Posts one ERPNext Journal Entry for the run (salary and employer contribution expense against " +
    "Payroll Payable, Social Security Payable and the other payables) and freezes its lines. " +
    "Refused while anyone's deductions exceed their pay, or the ledger lacks an account." +
    MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

const unapproveRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs/{runId}/unapprove",
  tags: TAGS,
  operationId: "unapprovePayrollRun",
  summary: "Unapprove a run",
  description:
    "Back to draft: the approval's journal entry is cancelled in ERPNext. Not once the run is paid." +
    MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

const cancelRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs/{runId}/cancel",
  tags: TAGS,
  operationId: "cancelPayrollRun",
  summary: "Cancel a run",
  description:
    "A draft or approved run (whose journal entry is cancelled in ERPNext). Not once it is paid." +
    MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

const payRoute = createRoute({
  method: "post",
  path: "/api/finance/payroll/runs/{runId}/pay",
  tags: TAGS,
  operationId: "payPayrollRun",
  summary: "Mark a run paid",
  description:
    "Posts the payment: a Bank Entry (or Cash Entry) clearing Payroll Payable against the account " +
    "the salaries left from, with the transfer reference bank reconciliation matches." +
    MANAGE_NOTE,
  security: SECURITY,
  request: {
    params: runIdParamSchema,
    body: { required: true, content: { "application/json": { schema: payRunBodySchema } } },
  },
  responses: standardResponses(
    { 200: { description: "The run.", schema: payrollRunDetailSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

const runPayslipsRoute = createRoute({
  method: "get",
  path: "/api/finance/payroll/runs/{runId}/payslips",
  tags: TAGS,
  operationId: "getPayrollRunPayslips",
  summary: "Print a run's payslips",
  description:
    "Every payslip of the run as one PDF (one page each), or one person's with `line_id`, laid out " +
    "as the payslip settings choose, in their language (the caller's, Accept-Language, by " +
    "default). A draft run's say so on the page." +
    MANAGE_NOTE,
  security: SECURITY,
  request: { params: runIdParamSchema, query: payslipsQuerySchema },
  responses: { ...standardResponses({}, [400, 401, 403, 404, 500]), 200: PDF_RESPONSE },
});

// --- Self-service -----------------------------------------------------------------------------

const ownListRoute = createRoute({
  method: "get",
  path: "/api/me/payslips",
  tags: TAGS,
  operationId: "listOwnPayslips",
  summary: "My payslips",
  description:
    "The caller's own payslips the school shows to staff (by default once the month is paid; see " +
    "the payslip settings), newest first, and that rule as `visibility`. For any member of staff; " +
    "no permission beyond holding a staff role.",
  security: SECURITY,
  responses: standardResponses(
    { 200: { description: "The payslips.", schema: ownPayslipListSchema } },
    [401, 403, 500],
  ),
});

const ownGetRoute = createRoute({
  method: "get",
  path: "/api/me/payslips/{payslipId}",
  tags: TAGS,
  operationId: "getOwnPayslip",
  summary: "One of my payslips",
  description:
    "One of the caller's own payslips; anyone else's, or one the school does not show yet, answers 404.",
  security: SECURITY,
  request: { params: ownPayslipIdParamSchema },
  responses: standardResponses(
    { 200: { description: "The payslip.", schema: ownPayslipSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const ownPdfRoute = createRoute({
  method: "get",
  path: "/api/me/payslips/{payslipId}/pdf",
  tags: TAGS,
  operationId: "getOwnPayslipPdf",
  summary: "Print one of my payslips",
  description:
    "One of the caller's own payslips as a PDF, in the language the payslip settings choose " +
    "(the caller's own by default). One the school does not show yet answers 404.",
  security: SECURITY,
  request: { params: ownPayslipIdParamSchema },
  responses: { ...standardResponses({}, [400, 401, 403, 404, 500]), 200: PDF_RESPONSE },
});

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

function requireStaff(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  if (!auth.roles.some((role) => SCHOOL_STAFF_ROLES.includes(role as Role))) {
    throw new CodedHttpException(403, ERROR_CODES.AUTHZ_FORBIDDEN, "Insufficient permissions");
  }
  return auth;
}

function sendPdf(c: Context<AppEnv>, pdf: Uint8Array, filename: string) {
  c.header("Content-Disposition", `inline; filename="${filename}"`);
  c.header("Cache-Control", "private, no-store");
  return c.body(new Uint8Array(pdf), 200, { "Content-Type": "application/pdf" });
}

/**
 * Payroll (000296). Everything under /api/finance/payroll needs `payroll:manage`; a member of staff
 * reads their own payslips under /api/me/payslips. Mounted where an ERPNext client exists: approval
 * and payment post journals. `storage` carries the school's logo for the payslip letterhead.
 */
export function payrollRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
  storage: StorageService | null = null,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  routes.use("/api/finance/payroll/*", requirePermission(PERMISSIONS.PAYROLL_MANAGE));
  routes.use("/api/finance/payroll/settings", auditAction("update", "payroll_settings"));
  routes.use(
    "/api/finance/payroll/payslip-settings",
    auditAction("update", "payroll_payslip_settings"),
  );
  routes.use("/api/finance/payroll/staff", auditAction("insert", "payroll_staff_profiles"));
  routes.use(
    "/api/finance/payroll/staff/:profileId",
    auditAction("update", "payroll_staff_profiles"),
  );
  routes.use(
    "/api/finance/payroll/staff/:profileId/salary",
    auditAction("insert", "payroll_salary_versions"),
  );
  routes.use("/api/finance/payroll/runs", auditAction("insert", "payroll_runs"));
  routes.use(
    "/api/finance/payroll/runs/:runId/lines/:lineId",
    auditAction("update", "payroll_run_lines"),
  );
  routes.use("/api/finance/payroll/runs/:runId/recalculate", auditAction("update", "payroll_runs"));
  routes.use("/api/finance/payroll/runs/:runId/approve", auditAction("update", "payroll_runs"));
  routes.use("/api/finance/payroll/runs/:runId/unapprove", auditAction("update", "payroll_runs"));
  routes.use("/api/finance/payroll/runs/:runId/cancel", auditAction("update", "payroll_runs"));
  routes.use("/api/finance/payroll/runs/:runId/pay", auditAction("update", "payroll_runs"));

  const tx = <T>(c: Context<AppEnv>, fn: (sql: TransactionSql) => Promise<T>) =>
    withTenantTx(database, tenantFrom(c), fn);
  const withErpNext = <T>(
    c: Context<AppEnv>,
    fn: (sql: TransactionSql, erpnext: TenantErpNext) => Promise<T>,
  ) => tx(c, async (sql) => fn(sql, await erpnextFactory.forSchool(sql, requireAuth(c).schoolId)));
  const lang = (c: Context<AppEnv>) => c.req.header("Accept-Language");

  routes.openapi(getSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    return c.json(await tx(c, (sql) => getPayrollSettings(sql, auth.schoolId)), 200);
  });

  routes.openapi(saveSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const settings = await tx(c, (sql) =>
      savePayrollSettings(sql, auth.schoolId, auth.userId, body),
    );
    return c.json(settings, 200);
  });

  routes.openapi(getPayslipSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    return c.json(await tx(c, (sql) => getPayslipSettings(sql, auth.schoolId)), 200);
  });

  routes.openapi(savePayslipSettingsRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const settings = await tx(c, (sql) =>
      savePayslipSettings(sql, auth.schoolId, auth.userId, body),
    );
    return c.json(settings, 200);
  });

  routes.openapi(ledgerRoute, async (c) => {
    const auth = requireAuth(c);
    const status = await withErpNext(c, (sql, erpnext) =>
      getLedgerStatus(sql, erpnext, auth.schoolId, lang(c)),
    );
    return c.json(status, 200);
  });

  // Ahead of getStaffRoute: Hono resolves "/staff/candidates" by registration order.
  routes.openapi(candidatesRoute, async (c) => {
    const auth = requireAuth(c);
    const candidates = await tx(c, (sql) => listPayrollCandidates(sql, auth.schoolId));
    return c.json({ candidates }, 200);
  });

  routes.openapi(listStaffRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    const profiles = await tx(c, (sql) =>
      listStaffProfiles(sql, auth.schoolId, { includeInactive: query.include_inactive }),
    );
    return c.json({ profiles }, 200);
  });

  routes.openapi(createStaffRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const profile = await tx(c, (sql) => createStaffProfile(sql, auth.schoolId, auth.userId, body));
    return c.json(profile, 201);
  });

  routes.openapi(getStaffRoute, async (c) => {
    const auth = requireAuth(c);
    const { profileId } = c.req.valid("param");
    return c.json(await tx(c, (sql) => getStaffProfile(sql, auth.schoolId, profileId)), 200);
  });

  routes.openapi(updateStaffRoute, async (c) => {
    const auth = requireAuth(c);
    const { profileId } = c.req.valid("param");
    const body = c.req.valid("json");
    const profile = await tx(c, (sql) => updateStaffProfile(sql, auth.schoolId, profileId, body));
    return c.json(profile, 200);
  });

  routes.openapi(addSalaryRoute, async (c) => {
    const auth = requireAuth(c);
    const { profileId } = c.req.valid("param");
    const body = c.req.valid("json");
    const profile = await tx(c, (sql) =>
      addSalaryVersion(sql, auth.schoolId, auth.userId, profileId, body),
    );
    return c.json(profile, 201);
  });

  routes.openapi(listRunsRoute, async (c) => {
    const auth = requireAuth(c);
    const query = c.req.valid("query");
    return c.json(await tx(c, (sql) => listRuns(sql, auth.schoolId, query)), 200);
  });

  routes.openapi(createRunRoute, async (c) => {
    const auth = requireAuth(c);
    const body = c.req.valid("json");
    const run = await tx(c, (sql) => createRun(sql, auth.schoolId, auth.userId, body));
    return c.json(run, 201);
  });

  routes.openapi(getRunRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    return c.json(await tx(c, (sql) => getRun(sql, auth.schoolId, runId)), 200);
  });

  routes.openapi(updateLineRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId, lineId } = c.req.valid("param");
    const body = c.req.valid("json");
    const run = await tx(c, (sql) => updateLine(sql, auth.schoolId, runId, lineId, body));
    return c.json(run, 200);
  });

  routes.openapi(recalculateRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    return c.json(await tx(c, (sql) => recalculateRun(sql, auth.schoolId, runId)), 200);
  });

  routes.openapi(approveRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    const run = await withErpNext(c, (sql, erpnext) =>
      approveRun(sql, erpnext, auth.schoolId, auth.userId, runId, lang(c)),
    );
    return c.json(run, 200);
  });

  routes.openapi(unapproveRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    const run = await withErpNext(c, (sql, erpnext) =>
      unapproveRun(sql, erpnext, auth.schoolId, runId, lang(c)),
    );
    return c.json(run, 200);
  });

  routes.openapi(cancelRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    const run = await tx(c, async (sql) => {
      // A draft is cancelled without ERPNext; only an approved run has a journal to cancel.
      const [row] = await sql<{ status: string }[]>`
        SELECT status FROM app.payroll_runs
        WHERE school_id = ${auth.schoolId}::uuid AND id = ${runId}::uuid
      `;
      const erpnext =
        row?.status === "approved" ? await erpnextFactory.forSchool(sql, auth.schoolId) : null;
      return cancelRun(sql, erpnext, auth.schoolId, auth.userId, runId, lang(c));
    });
    return c.json(run, 200);
  });

  routes.openapi(payRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    const body = c.req.valid("json");
    const run = await withErpNext(c, (sql, erpnext) =>
      markRunPaid(sql, erpnext, auth.schoolId, auth.userId, runId, body, lang(c)),
    );
    return c.json(run, 200);
  });

  routes.openapi(runPayslipsRoute, async (c) => {
    const auth = requireAuth(c);
    const { runId } = c.req.valid("param");
    const { line_id } = c.req.valid("query");
    const locale = (c.get("locale") ?? "en") as SupportedLocale;
    const { document, source } = await tx(c, async (sql) => ({
      document: await loadRunPayslips(
        sql,
        auth.schoolId,
        runId,
        line_id ? [line_id] : undefined,
        locale,
      ),
      source: await readLetterheadSource(sql, auth.schoolId),
    }));
    const letterhead = await buildLetterhead(source, document.locale, storage, {
      log: c.get("log"),
    });
    return sendPdf(
      c,
      await renderPayslipsPdf({ ...document, letterhead }),
      `payslips-${document.period}.pdf`,
    );
  });

  routes.openapi(ownListRoute, async (c) => {
    const auth = requireStaff(c);
    const list = await tx(c, (sql) => listOwnPayslips(sql, auth.schoolId, auth.userId));
    c.header("Cache-Control", "no-store");
    return c.json(list, 200);
  });

  routes.openapi(ownGetRoute, async (c) => {
    const auth = requireStaff(c);
    const { payslipId } = c.req.valid("param");
    const payslip = await tx(c, (sql) => getOwnPayslip(sql, auth.schoolId, auth.userId, payslipId));
    c.header("Cache-Control", "no-store");
    return c.json(payslip, 200);
  });

  routes.openapi(ownPdfRoute, async (c) => {
    const auth = requireStaff(c);
    const { payslipId } = c.req.valid("param");
    const locale = (c.get("locale") ?? "en") as SupportedLocale;
    const { document, source } = await tx(c, async (sql) => ({
      document: await loadOwnPayslipDocument(sql, auth.schoolId, auth.userId, payslipId, locale),
      source: await readLetterheadSource(sql, auth.schoolId),
    }));
    const letterhead = await buildLetterhead(source, document.locale, storage, {
      log: c.get("log"),
    });
    return sendPdf(
      c,
      await renderPayslipsPdf({ ...document, letterhead }),
      `payslip-${document.period}.pdf`,
    );
  });

  return routes;
}
