/**
 * Monthly payroll runs: draft -> approved -> paid, or cancelled.
 *
 *   - Creating a run for a month fills one line for every active member of staff employed in it,
 *     from the salary in effect on the month's last day (or their last day, if they leave during
 *     it), prorated by days for a joiner or leaver.
 *   - While it is a draft, finance enters each person's one-off amounts for the month (overtime,
 *     bonus, absence, salary advance recovery), may set the days paid by hand, and may recalculate
 *     the run to pick up new staff, salary changes and statutory rule changes.
 *   - Approving posts one ERPNext Journal Entry for the whole run and freezes its lines.
 *     Unapproving (back to draft) or cancelling an approved run cancels that entry; neither is
 *     possible once the run is paid.
 *   - Marking it paid posts a second entry, Payroll Payable against the bank or cash account the
 *     salaries left from (a Bank Entry with the transfer reference, which bank reconciliation
 *     matches like any other).
 *
 * The ERPNext call happens inside the request's transaction, after the run row is locked, as the
 * expense gateway does; a lost response is recovered by the journal's tag (ledger.ts).
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { emitAuditLog } from "../../../middleware/auditEmitter";

import {
  accountsNeeded,
  accrualJournalLines,
  calculateLine,
  daysInMonth,
  defaultDaysPaid,
  ledgerTotals,
  type AdjustmentInput,
  type LineResult,
  type PayItem,
  type PayrollAccountKey,
  type RunLedgerTotals,
} from "./calculate";
import {
  cancelJournal,
  findPayrollAccounts,
  listPaymentAccounts,
  PAYROLL_ACCOUNT_NAMES,
  postJournal,
  requireAccounts,
  resolvePayrollCompany,
  type LedgerAccount,
} from "./ledger";
import { loadStatutoryRules, payrollCurrency } from "./settings";
import {
  loadVersionsById,
  profileUserJoin,
  salaryInputOf,
  staffNameSql,
  versionsInEffect,
} from "./staff";

import type { TenantErpNext } from "../client/tenant-client";
import type { JSONValue, TransactionSql } from "postgres";

export type RunStatus = "draft" | "approved" | "paid" | "cancelled";

export interface RunView {
  id: string;
  period: string;
  status: RunStatus;
  currency: string;
  currency_minor_unit: number;
  posting_date: string;
  employee_count: number;
  gross_minor: number;
  deductions_minor: number;
  net_minor: number;
  employer_minor: number;
  erpnext_accrual_entry: string | null;
  erpnext_payment_entry: string | null;
  payment_account: string | null;
  payment_reference: string | null;
  paid_on: string | null;
  notes: string | null;
  created_at: string;
  approved_at: string | null;
  approved_by_name: string | null;
  paid_at: string | null;
  paid_by_name: string | null;
  cancelled_at: string | null;
}

export interface LineView {
  id: string;
  run_id: string;
  profile_id: string;
  /** NULL for someone with no Studafy account (000309): their payslip is printed, not shown. */
  user_id: string | null;
  employee_number: string;
  staff_name: string;
  /** The Arabic name of someone with no account, for an Arabic payslip; NULL otherwise. */
  staff_name_ar: string | null;
  nationality: string | null;
  bank_name: string | null;
  iban: string | null;
  days_in_period: number;
  days_paid: number;
  days_paid_overridden: boolean;
  adjustments: AdjustmentInput[];
  earnings: PayItem[];
  deductions: PayItem[];
  employer_contributions: PayItem[];
  insurable_minor: number;
  gross_minor: number;
  deductions_minor: number;
  net_minor: number;
  employer_minor: number;
}

export interface JournalPreviewLine {
  key: PayrollAccountKey;
  account_name: string;
  debit_minor: number;
  credit_minor: number;
}

export interface RunDetail extends RunView {
  lines: LineView[];
  journal: JournalPreviewLine[];
}

export interface UpdateLineBody {
  adjustments?: AdjustmentInput[];
  /** A number sets the days paid by hand; null goes back to the start and end dates. */
  days_paid?: number | null;
}

export interface PayRunBody {
  paid_on: string;
  payment_account?: string;
  reference?: string;
}

function runNotFound(): CodedHttpException {
  return new CodedHttpException(404, ERROR_CODES.PAYROLL_RUN_NOT_FOUND, "Payroll run not found");
}

