/**
 * Student progress report type (ST-176).
 *
 * The third entry in the report type registry. The storage key and content headers follow the
 * attendance pattern (`reports/<schoolId>/<jobId>/...`, attachment download). The renderer reads
 * the replica under the requesting user's role scope — the report contains exactly the published
 * grades, attendance and teacher comments that user is entitled to see — then draws a PDF with the
 * same Noto Sans Arabic + bidi approach the finance worker uses, so Arabic school data renders
 * correctly.
 *
 * Grades and attendance delegate to the shared @studafy/grades-reporting and
 * @studafy/attendance-reporting packages, guaranteeing the report reconciles with the published
 * grades API and the attendance summary API: classwork letters come from the academic setup's
 * grade scale. The term result and the subject results come from the academic setup through
 * familyTermResultFor, the same result the published grades and parent reports return: the
 * finalized result, or before the term is finalized the result so far over released marks only,
 * labelled "Result so far, not final" in the report card language (en, ar or bilingual; "viewer"
 * is the requester's own app language). Both are printed as the grading engine formats them (the
 * grade's result format and rounding). The school's report card options apply: attendance and
 * subject teachers' comments are left out when switched off.
 */

import notoSansArabic from "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff" with { type: "file" };
import * as fontkit from "@pdf-lib/fontkit";
import {
  queryCompleteAttendanceReport,
  type AttendanceSummaryResult,
  type AttendanceTrendPoint,
  type ResolvedReportFilter,
} from "@studafy/attendance-reporting";
import {
  calculateGradeBreakdown,
  loadPublishedGradeRows,
  queryStudentTermSummary,
  round2,
  type PublishedGradeItem,
} from "@studafy/grades-reporting";
import { familyTermResultFor } from "@studafy/grades-reporting/grading/provisional";
import {
  queryStudentIdentity,
  queryTeacherTermComments,
  queryTermInfo,
  type ProgressReportJobData,
  type StudentIdentity,
  type TeacherTermComment,
  type TermInfo,
} from "@studafy/progress-reporting";
import bidiFactory from "bidi-js";
import { PDFDocument, rgb } from "pdf-lib";


import { withTenantTx } from "../../db/tenant-tx";
import { recipientLocale } from "../notifications/templates/renderer";

import {
  letterheadContact,
  letterheadNames,
  readLetterheadSource,
  readReportLogo,
} from "./letterhead";

import type { ReportLetterhead } from "./letterhead";
import type { ReportRenderDeps } from "./report-types";
import type { FamilyTermResult } from "@studafy/grades-reporting/grading/provisional";
import type { PDFImage } from "pdf-lib";
import type { TransactionSql } from "postgres";

export function progressReportStorageKey(data: ProgressReportJobData): string {
  return `reports/${data.schoolId}/${data.jobId}/progress-report.pdf`;
}

export function progressContentType(): string {
  return "application/pdf";
}

export function progressContentDisposition(): string {
  return `attachment; filename="progress-report.pdf"`;
}

/** The language the report card options print report cards in ("viewer" is resolved first). */
export type ReportLanguage = "en" | "ar" | "bilingual";

type GradeDisplay = FamilyTermResult["display"];

/** One subject of the term result as the report prints it. */
export interface ReportSubjectResult {
  name: string;
  /** The subject's Arabic name, when the school keeps one. */
  name_ar: string | null;
  display: GradeDisplay;
}

/** The academic setup's term result as the report prints it. */
export interface ReportTermResult {
  /** True before the term is finalized: the result so far over released marks, not final. */
  provisional: boolean;
  display: GradeDisplay;
  credits: number;
  /** Finalized: every subject. So far: the subjects with released marks. */
  subjects: ReportSubjectResult[];
}

export interface TermSummaryDisplay {
  term_average_percentage: number | null;
  term_gpa: number | null;
  total_credits: number;
  /**
   * The academic setup's term result: the finalized one, or before that the result so far. Absent
   * for a student whose grade has no academic setup (the gradebook summary above applies); null
   * when the student has no section in the term's year.
   */
  setup_result?: ReportTermResult | null;
}

/** Which report card sections the school shows (report_card_settings; no row: all of them). */
export interface ReportSectionsShown {
  attendance: boolean;
  comments: boolean;
}

