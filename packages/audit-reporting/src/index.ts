/**
 * Audit explorer: shared filter/cursor/CSV contracts for the audit-log query API and the audit
 * export worker (ST-046x).
 *
 * The API and the workers both run the same SQL against app.audit_logs — the API for paged reads,
 * the worker for the full-range CSV export — so the filter shape, its resolution (bounded
 * created_at range, per the partition-pruning rule in docs/database/audit-logs-data-model.md), the
 * keyset cursor, and the CSV encoding live here, mirroring the @studafy/attendance-reporting
 * split between API and worker.
 *
 * This module is deliberately agnostic to RLS: it never sets session state. Callers open their own
 * tenant transaction (withTenantTx in the API, withSystemTenantTx in the worker) and hand this the
 * transaction handle.
 */

import { PERMISSIONS, ROLE_PERMISSIONS } from "@studafy/constants";
import { csvCell } from "@studafy/sanitize";
import { z } from "zod";

import type { Permission } from "@studafy/constants";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Mirrors the app.audit_action enum (000018, extended with 'read' by 000098). Kept in the
 * reporting package rather than the API's auditEmitter so the filter schema and the row mapping
 * share one list; the emitter's own AuditAction union is asserted equal to this by contract.
 */
export const AUDIT_ACTIONS = [
  "insert",
  "update",
  "delete",
  "login",
  "logout",
  "export",
  "permission_change",
  "read",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const auditActionSchema = z.enum(AUDIT_ACTIONS);

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** The audit explorer's filter shape, as a client provides it (wire/JSON keys). */
export interface AuditLogFilterInput {
  from?: string;
  to?: string;
  actorId?: string;
  action?: string;
  targetTable?: string;
  targetId?: string;
  /** "finance": only the finance activity log's tables (FINANCE_AUDIT_AREAS). */
  scope?: string;
  /** One finance area; implies the finance scope. */
  area?: string;
}

/** The audit log scopes a reader can narrow to. */
export const AUDIT_LOG_SCOPES = ["finance"] as const;
export type AuditLogScope = (typeof AUDIT_LOG_SCOPES)[number];

/** A filter with a fully resolved, bounded created_at range, ready to become WHERE clauses. */
export interface ResolvedAuditLogFilter {
  from: string;
  to: string;
  actorId?: string;
  action?: AuditAction;
  targetTable?: string;
  targetId?: string;
  scope?: AuditLogScope;
  area?: FinanceAuditArea;
}

/**
 * The default look-back window when the caller names no range. The data model doc recommends
 * `now() - interval '30 days'` as the default for a partition-pruning query.
 */
export const DEFAULT_AUDIT_LOG_RANGE_DAYS = 30;

/**
 * The widest span a single explorer query may cover. Keeps a bounded, prunable range the rule
 * demands and stops a page from scanning years of partitions in one request.
 */
export const MAX_AUDIT_LOG_RANGE_DAYS = 366;

export class AuditLogFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditLogFilterError";
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseDateTime(value: string, label: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new AuditLogFilterError(`${label} must be a valid ISO-8601 date-time`);
  }
  return date;
}

function optionalUuid(value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (!UUID_PATTERN.test(value)) {
    throw new AuditLogFilterError(`${label} must be a UUID`);
  }
  return value;
}

/**
 * Resolve a client filter into one with a bounded created_at range. `from`/`to` default to the
 * trailing 30 days, the span is capped at MAX_AUDIT_LOG_RANGE_DAYS, and every optional predicate is
 * validated. Throws AuditLogFilterError on any violation so callers map it to one 400.
 */
