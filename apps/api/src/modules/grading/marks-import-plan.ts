/**
 * The marks import's preview (marks-import-service.ts), worked out without the database: every
 * cell of the uploaded marks sheet checked against the section subject's assessments, roster,
 * marks, mark sheets and releases, the way saveMarks would check it, so the preview shows each
 * problem at its row and column instead of the confirm failing on the first.
 *
 *   - A blank cell keeps the mark already there; it never clears one.
 *   - A cell equal to the mark already there is unchanged (also in a locked column).
 *   - A changed cell becomes one saveMarks entry (attempt 1, the mark's remarks kept, and the mark's
 *     updated_at as its concurrency check), unless it is refused: an exempt or unknown student, a
 *     value out of range or unreadable, or a locked assessment or mark sheet.
 */

import { columnLetter, markCode, statusOfCode } from "./marks-import-workbook";

import type { MarkRow, RosterStudent } from "./engine-config";
import type { CellValue, MarkCodeStatus, ReadWorkbook } from "./marks-import-workbook";
import type { MarkEntryInput } from "./marks-service";
import type { MarkStatus } from "@studafy/grading-engine";

export const MARKS_IMPORT_ISSUES = [
  "unknown_student",
  "student_not_in_section",
  "student_exempt",
  "duplicate_student",
  "score_above_max",
  "score_below_zero",
  "too_many_decimals",
  "invalid_value",
  "assessment_locked",
  "sheet_locked",
  "unknown_column",
] as const;
export type MarksImportIssueCode = (typeof MARKS_IMPORT_ISSUES)[number];

/** Why an assessment's marks cannot change now (saveMarks' MARKS_LOCKED cases). */
export type AssessmentLock =
  | { kind: "sheet"; status: "submitted" | "approved"; period: { en: string; ar: string } }
  | { kind: "release"; status: "submitted" | "approved" };

export interface PlanAssessment {
  id: string;
  name: string;
  term_id: string | null;
  max_marks: number;
  /** The header the template wrote for it. */
  header: string;
  lock: AssessmentLock | null;
}

export interface PlanScope {
  descriptive: boolean;
  descriptors: readonly { id: string; label: string }[];
  /** The assessments the uploaded template has columns for, as they are now. */
  assessments: readonly PlanAssessment[];
  /** The identity columns' headers the template wrote (student_id, admission_number, name). */
  identityHeaders: ReadonlyMap<string, string>;
  roster: readonly RosterStudent[];
  /** Attempt-1 marks (others are ignored) of the roster for these assessments. */
  marks: readonly MarkRow[];
  /** Students of the school found for ids and admission numbers that are not on the roster. */
  others: {
    byId: ReadonlyMap<string, string>;
    byAdmission: ReadonlyMap<string, string>;
  };
}

export interface PreviewChange {
  assessment_id: string;
  cell: string;
  old_status: MarkStatus | null;
  old_score: number | null;
  old_descriptor_id: string | null;
  old_text: string | null;
  new_status: MarkStatus;
  new_score: number | null;
  new_descriptor_id: string | null;
  new_text: string;
}

export interface PreviewStudent {
  student_id: string;
  name: string;
  admission_number: string;
  row: number;
  changes: PreviewChange[];
}

export interface PreviewIssue {
  code: MarksImportIssueCode;
  row: number;
  column: string | null;
  cell: string | null;
  student_id: string | null;
  assessment_id: string | null;
  value: string | null;
  message_en: string;
  message_ar: string;
}

export interface PreviewAssessment {
  id: string;
  name: string;
  term_id: string | null;
  max_marks: number;
  /** Its column in the uploaded file; null when the file has no column for it. */
  column: string | null;
  locked: boolean;
}

export interface PreviewCounts {
  /** Data rows read (rows with anything in them). */
  rows: number;
  students_with_changes: number;
  changes: number;
  unchanged: number;
  errors: number;
}

export interface MarksImportPreview {
  assessments: PreviewAssessment[];
  students: PreviewStudent[];
  issues: PreviewIssue[];
  counts: PreviewCounts;
}

export interface MarksImportPlan {
  preview: MarksImportPreview;
  entries: MarkEntryInput[];
}

const normalize = (header: string) => header.replace(/\s+/g, " ").trim().toLocaleLowerCase();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function shown(cell: CellValue): string {
  if (cell.kind === "blank") return "";
  return cell.kind === "number" ? String(cell.value) : cell.value;
}

function scoreText(score: number): string {
  return String(Math.round(score * 100) / 100);
}