export interface ProgressReportRenderInput {
  generatedAt: Date;
  student: StudentIdentity;
  term: TermInfo;
  grades: PublishedGradeItem[];
  termSummary: TermSummaryDisplay;
  attendance: { summary: AttendanceSummaryResult; trends: AttendanceTrendPoint[] };
  comments: TeacherTermComment[];
  /** Absent: every section is shown. */
  sections?: ReportSectionsShown;
  /** The term result's language. Absent: English. */
  language?: ReportLanguage;
  /** The school's name(s), address, phone and logo at the top. Absent: none. */
  letterhead?: ReportLetterhead | null;
}

/** The logo's largest side on the report card, in points. */
const LOGO_BOX = 56;

/** The logo as a PDF image, or null when pdf-lib cannot read it: the report prints without it. */
async function embedLogo(
  document: PDFDocument,
  logo: ReportLetterhead["logo"] | undefined,
): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    return logo.format === "png"
      ? await document.embedPng(logo.bytes)
      : await document.embedJpg(logo.bytes);
  } catch {
    return null;
  }
}

type LineLanguage = "en" | "ar";

const LABELS: Record<
  LineLanguage,
  {
    termResult: string;
    soFar: string;
    subjects: string;
    credits: string;
    nothingReleased: string;
    notAvailable: string;
    status: Record<GradeDisplay["status"], string | null>;
  }
> = {
  en: {
    termResult: "Term result",
    soFar: "Result so far, not final",
    subjects: "Subject results",
    credits: "Credits",
    nothingReleased: "No marks released yet",
    notAvailable: "n/a",
    status: {
      pass: "Pass",
      fail: "Fail",
      supplementary: "Supplementary exams",
      incomplete: "Incomplete",
      absent: "Absent",
      excused: "Excused",
      not_applicable: "Not applicable",
      pending: "Pending",
      exempt: "Exempt",
      none: null,
    },
  },
  ar: {
    termResult: "نتيجة الفصل",
    soFar: "النتيجة حتى الآن، غير نهائية",
    subjects: "نتائج المواد",
    credits: "الساعات المعتمدة",
    nothingReleased: "لم تُعتمد أي درجات بعد",
    notAvailable: "غير متاح",
    status: {
      pass: "ناجح",
      fail: "راسب",
      supplementary: "دور ثانٍ",
      incomplete: "غير مكتملة",
      absent: "غائب",
      excused: "معذور",
      not_applicable: "لا ينطبق",
      pending: "قيد الإنجاز",
      exempt: "معفى",
      none: null,
    },
  },
};

/**
 * A value kept in its own reading order inside an Arabic line ("15.5 / 20" must not become
 * "20 / 15.5"). The isolate marks are dropped once the line is laid out (see visualPdfText).
 */
const isolate = (value: string): string => `\u2068${value}\u2069`;

function displayText(display: GradeDisplay, language: LineLanguage): string {
  const labels = LABELS[language];
  const parts: string[] = [];
  if (display.text !== null) {
    parts.push(
      display.format === "percentage" || display.percentage_text === null
        ? display.text
        : `${display.text} (${display.percentage_text})`,
    );
  }
  // A descriptive subject's text is its descriptor already.
  if (display.label && display.label !== display.text) parts.push(display.label);
  const status = labels.status[display.status];
  if (status) parts.push(status);
  if (parts.length === 0) return labels.notAvailable;
  return (language === "ar" ? parts.map(isolate) : parts).join(" — ");
}

/** One printed line of the term result. */
export interface ReportLine {
  text: string;
  bold: boolean;
  /** The "not final" note, printed in the warning colour. */
  note: boolean;
}

/**
 * The term result's lines in the report's language: bilingual prints each line in English, then
 * in Arabic. Before finalization the result is labelled "Result so far, not final".
 */
export function termResultLines(result: ReportTermResult, language: ReportLanguage): ReportLine[] {
  const languages: LineLanguage[] = language === "bilingual" ? ["en", "ar"] : [language];
  const lines: ReportLine[] = [];
  const add = (kind: "bold" | "note" | "body", text: (language: LineLanguage) => string) => {
    for (const each of languages) {
      lines.push({ text: text(each), bold: kind !== "body", note: kind === "note" });
    }
  };
  add("bold", (each) => {
    const labels = LABELS[each];
    const value =
      result.provisional && result.display.text === null
        ? labels.nothingReleased
        : displayText(result.display, each);
    const credits = each === "ar" ? isolate(String(result.credits)) : String(result.credits);
    return `${labels.termResult}: ${value} | ${labels.credits}: ${credits}`;
  });
  if (result.provisional) add("note", (each) => LABELS[each].soFar);
  if (result.subjects.length > 0) {
    add("body", (each) => LABELS[each].subjects);
    for (const subject of result.subjects) {
      add("body", (each) =>
        each === "ar"
          ? `${isolate(subject.name_ar ?? subject.name)}: ${displayText(subject.display, each)}`
          : `${subject.name}: ${displayText(subject.display, each)}`,
      );
    }
  }
  return lines;
}

