/**
 * Late fees on overdue fees (000300): the school's rule, the students and families it never
 * charges, the preview of tonight's run, the charges report, and waiving a charge.
 *
 * The daily job that charges them is apps/workers late-fees.ts; the preview asks the same
 * `planLateFees` (@studafy/billing) the job does, so what the officer sees is what it charges.
 *
 * A waiver is an ERPNext credit note (a Sales Invoice return against the late fee's invoice, for
 * what it still owes), not a cancellation: once the late fee has been reported to the tax authority
 * (e-invoicing, 000301) only a credit note can reverse it, and a credit note keeps the trail in the
 * ledger either way. A late fee already paid is refunded through the refunds flow instead.
 */

import { loadLateFeeInputs, planLateFees } from "@studafy/billing";
import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { withTenantTx } from "../../../db/tenant-tx";
import { schoolToday } from "../../../lib/school-today";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";
import { translateErpNextError } from "../erpnext-errors";
import { projectInvoiceEntry, type ErpNextSalesInvoice } from "../invoices/projection";
import { withStudentIdentityTx } from "../students/service";

import type {
  AddLateFeeExclusionBody,
  LateFeeCharge,
  LateFeeChargeList,
  LateFeeChargeQuery,
  LateFeePreview,
  LateFeeSettings,
  UpdateLateFeeSettingsBody,
} from "./schemas";
import type { Database } from "../../../db/client";
import type { TenantErpNextFactory } from "../client/tenant-client";
import type { TransactionSql } from "postgres";

const SALES_INVOICE = "/api/resource/Sales%20Invoice";
const MAKE_SALES_RETURN =
  "/api/method/erpnext.accounts.doctype.sales_invoice.sales_invoice.make_sales_return";
/** The Sales Invoice custom field holding the Studafy idempotency key (provision.py). */
const IDEMPOTENCY_FIELD = "custom_studafy_idempotency_key";

const STUDENT_NAME = `coalesce(s.preferred_name, s.first_name) || ' ' || s.last_name`;

function notFound(message: string): CodedHttpException {
  return new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, message);
}

function refused(message: string): CodedHttpException {
  return new CodedHttpException(409, ERROR_CODES.CONFLICT_STATE_MISMATCH, message);
}

// ---------------------------------------------------------------------------------------------------
// Settings and exclusions
// ---------------------------------------------------------------------------------------------------

async function listExclusions(tx: TransactionSql, schoolId: string) {
  const rows = await tx<
    {
      id: string;
      student_id: string | null;
      family_id: string | null;
      name: string;
      reason: string | null;
      created_at: Date;
    }[]
  >`
    SELECT e.id, e.student_id, e.family_id,
           coalesce(${tx.unsafe(STUDENT_NAME)}, f.display_name, '') AS name,
           e.reason, e.created_at
    FROM app.late_fee_exclusions AS e
    LEFT JOIN app.students AS s ON s.id = e.student_id AND s.school_id = e.school_id
    LEFT JOIN app.families AS f ON f.id = e.family_id AND f.school_id = e.school_id
    WHERE e.school_id = ${schoolId}::uuid
    ORDER BY name, e.created_at
  `;
  return rows.map((row) => ({
    ...row,
    kind: row.student_id ? ("student" as const) : ("family" as const),
    created_at: row.created_at.toISOString(),
  }));
}

