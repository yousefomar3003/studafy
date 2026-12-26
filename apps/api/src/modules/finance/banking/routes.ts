import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { PERMISSIONS } from "@studafy/constants";

import { withTenantTx } from "../../../db/tenant-tx";
import { auditAction } from "../../../middleware/auditEmitter";
import { requireAuth } from "../../../middleware/authContext";
import { requirePermission } from "../../../middleware/authz";
import { onlyMethods } from "../../../middleware/only-methods";
import { openApiValidationHook } from "../../../openapi/hook";
import { standardResponses } from "../../../openapi/responses";

import {
  confirmMatches,
  createQuickEntry,
  getReconciliation,
  listQuickEntryAccounts,
  undoMatch,
} from "./reconciliation";
import {
  bankAccountIdParamSchema,
  bankAccountListSchema,
  bankAccountSchema,
  bankLedgerOptionsSchema,
  confirmMatchesBodySchema,
  confirmMatchesResultSchema,
  createBankAccountBodySchema,
  paymentModeAccountsSchema,
  quickEntryAccountsSchema,
  quickEntryBodySchema,
  quickEntryResultSchema,
  reconciliationQuerySchema,
  reconciliationSchema,
  setPaymentModeAccountBodySchema,
  statementImportResultSchema,
  statementMappingSchema,
  statementPreviewSchema,
  statementUploadBodySchema,
  undoMatchBodySchema,
  undoMatchResultSchema,
  updateBankAccountBodySchema,
} from "./schemas";
import {
  createBankAccount,
  importStatement,
  listBankAccounts,
  listBankLedgerOptions,
  listPaymentModeAccounts,
  previewStatement,
  saveStatementMapping,
  setPaymentModeAccount,
  updateBankAccount,
} from "./service";

import type { StatementMapping } from "./statement-parse";
import type { Database } from "../../../db/client";
import type { AppEnv } from "../../../middleware/requestId";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { Context } from "hono";

function tenantFrom(c: Context<AppEnv>) {
  const auth = requireAuth(c);
  return { schoolId: auth.schoolId, userId: auth.userId, requestId: c.get("requestId") };
}

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listDef = createRoute({
  method: "get",
  path: "/api/finance/bank-accounts",
  tags: ["Finance"],
  operationId: "listBankAccounts",
  summary: "List the school's bank accounts",
  description:
    "The school's bank accounts, each with its ERPNext ledger and Bank Account, its saved " +
    "statement mapping and its last statement import.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The bank accounts.", schema: bankAccountListSchema } },
    [401, 403, 500],
  ),
});

const createDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts",
  tags: ["Finance"],
  operationId: "createBankAccount",
  summary: "Add a bank account",
  description:
    "Creates the ERPNext Bank (if new) and Bank Account, on the chosen bank ledger or a new one " +
    "under the company's bank group, and records the account. An ERPNext Bank Account already on " +
    "the chosen ledger is adopted.",
  security: [{ bearerAuth: [] }],
  request: { body: json(createBankAccountBodySchema) },
  responses: standardResponses(
    { 201: { description: "The bank account.", schema: bankAccountSchema } },
    [400, 401, 403, 409, 500, 503],
  ),
});

const updateDef = createRoute({
  method: "patch",
  path: "/api/finance/bank-accounts/{bankAccountId}",
  tags: ["Finance"],
  operationId: "updateBankAccount",
  summary: "Edit, disable or enable a bank account",
  description:
    "Changes the bank, account name, IBAN or account number, or disables (archives) or enables " +
    "the account, in Studafy and on its ERPNext Bank Account. The ledger, currency and ERPNext " +
    "docname stay, so statements and reconciliation keep pointing at it. A bank account is never " +
    "deleted: a disabled one keeps its history and can still be reconciled, but takes no new " +
    "statement import or mode of payment. One a bank mode of payment deposits into answers 409.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(updateBankAccountBodySchema) },
  responses: standardResponses(
    { 200: { description: "The bank account.", schema: bankAccountSchema } },
    [400, 401, 403, 404, 409, 500, 503],
  ),
});