const bidi = bidiFactory();
const ARABIC_PATTERN = /[\u0600-\u06ff]/;
/** Directional isolate marks: they steer the layout and are never drawn. */
const ISOLATE_MARKS = /[\u2066-\u2069]/gu;

function visualPdfText(value: string): string {
  if (!ARABIC_PATTERN.test(value)) return value.replace(ISOLATE_MARKS, "");
  const characters = [...value];
  const levels = bidi.getEmbeddingLevels(value, "rtl");
  for (const [start, end] of bidi.getReorderSegments(value, levels)) {
    const reversed = characters.slice(start, end + 1).reverse();
    characters.splice(start, reversed.length, ...reversed);
  }
  for (const [index, replacement] of bidi.getMirroredCharactersMap(value, levels)) {
    characters[index] = replacement;
  }
  return characters.join("").replace(ISOLATE_MARKS, "");
}

/** Wrap a long logical string into fixed-width lines for page drawing. */
function wrapText(value: string, width: number): string[] {
  const lines: string[] = [];
  for (let offset = 0; offset < value.length; offset += width) {
    lines.push(value.slice(offset, offset + width));
  }
  return lines.length === 0 ? [""] : lines;
}

export async function renderProgressReportPdf(
  input: ProgressReportRenderInput,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  document.setTitle("Studafy Progress Report");
  document.setSubject(
    "Per-student term progress report: published grades, attendance and teacher comments",
  );
  document.setCreationDate(input.generatedAt);
  document.setModificationDate(input.generatedAt);
  const fontBytes = await Bun.file(notoSansArabic).arrayBuffer();
  const font = await document.embedFont(fontBytes, { subset: true });

  const pageSize: [number, number] = [595, 842];
  const margin = 36;
  let page = document.addPage(pageSize);
  let y = page.getHeight() - margin;

  const drawLine = (value: string, size = 8, useBold = false, color = rgb(0.08, 0.12, 0.18)) => {
    const rendered = visualPdfText(value);
    const width = font.widthOfTextAtSize(rendered, size);
    const rtl = ARABIC_PATTERN.test(value);
    const x = rtl ? Math.max(margin, page.getWidth() - margin - width) : margin;
    page.drawText(rendered, { x, y, size, font, color });
    return width;
  };

  const nextRow = (size = 15) => {
    y -= size;
    if (y < margin) {
      page = document.addPage(pageSize);
      y = page.getHeight() - margin;
    }
  };

  const section = (label: string) => {
    y -= 6;
    drawLine(label, 12, true, rgb(0.12, 0.31, 0.47));
    nextRow(18);
  };

  const bodyText = (value: string, size = 8) => {
    const width = 110;
    for (const line of wrapText(value, width)) {
      drawLine(line, size);
      nextRow(12);
    }
  };

  // The letterhead: the logo centred above the school's name(s), then the address and phone.
  const logo = await embedLogo(document, input.letterhead?.logo);
  if (logo) {
    const scale = Math.min(LOGO_BOX / logo.width, LOGO_BOX / logo.height);
    const width = logo.width * scale;
    const height = logo.height * scale;
    page.drawImage(logo, {
      x: (page.getWidth() - width) / 2,
      y: y - height,
      width,
      height,
    });
    y -= height + 14;
  }
  if (input.letterhead) {
    input.letterhead.names.forEach((name, index) => {
      drawLine(name, index === 0 ? 14 : 11, true);
      nextRow(index === 0 ? 17 : 14);
    });
    if (input.letterhead.contact) {
      drawLine(input.letterhead.contact, 8, false, rgb(0.38, 0.43, 0.5));
      nextRow(16);
    }
  }
  drawLine("Studafy Progress Report", 16, true);
  nextRow(20);
  drawLine(`Generated: ${input.generatedAt.toISOString()}`, 9);
  nextRow(14);
  drawLine(`Student: ${input.student.studentName}`, 10, true);
  nextRow(14);
  drawLine(`Admission number: ${input.student.admissionNumber}`, 9);
  nextRow(12);
  drawLine(`Term: ${input.term.termName} (${input.term.startsOn} to ${input.term.endsOn})`, 9);
  nextRow(18);

  section("Published Grades");
  if (input.grades.length === 0) {
    bodyText("No published grades for this term.");
    nextRow();
  } else {
    for (const grade of input.grades) {
      const line =
        `${grade.course.name} (${grade.class.code}) — ${grade.label} — ` +
        `${grade.display.percentage_text ?? (grade.percentage === null ? "n/a" : `${grade.percentage}%`)} — ` +
        `Grade ${grade.grade_label ?? "n/a"}` +
        (grade.gpa_points === null ? "" : ` — GPA ${grade.gpa_points}`) +
        ` — ${grade.course.credit_hours} credit${grade.course.credit_hours === 1 ? "" : "s"}`;
      bodyText(line);
    }
  }
  const setupResult = input.termSummary.setup_result;
  if (setupResult !== undefined) {
    // The academic setup's term result, finalized or so far, with or without gradebook grades.
    nextRow();
    if (setupResult === null) {
      drawLine(`Term result: n/a | Credits: ${input.termSummary.total_credits}`, 9, true);
      nextRow();
    } else {
      for (const line of termResultLines(setupResult, input.language ?? "en")) {
        if (line.bold) {
          drawLine(line.text, 9, true, line.note ? rgb(0.6, 0.33, 0) : undefined);
          nextRow();
        } else {
          bodyText(line.text);
        }
      }
    }
  } else if (input.grades.length > 0) {
    const summaryLine =
      `Term average: ${input.termSummary.term_average_percentage === null ? "n/a" : `${input.termSummary.term_average_percentage}%`} | ` +
      `Term GPA: ${input.termSummary.term_gpa ?? "n/a"} | ` +
      `Credits: ${input.termSummary.total_credits}`;
    nextRow();
    drawLine(summaryLine, 9, true);
    nextRow();
  }

  const shown = input.sections ?? { attendance: true, comments: true };
  if (shown.attendance) {
    section("Attendance");
    const totals = input.attendance.summary.totals;
    const attendanceLine =
      `Total records: ${totals.total_records} | ` +
      `Present: ${totals.present_count} (${totals.present_percent}%) | ` +
      `Absent: ${totals.absent_count} (${totals.absent_percent}%) | ` +
      `Late: ${totals.late_count} (${totals.late_percent}%) | ` +
      `Excused: ${totals.excused_count} (${totals.excused_percent}%)`;
    bodyText(attendanceLine);
    if (totals.total_records === 0) bodyText("No attendance records in this term.");
  }

  if (shown.comments) {
    section("Teacher Comments");
    if (input.comments.length === 0) {
      bodyText("No teacher comments for this term.");
    } else {
      for (const comment of input.comments) {
        drawLine(`${comment.courseName} (${comment.classCode}) — ${comment.authorName}`, 9, true);
        nextRow(12);
        bodyText(comment.comment);
        nextRow(8);
      }
    }
  }

  return document.save({ useObjectStreams: false });
}

