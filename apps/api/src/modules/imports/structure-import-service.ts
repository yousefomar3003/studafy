/**
 * School structure import (000275): grades, sections, subjects per grade and who teaches what, from
 * the Excel template (structure-template-workbook.ts). Upload -> preview -> confirm.
 *
 *   - Upload reads the sheets, loads the school's live structure for the target year and classifies
 *     every row (structure-plan.ts). It writes only the import and its staged rows; nothing in the
 *     structure tables changes.
 *   - Confirm runs synchronously, in the request's one transaction. The volume is small (a school's
 *     structure is tens of grades and sections and a few hundred subject and teacher rows), and an
 *     admin wants to see the result at once, so there is no queue job. It re-plans the staged rows
 *     against live data (which may have changed since the preview) and creates only rows that were
 *     `create` in the preview and still are, each through the service the academic setup pages use
 *     (createGradeLevel, createSection, createSubject, createSubjectConfig, createTeacherAssignment),
 *     so their validation and audit apply. Each row runs on its own savepoint: one the rules refuse
 *     is reported and the rest go on. Nothing that exists is ever updated or deleted.
 */

import { ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";
import { createGradeLevel, createSection } from "../academics/section-service";
import { createSubject } from "../academics/subject-service";
import { assertConfigEditable, requireYear } from "../grading/access";
import {
  createSubjectConfig,
  createTeacherAssignment,
  upsertProgram,
} from "../grading/config-service";
import { getExamTemplate } from "../grading/exam-structure";

import {
  existingId,
  MAX_STRUCTURE_ROWS,
  planStructureImport,
  readStructureSheets,
  STRUCTURE_SHEETS,
} from "./structure-plan";

import type {
  PlannedStructureRow,
  StructureAction,
  StructureSheet,
  StructureSnapshot,
  StructureSourceRow,
} from "./structure-plan";
import type { SubjectConfigInput } from "../grading/config-service";
import type { JSONValue, TransactionSql } from "postgres";

export type StructureOutcome = "created" | "skipped" | "failed";

export interface StructureImportRow {
  sheet: StructureSheet;
  line_number: number;
  source: Record<string, string>;
  parsed: Record<string, unknown>;
  action: StructureAction;
  issue: string | null;
  outcome: StructureOutcome | null;
  outcome_issue: string | null;
}

export interface StructureImportRecord {
  id: string;
  school_id: string;
  academic_year_id: string;
  academic_year_name: string;
  uploaded_by: string;
  uploaded_by_name: string | null;
  confirmed_by: string | null;
  status: "validated" | "completed";
  file_name: string;
  row_count: number;
  create_rows: number;
  exists_rows: number;
  error_rows: number;
  created_rows: number | null;
  skipped_rows: number | null;
  failed_rows: number | null;
  created_at: Date;
  updated_at: Date;
  confirmed_at: Date | null;
}

export interface StructureImportDetail extends StructureImportRecord {
  rows: StructureImportRow[];
}

export interface StructureUploadInput {
  file_name: string;
  academic_year_id?: string;
  sheets: Partial<Record<StructureSheet, string>>;
}

function importColumns(tx: TransactionSql) {
  return tx`
    structure_imports.id, structure_imports.school_id, structure_imports.academic_year_id,
    year.name AS academic_year_name, structure_imports.uploaded_by,
    uploader.display_name AS uploaded_by_name, structure_imports.confirmed_by,
    structure_imports.status::text AS status, structure_imports.file_name,
    structure_imports.row_count, structure_imports.create_rows, structure_imports.exists_rows,
    structure_imports.error_rows, structure_imports.created_rows, structure_imports.skipped_rows,
    structure_imports.failed_rows, structure_imports.created_at, structure_imports.updated_at,
    structure_imports.confirmed_at
  `;
}

function importJoins(tx: TransactionSql) {
  return tx`
    JOIN app.academic_years AS year
      ON year.id = structure_imports.academic_year_id AND year.school_id = structure_imports.school_id
    LEFT JOIN app.users AS uploader
      ON uploader.id = structure_imports.uploaded_by AND uploader.school_id = structure_imports.school_id
  `;
}

function notFound(): never {
  throw new CodedHttpException(404, ERROR_CODES.IMPORT_NOT_FOUND, "Import not found.");
}

/** The year the import targets: the one chosen (planned or active), else the active year. */
async function resolveYear(
  tx: TransactionSql,
  schoolId: string,
  yearId: string | undefined,
): Promise<string> {
  const [year] = yearId
    ? await tx<{ id: string; status: string }[]>`
        SELECT id, status::text AS status FROM app.academic_years
        WHERE id = ${yearId}::uuid AND school_id = ${schoolId}::uuid
      `
    : await tx<{ id: string; status: string }[]>`
        SELECT id, status::text AS status FROM app.academic_years
        WHERE school_id = ${schoolId}::uuid AND status = 'active'
        ORDER BY starts_on DESC
        LIMIT 1
      `;
  if (!year) {
    if (yearId) {
      throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Academic year not found");
    }
    throw new CodedHttpException(
      409,
      ERROR_CODES.ACADEMIC_YEAR_NOT_ACTIVE,
      "The school has no active academic year; choose a planned year to import into",
    );
  }
  if (year.status !== "active" && year.status !== "planned") {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Choose an active or planned academic year",
    );
  }
  assertConfigEditable(await requireYear(tx, schoolId, year.id));
  return year.id;
}

