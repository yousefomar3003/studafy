/**
 * Financial hold (000289): while a student owes more than the school's threshold, the school can
 * hold back their move to the next year and the release of their report cards to the parent app.
 * Off by default. Finance or an admin lets a student through with a reason (audit-logged).
 *
 * The rule lives in one SQL function, app.student_financial_holds(), which every caller uses: the
 * promotion apply (academics/promotion-service.ts), the report card reads
 * (grading/routes/results-routes.ts), and the finance/admin badges. It is SECURITY DEFINER, so a
 * principal's or parent's transaction can ask without reading finance tables itself.
 */

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";
import { emitAuditLog } from "../../../middleware/auditEmitter";
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from "../currency";

import type { TransactionSql } from "postgres";

export interface FinancialHoldSettings {
  configured: boolean;
  is_enabled: boolean;
  min_outstanding: string | null;
  min_outstanding_minor: number | null;
  currency: string | null;
  currency_minor_unit: number | null;
  min_days_overdue: number | null;
  blocks_promotion: boolean;
  blocks_report_cards: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

export interface FinancialHoldSettingsInput {
  is_enabled: boolean;
  min_outstanding?: number | null;
  currency?: string | null;
  min_days_overdue?: number | null;
  blocks_promotion: boolean;
  blocks_report_cards: boolean;
}

export interface StudentHold {
  student_id: string;
  /** Over the threshold (whether or not overridden). */
  over_threshold: boolean;
  overridden: boolean;
  /** Over the threshold and not overridden: the blocked actions refuse. */
  on_hold: boolean;
  blocks_promotion: boolean;
  blocks_report_cards: boolean;
  amount: string | null;
  amount_minor: number;
  currency: string | null;
  oldest_due_date: string | null;
  days_overdue: number | null;
  override: {
    id: string;
    reason: string;
    created_by: string;
    created_at: string;
  } | null;
}

export async function getFinancialHoldSettings(
  tx: TransactionSql,
  schoolId: string,
): Promise<FinancialHoldSettings> {
  const [row] = await tx<
    {
      is_enabled: boolean;
      min_outstanding_minor: string | null;
      currency: string | null;
      minor_unit: number | null;
      min_days_overdue: number | null;
      blocks_promotion: boolean;
      blocks_report_cards: boolean;
      updated_by: string;
      updated_at: Date;
    }[]
  >`
    SELECT s.is_enabled, s.min_outstanding_minor::text AS min_outstanding_minor,
           c.code AS currency, c.minor_unit, s.min_days_overdue, s.blocks_promotion,
           s.blocks_report_cards, s.updated_by, s.updated_at
    FROM app.financial_hold_settings AS s
    LEFT JOIN app.currencies AS c ON c.id = s.currency_id
    WHERE s.school_id = ${schoolId}::uuid
  `;
  if (!row) {
    return {
      configured: false,
      is_enabled: false,
      min_outstanding: null,
      min_outstanding_minor: null,
      currency: null,
      currency_minor_unit: null,
      min_days_overdue: null,
      blocks_promotion: true,
      blocks_report_cards: false,
      updated_by: null,
      updated_at: null,
    };
  }
  const minor = row.min_outstanding_minor === null ? null : BigInt(row.min_outstanding_minor);
  return {
    configured: true,
    is_enabled: row.is_enabled,
    min_outstanding:
      minor === null || row.minor_unit === null ? null : formatMinorUnits(minor, row.minor_unit),
    min_outstanding_minor: minor === null ? null : Number(minor),
    currency: row.currency,
    currency_minor_unit: row.minor_unit,
    min_days_overdue: row.min_days_overdue,
    blocks_promotion: row.blocks_promotion,
    blocks_report_cards: row.blocks_report_cards,
    updated_by: row.updated_by,
    updated_at: row.updated_at.toISOString(),
  };
}

export async function saveFinancialHoldSettings(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  input: FinancialHoldSettingsInput,
): Promise<void> {
  const invalid = (message: string): never => {
    throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, message);
  };
  let currencyId: string | null = null;
  let minorAmount: bigint | null = null;
  if (input.min_outstanding !== undefined && input.min_outstanding !== null) {
    const [school] = await tx<{ code: string }[]>`
      SELECT c.code FROM app.schools AS s JOIN app.currencies AS c ON c.id = s.default_currency_id
      WHERE s.id = ${schoolId}::uuid
    `;
    const currency = await getCurrencyByCode(tx, input.currency ?? school?.code ?? "JOD");
    if (!currency) invalid("Unknown or inactive currency");
    currencyId = currency!.id;
    minorAmount = toMinorUnits(input.min_outstanding, currency!.minorUnit);
    if (minorAmount <= 0n) invalid("The amount threshold must be positive");
  }
  const days = input.min_days_overdue ?? null;
  if (input.is_enabled) {
    if (minorAmount === null && days === null) {
      invalid("Set an amount owed, a number of days overdue, or both");
    }
    if (!input.blocks_promotion && !input.blocks_report_cards) {
      invalid("Choose what the hold blocks");
    }
  }
  const [before] = await tx<Record<string, unknown>[]>`
    SELECT is_enabled, min_outstanding_minor::text AS min_outstanding_minor, min_days_overdue,
           blocks_promotion, blocks_report_cards
    FROM app.financial_hold_settings WHERE school_id = ${schoolId}::uuid
  `;
  await tx`
    INSERT INTO app.financial_hold_settings (
      school_id, is_enabled, min_outstanding_minor, currency_id, min_days_overdue,
      blocks_promotion, blocks_report_cards, updated_by
    ) VALUES (
      ${schoolId}::uuid, ${input.is_enabled}, ${minorAmount?.toString() ?? null}::bigint,
      ${currencyId}::uuid, ${days}, ${input.blocks_promotion}, ${input.blocks_report_cards},
      ${userId}::uuid
    )
    ON CONFLICT (school_id) DO UPDATE SET
      is_enabled = EXCLUDED.is_enabled,
      min_outstanding_minor = EXCLUDED.min_outstanding_minor,
      currency_id = EXCLUDED.currency_id,
      min_days_overdue = EXCLUDED.min_days_overdue,
      blocks_promotion = EXCLUDED.blocks_promotion,
      blocks_report_cards = EXCLUDED.blocks_report_cards,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `;
  await emitAuditLog(tx, {
    action: before ? "update" : "insert",
    targetTable: "financial_hold_settings",
    targetId: schoolId,
    oldValues: before ?? null,
    newValues: {
      is_enabled: input.is_enabled,
      min_outstanding_minor: minorAmount?.toString() ?? null,
      min_days_overdue: days,
      blocks_promotion: input.blocks_promotion,
      blocks_report_cards: input.blocks_report_cards,
    },
  });
}

