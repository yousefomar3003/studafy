import { ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { withTenantTx } from "../../db/tenant-tx";
import { emitAuditLog } from "../../middleware/auditEmitter";
import { copyYearConfiguration } from "../grading/copy-year-service";

import type { AcademicPeriodStatus } from "./academic-year-service";
import type { Database } from "../../db/client";
import type { TenantContext } from "../../db/tenant-tx";
import type { CopyYearSummary } from "../grading/copy-year-service";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StartYearFromPreviousOptions {
  sourceYearId: string;
  /** Copy last year's teachers onto the same sections and subjects. */
  includeTeacherAssignments: boolean;
  /** Work everything out, report it, and write nothing. */
  dryRun: boolean;
}

export interface StartYearFromPreviousResult {
  source_year_id: string;
  target_year_id: string;
  dry_run: boolean;
  terms: {
    /** Terms created in the new year, mirroring the source year's by sequence. */
    created: number;
    /** Terms the new year already had; they were kept and copying matched onto them. */
    kept: number;
  };
  /** What the grading copy (copyYearConfiguration) carried over. */
  grading: CopyYearSummary;
  /** School-wide set-up every year already shares: reported, never copied. */
  carried_over: {
    grade_levels: number;
    record_templates: number;
  };
  /** Everything that could not be carried over: skipped terms, then the grading copy's warnings. */
  warnings: string[];
}

interface YearRow {
  id: string;
  name: string;
  status: AcademicPeriodStatus;
}

/** Thrown inside a dry run's transaction so it rolls back, carrying the result out. */
class DryRunRollback extends Error {
  constructor(readonly result: StartYearFromPreviousResult) {
    super("dry run");
  }
}

// ---------------------------------------------------------------------------
// Start a year from the previous one
// ---------------------------------------------------------------------------

/**
 * Start a planned academic year from another year's set-up, in one transaction:
 *
 * 1. If the target year has no terms, create them mirroring the source year's by sequence number:
 *    same codes and names, dates moved by the gap between the two years' start dates and clamped
 *    inside the target year (a term the clamp leaves empty is skipped, with a warning). A target
 *    that already has terms keeps them; the grading copy matches onto them by sequence.
 * 2. Copy the grading set-up, sections and (optionally) teacher assignments with the grading
 *    module's own {@link copyYearConfiguration}.
 * 3. Report grade levels and record templates as carried over: they are school-wide, so every
 *    year already has them.
 *
 * The target must exist, be `planned`, and have no sections, subject configuration or teacher
 * assignments yet (409 otherwise; the grading copy adds its own draft-and-empty guard), so nothing
 * is ever mixed into an existing set-up. Nothing else is touched: the target is not activated (the
 * rollover does that), no enrolment changes, and no row of the source year or existing row of the
 * target is modified.
 *
 * A dry run executes exactly the same statements and then rolls the transaction back, so the
 * preview counts are the real ones (same guards, same matching, same warnings) and nothing is
 * written, the audit row included.
 */
export async function startYearFromPrevious(
  database: Database,
  tenant: TenantContext,
  targetYearId: string,
  options: StartYearFromPreviousOptions,
): Promise<StartYearFromPreviousResult> {
  try {
    return await withTenantTx(database, tenant, async (tx) => {
      const result = await executeStartYearFromPrevious(tx, tenant.schoolId, targetYearId, options);
      if (options.dryRun) throw new DryRunRollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return error.result;
    throw error;
  }
}

export async function executeStartYearFromPrevious(
  tx: TransactionSql,
  schoolId: string,
  targetYearId: string,
  options: StartYearFromPreviousOptions,
): Promise<StartYearFromPreviousResult> {
  const { sourceYearId } = options;
  if (sourceYearId === targetYearId) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Choose a different year to copy from",
    );
  }

  // Lock the target so two copies into it cannot interleave.
  const [target] = await tx<YearRow[]>`
    SELECT id, name, status FROM app.academic_years
    WHERE id = ${targetYearId}::uuid AND school_id = ${schoolId}::uuid
    FOR UPDATE
  `;
  if (!target) {
    throw new HTTPException(404, { message: "Academic year not found" });
  }
  const [source] = await tx<YearRow[]>`
    SELECT id, name, status FROM app.academic_years
    WHERE id = ${sourceYearId}::uuid AND school_id = ${schoolId}::uuid
  `;
  if (!source) {
    throw new HTTPException(404, { message: "Academic year to copy from not found" });
  }
  if (target.status !== "planned") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "Only a planned year can receive another year's set-up",
    );
  }

  const [existing] = await tx<{ sections: number; configs: number; assignments: number }[]>`
    SELECT
      (SELECT count(*) FROM app.sections
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${targetYearId}::uuid)::int AS sections,
      (SELECT count(*) FROM app.subject_configs
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${targetYearId}::uuid)::int AS configs,
      (SELECT count(*) FROM app.section_subject_teachers
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${targetYearId}::uuid)::int AS assignments
  `;
  if (existing && existing.sections + existing.configs + existing.assignments > 0) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "This year already has sections or subjects set up; copying would mix two set-ups",
    );
  }

  // 1. Terms.
  const warnings: string[] = [];
  const [termCount] = await tx<{ count: number }[]>`
    SELECT count(*)::int AS count FROM app.terms
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${targetYearId}::uuid
  `;
  const kept = termCount?.count ?? 0;
  let created = 0;
  if (kept === 0) {
    // Each source term moves by the gap between the years' first days (date - date is a day count,
    // date + integer a date), then is clamped inside the target year.
    const planned = await tx<
      {
        code: string;
        name: string;
        name_ar: string | null;
        sequence_number: number;
        starts_on: string;
        ends_on: string;
      }[]
    >`
      WITH years AS (
        SELECT target.starts_on AS target_starts_on, target.ends_on AS target_ends_on,
               (target.starts_on - source.starts_on) AS shift
        FROM app.academic_years AS target, app.academic_years AS source
        WHERE target.id = ${targetYearId}::uuid AND target.school_id = ${schoolId}::uuid
          AND source.id = ${sourceYearId}::uuid AND source.school_id = ${schoolId}::uuid
      )
      SELECT term.code, term.name, term.name_ar, term.sequence_number,
             to_char(GREATEST(term.starts_on + years.shift, years.target_starts_on), 'YYYY-MM-DD') AS starts_on,
             to_char(LEAST(term.ends_on + years.shift, years.target_ends_on), 'YYYY-MM-DD') AS ends_on
      FROM app.terms AS term, years
      WHERE term.school_id = ${schoolId}::uuid AND term.academic_year_id = ${sourceYearId}::uuid
      ORDER BY term.sequence_number
    `;
    for (const term of planned) {
      if (term.ends_on <= term.starts_on) {
        warnings.push(
          `${term.name} falls outside the new year's dates and was not created; add it by hand.`,
        );
        continue;
      }
      await tx`
        INSERT INTO app.terms
          (school_id, academic_year_id, code, name, name_ar, sequence_number, starts_on, ends_on, status)
        VALUES (${schoolId}::uuid, ${targetYearId}::uuid, ${term.code}, ${term.name}, ${term.name_ar},
                ${term.sequence_number}, ${term.starts_on}::date, ${term.ends_on}::date, 'planned')
      `;
      created += 1;
    }
  }

  // 2. Grading set-up, sections and teacher assignments: the grading module's copy, unchanged.
  const grading = await copyYearConfiguration(tx, schoolId, sourceYearId, targetYearId, {
    includeTeacherAssignments: options.includeTeacherAssignments,
  });
  warnings.push(...grading.warnings);

  // 3. School-wide set-up: already shared by every year.
  const [carried] = await tx<{ grade_levels: number; record_templates: number }[]>`
    SELECT
      (SELECT count(*) FROM app.grade_levels WHERE school_id = ${schoolId}::uuid)::int AS grade_levels,
      (SELECT count(*) FROM app.record_templates WHERE school_id = ${schoolId}::uuid)::int AS record_templates
  `;

  const result: StartYearFromPreviousResult = {
    source_year_id: sourceYearId,
    target_year_id: targetYearId,
    dry_run: options.dryRun,
    terms: { created, kept },
    grading,
    carried_over: {
      grade_levels: carried?.grade_levels ?? 0,
      record_templates: carried?.record_templates ?? 0,
    },
    warnings,
  };

  await emitAuditLog(tx, {
    action: "update",
    targetTable: "academic_years",
    targetId: targetYearId,
    oldValues: { status: target.status, set_up: false },
    newValues: {
      set_up_copied_from_year_id: sourceYearId,
      include_teacher_assignments: options.includeTeacherAssignments,
      terms_created: created,
      terms_kept: kept,
      sections_created: grading.sections_created,
      subject_configs: grading.subject_configs,
      teacher_assignments: grading.teacher_assignments,
      warnings: warnings.length,
    },
  });

  return result;
}