/** The school's structure as the plan sees it: school-level grades and subjects, the year's rest. */
export async function loadStructureSnapshot(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
): Promise<StructureSnapshot> {
  const grades = await tx<StructureSnapshot["grades"][number][]>`
    SELECT id, name, name_ar, sort_order, archived_at IS NOT NULL AS archived
    FROM app.grade_levels WHERE school_id = ${schoolId}::uuid
    ORDER BY sort_order, name
  `;
  const sections = await tx<StructureSnapshot["sections"][number][]>`
    SELECT id, grade_level_id, name, name_ar, archived_at IS NOT NULL AS archived
    FROM app.sections
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
  `;
  const subjects = await tx<StructureSnapshot["subjects"][number][]>`
    SELECT id, code, name, name_ar FROM app.subjects WHERE school_id = ${schoolId}::uuid
  `;
  const configs = await tx<
    { grade_level_id: string; section_id: string | null; subject_id: string; excluded: boolean }[]
  >`
    SELECT grade_level_id, section_id, subject_id, is_excluded AS excluded
    FROM app.subject_configs
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
  `;
  const programs = await tx<{ grade_level_id: string }[]>`
    SELECT grade_level_id FROM app.grade_programs
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
  `;
  const teachers = await tx<StructureSnapshot["teachers"][number][]>`
    SELECT teacher.id, person.normalized_email AS email, teacher.employee_number,
           person.display_name AS name,
           teacher.employment_status::text NOT IN ('terminated', 'archived') AS active
    FROM app.teachers AS teacher
    LEFT JOIN app.users AS person
      ON person.id = teacher.user_id AND person.school_id = teacher.school_id
    WHERE teacher.school_id = ${schoolId}::uuid
  `;
  const assignments = await tx<StructureSnapshot["assignments"][number][]>`
    SELECT section_id, subject_id, teacher_id FROM app.section_subject_teachers
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
  `;
  return {
    grades,
    sections,
    subjects,
    gradeConfigs: configs
      .filter((config) => config.section_id === null)
      .map(({ grade_level_id, subject_id }) => ({ grade_level_id, subject_id })),
    sectionConfigs: configs
      .filter((config) => config.section_id !== null)
      .map((config) => ({
        section_id: config.section_id!,
        subject_id: config.subject_id,
        excluded: config.excluded,
      })),
    programs: programs.map((row) => row.grade_level_id),
    teachers,
    assignments,
  };
}