function wrongState(message: string): CodedHttpException {
  return new CodedHttpException(409, ERROR_CODES.CONFLICT_STATE_MISMATCH, message);
}

const RUN_COLUMNS = `
  r.id, to_char(r.period_month, 'YYYY-MM') AS period, r.status, c.code AS currency,
  c.minor_unit AS currency_minor_unit, r.posting_date::text AS posting_date, r.employee_count,
  r.gross_minor::text AS gross_minor, r.deductions_minor::text AS deductions_minor,
  r.net_minor::text AS net_minor, r.employer_minor::text AS employer_minor,
  r.erpnext_accrual_entry, r.erpnext_payment_entry, r.payment_account, r.payment_reference,
  r.paid_on::text AS paid_on, r.notes, r.created_at, r.approved_at,
  coalesce(nullif(au.display_name, ''), au.email) AS approved_by_name, r.paid_at,
  coalesce(nullif(pu.display_name, ''), pu.email) AS paid_by_name, r.cancelled_at
`;

const RUN_FROM = `
  app.payroll_runs AS r
  JOIN app.currencies AS c ON c.id = r.currency_id
  LEFT JOIN app.users AS au ON au.id = r.approved_by AND au.school_id = r.school_id
  LEFT JOIN app.users AS pu ON pu.id = r.paid_by AND pu.school_id = r.school_id
`;

type RunRow = Omit<
  RunView,
  "gross_minor" | "deductions_minor" | "net_minor" | "employer_minor" | "created_at"
> & {
  gross_minor: string;
  deductions_minor: string;
  net_minor: string;
  employer_minor: string;
  created_at: Date;
  approved_at: Date | null;
  paid_at: Date | null;
  cancelled_at: Date | null;
};

function runView(row: RunRow): RunView {
  return {
    ...row,
    gross_minor: Number(row.gross_minor),
    deductions_minor: Number(row.deductions_minor),
    net_minor: Number(row.net_minor),
    employer_minor: Number(row.employer_minor),
    created_at: row.created_at.toISOString(),
    approved_at: row.approved_at?.toISOString() ?? null,
    paid_at: row.paid_at?.toISOString() ?? null,
    cancelled_at: row.cancelled_at?.toISOString() ?? null,
  };
}

export async function listRuns(
  tx: TransactionSql,
  schoolId: string,
  params: { limit: number; offset: number },
): Promise<{ runs: RunView[]; total: number }> {
  const [rows, [count]] = await Promise.all([
    tx<RunRow[]>`
      SELECT ${tx.unsafe(RUN_COLUMNS)} FROM ${tx.unsafe(RUN_FROM)}
      WHERE r.school_id = ${schoolId}::uuid
      ORDER BY r.period_month DESC, r.created_at DESC
      LIMIT ${params.limit} OFFSET ${params.offset}
    `,
    tx<{ total: number }[]>`
      SELECT count(*)::int AS total FROM app.payroll_runs WHERE school_id = ${schoolId}::uuid
    `,
  ]);
  return { runs: rows.map(runView), total: count?.total ?? 0 };
}

async function loadRun(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
  options: { lock?: boolean } = {},
): Promise<RunView> {
  if (options.lock) {
    const [locked] = await tx`
      SELECT id FROM app.payroll_runs
      WHERE school_id = ${schoolId}::uuid AND id = ${runId}::uuid
      FOR UPDATE
    `;
    if (!locked) throw runNotFound();
  }
  const [row] = await tx<RunRow[]>`
    SELECT ${tx.unsafe(RUN_COLUMNS)} FROM ${tx.unsafe(RUN_FROM)}
    WHERE r.school_id = ${schoolId}::uuid AND r.id = ${runId}::uuid
  `;
  if (!row) throw runNotFound();
  return runView(row);
}

const LINE_COLUMNS = `
  l.id, l.run_id, l.profile_id, l.user_id, l.employee_number, l.staff_name, l.staff_name_ar,
  l.nationality,
  l.bank_name, l.iban, l.days_in_period, l.days_paid, l.days_paid_overridden, l.adjustments,
  l.earnings, l.deductions, l.employer_contributions, l.insurable_minor::text AS insurable_minor,
  l.gross_minor::text AS gross_minor, l.deductions_minor::text AS deductions_minor,
  l.net_minor::text AS net_minor, l.employer_minor::text AS employer_minor
`;

