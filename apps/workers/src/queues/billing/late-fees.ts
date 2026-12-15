/**
 * The daily late-fee run (000300).
 *
 * For every school with late fees on, asks `planLateFees` (@studafy/billing, the same decision the
 * officer's preview shows) what is late past its grace days today, and raises one separate,
 * submitted ERPNext Sales Invoice "Late fee / غرامة تأخير" per charge against the student's own
 * Customer. From then on it is an ordinary invoice: the invoice webhook projects it, tells the
 * parents, queues it for e-invoicing, and it counts in balances and the overdue list.
 *
 * Never charges twice. Each charge has an idempotency key (uuid v5 of the school, the late item and
 * the period) that is both the unique key of `app.late_fee_charges` and the invoice's
 * `custom_studafy_idempotency_key` in ERPNext (unique there too). A charge is serialized on an
 * advisory lock; an invoice an earlier attempt created but never recorded is found by its key and
 * adopted rather than raised again.
 */

import { loadLateFeeInputs, planLateFees, type PlannedLateFee } from "@studafy/billing";
import { v5 as uuidv5 } from "uuid";

import { emitAuditLog } from "../../db/audit";
import { withSystemTenantTx } from "../../db/tenant-tx";

import { resolveSchoolCredentials } from "./credential-resolver";
import { ErpNextClient } from "./erpnext-client";
import {
  findInvoiceByKey,
  INVOICE_IDEMPOTENCY_FIELD,
  projectToCache,
  type ErpNextSalesInvoiceDoc,
} from "./invoice.service";
import { ensureStudentCustomer, loadStudentCustomerIdentity } from "./student-customer";

import type { Sql } from "postgres";

/** The Fee Category (and so the ERPNext Item) every late fee is billed as. */
export const LATE_FEE_CATEGORY = "Late fee";
/** What the invoice line says, in both of the school's languages. */
export const LATE_FEE_LINE_NAME = "Late fee / غرامة تأخير";

const NAMESPACE = "1b671a64-40d5-491e-99b0-da01ff1f3341";
const SALES_INVOICE_PATH = "/api/resource/Sales%20Invoice";

export interface LateFeeLogger {
  info(fields: Record<string, unknown>, msg: string): void;
  warn(fields: Record<string, unknown>, msg: string): void;
  error(fields: Record<string, unknown>, msg: string): void;
}

export interface LateFeeRunResult {
  schools: number;
  charged: number;
  alreadyCharged: number;
  skipped: number;
  failed: { schoolId: string; sourceItem: string; error: string }[];
}

export function lateFeeIdempotencyKey(
  schoolId: string,
  sourceItem: string,
  period: string,
): string {
  return uuidv5(`late-fee:${schoolId}:${sourceItem}:${period}`, NAMESPACE);
}

/**
 * Make sure the school's ERPNext site has the "Late fee" Fee Category (ERPNext's Education app
 * creates the Item of the same name with it). Idempotent; provision.py's ensure_late_fee_category
 * does the same at setup.
 */
