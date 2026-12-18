import { EXCEL_ROW_CAP, excelRows, majorAmount } from "../export/excel";

import { payItemLabel } from "./queries";

import type { PayrollLine, PayrollPayItem, PayrollRunDetail } from "./queries";
import type { ExcelColumn, ExcelTable } from "../export/excel";

/**
 * The three spreadsheets a payroll month hands on: the register (one row per person, for the
 * file), the bank transfer list (what the bank's bulk upload asks for) and the social security
 * report (the insurable salary and both shares, per person and scheme). Built from the run the
 * page already holds, so a download is exactly what was approved.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

const ALLOWANCES = new Set(["housing", "transport", "other"]);
const ADDITIONS = new Set(["overtime", "bonus", "other_addition"]);

function total(items: readonly PayrollPayItem[], keep: (item: PayrollPayItem) => boolean): number {
  return items.filter(keep).reduce((sum, item) => sum + item.amount_minor, 0);
}

/** The reference a transfer carries: the one given when paid, else PAYROLL-YYYY-MM. */
export function payrollReference(run: Pick<PayrollRunDetail, "payment_reference" | "period">) {
  return run.payment_reference ?? `PAYROLL-${run.period}`;
}

function table(rows: ExcelTable["rows"]): ExcelTable {
  return { rows: rows.slice(0, EXCEL_ROW_CAP + 1), truncated: rows.length > EXCEL_ROW_CAP + 1 };
}

export function registerTable(run: PayrollRunDetail, t: Translate): ExcelTable {
  const money = (minor: number) => majorAmount(minor, run.currency_minor_unit);
  const columns: ExcelColumn<PayrollLine>[] = [
    { header: t("payroll.excel.employeeNumber"), cell: (line) => line.employee_number },
    { header: t("payroll.excel.name"), cell: (line) => line.staff_name },
    { header: t("payroll.excel.daysPaid"), cell: (line) => line.days_paid },
    {
      header: t("payroll.excel.basic"),
      cell: (line) => money(total(line.earnings, (item) => item.code === "basic")),
    },
    {
      header: t("payroll.excel.allowances"),
      cell: (line) => money(total(line.earnings, (item) => ALLOWANCES.has(item.code))),
    },
    {
      header: t("payroll.excel.additions"),
      cell: (line) => money(total(line.earnings, (item) => ADDITIONS.has(item.code))),
    },
    { header: t("payroll.excel.gross"), cell: (line) => money(line.gross_minor) },
    {
      header: t("payroll.excel.socialSecurity"),
      cell: (line) => money(total(line.deductions, (item) => item.ledger === "statutory")),
    },
    {
      header: t("payroll.excel.incomeTax"),
      cell: (line) => money(total(line.deductions, (item) => item.ledger === "tax")),
    },
    {
      header: t("payroll.excel.otherDeductions"),
      cell: (line) =>
        money(
          total(line.deductions, (item) => item.ledger !== "statutory" && item.ledger !== "tax"),
        ),
    },
    { header: t("payroll.excel.totalDeductions"), cell: (line) => money(line.deductions_minor) },
    { header: t("payroll.excel.net"), cell: (line) => money(line.net_minor) },
    { header: t("payroll.excel.employer"), cell: (line) => money(line.employer_minor) },
    { header: t("payroll.excel.bank"), cell: (line) => line.bank_name },
    { header: t("payroll.excel.iban"), cell: (line) => line.iban },
  ];
  const rows = excelRows(columns, run.lines);
  rows.push([
    t("payroll.excel.total"),
    "",
    "",
    "",
    "",
    "",
    money(run.gross_minor),
    "",
    "",
    "",
    money(run.deductions_minor),
    money(run.net_minor),
    money(run.employer_minor),
    "",
    "",
  ]);
  return table(rows);
}

/** One row per person paid: name, IBAN, bank, amount, reference. Nothing to pay, no row. */
export function bankTransferTable(run: PayrollRunDetail, t: Translate): ExcelTable {
  const reference = payrollReference(run);
  const columns: ExcelColumn<PayrollLine>[] = [
    { header: t("payroll.excel.name"), cell: (line) => line.staff_name },
    { header: t("payroll.excel.iban"), cell: (line) => line.iban },
    { header: t("payroll.excel.bank"), cell: (line) => line.bank_name },
    {
      header: t("payroll.excel.amount"),
      cell: (line) => majorAmount(line.net_minor, run.currency_minor_unit),
    },
    { header: t("payroll.excel.currency"), cell: () => run.currency },
    { header: t("payroll.excel.reference"), cell: () => reference },
    { header: t("payroll.excel.employeeNumber"), cell: (line) => line.employee_number },
  ];
  return table(
    excelRows(
      columns,
      run.lines.filter((line) => line.net_minor > 0),
    ),
  );
}

interface SocialSecurityRow {
  line: PayrollLine;
  scheme: string;
  base: number;
  employee: number;
  employer: number;
}

/**
 * Statutory rows per person and scheme, the employee and employer shares side by side, each scheme
 * named by `nameOf` (the reader's language).
 */
export function socialSecurityRows(
  run: PayrollRunDetail,
  nameOf: (item: PayrollPayItem) => string = (item) => item.label ?? item.code,
): SocialSecurityRow[] {
  const rows: SocialSecurityRow[] = [];
  for (const line of run.lines) {
    const byScheme = new Map<string, SocialSecurityRow>();
    const take = (item: PayrollPayItem, share: "employee" | "employer") => {
      const key = item.rule_id ?? item.label ?? item.code;
      const row = byScheme.get(key) ?? {
        line,
        scheme: nameOf(item),
        base: item.base_minor ?? 0,
        employee: 0,
        employer: 0,
      };
      if (share === "employee") row.employee += item.amount_minor;
      else row.employer += item.amount_minor;
      byScheme.set(key, row);
    };
    for (const item of line.deductions) if (item.ledger === "statutory") take(item, "employee");
    for (const item of line.employer_contributions) take(item, "employer");
    rows.push(...byScheme.values());
  }
  return rows;
}

export function socialSecurityTable(
  run: PayrollRunDetail,
  t: Translate,
  locale = "en",
): ExcelTable {
  const money = (minor: number) => majorAmount(minor, run.currency_minor_unit);
  const columns: ExcelColumn<SocialSecurityRow>[] = [
    { header: t("payroll.excel.employeeNumber"), cell: (row) => row.line.employee_number },
    { header: t("payroll.excel.name"), cell: (row) => row.line.staff_name },
    { header: t("payroll.excel.nationality"), cell: (row) => row.line.nationality },
    { header: t("payroll.excel.scheme"), cell: (row) => row.scheme },
    { header: t("payroll.excel.insurable"), cell: (row) => money(row.base) },
    { header: t("payroll.excel.employeeShare"), cell: (row) => money(row.employee) },
    { header: t("payroll.excel.employerShare"), cell: (row) => money(row.employer) },
    { header: t("payroll.excel.totalShare"), cell: (row) => money(row.employee + row.employer) },
  ];
  const rows = socialSecurityRows(run, (item) => payItemLabel(item, t, locale));
  const sheet = excelRows(columns, rows);
  const employee = rows.reduce((sum, row) => sum + row.employee, 0);
  const employer = rows.reduce((sum, row) => sum + row.employer, 0);
  sheet.push([
    t("payroll.excel.total"),
    "",
    "",
    "",
    "",
    money(employee),
    money(employer),
    money(employee + employer),
  ]);
  return table(sheet);
}