type LineRow = Omit<
  LineView,
  "insurable_minor" | "gross_minor" | "deductions_minor" | "net_minor" | "employer_minor"
> & {
  insurable_minor: string;
  gross_minor: string;
  deductions_minor: string;
  net_minor: string;
  employer_minor: string;
};

export function lineView(row: LineRow): LineView {
  return {
    ...row,
    insurable_minor: Number(row.insurable_minor),
    gross_minor: Number(row.gross_minor),
    deductions_minor: Number(row.deductions_minor),
    net_minor: Number(row.net_minor),
    employer_minor: Number(row.employer_minor),
  };
}

export async function loadLines(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
  lineIds?: string[],
): Promise<LineView[]> {
  const only = lineIds ? tx` AND l.id = ANY(${lineIds}::uuid[])` : tx``;
  const rows = await tx<LineRow[]>`
    SELECT ${tx.unsafe(LINE_COLUMNS)}
    FROM app.payroll_run_lines AS l
    WHERE l.school_id = ${schoolId}::uuid AND l.run_id = ${runId}::uuid ${only}
    ORDER BY l.employee_number
  `;
  return rows.map(lineView);
}

function asResult(line: LineView): LineResult {
  return {
    earnings: line.earnings,
    deductions: line.deductions,
    employer_contributions: line.employer_contributions,
    insurable_minor: line.insurable_minor,
    gross_minor: line.gross_minor,
    deductions_minor: line.deductions_minor,
    net_minor: line.net_minor,
    employer_minor: line.employer_minor,
  };
}

function journalPreview(totals: RunLedgerTotals): JournalPreviewLine[] {
  const debitSide: PayrollAccountKey[] = ["salaries", "employerContributions"];
  return (Object.keys(PAYROLL_ACCOUNT_NAMES) as PayrollAccountKey[])
    .filter((key) => totals[key] !== 0)
    .map((key) => ({
      key,
      account_name: PAYROLL_ACCOUNT_NAMES[key],
      debit_minor: debitSide.includes(key) ? totals[key] : 0,
      credit_minor: debitSide.includes(key) ? 0 : totals[key],
    }));
}

export async function getRun(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
): Promise<RunDetail> {
  const run = await loadRun(tx, schoolId, runId);
  const lines = await loadLines(tx, schoolId, runId);
  return { ...run, lines, journal: journalPreview(ledgerTotals(lines.map(asResult))) };
}

/** "2026-11" -> the month's first and last day. */
function monthBounds(period: string): { first: string; last: string; days: number } {
  const days = daysInMonth(period);
  return {
    first: `${period}-01`,
    last: `${period}-${String(days).padStart(2, "0")}`,
    days,
  };
}

interface EligibleProfile {
  id: string;
  user_id: string | null;
  employee_number: string;
  staff_name: string;
  staff_name_ar: string | null;
  nationality: string | null;
  bank_name: string | null;
  iban: string | null;
  start_date: string;
  end_date: string | null;
}

/** Active staff employed for at least a day of the month. */
async function eligibleProfiles(
  tx: TransactionSql,
  schoolId: string,
  period: string,
): Promise<EligibleProfile[]> {
  const { first, last } = monthBounds(period);
  return tx<EligibleProfile[]>`
    SELECT p.id, p.user_id, p.employee_number, ${staffNameSql(tx)} AS staff_name,
           p.full_name_ar AS staff_name_ar, p.nationality, p.bank_name, p.iban,
           p.start_date::text AS start_date, p.end_date::text AS end_date
    FROM app.payroll_staff_profiles AS p
    ${profileUserJoin(tx)}
    WHERE p.school_id = ${schoolId}::uuid
      AND p.is_active
      AND p.start_date <= ${last}::date
      AND (p.end_date IS NULL OR p.end_date >= ${first}::date)
    ORDER BY p.employee_number
  `;
}

