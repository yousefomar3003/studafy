/**
 * Import marks from Excel (000282): template -> upload -> preview -> confirm, for one section's
 * subject, by whoever may enter its marks (the same checks as PUT .../marks: its teachers and
 * school leadership holding grade:update, in a published year).
 *
 *   - The template (marks-import-workbook.ts) lists the roster and one column per assessment of
 *     the term (or of the whole subject), with the marks already entered.
 *   - The upload reads the file, refuses one for another section, subject or term or an outdated
 *     one, and checks every cell (marks-import-plan.ts). It stores the batch, the preview and a
 *     fingerprint of the mark sheet; no mark changes.
 *   - The confirm refuses a preview with errors, an expired one, or one whose mark sheet changed
 *     since (the fingerprint), then applies the batch with saveMarks, the very code path of typing
 *     marks (permissions, locks, approval rules, the returned-sheet reset and the audit log), in the
 *     request's one transaction. Retrying a confirmed import returns its result and writes nothing.
 *
 * Each import is its uploader's: another user gets 404 for it.
 */

import { createHash } from "node:crypto";

import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";

import { assertCanGradeSectionSubject } from "./access";
import { loadMarks } from "./engine-config";
import { identityColumns, planMarksImport } from "./marks-import-plan";
import {
  assessmentHeader,
  buildMarksTemplate,
  InvalidWorkbookError,
  markCode,
  MARKS_TEMPLATE_KIND,
  MARKS_TEMPLATE_VERSION,
  readMarksWorkbook,
} from "./marks-import-workbook";
import { loadMarkEntryState, saveMarks } from "./marks-service";

import type { AssessmentRow, MarkRow } from "./engine-config";
import type {
  AssessmentLock,
  MarksImportPreview,
  PlanAssessment,
  PreviewAssessment,
} from "./marks-import-plan";
import type {
  MarkCodeStatus,
  ReadWorkbook,
  TemplateAssessment,
  TemplateLanguage,
} from "./marks-import-workbook";
import type { MarkEntryInput, MarkEntryState } from "./marks-service";
import type { JSONValue, TransactionSql } from "postgres";

/** How long a preview can be confirmed. */
const PREVIEW_TTL_HOURS = 24;
/** saveMarks' own batch limit: a larger import is applied in batches of this size. */
const SAVE_BATCH = 500;

export interface MarksImportView extends MarksImportPreview {
  id: string;
  section_id: string;
  subject_id: string;
  term_id: string | null;
  status: "previewed" | "confirmed";
  file_name: string;
  uploaded_by: string;
  created_at: string;
  expires_at: string;
  confirmed_at: string | null;
  saved_count: number | null;
  can_confirm: boolean;
}

interface ImportRow {
  id: string;
  section_id: string;
  subject_id: string;
  term_id: string | null;
  status: "previewed" | "confirmed";
  file_name: string;
  uploaded_by: string;
  fingerprint: string;
  error_count: number;
  change_count: number;
  entries: MarkEntryInput[];
  preview: MarksImportPreview;
  saved_count: number | null;
  created_at: Date;
  expires_at: Date;
  confirmed_at: Date | null;
}

const IMPORT_COLUMNS = `
  id, section_id, subject_id, term_id, status, file_name, uploaded_by, fingerprint, error_count,
  change_count, entries, preview, saved_count, created_at, expires_at, confirmed_at`;

function toView(row: ImportRow, now = new Date()): MarksImportView {
  return {
    id: row.id,
    section_id: row.section_id,
    subject_id: row.subject_id,
    term_id: row.term_id,
    status: row.status,
    file_name: row.file_name,
    uploaded_by: row.uploaded_by,
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    confirmed_at: row.confirmed_at?.toISOString() ?? null,
    saved_count: row.saved_count,
    can_confirm:
      row.status === "previewed" &&
      row.error_count === 0 &&
      row.change_count > 0 &&
      row.expires_at.getTime() > now.getTime(),
    assessments: row.preview.assessments,
    students: row.preview.students,
    issues: row.preview.issues,
    counts: row.preview.counts,
  };
}

// ---------------------------------------------------------------------------
// Scope: the assessments a template covers, and what locks them
// ---------------------------------------------------------------------------