export async function getLateFeeSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<LateFeeSettings> {
  const [row] = await tx<
    {
      is_enabled: boolean;
      method: "fixed" | "percentage";
      fixed_amount_minor: string | null;
      percentage: string | null;
      currency: string;
      minor_unit: number;
      grace_days: number;
      recurrence: "once" | "monthly";
      max_per_invoice_minor: string | null;
      updated_by: string;
      updated_at: Date;
    }[]
  >`
    SELECT s.is_enabled, s.method, s.fixed_amount_minor::text AS fixed_amount_minor,
           s.percentage::text AS percentage, c.code AS currency, c.minor_unit, s.grace_days,
           s.recurrence, s.max_per_invoice_minor::text AS max_per_invoice_minor, s.updated_by,
           s.updated_at
    FROM app.school_late_fee_settings AS s
    JOIN app.currencies AS c ON c.id = s.currency_id
    WHERE s.school_id = ${schoolId}::uuid
  `;
  const exclusions = await listExclusions(tx, schoolId);
  if (!row) {
    // Unconfigured: off, in the currency the school bills in by default.
    const [school] = await tx<{ code: string | null; minor_unit: number | null }[]>`
      SELECT c.code, c.minor_unit FROM app.schools AS sc
      LEFT JOIN app.currencies AS c ON c.id = sc.default_currency_id
      WHERE sc.id = ${schoolId}::uuid
    `;
    return {
      configured: false,
      is_enabled: false,
      method: "fixed",
      fixed_amount: null,
      percentage: null,
      currency: school?.code ?? null,
      currency_minor_unit: school?.minor_unit ?? null,
      grace_days: 0,
      recurrence: "once",
      max_per_invoice: null,
      exclusions,
      updated_by: null,
      updated_at: null,
    };
  }
  const money = (minor: string | null) =>
    minor === null ? null : formatMinorUnits(BigInt(minor), row.minor_unit);
  return {
    configured: true,
    is_enabled: row.is_enabled,
    method: row.method,
    fixed_amount: money(row.fixed_amount_minor),
    percentage: row.percentage === null ? null : Number(row.percentage),
    currency: row.currency,
    currency_minor_unit: row.minor_unit,
    grace_days: row.grace_days,
    recurrence: row.recurrence,
    max_per_invoice: money(row.max_per_invoice_minor),
    exclusions,
    updated_by: row.updated_by,
    updated_at: row.updated_at.toISOString(),
  };
}

export async function saveLateFeeSettings(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: UpdateLateFeeSettingsBody,
): Promise<void> {
  const currency = await getCurrencyByCode(tx, body.currency);
  if (!currency) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `Unknown currency ${body.currency}`,
    );
  }
  const before = await getLateFeeSettings(tx, schoolId);
  const fixed =
    body.method === "fixed" && body.fixed_amount !== null
      ? toMinorUnits(body.fixed_amount, currency.minorUnit)
      : null;
  const cap =
    body.max_per_invoice === null ? null : toMinorUnits(body.max_per_invoice, currency.minorUnit);
  const percentage = body.method === "percentage" ? body.percentage : null;
  await tx`
    INSERT INTO app.school_late_fee_settings (
      school_id, is_enabled, method, fixed_amount_minor, percentage, currency_id, grace_days,
      recurrence, max_per_invoice_minor, updated_by
    ) VALUES (
      ${schoolId}::uuid, ${body.is_enabled}, ${body.method}, ${fixed === null ? null : fixed.toString()}::bigint,
      ${percentage}, ${currency.id}::uuid, ${body.grace_days}, ${body.recurrence},
      ${cap === null ? null : cap.toString()}::bigint, ${userId}::uuid
    )
    ON CONFLICT (school_id) DO UPDATE SET
      is_enabled = EXCLUDED.is_enabled,
      method = EXCLUDED.method,
      fixed_amount_minor = EXCLUDED.fixed_amount_minor,
      percentage = EXCLUDED.percentage,
      currency_id = EXCLUDED.currency_id,
      grace_days = EXCLUDED.grace_days,
      recurrence = EXCLUDED.recurrence,
      max_per_invoice_minor = EXCLUDED.max_per_invoice_minor,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `;
  await emitAuditLog(tx, {
    action: before.configured ? "update" : "insert",
    targetTable: "school_late_fee_settings",
    targetId: schoolId,
    oldValues: before.configured
      ? {
          is_enabled: before.is_enabled,
          method: before.method,
          fixed_amount: before.fixed_amount,
          percentage: before.percentage,
          grace_days: before.grace_days,
          recurrence: before.recurrence,
          max_per_invoice: before.max_per_invoice,
        }
      : undefined,
    newValues: {
      is_enabled: body.is_enabled,
      method: body.method,
      fixed_amount: body.fixed_amount,
      percentage,
      currency: currency.code,
      grace_days: body.grace_days,
      recurrence: body.recurrence,
      max_per_invoice: body.max_per_invoice,
    },
  });
}