async function writeLine(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
  values: {
    existingId: string | null;
    profile: EligibleProfile;
    versionId: string;
    daysInPeriod: number;
    daysPaid: number;
    daysOverridden: boolean;
    adjustments: AdjustmentInput[];
    result: LineResult;
  },
): Promise<void> {
  const { profile, result } = values;
  const json = (value: unknown) => tx.json(value as JSONValue);
  if (values.existingId) {
    await tx`
      UPDATE app.payroll_run_lines
      SET salary_version_id = ${values.versionId}::uuid,
          employee_number = ${profile.employee_number},
          staff_name = ${profile.staff_name},
          staff_name_ar = ${profile.staff_name_ar},
          nationality = ${profile.nationality},
          bank_name = ${profile.bank_name},
          iban = ${profile.iban},
          days_in_period = ${values.daysInPeriod},
          days_paid = ${values.daysPaid},
          days_paid_overridden = ${values.daysOverridden},
          adjustments = ${json(values.adjustments)}::jsonb,
          earnings = ${json(result.earnings)}::jsonb,
          deductions = ${json(result.deductions)}::jsonb,
          employer_contributions = ${json(result.employer_contributions)}::jsonb,
          insurable_minor = ${String(result.insurable_minor)}::bigint,
          gross_minor = ${String(result.gross_minor)}::bigint,
          deductions_minor = ${String(result.deductions_minor)}::bigint,
          net_minor = ${String(result.net_minor)}::bigint,
          employer_minor = ${String(result.employer_minor)}::bigint,
          updated_at = CURRENT_TIMESTAMP
      WHERE school_id = ${schoolId}::uuid AND id = ${values.existingId}::uuid
    `;
    return;
  }
  await tx`
    INSERT INTO app.payroll_run_lines (
      school_id, run_id, profile_id, user_id, salary_version_id, employee_number, staff_name,
      staff_name_ar, nationality, bank_name, iban, days_in_period, days_paid, days_paid_overridden, adjustments,
      earnings, deductions, employer_contributions, insurable_minor, gross_minor, deductions_minor,
      net_minor, employer_minor
    ) VALUES (
      ${schoolId}::uuid, ${runId}::uuid, ${profile.id}::uuid, ${profile.user_id}::uuid,
      ${values.versionId}::uuid, ${profile.employee_number}, ${profile.staff_name},
      ${profile.staff_name_ar}, ${profile.nationality}, ${profile.bank_name}, ${profile.iban}, ${values.daysInPeriod},
      ${values.daysPaid}, ${values.daysOverridden}, ${json(values.adjustments)}::jsonb,
      ${json(result.earnings)}::jsonb, ${json(result.deductions)}::jsonb,
      ${json(result.employer_contributions)}::jsonb, ${String(result.insurable_minor)}::bigint,
      ${String(result.gross_minor)}::bigint, ${String(result.deductions_minor)}::bigint,
      ${String(result.net_minor)}::bigint, ${String(result.employer_minor)}::bigint
    )
  `;
}

async function updateTotals(tx: TransactionSql, schoolId: string, runId: string): Promise<void> {
  await tx`
    UPDATE app.payroll_runs AS r
    SET employee_count = t.employee_count,
        gross_minor = t.gross_minor,
        deductions_minor = t.deductions_minor,
        net_minor = t.net_minor,
        employer_minor = t.employer_minor,
        updated_at = CURRENT_TIMESTAMP
    FROM (
      SELECT count(*)::int AS employee_count,
             coalesce(sum(gross_minor), 0) AS gross_minor,
             coalesce(sum(deductions_minor), 0) AS deductions_minor,
             coalesce(sum(net_minor), 0) AS net_minor,
             coalesce(sum(employer_minor), 0) AS employer_minor
      FROM app.payroll_run_lines
      WHERE school_id = ${schoolId}::uuid AND run_id = ${runId}::uuid
    ) AS t
    WHERE r.school_id = ${schoolId}::uuid AND r.id = ${runId}::uuid
  `;
}

/**
 * (Re)build a draft run's lines from the staff on payroll now: a new joiner gets a line, someone no
 * longer employed that month loses theirs, and every line is recomputed from the salary in effect
 * and the current statutory rules. One-off amounts and days set by hand are kept.
 */