/** Read, classify and stage a workbook. Writes nothing to the structure tables. */
export async function uploadStructureImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  input: StructureUploadInput,
): Promise<StructureImportDetail> {
  const { rows, issues } = readStructureSheets(input.sheets);
  if (rows.length > MAX_STRUCTURE_ROWS) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.IMPORT_ROWS_EXCEED_LIMIT,
      `The workbook exceeds the maximum of ${MAX_STRUCTURE_ROWS} rows (found ${rows.length}).`,
    );
  }
  if (rows.length === 0 && issues.length === 0) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.IMPORT_VALIDATION_FAILED,
      "The workbook has no grades, sections, subjects or teaching rows.",
    );
  }
  const yearId = await resolveYear(tx, schoolId, input.academic_year_id);
  const planned = planStructureImport(rows, await loadStructureSnapshot(tx, schoolId, yearId));

  const staged = [
    ...planned.map((row) => ({
      sheet: row.sheet,
      line_number: row.line_number,
      source: row.source,
      parsed: row.parsed,
      action: row.action,
      issue: row.issue,
    })),
    ...issues.map((issue) => ({
      sheet: issue.sheet,
      line_number: issue.line_number,
      source: {},
      parsed: { columns: issue.columns.join(", ") },
      action: "error" as const,
      issue: issue.issue,
    })),
  ];
  const count = (action: StructureAction) => staged.filter((row) => row.action === action).length;

  const [created] = await tx<{ id: string }[]>`
    INSERT INTO app.structure_imports (
      school_id, academic_year_id, uploaded_by, status, file_name,
      row_count, create_rows, exists_rows, error_rows
    ) VALUES (
      ${schoolId}::uuid, ${yearId}::uuid, ${userId}::uuid, 'validated', ${input.file_name},
      ${staged.length}, ${count("create")}, ${count("exists")}, ${count("error")}
    )
    RETURNING id
  `;
  const importId = created!.id;
  for (let index = 0; index < staged.length; index += 1_000) {
    const chunk = staged.slice(index, index + 1_000);
    await tx`
      INSERT INTO app.structure_import_rows
        (school_id, import_id, sheet, line_number, source, parsed, action, issue)
      SELECT ${schoolId}::uuid, ${importId}::uuid, row.sheet, row.line_number, row.source,
             row.parsed, row.action, row.issue
      FROM jsonb_to_recordset(${tx.json(chunk as unknown as JSONValue)}::jsonb)
        AS row (sheet text, line_number int, source jsonb, parsed jsonb, action text, issue text)
    `;
  }

  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "structure_imports",
    targetId: importId,
    newValues: {
      file_name: input.file_name,
      academic_year_id: yearId,
      row_count: staged.length,
      create_rows: count("create"),
      exists_rows: count("exists"),
      error_rows: count("error"),
    },
  });
  return getStructureImport(tx, schoolId, importId);
}

export async function getStructureImport(
  tx: TransactionSql,
  schoolId: string,
  importId: string,
): Promise<StructureImportDetail> {
  const [record] = await tx<StructureImportRecord[]>`
    SELECT ${importColumns(tx)}
    FROM app.structure_imports ${importJoins(tx)}
    WHERE structure_imports.id = ${importId}::uuid AND structure_imports.school_id = ${schoolId}::uuid
  `;
  if (!record) notFound();
  const rows = await tx<StructureImportRow[]>`
    SELECT sheet, line_number, source, parsed, action, issue, outcome, outcome_issue
    FROM app.structure_import_rows
    WHERE school_id = ${schoolId}::uuid AND import_id = ${importId}::uuid
    ORDER BY array_position(${STRUCTURE_SHEETS as unknown as string[]}::text[], sheet), line_number
  `;
  return { ...record, rows };
}

/** Imports newest first, keyset-paginated on (created_at, id) like the student import history. */
export async function listStructureImports(
  tx: TransactionSql,
  schoolId: string,
  params: { limit: number; cursor?: string },
): Promise<{ rows: StructureImportRecord[]; next_cursor: string | null }> {
  let cursorFilter = tx``;
  if (params.cursor) {
    const separator = params.cursor.lastIndexOf(":");
    const createdAt = new Date(params.cursor.slice(0, separator));
    const id = params.cursor.slice(separator + 1);
    if (Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
      throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, "Invalid cursor");
    }
    cursorFilter = tx`AND (structure_imports.created_at, structure_imports.id) < (${createdAt}::timestamptz, ${id}::uuid)`;
  }
  const rows = await tx<StructureImportRecord[]>`
    SELECT ${importColumns(tx)}
    FROM app.structure_imports ${importJoins(tx)}
    WHERE structure_imports.school_id = ${schoolId}::uuid ${cursorFilter}
    ORDER BY structure_imports.created_at DESC, structure_imports.id DESC
    LIMIT ${params.limit + 1}
  `;
  const page = rows.slice(0, params.limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    next_cursor:
      rows.length > params.limit && last ? `${last.created_at.toISOString()}:${last.id}` : null,
  };
}

// ---------------------------------------------------------------------------
// Confirm
// ---------------------------------------------------------------------------

