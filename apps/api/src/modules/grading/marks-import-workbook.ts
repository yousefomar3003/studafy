/**
 * The Excel file of the marks import (marks-import-service.ts): the template a teacher or the
 * school's data-entry staff fill in for one section's subject, and reading it back.
 *
 * The template, in the request's language (an Arabic one is right-to-left):
 *   - the marks sheet: one header row, then one row per student of the section. Column A (hidden)
 *     is the student's id, B the admission number, C the name, then one column per assessment
 *     whose header shows its name (and its term on a whole-subject template) and maximum. Marks
 *     already entered are filled in. Every mark cell has a data validation hint: a number from 0
 *     to the maximum or a code from the codes sheet (a descriptor or a code for a descriptive
 *     subject). Assessments already locked and exempt students are greyed;
 *   - the codes sheet: every code a cell accepts and what it records (absent, excused, not
 *     applicable; a descriptive subject's descriptors);
 *   - the instructions sheet;
 *   - a very hidden metadata sheet: the template kind and version, the section, subject and term,
 *     and each column's header with the assessment id and maximum it stands for. The upload
 *     rejects a file without it, or for another section, subject or term, or outdated.
 *
 * Reading matches columns by their header text (so moved columns still read), rows by the hidden
 * student id (so sorted rows still read). exceljs is loaded on first use, as for the other
 * templates; a file is checked as a zip before it is unpacked (no zip bombs).
 */

import type { MarkStatus } from "@studafy/grading-engine";

export const MARKS_TEMPLATE_KIND = "studafy.marks-import";
/** Bump when the layout changes: a file of an older version is refused as outdated. */
export const MARKS_TEMPLATE_VERSION = "1";

export type TemplateLanguage = "en" | "ar";

/** A status a cell can record instead of a number. */
export type MarkCodeStatus = Exclude<MarkStatus, "graded">;

/**
 * The codes a mark cell accepts, by status: the first of each language is the one the template
 * writes; every one is accepted in any template (case does not matter).
 */
export const MARK_CODES: Readonly<
  Record<MarkCodeStatus, { en: readonly string[]; ar: readonly string[] }>
> = {
  absent: { en: ["ABS", "absent"], ar: ["غ", "غائب"] },
  excused: { en: ["EXC", "excused"], ar: ["معذور", "عذر"] },
  not_applicable: { en: ["NA", "N/A", "not applicable"], ar: ["لا ينطبق"] },
};

const CODE_MEANINGS: Readonly<Record<MarkCodeStatus, Record<TemplateLanguage, string>>> = {
  absent: { en: "Absent", ar: "غائب" },
  excused: { en: "Excused", ar: "معذور" },
  not_applicable: { en: "Not applicable", ar: "لا ينطبق" },
};

/** The code the template writes for a status. */
export function markCode(status: MarkCodeStatus, language: TemplateLanguage): string {
  // eslint-disable-next-line security/detect-object-injection -- closed status list
  return MARK_CODES[status][language][0]!;
}

