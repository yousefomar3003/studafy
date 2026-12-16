/**
 * Payslip settings (000302): when a member of staff sees their own payslip, and what the printed
 * payslip shows. One row per school, absent until finance first saves it; the defaults here are the
 * column defaults, so a school that never opens the settings gets them.
 *
 * The visibility rule is enforced here, on the server, for every self-service read: the list, one
 * payslip, and its PDF. Finance prints a run's payslips whatever the rule says.
 */

import { emitAuditLog } from "../../../middleware/auditEmitter";

import type { RunStatus } from "./runs";
import type { TransactionSql } from "postgres";

export type PayslipVisibility = "paid" | "approved" | "hidden";
export type PayslipLanguage = "reader" | "en" | "ar" | "bilingual";

export interface PayslipSettings {
  staff_visibility: PayslipVisibility;
  show_employer_contributions: boolean;
  show_bank_details: boolean;
  show_year_to_date: boolean;
  language: PayslipLanguage;
  footer_note: string | null;
}

export interface PayslipSettingsView extends PayslipSettings {
  configured: boolean;
  updated_at: string | null;
}

/**
 * The defaults: staff see a payslip once the salary is paid (the norm across the region, and what
 * wage-protection transfers confirm), with everything the payslip has always shown, in the reader's
 * language.
 */
export const DEFAULT_PAYSLIP_SETTINGS: PayslipSettings = {
  staff_visibility: "paid",
  show_employer_contributions: true,
  show_bank_details: true,
  show_year_to_date: false,
  language: "reader",
  footer_note: null,
};

/** The run statuses whose payslips a member of staff may see under `visibility`. */
export function staffVisibleStatuses(visibility: PayslipVisibility): RunStatus[] {
  if (visibility === "approved") return ["approved", "paid"];
  if (visibility === "paid") return ["paid"];
  return [];
}

export async function getPayslipSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<PayslipSettingsView> {
  const [row] = await tx<(PayslipSettings & { updated_at: Date })[]>`
    SELECT staff_visibility, show_employer_contributions, show_bank_details, show_year_to_date,
           language, footer_note, updated_at
    FROM app.payroll_payslip_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  if (!row) return { ...DEFAULT_PAYSLIP_SETTINGS, configured: false, updated_at: null };
  const { updated_at, ...settings } = row;
  return { ...settings, configured: true, updated_at: updated_at.toISOString() };
}

/** Save the settings as a set. Audited with what changed, the way payroll settings are. */
export async function savePayslipSettings(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: PayslipSettings,
): Promise<PayslipSettingsView> {
  const before = await getPayslipSettings(tx, schoolId);
  const footerNote = body.footer_note?.trim() ? body.footer_note.trim() : null;

  await tx`
    INSERT INTO app.payroll_payslip_settings (
      school_id, staff_visibility, show_employer_contributions, show_bank_details,
      show_year_to_date, language, footer_note, updated_by
    ) VALUES (
      ${schoolId}::uuid, ${body.staff_visibility}, ${body.show_employer_contributions},
      ${body.show_bank_details}, ${body.show_year_to_date}, ${body.language}, ${footerNote},
      ${userId}::uuid
    )
    ON CONFLICT (school_id) DO UPDATE
      SET staff_visibility = EXCLUDED.staff_visibility,
          show_employer_contributions = EXCLUDED.show_employer_contributions,
          show_bank_details = EXCLUDED.show_bank_details,
          show_year_to_date = EXCLUDED.show_year_to_date,
          language = EXCLUDED.language,
          footer_note = EXCLUDED.footer_note,
          updated_by = EXCLUDED.updated_by,
          updated_at = CURRENT_TIMESTAMP
  `;

  const after = await getPayslipSettings(tx, schoolId);
  const summary = ({ configured: _c, updated_at: _u, ...settings }: PayslipSettingsView) =>
    settings;
  await emitAuditLog(tx, {
    action: before.configured ? "update" : "insert",
    targetTable: "payroll_payslip_settings",
    targetId: schoolId,
    oldValues: before.configured ? summary(before) : null,
    newValues: summary(after),
  });
  return after;
}
