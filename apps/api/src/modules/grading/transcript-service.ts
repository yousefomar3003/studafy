import { createHash, randomBytes } from "node:crypto";

import { ERROR_CODES } from "@studafy/constants";
import {
  GPA_ROUNDING,
  calculateCumulativeResult,
  displayOverallResult,
  displayPercentageInFormat,
} from "@studafy/grading-engine";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";
import { transcriptExternalExams } from "../external-exams/service";
import { transcriptGraduationRequirements } from "../graduation-requirements/service";

import { blockingReasons, documentDisplay, withDocumentRank } from "./certificate-service";
import { attachClassRanks } from "./class-rank-service";
import { withDocumentDiploma } from "./diploma-service";
import {
  documentLanguageFor,
  documentStudentNamesAr,
  optionalText,
} from "./document-language-service";
import { readFinalizationResults } from "./results-service";

import type { DocumentResultDisplay } from "./certificate-service";
import type { DocumentClassRank } from "./class-rank-service";
import type { DiplomaResultView } from "./diploma-service";
import type { DocumentLanguage } from "./document-language-service";
import type { StoredStudentResult } from "./results-service";
import type { TranscriptExternalExam } from "../external-exams/service";
import type { TranscriptGraduationRequirement } from "../graduation-requirements/service";
import type {
  CumulativeResult,
  GradeDisplay,
  ResultDisplay,
  RoundingRule,
} from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/**
 * Academic transcripts (000207): every year of a student's finalized annual results on one
 * document, with a cumulative average and GPA — for example, for a university application.
 *
 * A transcript is issued like a certificate: rendered once from the stored result rows, kept whole
 * in `content` with its SHA-256, and never edited. Showing or printing one reads that content and
 * nothing else. It covers, per academic year, the student's current (not superseded) annual
 * finalization; when a student has two in one year (they changed section), the later one is the
 * year's result. It is issued only when every covered year is complete — no invented marks.
 *
 * Later changes never reach an issued transcript. A correction of a covered year, or a newly
 * finalized year, is reported as `needs_reissue` with the reason; a reissue writes a new document
 * and marks the old one superseded.
 */

export type TranscriptStaleReason = "corrected" | "new_results";

export interface TranscriptSubject {
  code: string;
  name: string;
  /** The subject's Arabic name at issue (000264); absent when it had none. */
  name_ar?: string;
  requirement: string;
  marks_obtained: number | null;
  max_marks: number;
  percentage: number | null;
  grade_label: string | null;
  gpa_points: number | null;
  passed: boolean | null;
  exempt: boolean;
  include_in_average: boolean;
  average_weight: number;
  /**
   * Credit hours, course level and boosted GPA points: present only when the subject has them
   * (absent on transcripts issued before 000253). Readers treat absent as null.
   */
  credits?: number;
  course_level?: string;
  weighted_gpa_points?: number;
  /** Graded with descriptors (no marks): `grade_label` is the subject's descriptor, if any. */
  descriptive?: boolean;
  /** A descriptive subject's skills and the descriptor each was given. */
  skills?: { name: string; category_name: string; descriptor_label: string | null }[];
  /** The subject ready to show, as issued; absent on transcripts issued before plan item 12. */
  display?: GradeDisplay;
}

export interface TranscriptYear {
  /** `*_ar` fields (000264): the Arabic names at issue; absent when there was none. */
  academic_year: { id: string; code: string; name: string; name_ar?: string };
  grade_level_name: string;
  grade_level_name_ar?: string;
  section_name: string;
  section_name_ar?: string;
  finalization: { id: string; version: number; finalized_at: string };
  subjects: TranscriptSubject[];
  overall: {
    average_percentage: number | null;
    total_obtained: number | null;
    total_max: number | null;
    grade_label: string | null;
    subjects_failed: number;
    academic_status: string;
    /**
     * The year's result in its grade's format (out of 20, GPA...); null on a percentage-only row.
     * From plan item 12 a full GradeDisplay (a superset of ResultDisplay).
     */
    display: DocumentResultDisplay | null;
    /** Weighted GPA and credit totals: present only when the year has them (from 000253). */
    weighted_gpa?: number;
    credits_attempted?: number;
    credits_earned?: number;
    /** The year's class rank when issued (000257); absent without one and on older transcripts. */
    class_rank?: DocumentClassRank;
    /** The year's IB Diploma outcome when issued (000263); absent otherwise and on older ones. */
    diploma?: DiplomaResultView;
  };
}