/** The hold of each student, from app.student_financial_holds(). */
export async function studentHolds(
  tx: TransactionSql,
  studentIds: readonly string[],
): Promise<Map<string, StudentHold>> {
  const ids = [...new Set(studentIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx<
    {
      student_id: string;
      held: boolean;
      overridden: boolean;
      blocks_promotion: boolean;
      blocks_report_cards: boolean;
      qualifying_minor: string;
      currency_code: string | null;
      oldest_due_date: string | null;
      days_overdue: number | null;
    }[]
  >`
    SELECT student_id, held, overridden, blocks_promotion, blocks_report_cards,
           qualifying_minor::text AS qualifying_minor, currency_code,
           oldest_due_date::text AS oldest_due_date, days_overdue
    FROM app.student_financial_holds(${ids}::uuid[])
  `;
  const minorUnits = new Map<string, number>();
  for (const code of new Set(
    rows.flatMap((row) => (row.currency_code ? [row.currency_code] : [])),
  )) {
    const currency = await getCurrencyByCode(tx, code);
    if (currency) minorUnits.set(code, currency.minorUnit);
  }
  return new Map(
    rows.map((row) => {
      const minor = BigInt(row.qualifying_minor);
      const unit = row.currency_code ? minorUnits.get(row.currency_code) : undefined;
      return [
        row.student_id,
        {
          student_id: row.student_id,
          over_threshold: row.held,
          overridden: row.overridden,
          on_hold: row.held && !row.overridden,
          blocks_promotion: row.blocks_promotion,
          blocks_report_cards: row.blocks_report_cards,
          amount: unit === undefined ? null : formatMinorUnits(minor, unit),
          amount_minor: Number(minor),
          currency: row.currency_code,
          oldest_due_date: row.oldest_due_date,
          days_overdue: row.days_overdue,
          override: null,
        },
      ];
    }),
  );
}

/** `studentHolds` with each active override's reason and author (finance's view). */
export async function studentHoldsWithOverrides(
  tx: TransactionSql,
  schoolId: string,
  studentIds: readonly string[],
): Promise<StudentHold[]> {
  const holds = await studentHolds(tx, studentIds);
  if (holds.size === 0) return [];
  const overrides = await tx<
    { id: string; student_id: string; reason: string; created_by: string; created_at: Date }[]
  >`
    SELECT id, student_id, reason, created_by, created_at
    FROM app.financial_hold_overrides
    WHERE school_id = ${schoolId}::uuid AND student_id = ANY(${[...holds.keys()]}::uuid[])
      AND revoked_at IS NULL
  `;
  for (const override of overrides) {
    const hold = holds.get(override.student_id);
    if (hold) {
      hold.override = {
        id: override.id,
        reason: override.reason,
        created_by: override.created_by,
        created_at: override.created_at.toISOString(),
      };
    }
  }
  return [...holds.values()];
}

/** Students the hold stops from `action` right now. */
export async function heldStudents(
  tx: TransactionSql,
  studentIds: readonly string[],
  action: "promotion" | "report_cards",
): Promise<Set<string>> {
  const holds = await studentHolds(tx, studentIds);
  return new Set(
    [...holds.values()]
      .filter(
        (hold) =>
          hold.on_hold &&
          (action === "promotion" ? hold.blocks_promotion : hold.blocks_report_cards),
      )
      .map((hold) => hold.student_id),
  );
}

/** Refuse a parent's or student's report card read while the student is on hold. */
export async function assertReportCardsReleased(
  tx: TransactionSql,
  studentId: string,
): Promise<void> {
  if ((await heldStudents(tx, [studentId], "report_cards")).size > 0) {
    throw new CodedHttpException(
      403,
      ERROR_CODES.FINANCIAL_HOLD_REPORT_CARDS,
      "Report cards are held until the outstanding fees are settled. Please contact the school's " +
        "finance office.",
    );
  }
}

export async function overrideFinancialHold(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  studentId: string,
  reason: string,
): Promise<void> {
  const [existing] = await tx<{ id: string }[]>`
    SELECT id FROM app.financial_hold_overrides
    WHERE school_id = ${schoolId}::uuid AND student_id = ${studentId}::uuid AND revoked_at IS NULL
    FOR UPDATE
  `;
  if (existing) {
    // A new reason replaces the old: the old override is revoked and kept.
    await tx`
      UPDATE app.financial_hold_overrides
      SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ${userId}::uuid
      WHERE id = ${existing.id}::uuid AND school_id = ${schoolId}::uuid
    `;
  }
  // FINANCE cannot read app.students under its role scope; the foreign key says whether the
  // student is the school's.
  const [created] = await tx
    .savepoint(
      (sp) => sp<{ id: string }[]>`
      INSERT INTO app.financial_hold_overrides (school_id, student_id, reason, created_by)
      VALUES (${schoolId}::uuid, ${studentId}::uuid, ${reason.trim()}, ${userId}::uuid)
      RETURNING id
    `,
    )
    .catch((error: unknown) => {
      if ((error as { code?: string }).code === "23503") {
        throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Student not found");
      }
      throw error;
    });
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "financial_hold_overrides",
    targetId: created!.id,
    newValues: { student_id: studentId, reason: reason.trim(), replaces: existing?.id ?? null },
  });
}

export async function revokeFinancialHoldOverride(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  studentId: string,
): Promise<void> {
  const [revoked] = await tx<{ id: string; reason: string }[]>`
    UPDATE app.financial_hold_overrides
    SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ${userId}::uuid
    WHERE school_id = ${schoolId}::uuid AND student_id = ${studentId}::uuid AND revoked_at IS NULL
    RETURNING id, reason
  `;
  if (!revoked) {
    throw new CodedHttpException(
      404,
      ERROR_CODES.FINANCIAL_HOLD_OVERRIDE_NOT_FOUND,
      "The student has no active override",
    );
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "financial_hold_overrides",
    targetId: revoked.id,
    oldValues: { revoked: false, reason: revoked.reason },
    newValues: { revoked: true, student_id: studentId },
  });
}