/** Active assessments that apply to the section, of the term (all of them when `termId` is null). */
function assessmentsInScope(
  state: MarkEntryState,
  sectionId: string,
  termId: string | null,
): AssessmentRow[] {
  const sequence = new Map(state.loaded.terms.map((term) => [term.id, term.sequence_number]));
  return state.loaded.assessments
    .filter(
      (assessment) =>
        assessment.status === "active" &&
        (assessment.section_id === null || assessment.section_id === sectionId) &&
        (termId === null || assessment.term_id === termId),
    )
    .map((assessment, index) => ({ assessment, index }))
    .sort((a, b) => {
      const sa =
        a.assessment.term_id === null ? Infinity : (sequence.get(a.assessment.term_id) ?? 0);
      const sb =
        b.assessment.term_id === null ? Infinity : (sequence.get(b.assessment.term_id) ?? 0);
      return sa - sb || a.index - b.index;
    })
    .map(({ assessment }) => assessment);
}

/** saveMarks' MARKS_LOCKED cases, for one assessment. */
function lockOf(state: MarkEntryState, assessment: AssessmentRow): AssessmentLock | null {
  const sheet = state.sheets.find((candidate) => candidate.term_id === assessment.term_id);
  if (sheet && (sheet.status === "submitted" || sheet.status === "approved")) {
    const term = state.loaded.terms.find((candidate) => candidate.id === assessment.term_id);
    return {
      kind: "sheet",
      status: sheet.status,
      period: { en: term?.name ?? "year", ar: term?.name ?? "السنة" },
    };
  }
  const release = state.releases.find((candidate) => candidate.assessment_id === assessment.id);
  if (release && (release.status === "submitted" || release.status === "approved")) {
    return { kind: "release", status: release.status };
  }
  return null;
}

/** Each assessment's column header, unique within the template. */
function headersFor(
  state: MarkEntryState,
  assessments: readonly AssessmentRow[],
  termId: string | null,
  language: TemplateLanguage,
): Map<string, string> {
  const periods = new Set(assessments.map((assessment) => assessment.term_id));
  const used = new Set<string>();
  const headers = new Map<string, string>();
  for (const assessment of assessments) {
    const term = state.loaded.terms.find((candidate) => candidate.id === assessment.term_id);
    const termName =
      termId === null && periods.size > 1
        ? (term?.name ?? (language === "ar" ? "السنة" : "Year"))
        : null;
    let header = assessmentHeader(
      language,
      assessment.name,
      termName,
      Number(assessment.max_marks),
    );
    for (let n = 2; used.has(header.toLocaleLowerCase()); n += 1) {
      header = `${assessmentHeader(language, assessment.name, termName, Number(assessment.max_marks))} #${n}`;
    }
    used.add(header.toLocaleLowerCase());
    headers.set(assessment.id, header);
  }
  return headers;
}

/**
 * The mark sheet as the preview saw it: roster, the assessments' maxima and states, every mark of
 * the roster in them, and the periods' sheet and the assessments' release statuses.
 */