export interface TranscriptCumulative {
  average_percentage: number | null;
  gpa: number | null;
  gpa_unavailable_reason: CumulativeResult["gpaUnavailableReason"];
  subjects_without_gpa_points: string[];
  /** The GPA maximum every GPA year shares (4, 5...); null when none was a GPA, or they differ. */
  gpa_scale_max?: number | null;
  /** Each GPA year and its maximum, when they differ (the cumulative GPA is then null). */
  mixed_gpa_scales?: { academic_year_name: string; max: number }[];
  /**
   * The cumulative GPA with boosted subjects' weighted points; null when the GPA is, or no subject
   * is boosted. Absent on transcripts issued before 000253.
   */
  weighted_gpa?: number | null;
  /** Credits over every covered year; null without credits, absent before 000253. */
  credits_attempted?: number | null;
  credits_earned?: number | null;
  years_covered: number;
  subjects_counted: number;
  /**
   * The cumulative result in the latest year's chosen format beside the percentage: rescaled for
   * an out-of grade, the cumulative GPA for a GPA grade, the percentage otherwise. Absent on
   * transcripts issued before plan item 12.
   */
  display?: GradeDisplay;
}

export interface TranscriptContent {
  version: 1;
  kind: "transcript";
  serial_number: string;
  issued_at: string;
  /**
   * The language the school issued the transcript in (000264). Absent when the school left it to
   * each reader's language, and on transcripts issued before.
   */
  language?: DocumentLanguage;
  school: { id: string; name: string; name_ar?: string };
  student: {
    id: string;
    first_name: string;
    last_name: string;
    first_name_ar?: string;
    middle_name_ar?: string;
    last_name_ar?: string;
    admission_number: string;
  };
  years: TranscriptYear[];
  cumulative: TranscriptCumulative;
  issued_by: { user_id: string; name: string | null };
  reissue: { supersedes_serial: string; reason: string } | null;
  /**
   * External examinations (SAT, IELTS, IGCSE finals...) of exams shown on transcripts, as they
   * stood at issue (000255). Absent when the student had none, and on transcripts issued before.
   */
  external_exams?: TranscriptExternalExam[];
  /**
   * Whether the student met each graduation requirement set applying to them, as it stood at issue
   * (000258): met, not met, or pending while the current year is not finalized. Absent when no set
   * applied, and on transcripts issued before.
   */
  graduation_requirements?: TranscriptGraduationRequirement[];
}

export interface TranscriptView {
  id: string;
  serial_number: string;
  status: "issued" | "superseded" | "revoked";
  student_id: string;
  issued_at: string;
  supersedes_id: string | null;
  reissue_reason: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  content_sha256: string;
  needs_reissue: boolean;
  stale_reasons: TranscriptStaleReason[];
  content: TranscriptContent;
}

export type TranscriptState = "ready" | "issued" | "needs_reissue" | "blocked";

export interface TranscriptReadiness {
  state: TranscriptState;
  reasons: string[];
  current_transcript_id: string | null;
  years: {
    academic_year_id: string;
    academic_year_name: string;
    grade_level_name: string;
    section_name: string;
    status: "complete" | "incomplete";
  }[];
  cumulative: TranscriptCumulative | null;
}

const DEFAULT_ROUNDING: RoundingRule = { decimals: 2, mode: "half_up" };

// ---------------------------------------------------------------------------
// Reading the covered years
// ---------------------------------------------------------------------------

interface CoveredFinalization {
  id: string;
  academic_year_id: string;
  year_code: string;
  year_name: string;
  year_name_ar: string | null;
  section_name: string;
  section_name_ar: string | null;
  grade_level_name: string;
  grade_level_name_ar: string | null;
  version: number;
  finalized_at: Date;
  starts_on: Date;
}

interface CoveredYear {
  finalization: CoveredFinalization;
  result: StoredStudentResult;
  /** subject_id -> average weight, from the snapshot the result was computed with. */
  weights: Map<string, number>;
  rounding: RoundingRule;
}

/**
 * The student's current annual finalization in each academic year, oldest year first. Two in one
 * year (a change of section) keep the later; the earlier section's result is not the year's.
 */