export function resolveAuditLogFilter(
  value: AuditLogFilterInput,
  now: Date = new Date(),
): ResolvedAuditLogFilter {
  const to = value.to !== undefined ? parseDateTime(value.to, "to") : now;
  const from =
    value.from !== undefined
      ? parseDateTime(value.from, "from")
      : new Date(now.getTime() - DEFAULT_AUDIT_LOG_RANGE_DAYS * 86_400_000);

  if (from.getTime() > to.getTime()) {
    throw new AuditLogFilterError("from must not be after to");
  }
  const inclusiveDays = Math.floor((to.getTime() - from.getTime()) / 86_400_000) + 1;
  if (inclusiveDays > MAX_AUDIT_LOG_RANGE_DAYS) {
    throw new AuditLogFilterError(
      `created_at range must be at most ${MAX_AUDIT_LOG_RANGE_DAYS} days`,
    );
  }

  let action: AuditAction | undefined;
  if (value.action !== undefined) {
    const parsed = auditActionSchema.safeParse(value.action);
    if (!parsed.success) throw new AuditLogFilterError("action is not a known audit action");
    action = parsed.data;
  }

  const targetTable = value.targetTable?.trim();
  if (targetTable !== undefined) {
    if (targetTable === "") throw new AuditLogFilterError("target_table must not be empty");
    if (targetTable.length > 63) throw new AuditLogFilterError("target_table is too long");
  }

  let area: FinanceAuditArea | undefined;
  if (value.area !== undefined) {
    if (!(FINANCE_AUDIT_AREA_KEYS as readonly string[]).includes(value.area)) {
      throw new AuditLogFilterError("area is not a known finance area");
    }
    area = value.area as FinanceAuditArea;
  }
  let scope: AuditLogScope | undefined;
  if (value.scope !== undefined) {
    if (!(AUDIT_LOG_SCOPES as readonly string[]).includes(value.scope)) {
      throw new AuditLogFilterError("scope is not a known audit scope");
    }
    scope = value.scope as AuditLogScope;
  }
  // A finance area is part of the finance scope, so naming one narrows to finance either way.
  if (area !== undefined) scope = "finance";

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    ...(value.actorId !== undefined ? { actorId: optionalUuid(value.actorId, "actor_id") } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(targetTable !== undefined ? { targetTable } : {}),
    ...(value.targetId !== undefined
      ? { targetId: optionalUuid(value.targetId, "target_id") }
      : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(area !== undefined ? { area } : {}),
  };
}

/**
 * The target tables a scoped filter is limited to, or null when it names no scope. The list is
 * worked out when the query runs, not stored with an export, so an export queued before a table
 * joined an area still covers it.
 */
export function auditTargetTables(
  filter: Pick<ResolvedAuditLogFilter, "scope" | "area">,
): string[] | null {
  if (filter.area !== undefined) return [...FINANCE_AUDIT_AREAS[filter.area]];
  if (filter.scope === "finance") return [...FINANCE_AUDIT_TABLES];
  return null;
}

// ---------------------------------------------------------------------------
// Keyset cursor
// ---------------------------------------------------------------------------

/**
 * Opaque pagination cursor for (created_at, id). A cursor can only be decoded into a position; a
 * caller cannot forge one to skip into another tenant because the position is validated back
 * against the school-scoped, range-bounded query before it is used.
 */
export function encodeAuditCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, "utf8").toString("base64url");
}