interface ProgressReportData {
  student: StudentIdentity;
  term: TermInfo;
  grades: PublishedGradeItem[];
  termSummary: TermSummaryDisplay;
  attendance: { summary: AttendanceSummaryResult; trends: AttendanceTrendPoint[] };
  comments: TeacherTermComment[];
  sections: ReportSectionsShown;
  language: ReportLanguage;
}

async function reportSectionsShown(
  tx: TransactionSql,
  schoolId: string,
): Promise<ReportSectionsShown> {
  const [row] = await tx<{ show_attendance: boolean; show_subject_comments: boolean }[]>`
    SELECT show_attendance, show_subject_comments
    FROM app.report_card_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  return {
    attendance: row?.show_attendance ?? true,
    comments: row?.show_subject_comments ?? true,
  };
}

/**
 * The language report cards are printed in (report card language, 000264): en, ar or bilingual as
 * the school set it; "viewer" (or no setting) is the requester's own app language.
 */
async function reportLanguage(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
): Promise<ReportLanguage> {
  const [row] = await tx<{ report_card_language: string }[]>`
    SELECT report_card_language
    FROM app.document_language_settings
    WHERE school_id = ${schoolId}::uuid
  `;
  const setting = row?.report_card_language;
  if (setting === "en" || setting === "ar" || setting === "bilingual") return setting;
  return recipientLocale(tx, userId);
}

/** The family term result as the report prints it, with the subjects' Arabic names. */
async function reportTermResult(
  tx: TransactionSql,
  result: FamilyTermResult,
): Promise<ReportTermResult> {
  const ids = result.subjects.map((subject) => subject.subject_id);
  const namesAr =
    ids.length === 0
      ? []
      : await tx<{ subject_id: string; name_ar: string }[]>`
          SELECT subject_id, name_ar FROM app.subject_names_ar(${ids}::uuid[])
        `;
  const nameAr = new Map(namesAr.map((row) => [row.subject_id, row.name_ar]));
  return {
    provisional: result.finalized_at === null,
    display: result.display,
    credits: result.credits_attempted ?? 0,
    subjects: result.subjects.map((subject) => ({
      name: subject.subject_name,
      name_ar: nameAr.get(subject.subject_id) ?? null,
      display: subject.display,
    })),
  };
}

async function collectProgressReport(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  studentId: string,
  termId: string,
): Promise<ProgressReportData> {
  const student = await queryStudentIdentity(tx, schoolId, studentId);
  if (!student) throw new Error("student is not visible to the requesting user");

  const term = await queryTermInfo(tx, schoolId, termId);
  if (!term) throw new Error("academic term does not exist");

  const rows = await loadPublishedGradeRows(tx, schoolId, studentId, termId);
  const { grades } = await calculateGradeBreakdown(tx, schoolId, rows);
  const summary = await queryStudentTermSummary(tx, schoolId, studentId, termId);
  const family = await familyTermResultFor(tx, schoolId, studentId, termId);
  const setupResult = family ? await reportTermResult(tx, family) : family;
  const sections = await reportSectionsShown(tx, schoolId);
  const language = await reportLanguage(tx, schoolId, userId);

  const attendanceFilter: ResolvedReportFilter = {
    termId,
    startDate: term.startsOn,
    endDate: term.endsOn,
    studentId,
  };
  const attendance = await queryCompleteAttendanceReport(
    tx,
    schoolId,
    attendanceFilter,
    "student",
    "week",
  );
  const comments = await queryTeacherTermComments(tx, schoolId, studentId, termId);

  return {
    student,
    term,
    grades,
    termSummary:
      setupResult !== undefined
        ? {
            term_average_percentage: null,
            term_gpa: null,
            total_credits: setupResult?.credits ?? 0,
            setup_result: setupResult,
          }
        : {
            term_average_percentage:
              summary === null || summary.term_average_percentage === null
                ? null
                : round2(Number(summary.term_average_percentage)),
            term_gpa:
              summary === null || summary.term_gpa === null
                ? null
                : round2(Number(summary.term_gpa)),
            total_credits: summary ? round2(Number(summary.total_credits)) : 0,
          },
    attendance,
    comments,
    sections,
    language,
  };
}

export async function renderProgressReport(
  deps: ReportRenderDeps<ProgressReportJobData>,
): Promise<Uint8Array> {
  const replica = deps.replica;
  if (!replica) throw new Error("progress report requires a read database");
  const data = deps.data;
  const { report, source } = await withTenantTx(
    replica,
    { schoolId: data.schoolId, userId: data.requestedByUserId },
    async (tx) => ({
      report: await collectProgressReport(
        tx,
        data.schoolId,
        data.requestedByUserId,
        data.studentId,
        data.termId,
      ),
      source: await readLetterheadSource(tx, data.schoolId),
    }),
    { readOnly: true },
  );
  // Read after the transaction: no database connection is held while storage answers.
  const s3 = deps.s3;
  const letterhead: ReportLetterhead = {
    names: letterheadNames(source, report.language),
    contact: letterheadContact(source),
    logo: await readReportLogo(source, s3?.get ? (key) => s3.get!(key) : undefined, {
      schoolId: data.schoolId,
      jobId: data.jobId,
    }),
  };
  return renderProgressReportPdf({ generatedAt: deps.now, ...report, letterhead });
}
