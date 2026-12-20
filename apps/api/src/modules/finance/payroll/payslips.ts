/**
 * Payslips: the run lines finance prints, and each member of staff's own, read-only.
 *
 * A member of staff sees only their own lines, and only when the school's payslip settings
 * (payslip-settings.ts, 000302) allow: by default once the month is paid, or once it is approved, or
 * never. A draft is never shown: it is still being worked on. The database enforces the first half
 * too (000296: a staff member's SELECT on app.payroll_run_lines is limited to their own rows).
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";

import { payslipLocale } from "./payslip-render";
import { getPayslipSettings, staffVisibleStatuses } from "./payslip-settings";
import { lineView, loadLines, type LineView, type RunStatus } from "./runs";

import type { PayslipDocument, PayslipLocale, PayslipPage } from "./payslip-render";
import type { PayslipSettings, PayslipVisibility } from "./payslip-settings";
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

export interface OwnPayslipList {
  payslips: OwnPayslipSummary[];
  /** When the school shows payslips to staff, so an empty list can say why. */
  visibility: PayslipVisibility;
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

async function visibleStatuses(tx: TransactionSql, schoolId: string) {
  const settings = await getPayslipSettings(tx, schoolId);
  return { settings, statuses: staffVisibleStatuses(settings.staff_visibility) };
}