function fingerprintOf(
  state: MarkEntryState,
  assessments: readonly AssessmentRow[],
  marks: readonly MarkRow[],
): string {
  const ids = new Set(assessments.map((assessment) => assessment.id));
  const periods = new Set(assessments.map((assessment) => assessment.term_id));
  const sorted = <T>(items: T[], key: (item: T) => string) =>
    items
      .map((item) => [key(item), item] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const parts = {
    roster: sorted(state.roster, (s) => s.student_id).map(([, s]) => [s.student_id, s.status]),
    assessments: sorted([...assessments], (a) => a.id).map(([, a]) => [
      a.id,
      a.status,
      Number(a.max_marks),
      a.term_id,
      a.updated_at.toISOString(),
    ]),
    marks: sorted([...marks], (m) => `${m.assessment_id}|${m.student_id}|${m.attempt}`).map(
      ([, m]) => [m.id, m.status, m.score, m.descriptor_id, m.updated_at.toISOString()],
    ),
    sheets: sorted(
      state.sheets.filter((sheet) => periods.has(sheet.term_id)),
      (sheet) => sheet.term_id ?? "",
    ).map(([, sheet]) => [sheet.term_id, sheet.status, sheet.updated_at.toISOString()]),
    releases: sorted(
      state.releases.filter((release) => ids.has(release.assessment_id)),
      (release) => release.assessment_id,
    ).map(([, r]) => [r.assessment_id, r.status, r.updated_at.toISOString()]),
  };
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function safeFilePart(value: string): string {
  return value
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

export async function buildMarksImportTemplate(
  tx: TransactionSql,
  schoolId: string,
  sectionId: string,
  subjectId: string,
  termId: string | null,
  language: TemplateLanguage,
): Promise<{ bytes: Uint8Array; fileName: string }> {
  const state = await loadMarkEntryState(tx, schoolId, sectionId, subjectId);
  const term = termId ? state.loaded.terms.find((candidate) => candidate.id === termId) : null;
  if (termId && !term) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "This term is not part of the section's academic year",
    );
  }
  const assessments = assessmentsInScope(state, sectionId, termId);
  if (assessments.length === 0) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      term
        ? `This subject has no assessments in ${term.name}`
        : "This subject has no assessments to enter marks for",
    );
  }
  const marks = await loadMarks(
    tx,
    schoolId,
    assessments.map((assessment) => assessment.id),
    state.roster.map((student) => student.student_id),
  );
  const headers = headersFor(state, assessments, termId, language);
  const descriptorLabel = new Map(state.loaded.descriptors.map((d) => [d.id, d.label]));
  const descriptive = state.loaded.config.grading_method === "descriptive";

  const templateAssessments: TemplateAssessment[] = assessments.map((assessment) => ({
    id: assessment.id,
    header: headers.get(assessment.id)!,
    max_marks: Number(assessment.max_marks),
    locked: lockOf(state, assessment) !== null,
  }));
  const students = state.roster.map((student) => {
    const values = new Map<string, number | string>();
    for (const mark of marks) {
      if (mark.student_id !== student.student_id || mark.attempt !== 1) continue;
      if (mark.status !== "graded") {
        values.set(mark.assessment_id, markCode(mark.status as MarkCodeStatus, language));
      } else if (mark.descriptor_id) {
        const label = descriptorLabel.get(mark.descriptor_id);
        if (label) values.set(mark.assessment_id, label);
      } else if (mark.score !== null) {
        values.set(mark.assessment_id, Number(mark.score));
      }
    }
    return {
      student_id: student.student_id,
      admission_number: student.admission_number,
      name: `${student.first_name} ${student.last_name}`.trim(),
      exempt: student.status === "exempt",
      values,
    };
  });

  const allTerms = language === "ar" ? "كل الفصول" : "All terms";
  const bytes = await buildMarksTemplate({
    language,
    sectionId,
    subjectId,
    termId,
    title: [
      state.section.grade_level_name,
      state.section.name,
      state.loaded.config.subject_name,
      term?.name ?? allTerms,
    ].join(" · "),
    descriptive,
    descriptorLabels: state.loaded.descriptors.map((descriptor) => descriptor.label),
    assessments: templateAssessments,
    students,
    generatedAt: new Date(),
  });
  const fileName = [
    "marks",
    safeFilePart(state.loaded.config.subject_code) || "subject",
    safeFilePart(`${state.section.grade_level_name}-${state.section.name}`) || "section",
    term ? safeFilePart(term.name) || `term-${term.sequence_number}` : "all-terms",
  ].join("-");
  return { bytes, fileName: `${fileName}.xlsx` };
}

// ---------------------------------------------------------------------------
// Upload -> preview
// ---------------------------------------------------------------------------

export interface MarksImportUploadInput {
  file_name: string;
  content_base64: string;
}

function wrongTemplate(message: string): never {
  throw new CodedHttpException(400, ERROR_CODES.MARKS_IMPORT_WRONG_TEMPLATE, message);
}