const ledgersDef = createRoute({
  method: "get",
  path: "/api/finance/bank-accounts/ledgers",
  tags: ["Finance"],
  operationId: "listBankLedgerOptions",
  summary: "Bank ledgers a bank account can use",
  description:
    "The company's bank ledgers in ERPNext, which of them already has an ERPNext Bank Account, " +
    "which a Studafy bank account already uses, and which the bank modes of payment deposit " +
    "fee payments into.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The ledgers.", schema: bankLedgerOptionsSchema } },
    [401, 403, 500, 503],
  ),
});

const paymentModesDef = createRoute({
  method: "get",
  path: "/api/finance/bank-accounts/payment-modes",
  tags: ["Finance"],
  operationId: "listBankPaymentModes",
  summary: "Where fee payments by transfer, cheque and card are deposited",
  description:
    "Each bank Mode of Payment (Cheque, Wire Transfer, Credit Card, Bank Draft) with the ledger " +
    "it deposits into for the school's company, and the school's bank account on that ledger.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The modes of payment.", schema: paymentModeAccountsSchema } },
    [401, 403, 500, 503],
  ),
});

const setPaymentModeDef = createRoute({
  method: "put",
  path: "/api/finance/bank-accounts/payment-modes",
  tags: ["Finance"],
  operationId: "setBankPaymentModeAccount",
  summary: "Choose the bank account a mode of payment deposits into",
  description:
    "Sets the Mode of Payment Account default for the school's company to the bank account's " +
    "ledger. Payments recorded in that mode from now on are deposited there; earlier ones stay.",
  security: [{ bearerAuth: [] }],
  request: { body: json(setPaymentModeAccountBodySchema) },
  responses: standardResponses(
    { 200: { description: "The modes of payment.", schema: paymentModeAccountsSchema } },
    [400, 401, 403, 404, 409, 500, 503],
  ),
});

const quickEntryAccountsDef = createRoute({
  method: "get",
  path: "/api/finance/bank-accounts/quick-entry-accounts",
  tags: ["Finance"],
  operationId: "listBankQuickEntryAccounts",
  summary: "Ledgers an unmatched statement line can be booked to",
  description:
    "The company's expense and income ledgers, with Bank Charges and Interest Income as defaults.",
  security: [{ bearerAuth: [] }],
  responses: standardResponses(
    { 200: { description: "The ledgers.", schema: quickEntryAccountsSchema } },
    [401, 403, 500, 503],
  ),
});

const mappingDef = createRoute({
  method: "put",
  path: "/api/finance/bank-accounts/{bankAccountId}/statement-mapping",
  tags: ["Finance"],
  operationId: "saveBankStatementMapping",
  summary: "Save how this bank's statements read",
  description: "Saved on every import too; this sets it without importing.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(statementMappingSchema) },
  responses: standardResponses(
    { 200: { description: "The bank account.", schema: bankAccountSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const previewDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts/{bankAccountId}/statement-imports/preview",
  tags: ["Finance"],
  operationId: "previewBankStatementImport",
  summary: "Preview a bank statement import",
  description:
    "Reads the uploaded rows with the mapping and returns every line, every error and which " +
    "lines were imported before. Writes nothing.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(statementUploadBodySchema) },
  responses: standardResponses(
    { 200: { description: "The preview.", schema: statementPreviewSchema } },
    [400, 401, 403, 404, 500],
  ),
});

const importDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts/{bankAccountId}/statement-imports",
  tags: ["Finance"],
  operationId: "importBankStatement",
  summary: "Import a bank statement",
  description:
    "Creates a submitted ERPNext Bank Transaction for each line not imported before and saves " +
    "the mapping for the next upload. A file with errors is refused. Importing the same lines " +
    "again creates nothing.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(statementUploadBodySchema) },
  responses: standardResponses(
    { 201: { description: "What was imported.", schema: statementImportResultSchema } },
    [400, 401, 403, 404, 500, 502, 503],
  ),
});

const reconciliationDef = createRoute({
  method: "get",
  path: "/api/finance/bank-accounts/{bankAccountId}/reconciliation",
  tags: ["Finance"],
  operationId: "getBankReconciliation",
  summary: "Unmatched statement lines, uncleared book entries and suggested matches",
  description:
    "Statement lines ERPNext has not reconciled, the Payment and Journal Entries on the account's " +
    "ledger it has not cleared, suggested matches (same amount, dates within three days, " +
    "reference numbers), and the statement balance against the books.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, query: reconciliationQuerySchema },
  responses: standardResponses(
    { 200: { description: "The reconciliation.", schema: reconciliationSchema } },
    [400, 401, 403, 404, 500, 503],
  ),
});

const matchesDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts/{bankAccountId}/reconciliation/matches",
  tags: ["Finance"],
  operationId: "confirmBankMatches",
  summary: "Confirm matches",
  description:
    "Reconciles each statement line to the vouchers named through ERPNext's reconcile_vouchers, " +
    "which sets their clearance dates. A line may take several payments (a deposit of several " +
    "cheques) or, for a returned cheque, the deposit line it cancels out.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(confirmMatchesBodySchema) },
  responses: standardResponses(
    { 200: { description: "Each line after reconciling.", schema: confirmMatchesResultSchema } },
    [400, 401, 403, 404, 409, 500, 503],
  ),
});

const undoMatchDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts/{bankAccountId}/reconciliation/unmatch",
  tags: ["Finance"],
  operationId: "undoBankMatch",
  summary: "Undo a confirmed match",
  description:
    "Takes every voucher off the statement line through the Bank Transaction's own " +
    "remove_payment_entries, which clears their clearance dates; the line is unmatched again. A " +
    "quick entry's Journal Entry stays posted, uncleared.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(undoMatchBodySchema) },
  responses: standardResponses(
    { 200: { description: "The line after undoing.", schema: undoMatchResultSchema } },
    [400, 401, 403, 404, 409, 500, 502, 503],
  ),
});

const quickEntryDef = createRoute({
  method: "post",
  path: "/api/finance/bank-accounts/{bankAccountId}/reconciliation/quick-entries",
  tags: ["Finance"],
  operationId: "createBankQuickEntry",
  summary: "Book an unmatched statement line",
  description:
    "Posts a Journal Entry between the bank ledger and an expense (bank charges) or income " +
    "(interest) ledger, dated as the line, and reconciles the line to it.",
  security: [{ bearerAuth: [] }],
  request: { params: bankAccountIdParamSchema, body: json(quickEntryBodySchema) },
  responses: standardResponses(
    { 201: { description: "The line after reconciling.", schema: quickEntryResultSchema } },
    [400, 401, 403, 404, 409, 500, 503],
  ),
});

/**
 * Bank accounts, statement imports and reconciliation. Reading is billing:read; anything that
 * writes to ERPNext or saves a mapping is billing:update.
 */