export async function addLateFeeExclusion(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: AddLateFeeExclusionBody,
): Promise<string> {
  // The student or family is checked by its foreign key rather than read first: a finance user
  // cannot see app.students under its role scope (see ../students/service.ts).
  let row: { id: string } | undefined;
  try {
    [row] = await tx<{ id: string }[]>`
      INSERT INTO app.late_fee_exclusions (school_id, student_id, family_id, reason, created_by)
      VALUES (
        ${schoolId}::uuid, ${body.student_id ?? null}::uuid, ${body.family_id ?? null}::uuid,
        ${body.reason ?? null}, ${userId}::uuid
      )
      ON CONFLICT DO NOTHING
      RETURNING id
    `;
  } catch (error) {
    const violation = error as { code?: string; constraint_name?: string };
    if (
      violation?.code === "23503" &&
      violation.constraint_name === "fk_late_fee_exclusions_student"
    ) {
      throw notFound("Student not found");
    }
    if (
      violation?.code === "23503" &&
      violation.constraint_name === "fk_late_fee_exclusions_family"
    ) {
      throw notFound("Family not found");
    }
    throw error;
  }
  if (!row) throw refused("Already excluded from late fees");
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "late_fee_exclusions",
    targetId: row.id,
    newValues: {
      student_id: body.student_id ?? null,
      family_id: body.family_id ?? null,
      reason: body.reason ?? null,
    },
  });
  return row.id;
}

export async function removeLateFeeExclusion(
  tx: TransactionSql,
  schoolId: string,
  exclusionId: string,
): Promise<void> {
  const [row] = await tx<{ student_id: string | null; family_id: string | null }[]>`
    DELETE FROM app.late_fee_exclusions
    WHERE school_id = ${schoolId}::uuid AND id = ${exclusionId}::uuid
    RETURNING student_id, family_id
  `;
  if (!row) throw notFound("Exclusion not found");
  await emitAuditLog(tx, {
    action: "delete",
    targetTable: "late_fee_exclusions",
    targetId: exclusionId,
    oldValues: { student_id: row.student_id, family_id: row.family_id },
  });
}

// ---------------------------------------------------------------------------------------------------
// Preview of tonight's run
// ---------------------------------------------------------------------------------------------------

export async function previewLateFees(
  tx: TransactionSql,
  schoolId: string,
): Promise<LateFeePreview> {
  const inputs = await loadLateFeeInputs(tx, schoolId);
  const rule = inputs.rule;
  if (!rule?.is_enabled) {
    return {
      today: inputs.today,
      is_enabled: false,
      currency: rule?.currency_code ?? null,
      currency_minor_unit: rule?.minor_unit ?? null,
      total_amount: "0",
      charges: [],
      skipped: [],
    };
  }
  const plan = planLateFees(inputs);
  const studentIds = [
    ...new Set([...plan.charges, ...plan.skipped].map((item) => item.student_id)),
  ];
  const students = await tx<{ id: string; name: string; admission_number: string | null }[]>`
    SELECT s.id, ${tx.unsafe(STUDENT_NAME)} AS name, s.admission_number
    FROM app.students AS s
    WHERE s.id = ANY(${studentIds}::uuid[])
  `;
  const byId = new Map(students.map((student) => [student.id, student]));
  const money = (minor: bigint) => formatMinorUnits(minor, rule.minor_unit);
  const item = (
    entry: (typeof plan.charges)[number] | (typeof plan.skipped)[number],
    amount: bigint,
    capped: boolean,
    skip: "excluded" | "currency" | "capped" | null,
  ) => ({
    student_id: entry.student_id,
    student_name: byId.get(entry.student_id)?.name ?? "",
    admission_number: byId.get(entry.student_id)?.admission_number ?? null,
    source_invoice: entry.source_invoice,
    source_item: entry.source_item,
    due_date: entry.due_date,
    period: entry.period,
    overdue_amount: money(entry.overdue_minor),
    amount: money(amount),
    capped,
    skip_reason: skip,
  });
  return {
    today: inputs.today,
    is_enabled: true,
    currency: rule.currency_code,
    currency_minor_unit: rule.minor_unit,
    total_amount: money(plan.charges.reduce((sum, charge) => sum + charge.amount_minor, 0n)),
    charges: plan.charges.map((charge) => item(charge, charge.amount_minor, charge.capped, null)),
    skipped: plan.skipped.map((skip) => item(skip, 0n, false, skip.reason)),
  };
}