export function decodeAuditCursor(cursor: string): { createdAt: Date; id: string } {
  let raw: string;
  try {
    raw = Buffer.from(cursor, "base64url").toString("utf8");
  } catch {
    throw new AuditLogFilterError("invalid cursor");
  }
  const separator = raw.lastIndexOf("|");
  if (separator <= 0) throw new AuditLogFilterError("invalid cursor");
  const createdAt = new Date(raw.slice(0, separator));
  const id = raw.slice(separator + 1);
  if (!Number.isFinite(createdAt.getTime()) || !UUID_PATTERN.test(id)) {
    throw new AuditLogFilterError("invalid cursor");
  }
  return { createdAt, id };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * One audit-log row as the explorer renders it, with the actor's current profile joined in — the
 * join the data model doc endorses for human rendering. `id` and `created_at` together are the
 * physical row identity (the PK); never expose one without the other.
 */
export interface AuditLogEntry {
  id: string;
  created_at: Date;
  action: AuditAction;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  target_table: string;
  target_id: string;
  client_ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
}

const AUDIT_LOG_SELECT = `
  l.id, l.created_at, l.action::text AS action, l.actor_id,
  u.display_name AS actor_name,
  u.email AS actor_email,
  l.target_table, l.target_id, l.client_ip, l.user_agent, l.request_id,
  l.old_values, l.new_values
`;

/**
 * The finance activity log's areas (the finance officer's "what kind of change" filter), each the
 * audited tables that make it up. Every table here is one whose values FINANCE may read (QA-040):
 * money owed, paid, discounted and billed, the school's finance settings, and payroll.
 *
 * A table is in exactly one area. A finance route that audits a new table must add it here, or to
 * FINANCE_HIDDEN_AUDIT_TABLES below, or apps/api/tests/audit/finance-audit-tables.test.ts fails:
 * a table left out silently shows FINANCE an empty before/after and drops out of the activity log.
 */
export const FINANCE_AUDIT_AREAS = {
  invoices: [
    "einvoice_documents",
    "finance_communications",
    "installment_cache",
    "invoice_batches",
    "ledger_opening_entries",
    "opening_balance_imports",
  ],
  payments: ["online_fee_payments", "payment_cache"],
  refunds: ["refund_requests"],
  fees: [
    "fee_structure_cache",
    "fee_structure_students",
    "financial_hold_overrides",
    "late_fee_charges",
    "late_fee_exclusions",
    "scholarship_awards",
    "scholarships",
    "student_ai_fee_items",
  ],
  payroll: [
    "payroll_run_lines",
    "payroll_runs",
    "payroll_payslip_settings",
    "payroll_salary_versions",
    "payroll_settings",
    "payroll_staff_profiles",
  ],
  bank: [
    "bank_accounts",
    "bank_statement_imports",
    "bank_statement_lines",
    "finance_reconciliation_logs",
    "petty_cash_boxes",
    "petty_cash_counts",
  ],
  expenses: ["expense_cache", "finance_budgets", "supplier_cache"],
  reports: ["finance_report_jobs"],
  settings: [
    "financial_hold_settings",
    "school_einvoicing_settings",
    "school_late_fee_settings",
    "school_tax_settings",
    "sibling_discount_settings",
    "student_ai_billing_settings",
  ],
  subscription: [
    "license_change_requests",
    "license_invoice_instalments",
    "license_invoices",
    "license_payment_receipts",
    "license_payments",
    "license_price_settings",
    "license_quotes",
    "plan_prices",
    "storage_billing_incidents",
    "storage_subscriptions",
    "subscription_refund_requests",
    "subscriptions",
  ],
} as const satisfies Record<string, readonly string[]>;

export type FinanceAuditArea = keyof typeof FINANCE_AUDIT_AREAS;

export const FINANCE_AUDIT_AREA_KEYS = Object.keys(FINANCE_AUDIT_AREAS) as [
  FinanceAuditArea,
  ...FinanceAuditArea[],
];

/**
 * Audited tables whose values FINANCE may read (QA-040): every table of every finance area.
 * Everything else (grades, discipline, records, people) is not FINANCE's to read, and the audit
 * trail of a change must not become a second way to read it.
 */
export const FINANCE_AUDIT_TABLES: ReadonlySet<string> = new Set(
  Object.values(FINANCE_AUDIT_AREAS).flat(),
);

/**
 * Tables finance code audits that stay out of the finance activity log, and whose values FINANCE
 * does not read. `erpnext_site_configs` is the accounting site's own provisioning state, run by the
 * platform: it is not finance activity, and the table holds the site's credentials.
 */
export const FINANCE_HIDDEN_AUDIT_TABLES: ReadonlySet<string> = new Set(["erpnext_site_configs"]);

/**
 * Payroll tables: staff salaries. Their values are shown only to a reader whose role holds
 * `payroll:manage` (FINANCE and the school admin today), never on the strength of reading the audit
 * log alone.
 */
const PAYROLL_AUDIT_TABLES: ReadonlySet<string> = new Set(FINANCE_AUDIT_AREAS.payroll);

/** Roles that may read the recorded values of every audited table (payroll aside, see above). */
const AUDIT_VALUE_READERS: ReadonlySet<string> = new Set(["SUPER_ADMIN", "ORG_ADMIN"]);

const PERMISSIONS_BY_ROLE: ReadonlyMap<string, readonly Permission[]> = new Map(
  Object.entries(ROLE_PERMISSIONS),
);

function roleHoldsPermission(role: string, permission: Permission): boolean {
  return PERMISSIONS_BY_ROLE.get(role)?.includes(permission) ?? false;
}

/** Whether a reader holding `roles` may see the recorded values of a `targetTable` row (QA-040). */
export function auditValuesVisibleTo(roles: readonly string[], targetTable: string): boolean {
  const reader =
    roles.some((role) => AUDIT_VALUE_READERS.has(role)) ||
    (roles.includes("FINANCE") && FINANCE_AUDIT_TABLES.has(targetTable));
  if (!reader) return false;
  if (PAYROLL_AUDIT_TABLES.has(targetTable)) {
    return roles.some((role) => roleHoldsPermission(role, PERMISSIONS.PAYROLL_MANAGE));
  }
  return true;
}

/**
 * The entry as `roles` may see it: unchanged, or with `old_values`/`new_values` withheld. The row
 * itself -- who did what, when, to which record -- is never hidden; only its contents are.
 */
export function scopeAuditEntry(entry: AuditLogEntry, roles: readonly string[]): AuditLogEntry {
  return auditValuesVisibleTo(roles, entry.target_table)
    ? entry
    : { ...entry, old_values: null, new_values: null };
}

export interface AuditLogPage {
  items: AuditLogEntry[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * One page of the explorer, newest first, keyset-ordered on (created_at, id). The created_at
 * bounds are mandatory predicates — that is what makes partition pruning work (see
 * docs/database/audit-logs-data-model.md) — and a cursor position is always validated to lie inside
 * the resolved range by re-deriving it from the caller's own cursor.
 */
export async function queryAuditLogPage(
  tx: TransactionSql,
  schoolId: string,
  filter: ResolvedAuditLogFilter,
  options: { limit: number; cursor?: string },
): Promise<AuditLogPage> {
  const position = options.cursor !== undefined ? decodeAuditCursor(options.cursor) : null;
  const targetTables = auditTargetTables(filter);
  const rows = await tx<AuditLogEntry[]>`
    SELECT ${tx.unsafe(AUDIT_LOG_SELECT)}
    FROM app.audit_logs AS l
    LEFT JOIN app.users AS u
      ON u.id = l.actor_id AND u.school_id = l.school_id
    WHERE l.school_id = ${schoolId}::uuid
      AND l.created_at >= ${filter.from}::timestamptz
      AND l.created_at < ${filter.to}::timestamptz
      AND (${position?.createdAt ?? null}::timestamptz IS NULL
        OR (l.created_at, l.id) < (${position?.createdAt ?? null}::timestamptz, ${position?.id ?? null}::uuid))
      AND (${filter.actorId ?? null}::uuid IS NULL OR l.actor_id = ${filter.actorId ?? null}::uuid)
      AND (${filter.action ?? null}::text IS NULL OR l.action::text = ${filter.action ?? null}::text)
      AND (${filter.targetTable ?? null}::text IS NULL OR l.target_table = ${filter.targetTable ?? null}::text)
      AND (${targetTables}::text[] IS NULL OR l.target_table = ANY(${targetTables}::text[]))
      AND (${filter.targetId ?? null}::uuid IS NULL OR l.target_id = ${filter.targetId ?? null}::uuid)
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT ${options.limit + 1}
  `;

  const hasMore = rows.length > options.limit;
  const items = hasMore ? rows.slice(0, options.limit) : rows;
  const last = items.at(-1);
  return {
    items,
    hasMore,
    nextCursor: last ? encodeAuditCursor(last.created_at, last.id) : null,
  };
}

/**
 * The full result set of an export, oldest first, streamed in batches for bounded memory at
 * 100k-row scale. Each batch is a forward keyset fetch so a query never re-reads the same row, and
 * the cursor stays inside the bounded range for the whole scan.
 */
export async function* queryAuditLogExportRows(
  tx: TransactionSql,
  schoolId: string,
  filter: ResolvedAuditLogFilter,
  batchSize = 10_000,
): AsyncGenerator<AuditLogEntry> {
  let afterCreated: Date | null = null;
  let afterId: string | null = null;
  const targetTables = auditTargetTables(filter);
  for (;;) {
    const rows: AuditLogEntry[] = await tx<AuditLogEntry[]>`
      SELECT ${tx.unsafe(AUDIT_LOG_SELECT)}
      FROM app.audit_logs AS l
      LEFT JOIN app.users AS u
        ON u.id = l.actor_id AND u.school_id = l.school_id
      WHERE l.school_id = ${schoolId}::uuid
        AND l.created_at >= ${filter.from}::timestamptz
        AND l.created_at < ${filter.to}::timestamptz
        AND (${afterCreated}::timestamptz IS NULL
          OR (l.created_at, l.id) > (${afterCreated}::timestamptz, ${afterId}::uuid))
        AND (${filter.actorId ?? null}::uuid IS NULL OR l.actor_id = ${filter.actorId ?? null}::uuid)
        AND (${filter.action ?? null}::text IS NULL OR l.action::text = ${filter.action ?? null}::text)
        AND (${filter.targetTable ?? null}::text IS NULL OR l.target_table = ${filter.targetTable ?? null}::text)
        AND (${targetTables}::text[] IS NULL OR l.target_table = ANY(${targetTables}::text[]))
        AND (${filter.targetId ?? null}::uuid IS NULL OR l.target_id = ${filter.targetId ?? null}::uuid)
      ORDER BY l.created_at ASC, l.id ASC
      LIMIT ${batchSize}
    `;
    if (rows.length === 0) return;
    for (const row of rows) yield row;
    const last = rows.at(-1)!;
    afterCreated = last.created_at;
    afterId = last.id;
    if (rows.length < batchSize) return;
  }
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export const AUDIT_LOG_CSV_HEADER = [
  "created_at",
  "action",
  "actor_id",
  "actor_name",
  "actor_email",
  "target_table",
  "target_id",
  "client_ip",
  "user_agent",
  "request_id",
  "old_values",
  "new_values",
] as const;

/** One CSV data line (no trailing CRLF) for an audit entry. */
export function auditLogEntryToCsv(row: AuditLogEntry): string {
  const values = [
    row.created_at.toISOString(),
    row.action,
    row.actor_id ?? "",
    row.actor_name ?? "",
    row.actor_email ?? "",
    row.target_table,
    row.target_id,
    row.client_ip ?? "",
    row.user_agent ?? "",
    row.request_id ?? "",
    row.old_values === null ? "" : JSON.stringify(row.old_values),
    row.new_values === null ? "" : JSON.stringify(row.new_values),
  ];
  return values.map(csvCell).join(",");
}

export function auditLogCsvHeader(): string {
  return [...AUDIT_LOG_CSV_HEADER].map(csvCell).join(",");
}

// ---------------------------------------------------------------------------
// Stored export parameters
// ---------------------------------------------------------------------------

/**
 * The resolved filter the API persists into app.audit_export_jobs.parameters at enqueue time, and
 * the worker parses back at claim time. The queue payload deliberately carries no filter — the job
 * row is the source of truth (the same rule the finance export follows), and the schema keeps the
 * two sides from drifting on the stored shape.
 */
export const auditExportParametersSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    actorId: z.string().uuid().optional(),
    action: auditActionSchema.optional(),
    targetTable: z.string().max(63).optional(),
    targetId: z.string().uuid().optional(),
    scope: z.enum(AUDIT_LOG_SCOPES).optional(),
    area: z.enum(FINANCE_AUDIT_AREA_KEYS).optional(),
  })
  .strict();

export type AuditExportParameters = z.infer<typeof auditExportParametersSchema>;

// ---------------------------------------------------------------------------
// Job payload
// ---------------------------------------------------------------------------

/**
 * The BullMQ payload the API enqueues for an audit-log export. Carries only the durable job
 * identity (ReportJobContext); the filter lives in the job row's `parameters`, which the store
 * reads at claim time — the same "the queue payload must not be the source of truth" rule the
 * finance export follows.
 */
export const auditExportJobDataSchema = z
  .object({
    version: z.literal(1),
    jobId: z.string().uuid(),
    schoolId: z.string().uuid(),
    requestedByUserId: z.string().uuid(),
  })
  .strict();

export type AuditExportJobData = z.infer<typeof auditExportJobDataSchema>;

export const auditExportFileFormatSchema = z.literal("csv");
export type AuditExportFileFormat = z.infer<typeof auditExportFileFormatSchema>;