export async function ensureLateFeeCategory(client: ErpNextClient): Promise<void> {
  const path = `/api/resource/Fee%20Category/${encodeURIComponent(LATE_FEE_CATEGORY)}`;
  try {
    await client.get(path);
    return;
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
  try {
    await client.post("/api/resource/Fee%20Category", {
      category_name: LATE_FEE_CATEGORY,
      description: LATE_FEE_LINE_NAME,
    });
  } catch (error) {
    if ((error as { status?: number }).status !== 409) throw error;
  }
}

/** Charge one planned late fee. Returns whether it was new. */
async function chargeLateFee(
  sql: Sql,
  schoolId: string,
  charge: PlannedLateFee,
  currencyCode: string,
  minorUnit: number,
  today: string,
  env: { baseUrl: string | undefined; apiKey: string | undefined },
): Promise<"charged" | "already_charged"> {
  const key = lateFeeIdempotencyKey(schoolId, charge.source_item, charge.period);
  return withSystemTenantTx(sql, { schoolId }, async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-invoice:${key}`}, 0))`;
    const [recorded] = await tx<{ id: string }[]>`
      SELECT id FROM app.late_fee_charges
      WHERE school_id = ${schoolId}::uuid AND idempotency_key = ${key}::uuid
    `;
    if (recorded) return "already_charged";

    const client = new ErpNextClient(
      await resolveSchoolCredentials(tx, schoolId, env.baseUrl, env.apiKey),
    );
    const amount = Number(charge.amount_minor) / 10 ** minorUnit;
    const periodLabel = charge.period === "once" ? "" : ` (${charge.period})`;

    let doc = await findInvoiceByKey(client, key);
    if (!doc) {
      await ensureLateFeeCategory(client);
      const student = await loadStudentCustomerIdentity(tx, schoolId, charge.student_id);
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`erpnext-customer:${schoolId}:${charge.student_id}`}, 0))`;
      await ensureStudentCustomer(client, student);
      const response = await client.post<{ data: ErpNextSalesInvoiceDoc }>(SALES_INVOICE_PATH, {
        customer: student.admissionNumber,
        currency: currencyCode,
        posting_date: today,
        due_date: today,
        disable_rounded_total: 1,
        custom_school_id: schoolId,
        [INVOICE_IDEMPOTENCY_FIELD]: key,
        remarks: `${LATE_FEE_LINE_NAME}: ${charge.source_item}${periodLabel}`,
        items: [
          {
            item_code: LATE_FEE_CATEGORY,
            item_name: LATE_FEE_LINE_NAME,
            description: `${LATE_FEE_LINE_NAME} - ${charge.source_item}${periodLabel}`,
            qty: 1,
            rate: amount,
          },
        ],
        docstatus: 1,
      });
      doc = response.data.data;
    } else if (doc.docstatus === 0 && doc.name) {
      // An earlier attempt stopped at the draft: submit it.
      const response = await client.put<{ data: ErpNextSalesInvoiceDoc }>(
        `${SALES_INVOICE_PATH}/${encodeURIComponent(doc.name)}`,
        { docstatus: 1 },
      );
      doc = response.data.data;
    }

    const cached = await projectToCache(tx, schoolId, doc, {
      studentId: charge.student_id,
      currencyCode,
      idempotencyKey: key,
    });
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.late_fee_charges (
        school_id, student_id, source_invoice, source_item, period, idempotency_key,
        overdue_amount_minor, amount_minor, currency_id, due_date, charged_on, erpnext_invoice
      ) VALUES (
        ${schoolId}::uuid, ${charge.student_id}::uuid, ${charge.source_invoice}, ${charge.source_item},
        ${charge.period}, ${key}::uuid, ${charge.overdue_minor.toString()}::bigint,
        ${charge.amount_minor.toString()}::bigint, ${charge.currency_id}::uuid, ${charge.due_date}::date,
        ${today}::date, ${cached.erpnext_docname}
      )
      RETURNING id
    `;
    await emitAuditLog(tx, {
      action: "insert",
      targetTable: "late_fee_charges",
      targetId: row!.id,
      oldValues: null,
      newValues: {
        source_item: charge.source_item,
        period: charge.period,
        amount_minor: charge.amount_minor.toString(),
        erpnext_invoice: cached.erpnext_docname,
      },
    });
    return "charged";
  });
}

/**
 * Run late fees for every school (or `schoolIds`). One school's or one charge's failure is logged
 * and counted, never stops the rest; the next run retries it under the same key.
 */
export async function runLateFees(
  sql: Sql,
  env: { baseUrl: string | undefined; apiKey: string | undefined },
  log: LateFeeLogger,
  options: { schoolIds?: readonly string[] } = {},
): Promise<LateFeeRunResult> {
  const result: LateFeeRunResult = {
    schools: 0,
    charged: 0,
    alreadyCharged: 0,
    skipped: 0,
    failed: [],
  };
  const schools = await sql<{ id: string }[]>`SELECT id::text AS id FROM app.schools ORDER BY id`;
  for (const { id: schoolId } of schools) {
    if (options.schoolIds && !options.schoolIds.includes(schoolId)) continue;
    let planned;
    try {
      planned = await withSystemTenantTx(sql, { schoolId }, async (tx) => {
        const inputs = await loadLateFeeInputs(tx, schoolId);
        return inputs.rule?.is_enabled ? { inputs, plan: planLateFees(inputs) } : null;
      });
    } catch (err) {
      log.error({ err, school_id: schoolId }, "late fees: could not plan");
      result.failed.push({ schoolId, sourceItem: "", error: (err as Error).message });
      continue;
    }
    if (!planned) continue;
    result.schools += 1;
    result.skipped += planned.plan.skipped.length;
    const rule = planned.inputs.rule!;
    for (const charge of planned.plan.charges) {
      try {
        const outcome = await chargeLateFee(
          sql,
          schoolId,
          charge,
          rule.currency_code,
          rule.minor_unit,
          planned.inputs.today,
          env,
        );
        if (outcome === "charged") result.charged += 1;
        else result.alreadyCharged += 1;
      } catch (err) {
        log.error(
          { err, school_id: schoolId, source_item: charge.source_item, period: charge.period },
          "late fee could not be charged",
        );
        result.failed.push({
          schoolId,
          sourceItem: charge.source_item,
          error: (err as Error).message,
        });
      }
    }
  }
  log.info({ ...result, failed: result.failed.length }, "late fees run complete");
  return result;
}