// ---------------------------------------------------------------------------------------------------
// The charges (the late fees report)
// ---------------------------------------------------------------------------------------------------

interface ChargeRow {
  id: string;
  student_id: string;
  student_name: string;
  admission_number: string | null;
  source_invoice: string;
  source_item: string;
  period: string;
  due_date: string;
  charged_on: string;
  overdue_amount_minor: string;
  amount_minor: string;
  currency: string;
  minor_unit: number;
  erpnext_invoice: string | null;
  outstanding_minor: string | null;
  status: "charged" | "waived";
  waived_at: Date | null;
  waived_by: string | null;
  waive_reason: string | null;
  waiver_credit_note: string | null;
}

function chargeFilters(tx: TransactionSql, schoolId: string, query: LateFeeChargeQuery) {
  return tx`
    lfc.school_id = ${schoolId}::uuid
    ${query.status ? tx`AND lfc.status = ${query.status}` : tx``}
    ${query.from ? tx`AND lfc.charged_on >= ${query.from}::date` : tx``}
    ${query.to ? tx`AND lfc.charged_on <= ${query.to}::date` : tx``}
    ${query.student_id ? tx`AND lfc.student_id = ${query.student_id}::uuid` : tx``}
  `;
}

function toCharge(row: ChargeRow): LateFeeCharge {
  const money = (minor: string) => formatMinorUnits(BigInt(minor), row.minor_unit);
  return {
    id: row.id,
    student_id: row.student_id,
    student_name: row.student_name,
    admission_number: row.admission_number,
    source_invoice: row.source_invoice,
    source_item: row.source_item,
    period: row.period,
    due_date: row.due_date,
    charged_on: row.charged_on,
    overdue_amount: money(row.overdue_amount_minor),
    amount: money(row.amount_minor),
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    currency_minor_unit: row.minor_unit,
    erpnext_invoice: row.erpnext_invoice,
    outstanding_amount: row.outstanding_minor === null ? null : money(row.outstanding_minor),
    status: row.status,
    waived_at: row.waived_at?.toISOString() ?? null,
    waived_by: row.waived_by,
    waive_reason: row.waive_reason,
    waiver_credit_note: row.waiver_credit_note,
  };
}

async function selectCharges(
  tx: TransactionSql,
  where: ReturnType<typeof chargeFilters>,
  page: { limit: number; offset: number } | null,
): Promise<ChargeRow[]> {
  return tx<ChargeRow[]>`
    SELECT lfc.id, lfc.student_id, ${tx.unsafe(STUDENT_NAME)} AS student_name, s.admission_number,
           lfc.source_invoice, lfc.source_item, lfc.period, lfc.due_date::text AS due_date,
           lfc.charged_on::text AS charged_on, lfc.overdue_amount_minor::text AS overdue_amount_minor,
           lfc.amount_minor::text AS amount_minor, c.code AS currency, c.minor_unit,
           lfc.erpnext_invoice, ic.outstanding_amount_minor::text AS outstanding_minor, lfc.status,
           lfc.waived_at, lfc.waived_by, lfc.waive_reason, lfc.waiver_credit_note
    FROM app.late_fee_charges AS lfc
    JOIN app.students AS s ON s.id = lfc.student_id AND s.school_id = lfc.school_id
    JOIN app.currencies AS c ON c.id = lfc.currency_id
    LEFT JOIN app.invoice_cache AS ic
      ON ic.school_id = lfc.school_id AND ic.erpnext_docname = lfc.erpnext_invoice
    WHERE ${where}
    ORDER BY lfc.charged_on DESC, lfc.created_at DESC, lfc.id
    ${page ? tx`LIMIT ${page.limit} OFFSET ${page.offset}` : tx``}
  `;
}