/** A new subject's grading: the subject editor's defaults on the school's exam system. */
async function newSubjectConfigInput(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
): Promise<SubjectConfigInput> {
  const template = await getExamTemplate(tx, schoolId, yearId);
  return {
    requirement: "mandatory",
    include_in_average: true,
    include_on_certificate: true,
    average_weight: 1,
    credits: null,
    course_level: null,
    gpa_boost: 0,
    grading_method: "weighted",
    max_marks: 100,
    pass_percentage: 50,
    final_exam_pass_percentage: null,
    grade_scale_id: null,
    rounding_decimals: 2,
    rounding_mode: "half_up",
    missing_mark_policy: "incomplete",
    absent_policy: "incomplete",
    retake_policy: "none",
    retake_cap_percentage: null,
    teachers_can_add_assessments: false,
    teacher_assessments_require_approval: true,
    instructions: null,
    term_weights: template.term_weights,
    categories: template.categories,
    assessments: template.assessments,
  };
}

/** Why a create was refused, when it is a refusal (a rule or a constraint), not a bug. */
function refusal(error: unknown): string | null {
  if (error instanceof CodedHttpException || error instanceof HTTPException) {
    return error.message.slice(0, 500) || "refused";
  }
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  if (typeof code === "string" && code.startsWith("23")) {
    return String((error as Error).message ?? "constraint violation").slice(0, 500);
  }
  return null;
}

class DependencyFailed extends Error {}

interface RowResult {
  sheet: StructureSheet;
  line_number: number;
  outcome: StructureOutcome;
  outcome_issue: string | null;
}

/**
 * Create the preview's `create` rows that are still missing, in one transaction. Retrying with the
 * same idempotency key returns the confirmed import unchanged.
 */
