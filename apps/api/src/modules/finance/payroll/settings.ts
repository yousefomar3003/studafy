/**
 * A school's payroll settings: the payroll currency, the statutory contribution rules, and the
 * account salaries are usually paid from. Absent until finance saves them; payroll then runs in the
 * school's default currency with no statutory contributions.
 *
 * The presets are starting points the officer picks and then edits, never law Studafy enforces:
 * the rates change, and the school checks its own.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { getCurrencyByCode, type CurrencyRef } from "../currency";

import type { StatutoryRuleInput } from "./calculate";
import type { TransactionSql } from "postgres";

export type StatutoryPreset = "none" | "jo_ssc" | "sa_gosi" | "custom";
export type RuleAppliesTo = "all" | "nationals" | "non_nationals";

export interface StatutoryRuleView {
  id: string | null;
  name: string;
  /** The Arabic name printed on Arabic and bilingual payslips (000302); null when not given. */
  name_ar: string | null;
  employee_rate: string;
  employer_rate: string;
  base_includes_housing: boolean;
  base_includes_transport: boolean;
  base_includes_other: boolean;
  cap_minor: number | null;
  applies_to: RuleAppliesTo;
  country_code: string | null;
}

export interface PresetView {
  key: Exclude<StatutoryPreset, "custom">;
  nationality_dependent: boolean;
  rules: StatutoryRuleView[];
}

export interface PayrollSettingsView {
  configured: boolean;
  currency: string;
  currency_minor_unit: number;
  statutory_preset: StatutoryPreset;
  default_payment_account: string | null;
  rules: StatutoryRuleView[];
  presets: PresetView[];
  updated_at: string | null;
}

export interface SaveSettingsBody {
  currency: string;
  statutory_preset: StatutoryPreset;
  default_payment_account?: string | null;
  rules: (Omit<StatutoryRuleView, "id" | "name_ar"> & { name_ar?: string | null })[];
}

/** Rates and ceilings as published when this was written; the help text tells the school to check. */
export function statutoryPresets(minorUnit: number): PresetView[] {
  const rule = (fields: Partial<StatutoryRuleView> & { name: string }): StatutoryRuleView => ({
    id: null,
    name_ar: null,
    employee_rate: "0",
    employer_rate: "0",
    base_includes_housing: false,
    base_includes_transport: false,
    base_includes_other: false,
    cap_minor: null,
    applies_to: "all",
    country_code: null,
    ...fields,
  });
  // GOSI's insurable salary is basic plus housing, capped at SAR 45,000 a month.
  const gosiCap = 45_000 * 10 ** minorUnit;
  return [
    { key: "none", nationality_dependent: false, rules: [] },
    {
      key: "jo_ssc",
      nationality_dependent: false,
      rules: [
        rule({
          name: "Social Security",
          name_ar: "الضمان الاجتماعي",
          employee_rate: "7.5",
          employer_rate: "14.25",
          base_includes_housing: true,
          base_includes_transport: true,
          base_includes_other: true,
        }),
      ],
    },
    {
      key: "sa_gosi",
      nationality_dependent: true,
      rules: [
        rule({
          name: "GOSI (Saudi nationals)",
          name_ar: "التأمينات الاجتماعية للسعوديين",
          employee_rate: "9.75",
          employer_rate: "11.75",
          base_includes_housing: true,
          cap_minor: gosiCap,
          applies_to: "nationals",
          country_code: "SA",
        }),
        rule({
          name: "GOSI (non-Saudi)",
          name_ar: "التأمينات الاجتماعية لغير السعوديين",
          employee_rate: "0",
          employer_rate: "2",
          base_includes_housing: true,
          cap_minor: gosiCap,
          applies_to: "non_nationals",
          country_code: "SA",
        }),
      ],
    },
  ];
}

/**
 * A preset contribution's Arabic name by its English one ("Social Security" -> "الضمان الاجتماعي"),
 * for rules saved, and payslips computed, before rules had an Arabic name (000302). Null for a name
 * the school wrote itself.
 */
export function presetArabicName(name: string): string | null {
  for (const preset of statutoryPresets(0)) {
    const rule = preset.rules.find((candidate) => candidate.name === name);
    if (rule) return rule.name_ar;
  }
  return null;
}

/** The payroll currency: the settings' own, else the school's default currency. */
export async function payrollCurrency(tx: TransactionSql, schoolId: string): Promise<CurrencyRef> {
  const [row] = await tx<{ id: string; code: string; minor_unit: number }[]>`
    SELECT c.id, c.code, c.minor_unit
    FROM app.schools AS s
    LEFT JOIN app.payroll_settings AS ps ON ps.school_id = s.id
    JOIN app.currencies AS c ON c.id = coalesce(ps.currency_id, s.default_currency_id)
    WHERE s.id = ${schoolId}::uuid
  `;
  if (!row) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "The school has no default currency; choose the payroll currency in the payroll settings",
    );
  }
  return { id: row.id, code: row.code, minorUnit: row.minor_unit };
}

interface RuleRow {
  id: string;
  name: string;
  name_ar: string | null;
  employee_rate: string;
  employer_rate: string;
  base_includes_housing: boolean;
  base_includes_transport: boolean;
  base_includes_other: boolean;
  cap_minor: string | null;
  applies_to: RuleAppliesTo;
  country_code: string | null;
}