export async function listLateFeeCharges(
  tx: TransactionSql,
  schoolId: string,
  query: LateFeeChargeQuery,
): Promise<LateFeeChargeList> {
  const where = chargeFilters(tx, schoolId, query);
  const rows = await selectCharges(tx, where, query);
  const [{ total }] = await tx<{ total: number }[]>`
    SELECT count(*)::int AS total FROM app.late_fee_charges AS lfc WHERE ${where}
  `;
  const totals = await tx<
    {
      currency: string;
      minor_unit: number;
      charged_count: number;
      charged_minor: string;
      waived_count: number;
      waived_minor: string;
      outstanding_minor: string;
    }[]
  >`
    SELECT c.code AS currency, c.minor_unit,
           count(*) FILTER (WHERE lfc.status = 'charged')::int AS charged_count,
           coalesce(sum(lfc.amount_minor) FILTER (WHERE lfc.status = 'charged'), 0)::text AS charged_minor,
           count(*) FILTER (WHERE lfc.status = 'waived')::int AS waived_count,
           coalesce(sum(lfc.amount_minor) FILTER (WHERE lfc.status = 'waived'), 0)::text AS waived_minor,
           coalesce(sum(ic.outstanding_amount_minor) FILTER (WHERE lfc.status = 'charged'), 0)::text
             AS outstanding_minor
    FROM app.late_fee_charges AS lfc
    JOIN app.currencies AS c ON c.id = lfc.currency_id
    LEFT JOIN app.invoice_cache AS ic
      ON ic.school_id = lfc.school_id AND ic.erpnext_docname = lfc.erpnext_invoice
    WHERE ${where}
    GROUP BY c.code, c.minor_unit
    ORDER BY c.code
  `;
  return {
    data: rows.map(toCharge),
    total,
    totals: totals.map((row) => ({
      currency: row.currency,
      currency_minor_unit: row.minor_unit,
      charged_count: row.charged_count,
      charged_amount: formatMinorUnits(BigInt(row.charged_minor), row.minor_unit),
      waived_count: row.waived_count,
      waived_amount: formatMinorUnits(BigInt(row.waived_minor), row.minor_unit),
      outstanding_amount: formatMinorUnits(BigInt(row.outstanding_minor), row.minor_unit),
    })),
  };
}

export async function getLateFeeCharge(
  tx: TransactionSql,
  schoolId: string,
  chargeId: string,
): Promise<LateFeeCharge> {
  const [row] = await selectCharges(
    tx,
    tx`lfc.school_id = ${schoolId}::uuid AND lfc.id = ${chargeId}::uuid`,
    null,
  );
  if (!row) throw notFound("Late fee not found");
  return toCharge(row);
}

// ---------------------------------------------------------------------------------------------------
// Waiving a late fee
// ---------------------------------------------------------------------------------------------------

interface ReturnDraft extends Record<string, unknown> {
  items?: { qty?: number; rate?: number; [key: string]: unknown }[];
}