async function buildLines(
  tx: TransactionSql,
  schoolId: string,
  run: RunView,
  currencyCode: string,
): Promise<void> {
  const { last, days } = monthBounds(run.period);
  const profiles = await eligibleProfiles(tx, schoolId, run.period);
  const versions = await versionsInEffect(
    tx,
    schoolId,
    profiles.map((profile) => profile.id),
    last,
  );
  // Someone leaving during the month is paid at the salary of their last day.
  const leavers = profiles.filter(
    (profile) => profile.end_date !== null && profile.end_date < last,
  );
  for (const leaver of leavers) {
    const atEnd = await versionsInEffect(tx, schoolId, [leaver.id], leaver.end_date!);
    const version = atEnd.get(leaver.id);
    if (version) versions.set(leaver.id, version);
  }
  const rules = await loadStatutoryRules(tx, schoolId);
  const existing = await loadLines(tx, schoolId, run.id);
  const byProfile = new Map(existing.map((line) => [line.profile_id, line]));

  const wrongCurrency = profiles.filter((profile) => {
    const version = versions.get(profile.id);
    return version !== undefined && version.currency !== currencyCode;
  });
  if (wrongCurrency.length > 0) {
    throw wrongState(
      `The salaries of ${wrongCurrency.map((p) => p.staff_name).join(", ")} are not in the ` +
        `payroll currency (${currencyCode}); record a salary change in ${currencyCode} first`,
    );
  }

  const kept = new Set<string>();
  for (const profile of profiles) {
    const version = versions.get(profile.id);
    if (!version) continue;
    const previous = byProfile.get(profile.id);
    const daysOverridden = previous?.days_paid_overridden ?? false;
    const daysPaid = daysOverridden
      ? Math.min(previous!.days_paid, days)
      : defaultDaysPaid(run.period, profile.start_date, profile.end_date);
    const adjustments = previous?.adjustments ?? [];
    const result = calculateLine({
      salary: salaryInputOf(version),
      rules,
      nationality: profile.nationality,
      daysInPeriod: days,
      daysPaid,
      adjustments,
    });
    await writeLine(tx, schoolId, run.id, {
      existingId: previous?.id ?? null,
      profile,
      versionId: version.id,
      daysInPeriod: days,
      daysPaid,
      daysOverridden,
      adjustments,
      result,
    });
    kept.add(profile.id);
  }
  const removed = existing.filter((line) => !kept.has(line.profile_id)).map((line) => line.id);
  if (removed.length > 0) {
    await tx`
      DELETE FROM app.payroll_run_lines
      WHERE school_id = ${schoolId}::uuid AND id = ANY(${removed}::uuid[])
    `;
  }
  await updateTotals(tx, schoolId, run.id);
}

export async function createRun(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: { period: string; posting_date?: string; notes?: string | null },
): Promise<RunDetail> {
  const currency = await payrollCurrency(tx, schoolId);
  const { first, last } = monthBounds(body.period);
  let runId: string;
  try {
    const [row] = await tx.savepoint(
      (sp) => sp<{ id: string }[]>`
        INSERT INTO app.payroll_runs (
          school_id, period_month, currency_id, posting_date, notes, created_by
        ) VALUES (
          ${schoolId}::uuid, ${first}::date, ${currency.id}::uuid,
          ${body.posting_date ?? last}::date, ${body.notes ?? null}, ${userId}::uuid
        )
        RETURNING id
      `,
    );
    runId = row!.id;
  } catch (error) {
    const pg = error as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === "uq_payroll_runs_live_period") {
      throw new CodedHttpException(
        409,
        ERROR_CODES.PAYROLL_RUN_EXISTS,
        "There is already a payroll run for this month",
      );
    }
    throw error;
  }
  const run = await loadRun(tx, schoolId, runId);
  await buildLines(tx, schoolId, run, currency.code);
  const detail = await getRun(tx, schoolId, runId);
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "payroll_runs",
    targetId: runId,
    newValues: { period: body.period, status: "draft", employee_count: detail.employee_count },
  });
  return detail;
}

async function draftRun(tx: TransactionSql, schoolId: string, runId: string): Promise<RunView> {
  const run = await loadRun(tx, schoolId, runId, { lock: true });
  if (run.status !== "draft") {
    throw wrongState("Only a draft run can be changed; unapprove it first");
  }
  return run;
}