export function bankingRoutes(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
): OpenAPIHono<AppEnv> {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: openApiValidationHook });

  // Reading is billing:read; every write is billing:update and audited. Hono's `.use()` takes the
  // `:param` spelling, and a bare path does not match its sub-paths, so each is mounted.
  routes.use("/api/finance/bank-accounts", requirePermission(PERMISSIONS.BILLING_READ));
  routes.use("/api/finance/bank-accounts/*", requirePermission(PERMISSIONS.BILLING_READ));
  const writes = onlyMethods(
    ["POST", "PUT", "PATCH"],
    requirePermission(PERMISSIONS.BILLING_UPDATE),
  );
  routes.use(
    "/api/finance/bank-accounts",
    onlyMethods(["POST"], auditAction("insert", "bank_accounts")),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId",
    onlyMethods(["PATCH"], auditAction("update", "bank_accounts")),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/payment-modes",
    onlyMethods(["PUT"], auditAction("update", "bank_accounts")),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/statement-mapping",
    auditAction("update", "bank_accounts"),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/statement-imports/preview",
    auditAction("insert", "bank_statement_imports"),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/statement-imports",
    auditAction("insert", "bank_statement_imports"),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/reconciliation/matches",
    auditAction("update", "bank_statement_lines"),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/reconciliation/unmatch",
    auditAction("update", "bank_statement_lines"),
    writes,
  );
  routes.use(
    "/api/finance/bank-accounts/:bankAccountId/reconciliation/quick-entries",
    auditAction("update", "bank_statement_lines"),
    writes,
  );

  routes.openapi(listDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const bankAccounts = await withTenantTx(database, tenantFrom(c), (tx) =>
      listBankAccounts(tx, schoolId),
    );
    return c.json({ bank_accounts: bankAccounts }, 200);
  });

  routes.openapi(ledgersDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const options = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return listBankLedgerOptions(tx, erpnext, schoolId, acceptLanguage);
    });
    return c.json(options, 200);
  });

  routes.openapi(paymentModesDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const modes = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return listPaymentModeAccounts(tx, erpnext, schoolId, acceptLanguage);
    });
    return c.json(modes, 200);
  });

  routes.openapi(setPaymentModeDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const modes = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return setPaymentModeAccount(tx, erpnext, schoolId, body, acceptLanguage);
    });
    return c.json(modes, 200);
  });

  routes.openapi(quickEntryAccountsDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const options = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return listQuickEntryAccounts(tx, erpnext, schoolId, acceptLanguage);
    });
    return c.json(options, 200);
  });

  routes.openapi(createDef, async (c) => {
    const { schoolId, userId } = requireAuth(c);
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return createBankAccount(tx, erpnext, schoolId, userId, body, acceptLanguage);
    });
    return c.json(row, 201);
  });

  routes.openapi(updateDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const row = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return updateBankAccount(tx, erpnext, schoolId, bankAccountId, body, acceptLanguage);
    });
    return c.json(row, 200);
  });

  routes.openapi(mappingDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const mapping = c.req.valid("json") as StatementMapping;
    const row = await withTenantTx(database, tenantFrom(c), (tx) =>
      saveStatementMapping(tx, schoolId, bankAccountId, mapping),
    );
    return c.json(row, 200);
  });

  routes.openapi(previewDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const body = c.req.valid("json");
    const preview = await withTenantTx(database, tenantFrom(c), (tx) =>
      previewStatement(tx, schoolId, bankAccountId, {
        ...body,
        mapping: body.mapping as StatementMapping,
      }),
    );
    return c.json(preview, 200);
  });

  routes.openapi(importDef, async (c) => {
    const { schoolId, userId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return importStatement(
        tx,
        erpnext,
        schoolId,
        userId,
        bankAccountId,
        { ...body, mapping: body.mapping as StatementMapping },
        acceptLanguage,
      );
    });
    return c.json(result, 201);
  });

  routes.openapi(reconciliationDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const query = c.req.valid("query");
    const view = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return getReconciliation(tx, erpnext, schoolId, bankAccountId, query, acceptLanguage);
    });
    return c.json(view, 200);
  });

  routes.openapi(matchesDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const { matches } = c.req.valid("json");
    const results = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return confirmMatches(tx, erpnext, schoolId, bankAccountId, matches, acceptLanguage);
    });
    return c.json({ results }, 200);
  });

  routes.openapi(undoMatchDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const { bank_transaction } = c.req.valid("json");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return undoMatch(tx, erpnext, schoolId, bankAccountId, bank_transaction, acceptLanguage);
    });
    return c.json(result, 200);
  });

  routes.openapi(quickEntryDef, async (c) => {
    const { schoolId } = requireAuth(c);
    const { bankAccountId } = c.req.valid("param");
    const acceptLanguage = c.req.header("Accept-Language");
    const body = c.req.valid("json");
    const result = await withTenantTx(database, tenantFrom(c), async (tx) => {
      const erpnext = await erpnextFactory.forSchool(tx, schoolId);
      return createQuickEntry(tx, erpnext, schoolId, bankAccountId, body, acceptLanguage);
    });
    return c.json(result, 201);
  });

  return routes;
}