interface MessageParams {
  row: number;
  cell?: string;
  column?: string;
  value?: string;
  max?: number;
  name?: string;
  assessment?: string;
  first?: number;
  lock?: AssessmentLock;
  descriptive?: boolean;
}

/** The issue's sentence in English and Arabic. */
export function issueMessages(
  code: MarksImportIssueCode,
  p: MessageParams,
): { en: string; ar: string } {
  switch (code) {
    case "unknown_student":
      return {
        en: `Row ${p.row}: no student of this section matches this row. Use the template's rows.`,
        ar: `الصف ${p.row}: لا يطابق هذا الصف أي طالب في هذه الشعبة. استخدم صفوف القالب.`,
      };
    case "student_not_in_section":
      return {
        en: `Row ${p.row}: ${p.name} is not in this section.`,
        ar: `الصف ${p.row}: ${p.name} ليس في هذه الشعبة.`,
      };
    case "student_exempt":
      return {
        en: `Row ${p.row}: ${p.name} is exempt from this subject; leave the row's marks blank.`,
        ar: `الصف ${p.row}: ${p.name} معفى من هذه المادة؛ اترك علاماته فارغة.`,
      };
    case "duplicate_student":
      return {
        en: `Row ${p.row}: ${p.name} is already on row ${p.first}.`,
        ar: `الصف ${p.row}: ${p.name} موجود في الصف ${p.first}.`,
      };
    case "score_above_max":
      return {
        en: `${p.cell}: ${p.value} is above the maximum of ${p.max} for ${p.assessment}.`,
        ar: `${p.cell}: ${p.value} أعلى من العلامة القصوى ${p.max} في ${p.assessment}.`,
      };
    case "score_below_zero":
      return {
        en: `${p.cell}: a mark cannot be below 0.`,
        ar: `${p.cell}: لا يمكن أن تكون العلامة أقل من 0.`,
      };
    case "too_many_decimals":
      return {
        en: `${p.cell}: ${p.value} has more than 2 decimal places.`,
        ar: `${p.cell}: في ${p.value} أكثر من منزلتين عشريتين.`,
      };
    case "invalid_value":
      return p.descriptive
        ? {
            en: `${p.cell}: "${p.value}" is not a descriptor or a code from the Codes sheet.`,
            ar: `${p.cell}: "${p.value}" ليس وصفًا ولا رمزًا من ورقة الرموز.`,
          }
        : {
            en: `${p.cell}: "${p.value}" is not a mark from 0 to ${p.max} or a code from the Codes sheet.`,
            ar: `${p.cell}: "${p.value}" ليست علامة من 0 إلى ${p.max} ولا رمزًا من ورقة الرموز.`,
          };
    case "assessment_locked": {
      const approved = p.lock?.status === "approved";
      return {
        en: `${p.cell}: ${p.assessment} is ${approved ? "released" : "awaiting approval"}, so its marks cannot change.`,
        ar: `${p.cell}: ${p.assessment} ${approved ? "منشور" : "بانتظار الاعتماد"}، لذا لا يمكن تغيير علاماته.`,
      };
    }
    case "sheet_locked": {
      const lock = p.lock?.kind === "sheet" ? p.lock : null;
      const approved = lock?.status === "approved";
      return {
        en: `${p.cell}: the ${lock?.period.en ?? ""} mark sheet is ${approved ? "approved" : "submitted"}, so its marks cannot change.`,
        ar: `${p.cell}: ورقة علامات ${lock?.period.ar ?? ""} ${approved ? "معتمدة" : "مُرسلة للاعتماد"}، لذا لا يمكن تغيير علاماتها.`,
      };
    }
    case "unknown_column":
      return {
        en: `Column ${p.column}: "${p.value}" is not an assessment of this template.`,
        ar: `العمود ${p.column}: "${p.value}" ليس تقييمًا في هذا القالب.`,
      };
  }
}

/** The student id, admission number and name columns of the file, found by the template's headers. */
export function identityColumns(
  file: ReadWorkbook,
  identityHeaders: ReadonlyMap<string, string>,
): { idColumn?: number; admissionColumn?: number; nameColumn?: number } {
  const byHeader = new Map(file.columns.map((column) => [normalize(column.header), column.column]));
  const find = (key: string) => {
    const header = identityHeaders.get(key);
    return header === undefined ? undefined : byHeader.get(normalize(header));
  };
  return {
    idColumn: find("student_id"),
    admissionColumn: find("admission_number"),
    nameColumn: find("name"),
  };
}