export async function recalculateRun(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
): Promise<RunDetail> {
  const run = await draftRun(tx, schoolId, runId);
  await buildLines(tx, schoolId, run, run.currency);
  const detail = await getRun(tx, schoolId, runId);
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_runs",
    targetId: runId,
    oldValues: { employee_count: run.employee_count },
    newValues: { recalculated: true, employee_count: detail.employee_count },
  });
  return detail;
}

/** One person's one-off amounts and days for the month, recomputed from the salary the line uses. */
export async function updateLine(
  tx: TransactionSql,
  schoolId: string,
  runId: string,
  lineId: string,
  body: UpdateLineBody,
): Promise<RunDetail> {
  const run = await draftRun(tx, schoolId, runId);
  const [line] = await loadLines(tx, schoolId, runId, [lineId]);
  if (!line) {
    throw new CodedHttpException(404, ERROR_CODES.PAYROLL_PAYSLIP_NOT_FOUND, "Payslip not found");
  }
  const [profile] = await tx<EligibleProfile[]>`
    SELECT p.id, p.user_id, p.employee_number, ${staffNameSql(tx)} AS staff_name,
           p.full_name_ar AS staff_name_ar, p.nationality, p.bank_name, p.iban,
           p.start_date::text AS start_date, p.end_date::text AS end_date
    FROM app.payroll_staff_profiles AS p
    ${profileUserJoin(tx)}
    WHERE p.school_id = ${schoolId}::uuid AND p.id = ${line.profile_id}::uuid
  `;
  const [versionId] = await tx<{ salary_version_id: string }[]>`
    SELECT salary_version_id FROM app.payroll_run_lines
    WHERE school_id = ${schoolId}::uuid AND id = ${lineId}::uuid
  `;
  const version = (await loadVersionsById(tx, schoolId, [versionId!.salary_version_id])).get(
    versionId!.salary_version_id,
  )!;

  const days = line.days_in_period;
  const daysOverridden =
    body.days_paid === undefined ? line.days_paid_overridden : body.days_paid !== null;
  const daysPaid =
    body.days_paid === undefined
      ? line.days_paid
      : body.days_paid === null
        ? defaultDaysPaid(run.period, profile!.start_date, profile!.end_date)
        : Math.min(body.days_paid, days);
  const adjustments = (body.adjustments ?? line.adjustments).map((adjustment) => ({
    kind: adjustment.kind,
    label: adjustment.label?.trim() ? adjustment.label.trim() : null,
    amount_minor: adjustment.amount_minor,
  }));
  const result = calculateLine({
    salary: salaryInputOf(version),
    rules: await loadStatutoryRules(tx, schoolId),
    nationality: profile!.nationality,
    daysInPeriod: days,
    daysPaid,
    adjustments,
  });
  await writeLine(tx, schoolId, runId, {
    existingId: line.id,
    profile: profile!,
    versionId: version.id,
    daysInPeriod: days,
    daysPaid,
    daysOverridden,
    adjustments,
    result,
  });
  await updateTotals(tx, schoolId, runId);
  // The kinds and the days, not the amounts: the audit log is read more widely than payroll.
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_run_lines",
    targetId: line.id,
    oldValues: {
      days_paid: line.days_paid,
      adjustments: line.adjustments.map((adjustment) => adjustment.kind),
    },
    newValues: {
      days_paid: daysPaid,
      adjustments: adjustments.map((adjustment) => adjustment.kind),
    },
  });
  return getRun(tx, schoolId, runId);
}

async function ledgerFor(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  run: RunView,
  acceptLanguage?: string,
) {
  const company = await resolvePayrollCompany(tx, erpnext, schoolId, acceptLanguage);
  if (company.currency && company.currency !== run.currency) {
    throw wrongState(
      `The run is in ${run.currency} but the school's ledger is in ${company.currency}; set the ` +
        `payroll currency to ${company.currency}`,
    );
  }
  return company;
}

function tagOf(runId: string, purpose: "accrual" | "payment"): string {
  return `[studafy-payroll:${runId}:${purpose}]`;
}