export async function confirmStructureImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  importId: string,
  idempotencyKey?: string,
): Promise<StructureImportDetail> {
  if (idempotencyKey) {
    const [existing] = await tx<{ id: string }[]>`
      SELECT id FROM app.structure_imports
      WHERE school_id = ${schoolId}::uuid AND idempotency_key = ${idempotencyKey}
    `;
    if (existing) return getStructureImport(tx, schoolId, existing.id);
  }
  const [locked] = await tx<
    { status: string; academic_year_id: string; idempotency_key: string | null }[]
  >`
    SELECT status::text AS status, academic_year_id, idempotency_key
    FROM app.structure_imports
    WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
    FOR UPDATE
  `;
  if (!locked) notFound();
  if (locked.status === "completed") {
    // A concurrent retry with the same key waited on the lock above.
    if (idempotencyKey && locked.idempotency_key === idempotencyKey) {
      return getStructureImport(tx, schoolId, importId);
    }
    throw new CodedHttpException(
      409,
      ERROR_CODES.IMPORT_INVALID_STATE,
      "This import has already been confirmed.",
    );
  }
  const yearId = locked.academic_year_id;
  assertConfigEditable(await requireYear(tx, schoolId, yearId));

  const stored = await tx<
    {
      sheet: StructureSheet;
      line_number: number;
      source: Record<string, string>;
      action: StructureAction;
    }[]
  >`
    SELECT sheet, line_number, source, action FROM app.structure_import_rows
    WHERE school_id = ${schoolId}::uuid AND import_id = ${importId}::uuid
  `;
  // Rows the preview refused stay out: nothing depends on them, and they are never created.
  const sourceRows: StructureSourceRow[] = stored
    .filter((row) => row.action !== "error")
    .map(({ sheet, line_number, source }) => ({ sheet, line_number, source }));
  const toCreate = new Set(
    stored.filter((row) => row.action === "create").map((row) => `${row.sheet}:${row.line_number}`),
  );
  const replanned = planStructureImport(
    sourceRows,
    await loadStructureSnapshot(tx, schoolId, yearId),
  );

  const created = new Map<string, string>();
  const resolve = (ref: string): string => {
    const id = existingId(ref) ?? created.get(ref);
    if (!id) throw new DependencyFailed();
    return id;
  };
  let configInput: SubjectConfigInput | null = null;
  const programs = new Set<string>();
  const results: RowResult[] = [];
  const createdIds = {
    grades: [] as string[],
    sections: [] as string[],
    subjects: [] as string[],
    configs: [] as string[],
    teaching: [] as string[],
  };

  async function apply(row: PlannedStructureRow): Promise<string | null> {
    const plan = row.apply!;
    switch (plan.sheet) {
      case "grades": {
        const grade = await tx.savepoint((sp) =>
          createGradeLevel(sp, schoolId, {
            name: plan.name,
            name_ar: plan.name_ar,
            sort_order: plan.sort_order,
          }),
        );
        created.set(plan.key, grade.id);
        return grade.id;
      }
      case "sections": {
        const gradeId = resolve(plan.grade);
        const section = await tx.savepoint((sp) =>
          createSection(sp, schoolId, {
            academic_year_id: yearId,
            grade_level_id: gradeId,
            name: plan.name,
          }),
        );
        created.set(plan.key, section.id);
        return section.id;
      }
      case "subjects": {
        const gradeId = resolve(plan.grade);
        if (plan.new_subject && !created.has(plan.new_subject.key)) {
          const next = plan.new_subject;
          const subject = await tx.savepoint((sp) =>
            createSubject(sp, schoolId, {
              code: next.code,
              name: next.name,
              name_ar: next.name_ar,
              status: "active",
            }),
          );
          created.set(next.key, subject.id);
          createdIds.subjects.push(subject.id);
        }
        const subjectId = resolve(plan.subject);
        configInput ??= await newSubjectConfigInput(tx, schoolId, yearId);
        const input = configInput;
        const saved = await tx.savepoint(async (sp) => {
          // A subject needs its grade's grading program; one is created only when there is none.
          if (!programs.has(gradeId)) {
            const [program] = await sp<{ id: string }[]>`
              SELECT id FROM app.grade_programs
              WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
                AND grade_level_id = ${gradeId}::uuid
            `;
            if (!program) await upsertProgram(sp, schoolId, yearId, gradeId, {});
          }
          return createSubjectConfig(
            sp,
            schoolId,
            userId,
            { yearId, gradeLevelId: gradeId, sectionId: null, subjectId },
            input,
          );
        });
        programs.add(gradeId);
        return saved.config.id;
      }
      case "teaching": {
        const assignment = await tx.savepoint((sp) =>
          createTeacherAssignment(sp, schoolId, {
            section_id: resolve(plan.section),
            subject_id: resolve(plan.subject),
            teacher_id: plan.teacher_id,
          }),
        );
        return assignment.id;
      }
    }
  }

  for (const row of replanned) {
    const key = `${row.sheet}:${row.line_number}`;
    if (!toCreate.has(key)) continue;
    const base = { sheet: row.sheet, line_number: row.line_number };
    if (row.action === "exists") {
      results.push({ ...base, outcome: "skipped", outcome_issue: "now_exists" });
      continue;
    }
    if (row.action === "error") {
      results.push({ ...base, outcome: "failed", outcome_issue: row.issue });
      continue;
    }
    try {
      const id = await apply(row);
      if (id) createdIds[row.sheet === "subjects" ? "configs" : row.sheet].push(id);
      results.push({ ...base, outcome: "created", outcome_issue: null });
    } catch (error) {
      if (error instanceof DependencyFailed) {
        results.push({ ...base, outcome: "failed", outcome_issue: "dependency_failed" });
        continue;
      }
      const reason = refusal(error);
      if (reason === null) throw error;
      results.push({ ...base, outcome: "failed", outcome_issue: reason });
    }
  }

  if (results.length > 0) {
    await tx`
      UPDATE app.structure_import_rows AS target
      SET outcome = result.outcome, outcome_issue = result.outcome_issue
      FROM jsonb_to_recordset(${tx.json(results as unknown as JSONValue)}::jsonb)
        AS result (sheet text, line_number int, outcome text, outcome_issue text)
      WHERE target.school_id = ${schoolId}::uuid AND target.import_id = ${importId}::uuid
        AND target.sheet = result.sheet AND target.line_number = result.line_number
    `;
  }
  const tally = (outcome: StructureOutcome) =>
    results.filter((result) => result.outcome === outcome).length;
  await tx`
    UPDATE app.structure_imports
    SET status = 'completed', idempotency_key = ${idempotencyKey ?? null},
        confirmed_by = ${userId}::uuid, confirmed_at = CURRENT_TIMESTAMP,
        created_rows = ${tally("created")}, skipped_rows = ${tally("skipped")},
        failed_rows = ${tally("failed")}, updated_at = CURRENT_TIMESTAMP
    WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "structure_imports",
    targetId: importId,
    oldValues: { status: "validated" },
    newValues: {
      status: "completed",
      idempotency_key: idempotencyKey ?? null,
      academic_year_id: yearId,
      created_rows: tally("created"),
      skipped_rows: tally("skipped"),
      failed_rows: tally("failed"),
      grade_level_ids: createdIds.grades,
      section_ids: createdIds.sections,
      subject_ids: createdIds.subjects,
      subject_config_ids: createdIds.configs,
      teacher_assignment_ids: createdIds.teaching,
    },
  });
  return getStructureImport(tx, schoolId, importId);
}