function outdated(message: string): never {
  throw new CodedHttpException(409, ERROR_CODES.MARKS_IMPORT_TEMPLATE_OUTDATED, message);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Students of the school named by the file's rows but not on the roster (for a clear error). */
async function otherStudents(
  tx: TransactionSql,
  schoolId: string,
  file: ReadWorkbook,
  identityHeaders: ReadonlyMap<string, string>,
  state: MarkEntryState,
): Promise<{ byId: Map<string, string>; byAdmission: Map<string, string> }> {
  const onRoster = new Set(state.roster.map((student) => student.student_id));
  const admissions = new Set(
    state.roster.map((student) => student.admission_number.trim().toLocaleLowerCase()),
  );
  const { idColumn, admissionColumn } = identityColumns(file, identityHeaders);
  const ids = new Set<string>();
  const numbers = new Set<string>();
  const read = (row: ReadWorkbook["rows"][number], column: number | undefined) => {
    const cell = column === undefined ? undefined : row.cells.get(column);
    return cell && cell.kind !== "blank" ? String(cell.value).trim() : "";
  };
  for (const row of file.rows) {
    const id = read(row, idColumn).toLowerCase();
    if (UUID.test(id) && !onRoster.has(id)) ids.add(id);
    const number = read(row, admissionColumn).toLocaleLowerCase();
    if (number && !admissions.has(number) && number.length <= 64) numbers.add(number);
  }
  if (ids.size === 0 && numbers.size === 0) return { byId: new Map(), byAdmission: new Map() };
  const found = await tx<
    { id: string; first_name: string; last_name: string; admission_number: string }[]
  >`
    SELECT id, first_name, last_name, admission_number FROM app.students
    WHERE school_id = ${schoolId}::uuid
      AND (id = ANY (${[...ids]}::uuid[]) OR lower(admission_number) = ANY (${[...numbers]}::text[]))
  `;
  const name = (s: { first_name: string; last_name: string }) =>
    `${s.first_name} ${s.last_name}`.trim();
  return {
    byId: new Map(found.map((s) => [s.id, name(s)])),
    byAdmission: new Map(
      found.map((s) => [s.admission_number.trim().toLocaleLowerCase(), name(s)]),
    ),
  };
}

/** Purges expired previews, and confirmed imports after 30 days, in the school. */
async function purgeOld(tx: TransactionSql, schoolId: string): Promise<void> {
  await tx`
    DELETE FROM app.mark_imports
    WHERE school_id = ${schoolId}::uuid
      AND ((status = 'previewed' AND expires_at < CURRENT_TIMESTAMP)
        OR (status = 'confirmed' AND confirmed_at < CURRENT_TIMESTAMP - interval '30 days'))
  `;
}

export async function uploadMarksImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  sectionId: string,
  subjectId: string,
  input: MarksImportUploadInput,
): Promise<MarksImportView> {
  // The same checks as typing marks, before the file is even read.
  const state = await loadMarkEntryState(tx, schoolId, sectionId, subjectId);

  const bytes = new Uint8Array(Buffer.from(input.content_base64, "base64"));
  let file: ReadWorkbook;
  try {
    if (bytes.length === 0) throw new InvalidWorkbookError("empty");
    file = await readMarksWorkbook(bytes);
  } catch (error) {
    if (!(error instanceof InvalidWorkbookError)) throw error;
    throw new CodedHttpException(
      400,
      ERROR_CODES.MARKS_IMPORT_INVALID_FILE,
      "The file is not a readable Excel workbook (.xlsx)",
    );
  }
  const meta = file.meta;
  if (!meta || meta.kind !== MARKS_TEMPLATE_KIND) {
    wrongTemplate("This file is not a Studafy marks template. Download the template first.");
  }
  if (meta.version !== MARKS_TEMPLATE_VERSION) {
    outdated("This template is from an older version of Studafy. Download it again.");
  }
  if (meta.sectionId !== sectionId || meta.subjectId !== subjectId) {
    wrongTemplate("This template is for another section or subject.");
  }
  const termId = meta.termId;
  if (termId && !state.loaded.terms.some((term) => term.id === termId)) {
    wrongTemplate("This template's term is not part of the section's academic year.");
  }
  // Every assessment column must still be there, with the maximum its header showed.
  const inScope = new Map(
    assessmentsInScope(state, sectionId, termId).map((assessment) => [assessment.id, assessment]),
  );
  const assessments: AssessmentRow[] = [];
  for (const column of meta.assessments) {
    const current = inScope.get(column.id);
    if (!current || Number(current.max_marks) !== column.max_marks) {
      outdated(
        current
          ? `${current.name} is now out of ${Number(current.max_marks)}. Download the template again.`
          : "An assessment of this template no longer exists. Download the template again.",
      );
    }
    assessments.push(current);
  }
  if (assessments.length === 0) wrongTemplate("This template has no assessment columns.");

  const marks = await loadMarks(
    tx,
    schoolId,
    assessments.map((assessment) => assessment.id),
    state.roster.map((student) => student.student_id),
  );
  const headers = new Map(meta.assessments.map((column) => [column.id, column.header]));
  const planAssessments: PlanAssessment[] = assessments.map((assessment) => ({
    id: assessment.id,
    name: assessment.name,
    term_id: assessment.term_id,
    max_marks: Number(assessment.max_marks),
    header: headers.get(assessment.id)!,
    lock: lockOf(state, assessment),
  }));
  const { preview, entries } = planMarksImport(file, {
    descriptive: state.loaded.config.grading_method === "descriptive",
    descriptors: state.loaded.descriptors.map((d) => ({ id: d.id, label: d.label })),
    assessments: planAssessments,
    identityHeaders: meta.columns,
    roster: state.roster,
    marks,
    others: await otherStudents(tx, schoolId, file, meta.columns, state),
  });

  await purgeOld(tx, schoolId);
  const [created] = await tx<ImportRow[]>`
    INSERT INTO app.mark_imports (
      school_id, academic_year_id, section_id, subject_id, term_id, uploaded_by, file_name,
      fingerprint, row_count, change_count, unchanged_count, error_count, entries, preview,
      expires_at
    ) VALUES (
      ${schoolId}::uuid, ${state.section.academic_year_id}::uuid, ${sectionId}::uuid,
      ${subjectId}::uuid, ${termId}::uuid, ${userId}::uuid, ${input.file_name},
      ${fingerprintOf(state, assessments, marks)}, ${preview.counts.rows},
      ${preview.counts.changes}, ${preview.counts.unchanged}, ${preview.counts.errors},
      ${tx.json(entries as unknown as JSONValue)}::jsonb,
      ${tx.json(preview as unknown as JSONValue)}::jsonb,
      CURRENT_TIMESTAMP + make_interval(hours => ${PREVIEW_TTL_HOURS})
    )
    RETURNING ${tx.unsafe(IMPORT_COLUMNS)}
  `;
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "mark_imports",
    targetId: created!.id,
    newValues: {
      file_name: input.file_name,
      section_id: sectionId,
      subject_id: subjectId,
      term_id: termId,
      ...preview.counts,
    },
  });
  return toView(created!);
}

