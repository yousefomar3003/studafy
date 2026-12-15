/**
 * Payslips: the run lines finance prints, and each member of staff's own, read-only.
 *
 * A member of staff sees only their own lines, and only in approved or paid runs: a draft is still
 * being worked on. The database enforces the first half too (000296: a staff member's SELECT on
 * app.payroll_run_lines is limited to their own rows).
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";

import { lineView, loadLines, type LineView, type RunStatus } from "./runs";

import type { PayslipDocument } from "./payslip-render";
import type { TransactionSql } from "postgres";

export interface OwnPayslipSummary {
  id: string;
  run_id: string;
  period: string;
  status: RunStatus;
  currency: string;
  currency_minor_unit: number;
  gross_minor: number;
  deductions_minor: number;
  net_minor: number;
  paid_on: string | null;
}

export interface OwnPayslip extends LineView {
  period: string;
  status: RunStatus;
  currency: string;
  currency_minor_unit: number;
  paid_on: string | null;
}

function payslipNotFound(): CodedHttpException {
  return new CodedHttpException(404, ERROR_CODES.PAYROLL_PAYSLIP_NOT_FOUND, "Payslip not found");
}

export async function listOwnPayslips(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
): Promise<OwnPayslipSummary[]> {
  const rows = await tx<
    (Omit<OwnPayslipSummary, "gross_minor" | "deductions_minor" | "net_minor"> & {
      gross_minor: string;
      deductions_minor: string;
      net_minor: string;
    })[]
  >`
    SELECT l.id, l.run_id, to_char(r.period_month, 'YYYY-MM') AS period, r.status,
           c.code AS currency, c.minor_unit AS currency_minor_unit,
           l.gross_minor::text AS gross_minor, l.deductions_minor::text AS deductions_minor,
           l.net_minor::text AS net_minor, r.paid_on::text AS paid_on
    FROM app.payroll_run_lines AS l
    JOIN app.payroll_runs AS r ON r.id = l.run_id AND r.school_id = l.school_id
    JOIN app.currencies AS c ON c.id = r.currency_id
    WHERE l.school_id = ${schoolId}::uuid
      AND l.user_id = ${userId}::uuid
      AND r.status IN ('approved', 'paid')
    ORDER BY r.period_month DESC
  `;
  return rows.map((row) => ({
    ...row,
    gross_minor: Number(row.gross_minor),
    deductions_minor: Number(row.deductions_minor),
    net_minor: Number(row.net_minor),
  }));
}

export async function getOwnPayslip(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  lineId: string,
): Promise<OwnPayslip> {
  const [row] = await tx<
    (Parameters<typeof lineView>[0] & {
      period: string;
      status: RunStatus;
      currency: string;
      currency_minor_unit: number;
      paid_on: string | null;
    })[]
  >`
    SELECT l.id, l.run_id, l.profile_id, l.user_id, l.employee_number, l.staff_name,
           l.nationality, l.bank_name, l.iban, l.days_in_period, l.days_paid,
           l.days_paid_overridden, l.adjustments, l.earnings, l.deductions,
           l.employer_contributions, l.insurable_minor::text AS insurable_minor,
           l.gross_minor::text AS gross_minor, l.deductions_minor::text AS deductions_minor,
           l.net_minor::text AS net_minor, l.employer_minor::text AS employer_minor,
           to_char(r.period_month, 'YYYY-MM') AS period, r.status, c.code AS currency,
           c.minor_unit AS currency_minor_unit, r.paid_on::text AS paid_on
    FROM app.payroll_run_lines AS l
    JOIN app.payroll_runs AS r ON r.id = l.run_id AND r.school_id = l.school_id
    JOIN app.currencies AS c ON c.id = r.currency_id
    WHERE l.school_id = ${schoolId}::uuid
      AND l.user_id = ${userId}::uuid
      AND l.id = ${lineId}::uuid
      AND r.status IN ('approved', 'paid')
  `;
  if (!row) throw payslipNotFound();
  const { period, status, currency, currency_minor_unit, paid_on, ...line } = row;
  return { ...lineView(line), period, status, currency, currency_minor_unit, paid_on };
}

async function schoolName(tx: TransactionSql, schoolId: string): Promise<string> {
  const [row] = await tx<{ name: string }[]>`
    SELECT name FROM app.schools WHERE id = ${schoolId}::uuid
  `;
  return row?.name ?? "";
}

function pageOf(line: LineView): PayslipDocument["pages"][number] {
  return {
    staffName: line.staff_name,
    employeeNumber: line.employee_number,
    bankName: line.bank_name,
    iban: line.iban,
    daysInPeriod: line.days_in_period,
    daysPaid: line.days_paid,
    earnings: line.earnings,
    deductions: line.deductions,
    employerContributions: line.employer_contributions,
    grossMinor: line.gross_minor,
    deductionsMinor: line.deductions_minor,
    netMinor: line.net_minor,
    employerMinor: line.employer_minor,
  };
}

/** A run's payslips for finance to print: every line, or the ones named. */
export async function loadRunPayslips(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
  lineIds: string[] | undefined,
  locale: "en" | "ar",
): Promise<PayslipDocument> {
  const [run] = await tx<
    {
      period: string;
      status: RunStatus;
      currency: string;
      minor_unit: number;
      paid_on: string | null;
    }[]
  >`
    SELECT to_char(r.period_month, 'YYYY-MM') AS period, r.status, c.code AS currency,
           c.minor_unit, r.paid_on::text AS paid_on
    FROM app.payroll_runs AS r
    JOIN app.currencies AS c ON c.id = r.currency_id
    WHERE r.school_id = ${schoolId}::uuid AND r.id = ${runId}::uuid
  `;
  if (!run) {
    throw new CodedHttpException(404, ERROR_CODES.PAYROLL_RUN_NOT_FOUND, "Payroll run not found");
  }
  const lines = await loadLines(tx, schoolId, runId, lineIds);
  if (lineIds && lines.length === 0) throw payslipNotFound();
  return {
    locale,
    schoolName: await schoolName(tx, schoolId),
    period: run.period,
    status: run.status,
    paidOn: run.paid_on,
    currency: run.currency,
    minorUnit: run.minor_unit,
    pages: lines.map(pageOf),
    generatedAt: new Date(),
  };
}

/** A member of staff's own payslip, as a one-page document. */
export async function loadOwnPayslipDocument(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  lineId: string,
  locale: "en" | "ar",
): Promise<PayslipDocument> {
  const slip = await getOwnPayslip(tx, schoolId, userId, lineId);
  return {
    locale,
    schoolName: await schoolName(tx, schoolId),
    period: slip.period,
    status: slip.status,
    paidOn: slip.paid_on,
    currency: slip.currency,
    minorUnit: slip.currency_minor_unit,
    pages: [pageOf(slip)],
    generatedAt: new Date(),
  };
}