async function currentAnnualFinalizations(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<CoveredFinalization[]> {
  return tx<CoveredFinalization[]>`
    SELECT DISTINCT ON (finalization.academic_year_id)
           finalization.id, finalization.academic_year_id, year.code AS year_code,
           year.name AS year_name, year.name_ar AS year_name_ar, section.name AS section_name,
           section.name_ar AS section_name_ar, grade.name AS grade_level_name,
           grade.name_ar AS grade_level_name_ar, finalization.version, finalization.finalized_at, year.starts_on
    FROM app.student_overall_results AS overall
    JOIN app.result_finalizations AS finalization
      ON finalization.id = overall.finalization_id AND finalization.school_id = overall.school_id
    JOIN app.academic_years AS year
      ON year.id = finalization.academic_year_id AND year.school_id = finalization.school_id
    JOIN app.sections AS section
      ON section.id = finalization.section_id AND section.school_id = finalization.school_id
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    WHERE overall.school_id = ${schoolId}::uuid AND overall.student_id = ${studentId}::uuid
      AND finalization.term_id IS NULL AND finalization.status = 'finalized'
    ORDER BY finalization.academic_year_id, finalization.finalized_at DESC, finalization.id
  `.then((rows) => [...rows].sort((a, b) => a.starts_on.getTime() - b.starts_on.getTime()));
}

async function loadCoveredYears(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<CoveredYear[]> {
  const finalizations = await currentAnnualFinalizations(tx, schoolId, studentId);
  if (finalizations.length === 0) return [];
  const snapshots = await tx<
    {
      finalization_id: string;
      subject_id: string;
      average_weight: string | null;
      rounding: RoundingRule | null;
    }[]
  >`
    SELECT result.finalization_id, result.subject_id,
           result.config_snapshot->>'average_weight' AS average_weight,
           result.config_snapshot->'program'->'rounding' AS rounding
    FROM app.student_subject_results AS result
    WHERE result.school_id = ${schoolId}::uuid AND result.student_id = ${studentId}::uuid
      AND result.finalization_id = ANY (${finalizations.map((f) => f.id)}::uuid[])
  `;
  const years: CoveredYear[] = [];
  for (const finalization of finalizations) {
    const [result] = await readFinalizationResults(tx, schoolId, finalization.id, { studentId });
    if (!result) continue;
    const rows = snapshots.filter((row) => row.finalization_id === finalization.id);
    const weights = new Map<string, number>();
    for (const row of rows) {
      const weight = Number(row.average_weight);
      weights.set(row.subject_id, Number.isFinite(weight) && weight > 0 ? weight : 1);
    }
    const rounding = rows.find((row) => row.rounding !== null)?.rounding ?? DEFAULT_ROUNDING;
    years.push({ finalization, result, weights, rounding });
  }
  return years;
}

function yearReasons(year: CoveredYear): string[] {
  return blockingReasons(year.result).map((reason) => `${year.finalization.year_name}: ${reason}`);
}

function cumulativeOf(years: readonly CoveredYear[]): TranscriptCumulative {
  // The latest year's rounding rule: the school's current convention for showing an average.
  const rounding = years.at(-1)?.rounding ?? DEFAULT_ROUNDING;
  const result = calculateCumulativeResult(
    years.map((year) => ({
      label: year.finalization.year_name,
      // A year shown as a GPA declares its scale; averaging GPA points across scales is refused.
      gpaScaleMax:
        year.result.result_display?.format === "gpa" ? year.result.result_display.max : null,
      subjects: year.result.subjects.map((subject) => ({
        label: `${subject.subject_name} (${year.finalization.year_name})`,
        status: subject.status,
        includeInAverage: subject.include_in_average,
        averageWeight: year.weights.get(subject.subject_id) ?? 1,
        percentage: subject.percentage,
        gpaPoints: subject.gpa_points,
        weightedGpaPoints: subject.weighted_gpa_points,
        credits: subject.credits,
        passed: subject.passed,
        descriptive: subject.is_descriptive,
      })),
    })),
    rounding,
  );
  return {
    average_percentage: result.averagePercentage,
    gpa: result.gpa,
    gpa_unavailable_reason: result.gpaUnavailableReason,
    subjects_without_gpa_points: result.subjectsWithoutGpaPoints,
    gpa_scale_max: result.gpaScaleMax,
    mixed_gpa_scales: result.mixedGpaScales.map((scale) => ({
      academic_year_name: scale.label,
      max: scale.max,
    })),
    weighted_gpa: result.weightedGpa,
    credits_attempted: result.creditsAttempted,
    credits_earned: result.creditsEarned,
    years_covered: years.length,
    subjects_counted: result.subjectsCounted,
    display: cumulativeDisplay(years.at(-1), result, rounding),
  };
}

/** The cumulative average (or GPA) in the latest year's result format. */
function cumulativeDisplay(
  latest: CoveredYear | undefined,
  result: CumulativeResult,
  rounding: RoundingRule,
): GradeDisplay {
  const format = latest?.result.result_display;
  if (format?.format === "gpa") {
    const gpa = displayOverallResult(
      {
        status: result.gpa === null ? "incomplete" : "complete",
        averagePercentage: result.averagePercentage,
        display: {
          format: "gpa",
          value: result.gpa,
          max: result.gpaScaleMax ?? format.max,
        },
        gradeLabel: null,
        academicStatus: result.gpa === null ? "incomplete" : "promoted",
      },
      { rounding: GPA_ROUNDING },
    );
    return {
      ...gpa,
      status: result.gpa === null ? "incomplete" : "none",
      passed: null,
      tone: "neutral",
    };
  }
  return displayPercentageInFormat(result.averagePercentage, {
    rounding,
    ...(format?.format === "out_of" ? { resultFormat: { format: "out_of", max: format.max } } : {}),
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Readable, unambiguous serial: TR and 10 random Crockford base32 characters. */
function newSerial(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let suffix = "";
  for (const byte of randomBytes(10)) suffix += alphabet.charAt(byte % 32);
  return `TR-${suffix}`;
}

function renderYear(year: CoveredYear): TranscriptYear {
  const { finalization, result } = year;
  return {
    academic_year: {
      id: finalization.academic_year_id,
      code: finalization.year_code,
      name: finalization.year_name,
      ...optionalText("name_ar", finalization.year_name_ar),
    },
    grade_level_name: finalization.grade_level_name,
    ...optionalText("grade_level_name_ar", finalization.grade_level_name_ar),
    section_name: finalization.section_name,
    ...optionalText("section_name_ar", finalization.section_name_ar),
    finalization: {
      id: finalization.id,
      version: finalization.version,
      finalized_at: finalization.finalized_at.toISOString(),
    },
    subjects: result.subjects
      .filter((subject) => subject.include_on_certificate)
      .map((subject) => ({
        code: subject.subject_code,
        name: subject.subject_name,
        ...optionalText("name_ar", subject.subject_name_ar),
        requirement: subject.requirement,
        marks_obtained: subject.marks_obtained,
        max_marks: subject.max_marks,
        percentage: subject.percentage,
        grade_label: subject.grade_label,
        gpa_points: subject.gpa_points,
        passed: subject.passed,
        exempt: subject.status === "exempt",
        include_in_average: subject.include_in_average,
        average_weight: year.weights.get(subject.subject_id) ?? 1,
        ...(subject.credits !== null ? { credits: subject.credits } : {}),
        ...(subject.course_level !== null ? { course_level: subject.course_level } : {}),
        ...(subject.weighted_gpa_points !== null
          ? { weighted_gpa_points: subject.weighted_gpa_points }
          : {}),
        ...(subject.is_descriptive
          ? {
              descriptive: true,
              skills: subject.skills.map((skill) => ({
                name: skill.name,
                category_name: skill.category_name,
                descriptor_label: skill.descriptor_label,
              })),
            }
          : {}),
        display: subject.display,
      })),
    overall: {
      average_percentage: result.average_percentage,
      total_obtained: result.total_obtained,
      total_max: result.total_max,
      grade_label: result.grade_label,
      subjects_failed: result.subjects_failed,
      academic_status: result.academic_status,
      display: documentDisplay(result),
      ...(result.weighted_gpa !== null ? { weighted_gpa: result.weighted_gpa } : {}),
      ...(result.credits_attempted !== null
        ? { credits_attempted: result.credits_attempted, credits_earned: result.credits_earned! }
        : {}),
      ...withDocumentRank(result),
      ...withDocumentDiploma(result),
    },
  };
}

async function renderContent(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  years: readonly CoveredYear[],
  serial: string,
  reissue: TranscriptContent["reissue"],
): Promise<TranscriptContent> {
  const [names] = await tx<
    { school_name: string; school_name_ar: string | null; issuer_name: string | null }[]
  >`
    SELECT school.name AS school_name, school.name_ar AS school_name_ar,
           (SELECT display_name FROM app.users
            WHERE id = ${userId}::uuid AND school_id = ${schoolId}::uuid) AS issuer_name
    FROM app.schools AS school WHERE school.id = ${schoolId}::uuid
  `;
  const student = years[0]!.result;
  const externalExams = await transcriptExternalExams(tx, schoolId, student.student_id);
  // Each year's rank among its section or grade level, as the documents issued to students show it.
  await attachClassRanks(
    tx,
    schoolId,
    years.map((year) => ({ finalizationId: year.finalization.id, results: [year.result] })),
    "document",
  );
  const graduation = await transcriptGraduationRequirements(tx, schoolId, student.student_id);
  const language = await documentLanguageFor(tx, schoolId, "transcript");
  return {
    version: 1,
    kind: "transcript",
    serial_number: serial,
    issued_at: new Date().toISOString(),
    ...(language ? { language } : {}),
    school: {
      id: schoolId,
      name: names?.school_name ?? "",
      ...optionalText("name_ar", names?.school_name_ar),
    },
    student: {
      id: student.student_id,
      first_name: student.first_name,
      last_name: student.last_name,
      ...documentStudentNamesAr(student),
      admission_number: student.admission_number,
    },
    years: years.map(renderYear),
    cumulative: cumulativeOf(years),
    issued_by: { user_id: userId, name: names?.issuer_name ?? null },
    reissue,
    ...(externalExams.length > 0 ? { external_exams: externalExams } : {}),
    ...(graduation.length > 0 ? { graduation_requirements: graduation } : {}),
  };
}

// ---------------------------------------------------------------------------
// Rows and views
// ---------------------------------------------------------------------------

interface TranscriptRow {
  id: string;
  serial_number: string;
  status: TranscriptView["status"];
  student_id: string;
  issued_at: Date;
  supersedes_id: string | null;
  reissue_reason: string | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
  content_sha256: string;
  content: TranscriptContent;
  corrected: boolean;
  new_results: boolean;
}

/**
 * `corrected`: a covered finalization has been superseded. `new_results`: the student has a current
 * annual finalization in a year the transcript does not cover (a newer year was finalized).
 */
const TRANSCRIPT_COLUMNS = `
  transcript.id, transcript.serial_number, transcript.status, transcript.student_id,
  transcript.issued_at, transcript.supersedes_id, transcript.reissue_reason, transcript.revoked_at,
  transcript.revoke_reason, transcript.content_sha256, transcript.content,
  EXISTS (
    SELECT 1 FROM app.transcript_finalizations AS covered
    JOIN app.result_finalizations AS finalization
      ON finalization.id = covered.finalization_id AND finalization.school_id = covered.school_id
    WHERE covered.transcript_id = transcript.id AND covered.school_id = transcript.school_id
      AND finalization.status = 'superseded'
  ) AS corrected,
  EXISTS (
    SELECT 1 FROM app.student_overall_results AS overall
    JOIN app.result_finalizations AS finalization
      ON finalization.id = overall.finalization_id AND finalization.school_id = overall.school_id
    WHERE overall.school_id = transcript.school_id AND overall.student_id = transcript.student_id
      AND finalization.term_id IS NULL AND finalization.status = 'finalized'
      AND NOT EXISTS (
        SELECT 1 FROM app.transcript_finalizations AS covered
        JOIN app.result_finalizations AS covered_finalization
          ON covered_finalization.id = covered.finalization_id
         AND covered_finalization.school_id = covered.school_id
        WHERE covered.transcript_id = transcript.id AND covered.school_id = transcript.school_id
          AND covered_finalization.academic_year_id = finalization.academic_year_id
      )
  ) AS new_results`;

function toView(row: TranscriptRow): TranscriptView {
  const stale: TranscriptStaleReason[] = [];
  if (row.status === "issued" && row.corrected) stale.push("corrected");
  if (row.status === "issued" && row.new_results) stale.push("new_results");
  return {
    id: row.id,
    serial_number: row.serial_number,
    status: row.status,
    student_id: row.student_id,
    issued_at: row.issued_at.toISOString(),
    supersedes_id: row.supersedes_id,
    reissue_reason: row.reissue_reason,
    revoked_at: row.revoked_at?.toISOString() ?? null,
    revoke_reason: row.revoke_reason,
    content_sha256: row.content_sha256,
    needs_reissue: stale.length > 0,
    stale_reasons: stale,
    content: row.content,
  };
}

async function requireTranscriptRow(
  tx: TransactionSql,
  schoolId: string,
  transcriptId: string,
  lock = false,
): Promise<TranscriptRow> {
  const lockClause = lock ? tx`FOR UPDATE OF transcript` : tx``;
  const [row] = await tx<TranscriptRow[]>`
    SELECT ${tx.unsafe(TRANSCRIPT_COLUMNS)}
    FROM app.transcripts AS transcript
    WHERE transcript.id = ${transcriptId}::uuid AND transcript.school_id = ${schoolId}::uuid
    ${lockClause}
  `;
  if (!row)
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Transcript not found");
  return row;
}

async function currentTranscriptRow(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<TranscriptRow | undefined> {
  const [row] = await tx<TranscriptRow[]>`
    SELECT ${tx.unsafe(TRANSCRIPT_COLUMNS)}
    FROM app.transcripts AS transcript
    WHERE transcript.school_id = ${schoolId}::uuid AND transcript.student_id = ${studentId}::uuid
      AND transcript.status = 'issued'
  `;
  return row;
}

async function requireStudent(tx: TransactionSql, schoolId: string, studentId: string) {
  const [student] = await tx<{ id: string }[]>`
    SELECT id FROM app.students WHERE id = ${studentId}::uuid AND school_id = ${schoolId}::uuid
  `;
  if (!student)
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Student not found");
}

// ---------------------------------------------------------------------------
// Readiness, issue, reissue, revoke, read
// ---------------------------------------------------------------------------

/** What issuing a transcript for this student would do now, and why it cannot if it cannot. */
export async function transcriptReadiness(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<TranscriptReadiness> {
  await requireStudent(tx, schoolId, studentId);
  const years = await loadCoveredYears(tx, schoolId, studentId);
  const current = await currentTranscriptRow(tx, schoolId, studentId);
  const reasons =
    years.length === 0
      ? ["There are no finalized end-of-year results for this student yet."]
      : years.flatMap(yearReasons);
  let state: TranscriptState;
  if (current) {
    state = toView(current).needs_reissue ? "needs_reissue" : "issued";
  } else {
    state = reasons.length > 0 ? "blocked" : "ready";
  }
  return {
    state,
    reasons,
    current_transcript_id: current?.id ?? null,
    years: years.map((year) => ({
      academic_year_id: year.finalization.academic_year_id,
      academic_year_name: year.finalization.year_name,
      grade_level_name: year.finalization.grade_level_name,
      section_name: year.finalization.section_name,
      status: year.result.status,
    })),
    cumulative: years.length > 0 && reasons.length === 0 ? cumulativeOf(years) : null,
  };
}

/** Build, store and cover one transcript; returns its id. Callers check readiness first. */
async function insertTranscript(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  studentId: string,
  years: readonly CoveredYear[],
  reissueOf: { id: string; serial: string; reason: string } | null,
): Promise<string> {
  const serial = newSerial();
  const content = await renderContent(
    tx,
    schoolId,
    userId,
    years,
    serial,
    reissueOf ? { supersedes_serial: reissueOf.serial, reason: reissueOf.reason } : null,
  );
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO app.transcripts (
      school_id, student_id, serial_number, issued_by_user_id, supersedes_id, reissue_reason,
      content, content_sha256
    )
    VALUES (
      ${schoolId}::uuid, ${studentId}::uuid, ${serial}, ${userId}::uuid,
      ${reissueOf?.id ?? null}::uuid, ${reissueOf?.reason ?? null},
      ${tx.json(content as never)}::jsonb,
      ${createHash("sha256").update(JSON.stringify(content)).digest("hex")}
    )
    RETURNING id
  `;
  await tx`
    INSERT INTO app.transcript_finalizations (transcript_id, school_id, student_id, finalization_id)
    SELECT ${row!.id}::uuid, ${schoolId}::uuid, ${studentId}::uuid, covered
    FROM unnest(${years.map((year) => year.finalization.id)}::uuid[]) AS covered
  `;
  return row!.id;
}

function assertIssuable(years: readonly CoveredYear[]): void {
  if (years.length === 0) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CERTIFICATE_BLOCKED,
      "There are no finalized end-of-year results for this student yet",
    );
  }
  const reasons = years.flatMap(yearReasons);
  if (reasons.length > 0) {
    throw new CodedHttpException(409, ERROR_CODES.CERTIFICATE_BLOCKED, reasons.join(" "));
  }
}

export async function issueTranscript(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  studentId: string,
): Promise<TranscriptView> {
  await requireStudent(tx, schoolId, studentId);
  const current = await currentTranscriptRow(tx, schoolId, studentId);
  if (current) {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      "This student already has a transcript; reissue it to bring it up to date",
    );
  }
  const years = await loadCoveredYears(tx, schoolId, studentId);
  assertIssuable(years);
  const id = await insertTranscript(tx, schoolId, userId, studentId, years, null);
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "transcripts",
    targetId: id,
    newValues: {
      student_id: studentId,
      finalization_ids: years.map((year) => year.finalization.id),
    },
  });
  return getTranscript(tx, schoolId, id);
}

/** Replace an issued transcript with one built from the student's current results. */
export async function reissueTranscript(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  transcriptId: string,
  reason: string,
): Promise<TranscriptView> {
  const old = await requireTranscriptRow(tx, schoolId, transcriptId, true);
  if (old.status !== "issued") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      `A ${old.status} transcript cannot be reissued`,
    );
  }
  const years = await loadCoveredYears(tx, schoolId, old.student_id);
  assertIssuable(years);
  await tx`
    UPDATE app.transcripts SET status = 'superseded'
    WHERE id = ${transcriptId}::uuid AND school_id = ${schoolId}::uuid
  `;
  const id = await insertTranscript(tx, schoolId, userId, old.student_id, years, {
    id: old.id,
    serial: old.serial_number,
    reason,
  });
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "transcripts",
    targetId: id,
    newValues: {
      reason,
      supersedes_transcript_id: transcriptId,
      supersedes_serial_number: old.serial_number,
      finalization_ids: years.map((year) => year.finalization.id),
    },
  });
  return getTranscript(tx, schoolId, id);
}

export async function revokeTranscript(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  transcriptId: string,
  reason: string,
): Promise<TranscriptView> {
  const old = await requireTranscriptRow(tx, schoolId, transcriptId, true);
  if (old.status !== "issued") {
    throw new CodedHttpException(
      409,
      ERROR_CODES.CONFLICT_STATE_MISMATCH,
      `A ${old.status} transcript cannot be revoked`,
    );
  }
  await tx`
    UPDATE app.transcripts SET status = 'revoked', revoked_by_user_id = ${userId}::uuid,
      revoke_reason = ${reason}
    WHERE id = ${transcriptId}::uuid AND school_id = ${schoolId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "transcripts",
    targetId: transcriptId,
    oldValues: { status: "issued" },
    newValues: { status: "revoked", reason },
  });
  return getTranscript(tx, schoolId, transcriptId);
}

export async function getTranscript(
  tx: TransactionSql,
  schoolId: string,
  transcriptId: string,
): Promise<TranscriptView> {
  return toView(await requireTranscriptRow(tx, schoolId, transcriptId));
}

/** Every transcript of a student, newest first (issued, superseded and revoked). */
export async function listStudentTranscripts(
  tx: TransactionSql,
  schoolId: string,
  studentId: string,
): Promise<TranscriptView[]> {
  const rows = await tx<TranscriptRow[]>`
    SELECT ${tx.unsafe(TRANSCRIPT_COLUMNS)}
    FROM app.transcripts AS transcript
    WHERE transcript.school_id = ${schoolId}::uuid AND transcript.student_id = ${studentId}::uuid
    ORDER BY transcript.issued_at DESC
    LIMIT 100
  `;
  return rows.map(toView);
}