/** Approve a draft run: post its accrual journal in ERPNext and freeze its lines. */
export async function approveRun(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  runId: string,
  acceptLanguage?: string,
): Promise<RunDetail> {
  const run = await draftRun(tx, schoolId, runId);
  const lines = await loadLines(tx, schoolId, runId);
  if (lines.length === 0) throw wrongState("The run has no one to pay");
  const negative = lines.filter((line) => line.net_minor < 0);
  if (negative.length > 0) {
    throw wrongState(
      `Deductions are larger than pay for ${negative.map((line) => line.staff_name).join(", ")}`,
    );
  }

  const company = await ledgerFor(tx, erpnext, schoolId, run, acceptLanguage);
  const totals = ledgerTotals(lines.map(asResult));
  const accounts = requireAccounts(
    await findPayrollAccounts(erpnext, company.name, acceptLanguage),
    accountsNeeded(totals),
  );
  const entry = await postJournal(
    erpnext,
    schoolId,
    {
      company: company.name,
      postingDate: run.posting_date,
      tag: tagOf(runId, "accrual"),
      remark: `Payroll ${run.period}: salaries and employer contributions for ${lines.length} staff`,
      voucherType: "Journal Entry",
      lines: accrualJournalLines(totals, accounts),
      minorUnit: run.currency_minor_unit,
    },
    acceptLanguage,
  );

  await tx`
    UPDATE app.payroll_runs
    SET status = 'approved', erpnext_accrual_entry = ${entry}, approved_by = ${userId}::uuid,
        approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${runId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_runs",
    targetId: runId,
    oldValues: { status: "draft" },
    newValues: {
      status: "approved",
      period: run.period,
      employee_count: lines.length,
      erpnext_accrual_entry: entry,
    },
  });
  return getRun(tx, schoolId, runId);
}

/** Back to draft before it is paid: the accrual journal is cancelled in ERPNext. */
export async function unapproveRun(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  runId: string,
  acceptLanguage?: string,
): Promise<RunDetail> {
  const run = await loadRun(tx, schoolId, runId, { lock: true });
  if (run.status !== "approved") {
    throw wrongState(
      run.status === "paid"
        ? "A paid run cannot be unapproved"
        : "Only an approved run can be unapproved",
    );
  }
  await cancelJournal(erpnext, run.erpnext_accrual_entry!, acceptLanguage);
  await tx`
    UPDATE app.payroll_runs
    SET status = 'draft', erpnext_accrual_entry = NULL, approved_by = NULL, approved_at = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${runId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_runs",
    targetId: runId,
    oldValues: { status: "approved", erpnext_accrual_entry: run.erpnext_accrual_entry },
    newValues: { status: "draft", cancelled_erpnext_entry: run.erpnext_accrual_entry },
  });
  return getRun(tx, schoolId, runId);
}