// ---------------------------------------------------------------------------
// Read, confirm
// ---------------------------------------------------------------------------

function notFound(): never {
  throw new CodedHttpException(404, ERROR_CODES.IMPORT_NOT_FOUND, "Import not found.");
}

async function loadImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  sectionId: string,
  subjectId: string,
  importId: string,
  lock: boolean,
): Promise<ImportRow> {
  const [row] = await tx<ImportRow[]>`
    SELECT ${tx.unsafe(IMPORT_COLUMNS)} FROM app.mark_imports
    WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
      AND section_id = ${sectionId}::uuid AND subject_id = ${subjectId}::uuid
      AND uploaded_by = ${userId}::uuid
    ${lock ? tx`FOR UPDATE` : tx``}
  `;
  if (!row) notFound();
  return row;
}

export async function getMarksImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  sectionId: string,
  subjectId: string,
  importId: string,
): Promise<MarksImportView> {
  await assertCanGradeSectionSubject(tx, sectionId, subjectId);
  return toView(await loadImport(tx, schoolId, userId, sectionId, subjectId, importId, false));
}

/**
 * Applies a preview's batch through saveMarks. A confirmed import is returned as it is (a retry);
 * `saved` is the marks the first confirm wrote.
 */
export async function confirmMarksImport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  sectionId: string,
  subjectId: string,
  importId: string,
): Promise<{ import: MarksImportView; saved: number }> {
  await assertCanGradeSectionSubject(tx, sectionId, subjectId);
  const row = await loadImport(tx, schoolId, userId, sectionId, subjectId, importId, true);
  if (row.status === "confirmed") return { import: toView(row), saved: row.saved_count ?? 0 };
  if (row.expires_at.getTime() <= Date.now()) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.MARKS_IMPORT_EXPIRED,
      "This preview has expired. Upload the file again.",
    );
  }
  if (row.error_count > 0) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.MARKS_IMPORT_HAS_ERRORS,
      `The file has ${row.error_count} error(s). Fix them and upload it again.`,
    );
  }

  // Optimistic check: the mark sheet must be exactly as the preview saw it.
  const state = await loadMarkEntryState(tx, schoolId, sectionId, subjectId);
  const inScope = new Map(
    assessmentsInScope(state, sectionId, row.term_id).map((assessment) => [
      assessment.id,
      assessment,
    ]),
  );
  const assessments = row.preview.assessments
    .map((assessment: PreviewAssessment) => inScope.get(assessment.id))
    .filter((assessment): assessment is AssessmentRow => assessment !== undefined);
  const marks = await loadMarks(
    tx,
    schoolId,
    assessments.map((assessment) => assessment.id),
    state.roster.map((student) => student.student_id),
  );
  if (
    assessments.length !== row.preview.assessments.length ||
    fingerprintOf(state, assessments, marks) !== row.fingerprint
  ) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.MARKS_IMPORT_STALE,
      "The marks changed since the preview. Upload the file again to see the new preview.",
    );
  }

  let saved = 0;
  for (let index = 0; index < row.entries.length; index += SAVE_BATCH) {
    const batch = row.entries.slice(index, index + SAVE_BATCH);
    saved += (await saveMarks(tx, schoolId, userId, sectionId, subjectId, batch)).saved;
  }

  const [confirmed] = await tx<ImportRow[]>`
    UPDATE app.mark_imports
    SET status = 'confirmed', saved_count = ${saved}, confirmed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${importId}::uuid AND school_id = ${schoolId}::uuid
    RETURNING ${tx.unsafe(IMPORT_COLUMNS)}
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "mark_imports",
    targetId: importId,
    oldValues: { status: "previewed" },
    newValues: { status: "confirmed", section_id: sectionId, subject_id: subjectId, saved },
  });
  return { import: toView(confirmed!), saved };
}