/** What a cell asks for: a score, a status code or a descriptor; null when it is unreadable. */
type Wanted =
  | { status: "graded"; score: number; descriptor_id: null; text: string }
  | { status: "graded"; score: null; descriptor_id: string; text: string }
  | { status: MarkCodeStatus; score: null; descriptor_id: null; text: string };

export function planMarksImport(file: ReadWorkbook, scope: PlanScope): MarksImportPlan {
  const issues: PreviewIssue[] = [];
  const issue = (
    code: MarksImportIssueCode,
    params: MessageParams,
    refs: { column?: string; student_id?: string; assessment_id?: string; value?: string } = {},
  ) => {
    const messages = issueMessages(code, params);
    issues.push({
      code,
      row: params.row,
      column: refs.column ?? null,
      cell: params.cell ?? null,
      student_id: refs.student_id ?? null,
      assessment_id: refs.assessment_id ?? null,
      value: refs.value ?? null,
      message_en: messages.en,
      message_ar: messages.ar,
    });
  };

  // Columns, by header.
  const byHeader = new Map(file.columns.map((column) => [normalize(column.header), column]));
  const { idColumn, admissionColumn, nameColumn } = identityColumns(file, scope.identityHeaders);
  const assessmentColumns = new Map<number, PlanAssessment>();
  const assessments: PreviewAssessment[] = scope.assessments.map((assessment) => {
    const column = byHeader.get(normalize(assessment.header));
    if (column) assessmentColumns.set(column.column, assessment);
    return {
      id: assessment.id,
      name: assessment.name,
      term_id: assessment.term_id,
      max_marks: assessment.max_marks,
      column: column?.letter ?? null,
      locked: assessment.lock !== null,
    };
  });
  const known = new Set(
    [idColumn, admissionColumn, nameColumn, ...assessmentColumns.keys()].filter(
      (column): column is number => column !== undefined,
    ),
  );
  for (const column of file.columns) {
    if (known.has(column.column)) continue;
    // A heading with nothing under it (a note, a total the school added) is left alone.
    const used = file.rows.some((row) => row.cells.has(column.column));
    if (used) {
      issue(
        "unknown_column",
        { row: 1, column: column.letter, value: column.header },
        { column: column.letter, value: column.header },
      );
    }
  }

  const roster = new Map(scope.roster.map((student) => [student.student_id, student]));
  const rosterByAdmission = new Map(
    scope.roster.map((student) => [student.admission_number.trim().toLocaleLowerCase(), student]),
  );
  const marks = new Map(
    scope.marks
      .filter((mark) => mark.attempt === 1)
      .map((mark) => [`${mark.assessment_id}|${mark.student_id}`, mark]),
  );
  const descriptors = new Map(
    scope.descriptors.map((descriptor) => [
      descriptor.label.trim().toLocaleLowerCase(),
      descriptor,
    ]),
  );
  const descriptorLabel = new Map(scope.descriptors.map((d) => [d.id, d.label]));
  const fullName = (student: RosterStudent) => `${student.first_name} ${student.last_name}`.trim();

  const seen = new Map<string, number>();
  const students: PreviewStudent[] = [];
  const entries: MarkEntryInput[] = [];
  let unchanged = 0;

  for (const row of file.rows) {
    const markCells = [...row.cells.entries()].filter(([column]) => assessmentColumns.has(column));
    const idText =
      idColumn === undefined ? "" : shown(row.cells.get(idColumn) ?? { kind: "blank" });
    const admission =
      admissionColumn === undefined
        ? ""
        : shown(row.cells.get(admissionColumn) ?? { kind: "blank" });
    const typedName =
      nameColumn === undefined ? "" : shown(row.cells.get(nameColumn) ?? { kind: "blank" });

    // Who the row is: the hidden id, else the admission number.
    let student: RosterStudent | undefined;
    let outsider: string | undefined;
    if (idText && UUID.test(idText)) {
      student = roster.get(idText.toLowerCase());
      outsider = student ? undefined : scope.others.byId.get(idText.toLowerCase());
    } else if (admission) {
      const key = admission.toLocaleLowerCase();
      student = rosterByAdmission.get(key);
      outsider = student ? undefined : scope.others.byAdmission.get(key);
    }
    if (!student) {
      // Nothing but notes in other columns: no student and no mark, nothing to report.
      if (!idText && !admission && !typedName && markCells.length === 0) continue;
      if (outsider !== undefined) {
        issue("student_not_in_section", { row: row.row, name: outsider || typedName }, {});
      } else {
        issue("unknown_student", { row: row.row }, { value: typedName || admission || idText });
      }
      continue;
    }
    const name = fullName(student);
    const first = seen.get(student.student_id);
    if (first !== undefined) {
      issue("duplicate_student", { row: row.row, name, first }, { student_id: student.student_id });
      continue;
    }
    seen.set(student.student_id, row.row);
    if (student.status === "exempt") {
      if (markCells.length > 0) {
        issue("student_exempt", { row: row.row, name }, { student_id: student.student_id });
      }
      continue;
    }

    const changes: PreviewChange[] = [];
    for (const [column, cell] of markCells) {
      const assessment = assessmentColumns.get(column)!;
      const letter = columnLetter(column);
      const ref = `${letter}${row.row}`;
      const refs = {
        column: letter,
        student_id: student.student_id,
        assessment_id: assessment.id,
        value: shown(cell),
      };
      const base = {
        row: row.row,
        cell: ref,
        value: shown(cell),
        max: assessment.max_marks,
        assessment: assessment.name,
        descriptive: scope.descriptive,
      };

      let wanted: Wanted | null = null;
      if (cell.kind === "number" && !scope.descriptive) {
        if (cell.value < 0) {
          issue("score_below_zero", base, refs);
          continue;
        }
        if (cell.value > assessment.max_marks) {
          issue("score_above_max", base, refs);
          continue;
        }
        if (Math.abs(Math.round(cell.value * 100) - cell.value * 100) > 1e-6) {
          issue("too_many_decimals", base, refs);
          continue;
        }
        wanted = {
          status: "graded",
          score: cell.value,
          descriptor_id: null,
          text: scoreText(cell.value),
        };
      } else if (cell.kind !== "blank") {
        const typed = shown(cell);
        const status = statusOfCode(typed);
        const descriptor = scope.descriptive
          ? descriptors.get(typed.trim().toLocaleLowerCase())
          : undefined;
        if (status) {
          wanted = { status, score: null, descriptor_id: null, text: markCode(status, "en") };
        } else if (descriptor) {
          wanted = {
            status: "graded",
            score: null,
            descriptor_id: descriptor.id,
            text: descriptor.label,
          };
        }
      }
      if (!wanted) {
        issue("invalid_value", base, refs);
        continue;
      }

      const current = marks.get(`${assessment.id}|${student.student_id}`);
      const currentScore =
        current?.score === null || current === undefined ? null : Number(current.score);
      const same =
        current !== undefined &&
        current.status === wanted.status &&
        (wanted.status !== "graded" ||
          (wanted.descriptor_id !== null
            ? current.descriptor_id === wanted.descriptor_id
            : currentScore !== null && Math.abs(currentScore - wanted.score!) < 0.005));
      if (same) {
        unchanged += 1;
        continue;
      }
      if (assessment.lock) {
        issue(
          assessment.lock.kind === "sheet" ? "sheet_locked" : "assessment_locked",
          {
            ...base,
            lock: assessment.lock,
          },
          refs,
        );
        continue;
      }

      changes.push({
        assessment_id: assessment.id,
        cell: ref,
        old_status: current?.status ?? null,
        old_score: currentScore,
        old_descriptor_id: current?.descriptor_id ?? null,
        old_text: current
          ? current.status !== "graded"
            ? markCode(current.status as MarkCodeStatus, "en")
            : current.descriptor_id
              ? (descriptorLabel.get(current.descriptor_id) ?? null)
              : currentScore === null
                ? null
                : scoreText(currentScore)
          : null,
        new_status: wanted.status,
        new_score: wanted.score,
        new_descriptor_id: wanted.descriptor_id,
        new_text: wanted.text,
      });
      entries.push({
        assessment_id: assessment.id,
        student_id: student.student_id,
        attempt: 1,
        status: wanted.status,
        score: wanted.score,
        descriptor_id: wanted.descriptor_id,
        // The mark's remarks are kept: the file carries marks only.
        remarks: current?.remarks ?? null,
        expected_updated_at: current ? current.updated_at.toISOString() : null,
      });
    }
    if (changes.length > 0) {
      students.push({
        student_id: student.student_id,
        name,
        admission_number: student.admission_number,
        row: row.row,
        changes,
      });
    }
  }

  return {
    entries,
    preview: {
      assessments,
      students,
      issues,
      counts: {
        rows: file.rows.length,
        students_with_changes: students.length,
        changes: entries.length,
        unchanged,
        errors: issues.length,
      },
    },
  };
}