export async function waiveLateFee(
  database: Database,
  erpnextFactory: TenantErpNextFactory,
  context: { schoolId: string; userId: string; requestId?: string },
  chargeId: string,
  reason: string,
): Promise<LateFeeCharge> {
  const { schoolId } = context;
  const waivedId = await withTenantTx(database, context, async (tx) => {
    const [charge] = await tx<
      {
        id: string;
        status: string;
        erpnext_invoice: string | null;
        amount_minor: string;
        minor_unit: number;
      }[]
    >`
      SELECT lfc.id, lfc.status, lfc.erpnext_invoice, lfc.amount_minor::text AS amount_minor,
             c.minor_unit
      FROM app.late_fee_charges AS lfc
      JOIN app.currencies AS c ON c.id = lfc.currency_id
      WHERE lfc.school_id = ${schoolId}::uuid AND lfc.id = ${chargeId}::uuid
      FOR UPDATE OF lfc
    `;
    if (!charge) throw notFound("Late fee not found");
    if (charge.status !== "charged") throw refused("This late fee has already been waived");
    if (!charge.erpnext_invoice) throw refused("This late fee has no invoice to waive");

    const erpnext = await erpnextFactory.forSchool(tx, schoolId);
    const key = `late-fee-waiver:${charge.id}`;
    let creditNote: { name?: string } | undefined;
    try {
      // An earlier attempt may have raised the credit note and lost the answer: adopt it.
      const filters = encodeURIComponent(JSON.stringify([[IDEMPOTENCY_FIELD, "=", key]]));
      const existing = await erpnext.get<{ data: { name: string }[] }>(
        `${SALES_INVOICE}?filters=${filters}&fields=${encodeURIComponent('["name"]')}&limit_page_length=1`,
      );
      creditNote = existing.data.data[0];
      if (!creditNote) {
        const invoice = (
          await erpnext.get<{
            data: ErpNextSalesInvoice & { docstatus?: number; outstanding_amount?: number };
          }>(`${SALES_INVOICE}/${encodeURIComponent(charge.erpnext_invoice)}`)
        ).data.data;
        if (invoice.docstatus !== 1)
          throw refused("The late fee's invoice is not submitted in ERPNext");
        const outstanding = Number(invoice.outstanding_amount ?? 0);
        if (!(outstanding > 0)) {
          throw refused("This late fee has been paid; refund it instead of waiving it");
        }
        const draft = (
          await erpnext.post<{ message: ReturnDraft }>(MAKE_SALES_RETURN, {
            source_name: charge.erpnext_invoice,
          })
        ).data.message;
        // One line (the late fee): credit what is still owed, which is all of it unless part was paid.
        const items = (draft.items ?? [])
          .slice(0, 1)
          .map((item) => ({ ...item, qty: -1, rate: outstanding }));
        const response = await erpnext.post<{ data: { name?: string } }>(SALES_INVOICE, {
          ...draft,
          items,
          posting_date: await schoolToday(tx),
          set_posting_time: 1,
          remarks: `Late fee waived: ${reason}`,
          // Credit the late fee's own invoice (ERPNext 15 otherwise leaves the return with a
          // negative balance of its own and the late fee still owed).
          update_outstanding_for_self: 0,
          [IDEMPOTENCY_FIELD]: key,
          docstatus: 1,
        });
        creditNote = response.data.data;
      }
      // The late fee's invoice now owes less: re-read it into the cache.
      const refreshed = await erpnext.get<{ data: ErpNextSalesInvoice }>(
        `${SALES_INVOICE}/${encodeURIComponent(charge.erpnext_invoice)}`,
      );
      await projectInvoiceEntry(tx, schoolId, refreshed.data.data);
    } catch (error) {
      if (error instanceof CodedHttpException) throw error;
      translateErpNextError(error);
    }
    const creditNoteName = creditNote?.name?.trim();
    if (!creditNoteName) throw refused("ERPNext did not return the credit note");

    await tx`
      UPDATE app.late_fee_charges SET
        status = 'waived', waived_at = CURRENT_TIMESTAMP, waived_by = ${context.userId}::uuid,
        waive_reason = ${reason}, waiver_credit_note = ${creditNoteName}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${charge.id}::uuid
    `;
    await emitAuditLog(tx, {
      action: "update",
      targetTable: "late_fee_charges",
      targetId: charge.id,
      oldValues: { status: "charged" },
      newValues: { status: "waived", reason, waiver_credit_note: creditNoteName },
    });
    return charge.id;
  });
  // Read back as the finance identity: the charge names its student, whom a finance user cannot
  // see under its own role scope.
  return withStudentIdentityTx(database, schoolId, (tx) =>
    getLateFeeCharge(tx, schoolId, waivedId),
  );
}