/** Strips trailing zeros: numeric(7,4) "7.5000" -> "7.5". */
function rateText(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

async function loadRuleRows(tx: TransactionSql, schoolId: string): Promise<RuleRow[]> {
  return tx<RuleRow[]>`
    SELECT id, name, name_ar, employee_rate::text AS employee_rate, employer_rate::text AS employer_rate,
           base_includes_housing, base_includes_transport, base_includes_other,
           cap_minor::text AS cap_minor, applies_to, country_code
    FROM app.payroll_statutory_rules
    WHERE school_id = ${schoolId}::uuid
    ORDER BY sort_order, name
  `;
}

/** The school's statutory rules in the shape the calculation takes. */
export async function loadStatutoryRules(
  tx: TransactionSql,
  schoolId: string,
): Promise<StatutoryRuleInput[]> {
  return (await loadRuleRows(tx, schoolId)).map((row) => ({
    id: row.id,
    name: row.name,
    nameAr: row.name_ar,
    employeeRate: rateText(row.employee_rate),
    employerRate: rateText(row.employer_rate),
    baseIncludes: {
      housing: row.base_includes_housing,
      transport: row.base_includes_transport,
      other: row.base_includes_other,
    },
    capMinor: row.cap_minor === null ? null : BigInt(row.cap_minor),
    appliesTo: row.applies_to,
    countryCode: row.country_code,
  }));
}

export async function getPayrollSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<PayrollSettingsView> {
  const currency = await payrollCurrency(tx, schoolId);
  const [settings] = await tx<
    {
      statutory_preset: StatutoryPreset;
      default_payment_account: string | null;
      updated_at: Date;
    }[]
  >`
    SELECT statutory_preset, default_payment_account, updated_at
    FROM app.payroll_settings WHERE school_id = ${schoolId}::uuid
  `;
  const rules = (await loadRuleRows(tx, schoolId)).map((row): StatutoryRuleView => ({
    id: row.id,
    name: row.name,
    name_ar: row.name_ar,
    employee_rate: rateText(row.employee_rate),
    employer_rate: rateText(row.employer_rate),
    base_includes_housing: row.base_includes_housing,
    base_includes_transport: row.base_includes_transport,
    base_includes_other: row.base_includes_other,
    cap_minor: row.cap_minor === null ? null : Number(row.cap_minor),
    applies_to: row.applies_to,
    country_code: row.country_code,
  }));
  return {
    configured: settings !== undefined,
    currency: currency.code,
    currency_minor_unit: currency.minorUnit,
    statutory_preset: settings?.statutory_preset ?? "none",
    default_payment_account: settings?.default_payment_account ?? null,
    rules,
    presets: statutoryPresets(currency.minorUnit),
    updated_at: settings?.updated_at.toISOString() ?? null,
  };
}

function validateRule(rule: SaveSettingsBody["rules"][number]): void {
  if (rule.applies_to !== "all" && !rule.country_code) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `"${rule.name}" applies by nationality, so it needs the country to compare with`,
    );
  }
}

/** Replace the settings and the rules as a set. Rates are recorded, never their amounts. */
export async function savePayrollSettings(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  body: SaveSettingsBody,
): Promise<PayrollSettingsView> {
  const currency = await getCurrencyByCode(tx, body.currency);
  if (!currency) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `Unknown currency: ${body.currency}`,
    );
  }
  body.rules.forEach(validateRule);
  const before = await getPayrollSettings(tx, schoolId);

  await tx`
    INSERT INTO app.payroll_settings (
      school_id, currency_id, statutory_preset, default_payment_account, updated_by
    ) VALUES (
      ${schoolId}::uuid, ${currency.id}::uuid, ${body.statutory_preset},
      ${body.default_payment_account ?? null}, ${userId}::uuid
    )
    ON CONFLICT (school_id) DO UPDATE
      SET currency_id = EXCLUDED.currency_id,
          statutory_preset = EXCLUDED.statutory_preset,
          default_payment_account = EXCLUDED.default_payment_account,
          updated_by = EXCLUDED.updated_by,
          updated_at = CURRENT_TIMESTAMP
  `;
  await tx`DELETE FROM app.payroll_statutory_rules WHERE school_id = ${schoolId}::uuid`;
  for (const [index, rule] of body.rules.entries()) {
    await tx`
      INSERT INTO app.payroll_statutory_rules (
        school_id, name, name_ar, employee_rate, employer_rate, base_includes_housing,
        base_includes_transport, base_includes_other, cap_minor, applies_to, country_code, sort_order
      ) VALUES (
        ${schoolId}::uuid, ${rule.name}, ${rule.name_ar?.trim() ? rule.name_ar.trim() : null},
        ${rule.employee_rate}::numeric, ${rule.employer_rate}::numeric,
        ${rule.base_includes_housing}, ${rule.base_includes_transport}, ${rule.base_includes_other},
        ${rule.cap_minor === null ? null : String(rule.cap_minor)}::bigint, ${rule.applies_to},
        ${rule.applies_to === "all" ? null : rule.country_code}, ${index}
      )
    `;
  }

  const after = await getPayrollSettings(tx, schoolId);
  const summary = (view: PayrollSettingsView) => ({
    currency: view.currency,
    statutory_preset: view.statutory_preset,
    default_payment_account: view.default_payment_account,
    rules: view.rules.map(
      (rule) =>
        `${rule.name}${rule.name_ar ? ` / ${rule.name_ar}` : ""}: ${rule.employee_rate}% / ${rule.employer_rate}% (${rule.applies_to})`,
    ),
  });
  await emitAuditLog(tx, {
    action: before.configured ? "update" : "insert",
    targetTable: "payroll_settings",
    targetId: schoolId,
    oldValues: before.configured ? summary(before) : null,
    newValues: summary(after),
  });
  return after;
}