/** Cancel a draft or approved run (an approved run's journal is cancelled). Never a paid one. */
export async function cancelRun(
  tx: TransactionSql,
  erpnext: TenantErpNext | null,
  schoolId: string,
  userId: string,
  runId: string,
  acceptLanguage?: string,
): Promise<RunDetail> {
  const run = await loadRun(tx, schoolId, runId, { lock: true });
  if (run.status === "paid") throw wrongState("A paid run cannot be cancelled");
  if (run.status === "cancelled") throw wrongState("The run is already cancelled");
  if (run.status === "approved") {
    if (!erpnext) throw wrongState("ERPNext is not configured");
    await cancelJournal(erpnext, run.erpnext_accrual_entry!, acceptLanguage);
  }
  await tx`
    UPDATE app.payroll_runs
    SET status = 'cancelled', cancelled_by = ${userId}::uuid, cancelled_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${runId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_runs",
    targetId: runId,
    oldValues: { status: run.status },
    newValues: {
      status: "cancelled",
      period: run.period,
      ...(run.erpnext_accrual_entry ? { cancelled_erpnext_entry: run.erpnext_accrual_entry } : {}),
    },
  });
  return getRun(tx, schoolId, runId);
}

function voucherTypeOf(account: LedgerAccount | undefined): "Bank Entry" | "Cash Entry" {
  return account?.account_type === "Cash" ? "Cash Entry" : "Bank Entry";
}

/**
 * Record that the salaries were paid: a Bank Entry (or Cash Entry) clearing Payroll Payable against
 * the account the money left from, with the transfer or cheque reference ERPNext's bank
 * reconciliation matches it by.
 */
export async function markRunPaid(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  userId: string,
  runId: string,
  body: PayRunBody,
  acceptLanguage?: string,
): Promise<RunDetail> {
  const run = await loadRun(tx, schoolId, runId, { lock: true });
  if (run.status !== "approved") {
    throw wrongState(
      run.status === "paid" ? "The run is already paid" : "Approve the run before paying it",
    );
  }
  const company = await ledgerFor(tx, erpnext, schoolId, run, acceptLanguage);
  const paymentAccounts = await listPaymentAccounts(erpnext, company.name, acceptLanguage);
  const [settings] = await tx<{ default_payment_account: string | null }[]>`
    SELECT default_payment_account FROM app.payroll_settings WHERE school_id = ${schoolId}::uuid
  `;
  const accountName =
    body.payment_account ??
    settings?.default_payment_account ??
    company.defaultBankAccount ??
    company.defaultCashAccount;
  const account = paymentAccounts.find((candidate) => candidate.name === accountName);
  if (!accountName || !account) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      accountName
        ? `"${accountName}" is not one of the school's bank or cash accounts`
        : "Choose the bank or cash account the salaries were paid from",
    );
  }
  const accounts = requireAccounts(
    await findPayrollAccounts(erpnext, company.name, acceptLanguage),
    ["payrollPayable"],
  );
  const reference = body.reference?.trim() || `PAYROLL-${run.period}`;
  const entry = await postJournal(
    erpnext,
    schoolId,
    {
      company: company.name,
      postingDate: body.paid_on,
      tag: tagOf(runId, "payment"),
      remark: `Payroll ${run.period}: salaries paid`,
      voucherType: voucherTypeOf(account),
      lines: [
        { account: accounts.payrollPayable, debit_minor: run.net_minor, credit_minor: 0 },
        { account: account.name, debit_minor: 0, credit_minor: run.net_minor },
      ],
      minorUnit: run.currency_minor_unit,
      reference: { no: reference, date: body.paid_on },
    },
    acceptLanguage,
  );
  await tx`
    UPDATE app.payroll_runs
    SET status = 'paid', erpnext_payment_entry = ${entry}, payment_account = ${account.name},
        payment_reference = ${reference}, paid_on = ${body.paid_on}::date,
        paid_by = ${userId}::uuid, paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE school_id = ${schoolId}::uuid AND id = ${runId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "payroll_runs",
    targetId: runId,
    oldValues: { status: "approved" },
    newValues: {
      status: "paid",
      period: run.period,
      paid_on: body.paid_on,
      payment_account: account.name,
      erpnext_payment_entry: entry,
    },
  });
  return getRun(tx, schoolId, runId);
}

export interface PayrollLedgerStatus {
  company: string;
  currency: string | null;
  payroll_accounts: { key: PayrollAccountKey; account_name: string; account: string | null }[];
  payment_accounts: { name: string; account_name: string; account_type: string | null }[];
  default_payment_account: string | null;
}

/** Which payroll accounts the school's ledger has, and what salaries can be paid from. */
export async function getLedgerStatus(
  tx: TransactionSql,
  erpnext: TenantErpNext,
  schoolId: string,
  acceptLanguage?: string,
): Promise<PayrollLedgerStatus> {
  const company = await resolvePayrollCompany(tx, erpnext, schoolId, acceptLanguage);
  const [found, payment] = await Promise.all([
    findPayrollAccounts(erpnext, company.name, acceptLanguage),
    listPaymentAccounts(erpnext, company.name, acceptLanguage),
  ]);
  const [settings] = await tx<{ default_payment_account: string | null }[]>`
    SELECT default_payment_account FROM app.payroll_settings WHERE school_id = ${schoolId}::uuid
  `;
  return {
    company: company.name,
    currency: company.currency,
    payroll_accounts: (Object.keys(PAYROLL_ACCOUNT_NAMES) as PayrollAccountKey[]).map((key) => ({
      key,
      account_name: PAYROLL_ACCOUNT_NAMES[key],
      account: found[key]?.name ?? null,
    })),
    payment_accounts: payment.map((account) => ({
      name: account.name,
      account_name: account.account_name,
      account_type: account.account_type,
    })),
    default_payment_account:
      settings?.default_payment_account ?? company.defaultBankAccount ?? company.defaultCashAccount,
  };
}
