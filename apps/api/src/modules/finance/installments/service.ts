/**
 * A student's instalments, read from `app.installment_cache`. The rows are written by
 * `projectInvoiceInstalments` (`@studafy/billing`) from the payment schedule of the student's
 * invoices: by the invoice worker when it raises one on a plan, and by every re-projection of an
 * invoice here (its webhook, the re-read after a payment or a credit note, the daily reconciliation).
 */

import { formatMinorUnits } from "../currency";

import type { TransactionSql } from "postgres";

export interface InstallmentRow {
  id: string;
  school_id: string;
  erpnext_fee_schedule_id: string;
  student_id: string;
  fee_structure_id: string | null;
  due_date: string;
  total_amount: string;
  paid_amount: string;
  outstanding_amount: string;
  total_amount_minor: number;
  paid_amount_minor: number;
  outstanding_amount_minor: number;
  currency: string;
  currency_minor_unit: number;
  status: string;
  synced_at: string;
}

export interface ListInstallmentsParams {
  status?: string;
  dueDateFrom?: string;
  dueDateTo?: string;
  limit: number;
  offset: number;
}

const CACHE_COLUMNS = `
  fsc.id,
  fsc.school_id,
  fsc.erpnext_fee_schedule_id,
  fsc.student_id,
  fsc.fee_structure_id,
  fsc.due_date::text AS due_date,
  fsc.total_amount_minor,
  fsc.paid_amount_minor,
  fsc.outstanding_amount_minor,
  fsc.status,
  fsc.synced_at,
  c.code AS currency,
  c.minor_unit AS currency_minor_unit
`;

function parseCacheRow(row: Record<string, unknown>): InstallmentRow {
  const minorUnit = row.currency_minor_unit as number;

  return {
    id: row.id as string,
    school_id: row.school_id as string,
    erpnext_fee_schedule_id: row.erpnext_fee_schedule_id as string,
    student_id: row.student_id as string,
    fee_structure_id: row.fee_structure_id as string | null,
    due_date: row.due_date as string,
    total_amount: formatMinorUnits(BigInt(row.total_amount_minor as string | number), minorUnit),
    paid_amount: formatMinorUnits(BigInt(row.paid_amount_minor as string | number), minorUnit),
    outstanding_amount: formatMinorUnits(
      BigInt(row.outstanding_amount_minor as string | number),
      minorUnit,
    ),
    total_amount_minor: Number(row.total_amount_minor),
    paid_amount_minor: Number(row.paid_amount_minor),
    outstanding_amount_minor: Number(row.outstanding_amount_minor),
    currency: row.currency as string,
    currency_minor_unit: minorUnit,
    status: row.status as string,
    synced_at: (row.synced_at as Date).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listInstallments(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
  params: ListInstallmentsParams,
): Promise<{ rows: InstallmentRow[]; total: number }> {
  const conditions = tx`fsc.school_id = ${schoolId}::uuid AND fsc.student_id = ${studentId}::uuid`;
  const statusFilter = params.status ? tx` AND fsc.status = ${params.status}` : tx``;
  const dateFromFilter = params.dueDateFrom
    ? tx` AND fsc.due_date >= ${params.dueDateFrom}::date`
    : tx``;
  const dateToFilter = params.dueDateTo ? tx` AND fsc.due_date <= ${params.dueDateTo}::date` : tx``;

  const [rows, [count]] = await Promise.all([
    tx<Record<string, unknown>[]>`
      SELECT ${tx.unsafe(CACHE_COLUMNS)}
      FROM app.installment_cache AS fsc
      JOIN app.currencies AS c ON c.id = fsc.currency_id
      WHERE ${conditions}${statusFilter}${dateFromFilter}${dateToFilter}
      ORDER BY fsc.due_date ASC, fsc.erpnext_fee_schedule_id
      LIMIT ${params.limit} OFFSET ${params.offset}
    `,
    tx<{ total: number }[]>`
      SELECT count(*)::int AS total
      FROM app.installment_cache AS fsc
      WHERE ${conditions}${statusFilter}${dateFromFilter}${dateToFilter}
    `,
  ]);

  return { rows: rows.map(parseCacheRow), total: count?.total ?? 0 };
}