/** The status a typed code stands for, in either language; null when it is no code. */
export function statusOfCode(text: string): MarkCodeStatus | null {
  const wanted = text.trim().toLocaleLowerCase();
  for (const [status, codes] of Object.entries(MARK_CODES) as [
    MarkCodeStatus,
    { en: readonly string[]; ar: readonly string[] },
  ][]) {
    if ([...codes.en, ...codes.ar].some((code) => code.toLocaleLowerCase() === wanted)) {
      return status;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

export interface TemplateAssessment {
  id: string;
  header: string;
  max_marks: number;
  /** Already sent for approval or released, or in a submitted/approved sheet: greyed. */
  locked: boolean;
}

export interface TemplateStudent {
  student_id: string;
  admission_number: string;
  name: string;
  exempt: boolean;
  /** The cell to prefill per assessment id: a score, a code or a descriptor label. */
  values: ReadonlyMap<string, number | string>;
}

export interface MarksTemplateInput {
  language: TemplateLanguage;
  sectionId: string;
  subjectId: string;
  termId: string | null;
  /** "Grade 7 · 7A · Mathematics · Term 1", for the instructions sheet. */
  title: string;
  descriptive: boolean;
  descriptorLabels: readonly string[];
  assessments: readonly TemplateAssessment[];
  students: readonly TemplateStudent[];
  generatedAt: Date;
}

const LABELS = {
  en: {
    marksSheet: "Marks",
    codesSheet: "Codes",
    instructionsSheet: "Instructions",
    studentId: "Student ID (do not change)",
    admission: "Admission no.",
    name: "Student",
    code: "Type",
    meaning: "Records",
    descriptor: "Descriptor",
    exempt: "Exempt from this subject: leave the row blank.",
    locked: "Locked: these marks are sent for approval or released and cannot change here.",
    hintTitle: "Mark",
    hint: (max: number) => `A number from 0 to ${max}, or a code from the Codes sheet.`,
    hintDescriptive: "A descriptor or a code from the Codes sheet.",
    instructions: (title: string) => [
      `How to fill in the marks: ${title}`,
      "",
      "1. Type each student's mark in the assessment's column, out of the maximum in its header.",
      "2. For a student who did not take it, type a code from the Codes sheet (ABS: absent).",
      "3. Blank cells keep the mark already in Studafy: leaving a cell empty never deletes a mark.",
      "4. Do not change the hidden Student ID column, the header row or the sheet names.",
      "5. Upload the file in Studafy. You see every change and any error before anything is saved.",
      "",
      "Greyed columns are locked (sent for approval or released); greyed rows are exempt students.",
      "This template is for this section, subject and term only. Download a new one if the",
      "assessments change.",
    ],
  },
  ar: {
    marksSheet: "العلامات",
    codesSheet: "الرموز",
    instructionsSheet: "التعليمات",
    studentId: "رقم الطالب (لا تغيّره)",
    admission: "الرقم المدرسي",
    name: "الطالب",
    code: "اكتب",
    meaning: "يسجّل",
    descriptor: "وصف",
    exempt: "معفى من هذه المادة: اترك الصف فارغًا.",
    locked: "مقفلة: أُرسلت هذه العلامات للاعتماد أو نُشرت ولا يمكن تغييرها هنا.",
    hintTitle: "العلامة",
    hint: (max: number) => `رقم من 0 إلى ${max}، أو رمز من ورقة الرموز.`,
    hintDescriptive: "وصف أو رمز من ورقة الرموز.",
    instructions: (title: string) => [
      `كيف تُدخل العلامات: ${title}`,
      "",
      "1. اكتب علامة كل طالب في عمود التقييم، من العلامة القصوى المذكورة في عنوانه.",
      "2. للطالب الذي لم يقدّمه، اكتب رمزًا من ورقة الرموز (غ: غائب).",
      "3. الخلية الفارغة تُبقي العلامة الموجودة في Studafy: ترك الخلية فارغة لا يحذف أي علامة.",
      "4. لا تغيّر عمود رقم الطالب المخفي ولا صف العناوين ولا أسماء الأوراق.",
      "5. ارفع الملف في Studafy. سترى كل تغيير وكل خطأ قبل حفظ أي شيء.",
      "",
      "الأعمدة الرمادية مقفلة (أُرسلت للاعتماد أو نُشرت)، والصفوف الرمادية لطلاب معفيين.",
      "هذا القالب لهذه الشعبة والمادة والفصل فقط. نزّل قالبًا جديدًا إذا تغيّرت التقييمات.",
    ],
  },
} as const;

/** The header of an assessment column: its name, term on a whole-subject template, and maximum. */
export function assessmentHeader(
  language: TemplateLanguage,
  name: string,
  termName: string | null,
  maxMarks: number,
): string {
  const label = termName ? `${name} · ${termName}` : name;
  return language === "ar" ? `${label} (من ${maxMarks})` : `${label} (/${maxMarks})`;
}

const META_SHEET = "studafy";
const GREY = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE7E6E6" } } as const;

export function columnLetter(column: number): string {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

interface ValidationTarget {
  dataValidations: { add: (address: string, validation: Record<string, unknown>) => void };
}

export async function buildMarksTemplate(input: MarksTemplateInput): Promise<Uint8Array> {
  const { default: ExcelJS } = await import("exceljs");
  const labels = LABELS[input.language];
  const rtl = input.language === "ar";
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Studafy";
  workbook.created = input.generatedAt;

  // The codes sheet first in the code (the marks sheet's validations point at it), last in the
  // tab order: worksheets are ordered by their id, which addWorksheet assigns in order.
  const marks = workbook.addWorksheet(labels.marksSheet, {
    views: [{ state: "frozen", xSplit: 3, ySplit: 1, rightToLeft: rtl }],
  });
  const codes = workbook.addWorksheet(labels.codesSheet, { views: [{ rightToLeft: rtl }] });
  const instructions = workbook.addWorksheet(labels.instructionsSheet, {
    views: [{ rightToLeft: rtl }],
  });
  const meta = workbook.addWorksheet(META_SHEET);
  meta.state = "veryHidden";

  // Codes: what each accepted value records. The template's own codes come first.
  const codeRows: [string, string][] = [];
  if (input.descriptive) {
    for (const label of input.descriptorLabels) codeRows.push([label, labels.descriptor]);
  }
  const other: TemplateLanguage = input.language === "ar" ? "en" : "ar";
  for (const language of [input.language, other]) {
    for (const status of Object.keys(MARK_CODES) as MarkCodeStatus[]) {
      // eslint-disable-next-line security/detect-object-injection -- closed status list
      for (const code of MARK_CODES[status][language]) {
        // eslint-disable-next-line security/detect-object-injection -- closed status list
        codeRows.push([code, CODE_MEANINGS[status][input.language]]);
      }
    }
  }
  codes.getRow(1).values = [labels.code, labels.meaning];
  codes.getRow(1).font = { bold: true };
  codeRows.forEach((values, index) => {
    codes.getRow(index + 2).values = values;
  });
  codes.getColumn(1).width = 22;
  codes.getColumn(2).width = 30;
  codes.getColumn(1).numFmt = "@";
  const codeRange = `'${labels.codesSheet}'!$A$2:$A$${codeRows.length + 1}`;

  // The marks sheet.
  const header = marks.getRow(1);
  header.values = [
    labels.studentId,
    labels.admission,
    labels.name,
    ...input.assessments.map((assessment) => assessment.header),
  ];
  header.font = { bold: true };
  header.alignment = { wrapText: true, vertical: "middle" };
  header.height = 36;
  marks.getColumn(1).hidden = true;
  marks.getColumn(1).width = 38;
  marks.getColumn(2).width = 16;
  marks.getColumn(2).numFmt = "@";
  marks.getColumn(3).width = 30;
  input.assessments.forEach((assessment, index) => {
    const column = index + 4;
    marks.getColumn(column).width = Math.min(Math.max(assessment.header.length + 2, 12), 28);
    if (assessment.locked) {
      const cell = header.getCell(column);
      cell.fill = GREY;
      cell.note = labels.locked;
    }
  });

  input.students.forEach((student, index) => {
    const row = marks.getRow(index + 2);
    row.getCell(1).value = student.student_id;
    row.getCell(2).value = student.admission_number;
    row.getCell(3).value = student.name;
    if (student.exempt) row.getCell(3).note = labels.exempt;
    input.assessments.forEach((assessment, column) => {
      const cell = row.getCell(column + 4);
      const value = student.values.get(assessment.id);
      if (value !== undefined) cell.value = value;
      if (student.exempt || assessment.locked) cell.fill = GREY;
    });
  });

  const lastRow = Math.max(input.students.length + 1, 2);
  const validated = marks as unknown as ValidationTarget;
  input.assessments.forEach((assessment, index) => {
    const letter = columnLetter(index + 4);
    const first = `${letter}2`;
    validated.dataValidations.add(`${letter}2:${letter}${lastRow}`, {
      ...(input.descriptive
        ? { type: "list", formulae: [codeRange] }
        : {
            type: "custom",
            formulae: [
              `OR(AND(ISNUMBER(${first}),${first}>=0,${first}<=${assessment.max_marks}),COUNTIF(${codeRange},${first})>0)`,
            ],
          }),
      allowBlank: true,
      showInputMessage: true,
      promptTitle: labels.hintTitle,
      prompt: input.descriptive ? labels.hintDescriptive : labels.hint(assessment.max_marks),
      // A warning, not a stop: the upload checks every cell and explains what is wrong.
      showErrorMessage: true,
      errorStyle: "warning",
      errorTitle: labels.hintTitle,
      error: input.descriptive ? labels.hintDescriptive : labels.hint(assessment.max_marks),
    });
  });

  instructions.getColumn(1).width = 110;
  labels.instructions(input.title).forEach((line, index) => {
    const cell = instructions.getCell(`A${index + 1}`);
    cell.value = line;
    if (index === 0) cell.font = { bold: true, size: 14 };
  });

  // The metadata the upload checks.
  const metaRows: (string | number)[][] = [
    ["kind", MARKS_TEMPLATE_KIND],
    ["version", MARKS_TEMPLATE_VERSION],
    ["section_id", input.sectionId],
    ["subject_id", input.subjectId],
    ["term_id", input.termId ?? ""],
    ["language", input.language],
    ["generated_at", input.generatedAt.toISOString()],
    ["marks_sheet", labels.marksSheet],
    ["column", "student_id", labels.studentId],
    ["column", "admission_number", labels.admission],
    ["column", "name", labels.name],
    ...input.assessments.map((assessment) => [
      "assessment",
      assessment.id,
      assessment.header,
      assessment.max_marks,
    ]),
  ];
  metaRows.forEach((values, index) => {
    meta.getRow(index + 1).values = values;
  });

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The largest unpacked workbook accepted: far above any section's mark sheet. */
const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;

export class InvalidWorkbookError extends Error {}

/**
 * A cheap look at the zip's central directory before exceljs unpacks it: an .xlsx is a zip, and a
 * small upload must not unpack into gigabytes. Zip64 archives are refused (no mark sheet needs one).
 */
export function assertXlsxWithinLimits(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) {
    throw new InvalidWorkbookError("not a zip archive");
  }
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new InvalidWorkbookError("no zip directory");
  const entries = view.getUint16(end + 10, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (entries > MAX_ZIP_ENTRIES || directoryOffset === 0xffffffff) {
    throw new InvalidWorkbookError("too many entries");
  }
  let offset = directoryOffset;
  let total = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new InvalidWorkbookError("broken zip directory");
    }
    const uncompressed = view.getUint32(offset + 24, true);
    if (uncompressed === 0xffffffff) throw new InvalidWorkbookError("zip64");
    total += uncompressed;
    if (total > MAX_UNZIPPED_BYTES) throw new InvalidWorkbookError("too large unpacked");
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
}

/** A cell as read: blank, a number, or text (formulas give their cached result). */
export type CellValue =
  { kind: "blank" } | { kind: "number"; value: number } | { kind: "text"; value: string };

export interface ReadColumn {
  column: number;
  letter: string;
  header: string;
}

export interface ReadRow {
  /** 1-based row in the sheet, as the user sees it. */
  row: number;
  cells: ReadonlyMap<number, CellValue>;
}

export interface MarksTemplateMeta {
  kind: string | null;
  version: string | null;
  sectionId: string | null;
  subjectId: string | null;
  termId: string | null;
  /** The identity columns' headers, by key (student_id, admission_number, name). */
  columns: ReadonlyMap<string, string>;
  /** The assessment columns the template had: id, header, maximum. */
  assessments: readonly { id: string; header: string; max_marks: number }[];
}

export interface ReadWorkbook {
  meta: MarksTemplateMeta | null;
  columns: readonly ReadColumn[];
  rows: readonly ReadRow[];
}

/** Arabic-Indic and Persian digits to ASCII, the Arabic decimal separator to a point. */
function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, ".");
}

/** Plain decimal notation only: digits, a sign and a point (no exponent, no hex). */
function plainNumber(text: string): number | null {
  if (!/^[+-]?[0-9.]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** A typed value: a number (also "17,5" and Arabic digits), else trimmed text. */
export function cellFromText(raw: string): CellValue {
  const text = raw.replace(/\u00a0/g, " ").trim();
  if (text === "") return { kind: "blank" };
  const western = westernDigits(text).replace(/^([0-9]+),([0-9]+)$/, "$1.$2");
  const value = plainNumber(western);
  if (value !== null) return { kind: "number", value };
  return { kind: "text", value: text };
}

function cellValue(value: unknown): CellValue {
  if (value === null || value === undefined) return { kind: "blank" };
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? { kind: "number", value }
      : { kind: "text", value: String(value) };
  }
  if (typeof value === "string") return cellFromText(value);
  if (typeof value === "boolean") return { kind: "text", value: String(value) };
  if (value instanceof Date) return { kind: "text", value: value.toISOString().slice(0, 10) };
  if (typeof value === "object") {
    const object = value as Record<string, unknown>;
    if ("result" in object) return cellValue(object.result);
    if ("formula" in object || "sharedFormula" in object) return { kind: "blank" };
    if (Array.isArray(object.richText)) {
      return cellFromText(
        (object.richText as { text?: unknown }[]).map((part) => String(part.text ?? "")).join(""),
      );
    }
    if ("text" in object) return cellFromText(String(object.text ?? ""));
    if ("error" in object) return { kind: "text", value: String(object.error) };
  }
  return { kind: "text", value: String(value) };
}

function text(value: unknown): string {
  const cell = cellValue(value);
  if (cell.kind === "blank") return "";
  return cell.kind === "number" ? String(cell.value) : cell.value;
}

/** The most rows and columns read: a section is never this big; a larger sheet is not a template. */
const MAX_ROWS = 2_000;
const MAX_COLUMNS = 300;

/** Reads the uploaded workbook. Throws {@link InvalidWorkbookError} when it is no readable .xlsx. */
export async function readMarksWorkbook(bytes: Uint8Array): Promise<ReadWorkbook> {
  assertXlsxWithinLimits(bytes);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
    );
  } catch {
    throw new InvalidWorkbookError("unreadable workbook");
  }

  const metaSheet = workbook.getWorksheet(META_SHEET);
  let meta: MarksTemplateMeta | null = null;
  let marksSheetName: string | null = null;
  if (metaSheet) {
    const values = new Map<string, string>();
    const columns = new Map<string, string>();
    const assessments: { id: string; header: string; max_marks: number }[] = [];
    metaSheet.eachRow((row) => {
      const key = text(row.getCell(1).value);
      if (key === "column") columns.set(text(row.getCell(2).value), text(row.getCell(3).value));
      else if (key === "assessment") {
        assessments.push({
          id: text(row.getCell(2).value),
          header: text(row.getCell(3).value),
          max_marks: Number(text(row.getCell(4).value)),
        });
      } else if (key) values.set(key, text(row.getCell(2).value));
    });
    marksSheetName = values.get("marks_sheet") ?? null;
    meta = {
      kind: values.get("kind") ?? null,
      version: values.get("version") ?? null,
      sectionId: values.get("section_id") || null,
      subjectId: values.get("subject_id") || null,
      termId: values.get("term_id") || null,
      columns,
      assessments,
    };
  }

  const sheet =
    (marksSheetName ? workbook.getWorksheet(marksSheetName) : undefined) ??
    workbook.worksheets.find((candidate) => candidate.name !== META_SHEET);
  if (!sheet) throw new InvalidWorkbookError("no worksheet");
  if (sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLUMNS) {
    throw new InvalidWorkbookError("too many rows or columns");
  }

  const columns: ReadColumn[] = [];
  const header = sheet.getRow(1);
  for (let column = 1; column <= sheet.columnCount; column += 1) {
    const value = text(header.getCell(column).value).replace(/\s+/g, " ");
    if (value) columns.push({ column, letter: columnLetter(column), header: value });
  }
  const rows: ReadRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells = new Map<number, CellValue>();
    for (const { column } of columns) {
      const cell = cellValue(row.getCell(column).value);
      if (cell.kind !== "blank") cells.set(column, cell);
    }
    if (cells.size > 0) rows.push({ row: rowNumber, cells });
  });
  return { meta, columns, rows };
}