export async function listOwnPayslips(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
): Promise<OwnPayslipList> {
  const { settings, statuses } = await visibleStatuses(tx, schoolId);
  const visibility = settings.staff_visibility;
  if (statuses.length === 0) return { payslips: [], visibility };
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
      AND r.status = ANY(${statuses}::text[])
    ORDER BY r.period_month DESC
  `;
  return {
    payslips: rows.map((row) => ({
      ...row,
      gross_minor: Number(row.gross_minor),
      deductions_minor: Number(row.deductions_minor),
      net_minor: Number(row.net_minor),
    })),
    visibility,
  };
}

interface OwnPayslipRow extends OwnPayslip {
  currency_id: string;
}

async function loadOwnPayslip(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  lineId: string,
  statuses: RunStatus[],
): Promise<OwnPayslipRow> {
  if (statuses.length === 0) throw payslipNotFound();
  const [row] = await tx<
    (Parameters<typeof lineView>[0] & {
      period: string;
      status: RunStatus;
      currency: string;
      currency_id: string;
      currency_minor_unit: number;
      paid_on: string | null;
    })[]
  >`
    SELECT l.id, l.run_id, l.profile_id, l.user_id, l.employee_number, l.staff_name,
           l.staff_name_ar, l.nationality, l.bank_name, l.iban, l.days_in_period, l.days_paid,
           l.days_paid_overridden, l.adjustments, l.earnings, l.deductions,
           l.employer_contributions, l.insurable_minor::text AS insurable_minor,
           l.gross_minor::text AS gross_minor, l.deductions_minor::text AS deductions_minor,
           l.net_minor::text AS net_minor, l.employer_minor::text AS employer_minor,
           to_char(r.period_month, 'YYYY-MM') AS period, r.status, c.code AS currency,
           r.currency_id, c.minor_unit AS currency_minor_unit, r.paid_on::text AS paid_on
    FROM app.payroll_run_lines AS l
    JOIN app.payroll_runs AS r ON r.id = l.run_id AND r.school_id = l.school_id
    JOIN app.currencies AS c ON c.id = r.currency_id
    WHERE l.school_id = ${schoolId}::uuid
      AND l.user_id = ${userId}::uuid
      AND l.id = ${lineId}::uuid
      AND r.status = ANY(${statuses}::text[])
  `;
  if (!row) throw payslipNotFound();
  const { period, status, currency, currency_id, currency_minor_unit, paid_on, ...line } = row;
  return {
    ...lineView(line),
    period,
    status,
    currency,
    currency_id,
    currency_minor_unit,
    paid_on,
  };
}

/** One of the caller's own payslips; one the school's settings do not show answers 404. */
export async function getOwnPayslip(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  lineId: string,
): Promise<OwnPayslip> {
  const { statuses } = await visibleStatuses(tx, schoolId);
  const { currency_id: _currencyId, ...payslip } = await loadOwnPayslip(
    tx,
    schoolId,
    userId,
    lineId,
    statuses,
  );
  return payslip;
}

async function schoolName(tx: TransactionSql, schoolId: string): Promise<string> {
  const [row] = await tx<{ name: string }[]>`
    SELECT name FROM app.schools WHERE id = ${schoolId}::uuid
  `;
  return row?.name ?? "";
}

type YearToDate = NonNullable<PayslipPage["yearToDate"]>;

/**
 * Each profile's totals for the earlier months of the same calendar year, in the run's currency,
 * from runs in `statuses` (never this run, a draft or a cancelled one). The caller adds the month
 * being printed.
 */
async function earlierInYear(
  tx: TransactionSql,
  schoolId: string,
  run: { id: string; period: string; currencyId: string },
  profileIds: string[],
  statuses: RunStatus[],
): Promise<Map<string, YearToDate>> {
  const rows = await tx<{ profile_id: string; gross: string; deductions: string; net: string }[]>`
    SELECT l.profile_id, sum(l.gross_minor)::text AS gross,
           sum(l.deductions_minor)::text AS deductions, sum(l.net_minor)::text AS net
    FROM app.payroll_run_lines AS l
    JOIN app.payroll_runs AS r ON r.id = l.run_id AND r.school_id = l.school_id
    WHERE l.school_id = ${schoolId}::uuid
      AND l.profile_id = ANY(${profileIds}::uuid[])
      AND r.id <> ${run.id}::uuid
      AND r.status = ANY(${statuses}::text[])
      AND r.currency_id = ${run.currencyId}::uuid
      AND r.period_month >= date_trunc('year', ${`${run.period}-01`}::date)
      AND r.period_month < ${`${run.period}-01`}::date
    GROUP BY l.profile_id
  `;
  return new Map(
    rows.map((row) => [
      row.profile_id,
      {
        grossMinor: Number(row.gross),
        deductionsMinor: Number(row.deductions),
        netMinor: Number(row.net),
      },
    ]),
  );
}

/**
 * The name a payslip prints. Someone with no account may have an Arabic name of their own (000309):
 * an Arabic payslip prints it, a bilingual one both.
 */
function printedName(line: LineView, locale: PayslipLocale): string {
  const arabic = line.staff_name_ar;
  if (!arabic || arabic === line.staff_name) return line.staff_name;
  if (locale === "ar") return arabic;
  if (locale === "bilingual") return `${line.staff_name} / ${arabic}`;
  return line.staff_name;
}

function pageOf(
  line: LineView,
  locale: PayslipLocale,
  earlier?: Map<string, YearToDate>,
): PayslipPage {
  const before = earlier?.get(line.profile_id);
  return {
    staffName: printedName(line, locale),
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
    yearToDate: earlier
      ? {
          grossMinor: (before?.grossMinor ?? 0) + line.gross_minor,
          deductionsMinor: (before?.deductionsMinor ?? 0) + line.deductions_minor,
          netMinor: (before?.netMinor ?? 0) + line.net_minor,
        }
      : null,
  };
}

function printOptions(settings: PayslipSettings): PayslipDocument["options"] {
  return {
    showEmployerContributions: settings.show_employer_contributions,
    showBankDetails: settings.show_bank_details,
    showYearToDate: settings.show_year_to_date,
    footerNote: settings.footer_note,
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
      currency_id: string;
      minor_unit: number;
      paid_on: string | null;
    }[]
  >`
    SELECT to_char(r.period_month, 'YYYY-MM') AS period, r.status, c.code AS currency,
           r.currency_id, c.minor_unit, r.paid_on::text AS paid_on
    FROM app.payroll_runs AS r
    JOIN app.currencies AS c ON c.id = r.currency_id
    WHERE r.school_id = ${schoolId}::uuid AND r.id = ${runId}::uuid
  `;
  if (!run) {
    throw new CodedHttpException(404, ERROR_CODES.PAYROLL_RUN_NOT_FOUND, "Payroll run not found");
  }
  const lines = await loadLines(tx, schoolId, runId, lineIds);
  if (lineIds && lines.length === 0) throw payslipNotFound();
  const settings = await getPayslipSettings(tx, schoolId);
  const earlier = settings.show_year_to_date
    ? await earlierInYear(
        tx,
        schoolId,
        { id: runId, period: run.period, currencyId: run.currency_id },
        lines.map((line) => line.profile_id),
        ["approved", "paid"],
      )
    : undefined;
  const documentLocale = payslipLocale(settings.language, locale);
  return {
    locale: documentLocale,
    options: printOptions(settings),
    schoolName: await schoolName(tx, schoolId),
    period: run.period,
    status: run.status,
    paidOn: run.paid_on,
    currency: run.currency,
    minorUnit: run.minor_unit,
    pages: lines.map((line) => pageOf(line, documentLocale, earlier)),
    generatedAt: new Date(),
  };
}

/** A member of staff's own payslip, as a one-page document, if the school's settings show it. */
export async function loadOwnPayslipDocument(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  lineId: string,
  locale: "en" | "ar",
): Promise<PayslipDocument> {
  const { settings, statuses } = await visibleStatuses(tx, schoolId);
  const slip = await loadOwnPayslip(tx, schoolId, userId, lineId, statuses);
  // Year to date from the months this person can see too, so the figure adds up to their list.
  const earlier = settings.show_year_to_date
    ? await earlierInYear(
        tx,
        schoolId,
        { id: slip.run_id, period: slip.period, currencyId: slip.currency_id },
        [slip.profile_id],
        statuses,
      )
    : undefined;
  const documentLocale = payslipLocale(settings.language, locale);
  return {
    locale: documentLocale,
    options: printOptions(settings),
    schoolName: await schoolName(tx, schoolId),
    period: slip.period,
    status: slip.status,
    paidOn: slip.paid_on,
    currency: slip.currency,
    minorUnit: slip.currency_minor_unit,
    pages: [pageOf(slip, documentLocale, earlier)],
    generatedAt: new Date(),
  };
}
