import { ERROR_CODES } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { CodedHttpException } from "../../coded-http-exception";
import { withTenantTx } from "../../db/tenant-tx";
import { emitAuditLog } from "../../middleware/auditEmitter";

import { cleanNameAr } from "./section-service";

import type { Database } from "../../db/client";
import type { TenantContext } from "../../db/tenant-tx";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Bulk class set-up for a term (plan F2.4)
//
// A class (app.classes) is what the timetable places and what per-subject attendance opens a
// register for, so a school needs one per section and subject every term. Both operations here
// build them in bulk, in one transaction, and are safe to run again: a section and subject that
// already has a planned or active class in the term is reported and left alone.
//
//   generateClassesFromAssignments  every subject a section takes this year (grade subjects plus the
//                                   section's own overrides, minus exclusions), taught by the teacher
//                                   assigned to it in Academic setup → Sections.
//   copyClassesFromTerm             another term's classes (course, section, lead teacher, room,
//                                   capacity), into this term. Across years, sections are matched by
//                                   grade and name, as the year set-up copy does.
//
// A dry run executes exactly the same statements and rolls the transaction back, so the preview is
// what the real run would do (the same pattern as the year set-up copy).
// ---------------------------------------------------------------------------

/** Matches createClassBodySchema / updateClassBodySchema. */
const MAX_CODE_LENGTH = 50;

/** Teachers who left are never given new classes; a pending (invited) teacher is. */
const DEPARTED_TEACHER_STATUSES = ["terminated", "archived"] as const;

export type NameLocale = "en" | "ar";

export interface GenerateClassesOptions {
  termId: string;
  dryRun: boolean;
  /** Language of the names in the class codes and in the response. Default "en". */
  locale: NameLocale;
}

export interface CopyClassesOptions {
  sourceTermId: string;
  targetTermId: string;
  dryRun: boolean;
  locale: NameLocale;
}

interface SectionSubjectLabel {
  section_id: string;
  grade_level_id: string;
  grade_level_name: string;
  section_name: string;
  subject_id: string;
  subject_name: string;
}

export interface GeneratedClassItem extends SectionSubjectLabel {
  /** The class's code: "Grade 5 A — Mathematics (T1)". */
  code: string;
  /** The course the class is built on; null in a dry run when the course will be created. */
  course_id: string | null;
  course_code: string;
  /** True when the subject had no usable course and one is (or would be) created for it. */
  new_course: boolean;
  lead_teacher_id: string;
  /** The created class; null in a dry run. */
  class_id: string | null;
}

export interface ExistingClassItem extends SectionSubjectLabel {
  class_id: string;
  code: string;
}

export interface NewCourseItem {
  subject_id: string;
  subject_name: string;
  code: string;
  name: string;
  /** null in a dry run. */
  course_id: string | null;
}

export interface GenerateClassesResult {
  dry_run: boolean;
  academic_year_id: string;
  term_id: string;
  counts: {
    to_create: number;
    already_exist: number;
    no_teacher: number;
    new_courses: number;
    enrollments: number;
  };
  to_create: GeneratedClassItem[];
  already_exist: ExistingClassItem[];
  /** Section subjects with no (current) teacher assigned: a class needs a lead teacher. */
  no_teacher: SectionSubjectLabel[];
  /** Subjects with no active or draft course; generation creates one each (code = subject code). */
  new_courses: NewCourseItem[];
}

interface CopyClassLabel {
  source_class_id: string;
  source_code: string;
  course_id: string;
  course_name: string;
  subject_id: string;
  subject_name: string;
  /** The section in the target term's year; null for a class taught to no section. */
  section_id: string | null;
  grade_level_name: string | null;
  section_name: string | null;
}

export interface CopiedClassItem extends CopyClassLabel {
  code: string;
  lead_teacher_id: string;
  class_id: string | null;
}

export interface CopyExistingItem extends CopyClassLabel {
  class_id: string;
  code: string;
}

/**
 * no_matching_section: the class's section has no section of the same grade and name in the target
 * year. teacher_left: its lead teacher's profile is terminated or archived. duplicate: the source
 * term has another class for the same section and subject (or course and teacher), copied first.
 */
export type CopySkipReason = "no_matching_section" | "teacher_left" | "duplicate";

export interface CopySkippedItem extends CopyClassLabel {
  reason: CopySkipReason;
}

export interface CopyClassesResult {
  dry_run: boolean;
  source_term_id: string;
  target_term_id: string;
  counts: {
    to_create: number;
    already_exist: number;
    skipped: number;
    enrollments: number;
  };
  to_create: CopiedClassItem[];
  already_exist: CopyExistingItem[];
  skipped: CopySkippedItem[];
}

interface TermRow {
  id: string;
  code: string;
  academic_year_id: string;
  year_code: string;
}

/** Thrown inside a dry run's transaction so it rolls back, carrying the result out. */
class DryRunRollback<T> extends Error {
  constructor(readonly result: T) {
    super("dry run");
  }
}

async function runTransaction<T>(
  database: Database,
  tenant: TenantContext,
  dryRun: boolean,
  work: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  try {
    return await withTenantTx(database, tenant, async (tx) => {
      const result = await work(tx);
      if (dryRun) throw new DryRunRollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return error.result as T;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

function localized(name: string, nameAr: string | null, locale: NameLocale): string {
  return locale === "ar" ? (nameAr ?? name) : name;
}

/** `base (label)`, the base shortened with an ellipsis when the whole would exceed the limit. */
function withLabel(base: string, label: string): string {
  const suffix = ` (${label})`;
  const room = MAX_CODE_LENGTH - suffix.length;
  if (room < 1) return label.slice(0, MAX_CODE_LENGTH);
  const chars = Array.from(base);
  const shortened =
    chars.length > room
      ? `${chars
          .slice(0, room - 1)
          .join("")
          .trimEnd()}…`
      : base;
  return `${shortened}${suffix}`;
}

/**
 * A free code for `base` in `term`, reserved in `taken`. Codes are unique across the whole school
 * (uq_classes_school_code), and term codes repeat every year, so "(T1)" falls back to
 * "(2026-2027 T1)" and then to a number.
 */
function reserveCode(base: string, term: TermRow, taken: Set<string>): string {
  const candidates = [term.code, `${term.year_code} ${term.code}`];
  for (const label of candidates) {
    const code = withLabel(base, label);
    if (!taken.has(code.toLowerCase())) {
      taken.add(code.toLowerCase());
      return code;
    }
  }
  for (let n = 2; ; n += 1) {
    const code = withLabel(base, `${term.code} ${n}`);
    if (!taken.has(code.toLowerCase())) {
      taken.add(code.toLowerCase());
      return code;
    }
  }
}

/**
 * A copied class keeps the source's own code style with the term swapped: "(T1)", "(2026 T1)",
 * "(T1 2)", " T1" or "-T1" at the end is removed before the new term is added.
 */
export function stripTermLabel(code: string, termCode: string): string {
  const open = code.lastIndexOf("(");
  if (code.endsWith(")") && open > 0) {
    const words = code
      .slice(open + 1, -1)
      .trim()
      .split(/\s+/);
    const last = words.at(-1) ?? "";
    const label = /^\d+$/.test(last) && words.length > 1 ? words.at(-2) : last;
    const stripped = code.slice(0, open).trim();
    if (label === termCode && stripped !== "") return stripped;
  }
  for (const separator of [" ", "-", "_", "/"]) {
    if (!code.endsWith(`${separator}${termCode}`)) continue;
    const stripped = code
      .slice(0, -termCode.length)
      .replace(/[\s\-_/]+$/, "")
      .trim();
    if (stripped !== "") return stripped;
  }
  return code;
}

// ---------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------

async function lockTerm(
  tx: TransactionSql,
  schoolId: string,
  termId: string,
  message: string,
): Promise<TermRow> {
  // FOR UPDATE: two runs into the same term queue behind each other, so the second sees the
  // first's classes and creates nothing twice.
  const [term] = await tx<TermRow[]>`
    SELECT term.id, term.code, term.academic_year_id, year.code AS year_code
    FROM app.terms AS term
    JOIN app.academic_years AS year
      ON year.id = term.academic_year_id AND year.school_id = term.school_id
    WHERE term.id = ${termId}::uuid AND term.school_id = ${schoolId}::uuid
    FOR UPDATE OF term
  `;
  if (!term) throw new HTTPException(404, { message });
  return term;
}

async function takenClassCodes(tx: TransactionSql, schoolId: string): Promise<Set<string>> {
  const rows = await tx<{ code: string }[]>`
    SELECT code FROM app.classes WHERE school_id = ${schoolId}::uuid
  `;
  return new Set(rows.map((row) => row.code.toLowerCase()));
}

interface NewClass {
  course_id: string;
  academic_year_id: string;
  term_id: string;
  lead_teacher_id: string;
  room_id: string | null;
  section_id: string | null;
  code: string;
  capacity: number | null;
}

/** Inserts one class and writes the audit row createClass writes. */
async function insertClass(
  tx: TransactionSql,
  schoolId: string,
  klass: NewClass,
  source: Record<string, string>,
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO app.classes (
      school_id, course_id, academic_year_id, term_id,
      lead_teacher_id, room_id, section_id, code, capacity, status
    ) VALUES (
      ${schoolId}::uuid, ${klass.course_id}::uuid, ${klass.academic_year_id}::uuid,
      ${klass.term_id}::uuid, ${klass.lead_teacher_id}::uuid, ${klass.room_id}::uuid,
      ${klass.section_id}::uuid, ${klass.code}, ${klass.capacity}, 'planned'::app.class_status
    )
    RETURNING id
  `;
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "classes",
    targetId: row!.id,
    newValues: {
      code: klass.code,
      course_id: klass.course_id,
      section_id: klass.section_id,
      ...source,
    },
  });
  return row!.id;
}

/**
 * Enrolls every student placed in each new class's section, as createClass does one class at a
 * time (enrollSectionStudents), in one statement: a whole school's classes would otherwise be
 * thousands of single enrolments. A class with a capacity takes students up to it, in name order;
 * the rest are left for the school to place, as a full class is skipped on placement. One audit
 * row per enrolment, the same row enrollStudent writes.
 */
async function enrollNewClasses(
  tx: TransactionSql,
  schoolId: string,
  classIds: readonly string[],
): Promise<number> {
  if (classIds.length === 0) return 0;
  const [result] = await tx<{ count: number }[]>`
    WITH candidates AS (
      SELECT class.id AS class_id, placement.student_id, class.capacity,
             pg_catalog.row_number() OVER (
               PARTITION BY class.id ORDER BY student.last_name, student.first_name, student.id
             ) AS position
      FROM app.classes AS class
      JOIN app.student_sections AS placement
        ON placement.school_id = class.school_id AND placement.section_id = class.section_id
      JOIN app.students AS student
        ON student.id = placement.student_id AND student.school_id = placement.school_id
      WHERE class.school_id = ${schoolId}::uuid
        AND class.id = ANY (${classIds as string[]}::uuid[])
    ),
    inserted AS (
      INSERT INTO app.enrollments (school_id, class_id, student_id, status)
      SELECT ${schoolId}::uuid, candidate.class_id, candidate.student_id,
             'active'::app.enrollment_status
      FROM candidates AS candidate
      WHERE candidate.capacity IS NULL OR candidate.position <= candidate.capacity
      ON CONFLICT DO NOTHING
      RETURNING class_id, student_id
    ),
    audited AS (
      INSERT INTO app.audit_logs (
        school_id, actor_id, action, target_table, target_id, new_values, request_id
      )
      SELECT current_setting('app.school_id', true)::uuid,
             NULLIF(current_setting('app.user_id', true), '')::uuid,
             'insert'::app.audit_action, 'enrollments', inserted.class_id,
             pg_catalog.jsonb_build_object('student_id', inserted.student_id),
             NULLIF(current_setting('app.request_id', true), '')::uuid
      FROM inserted
      RETURNING 1
    )
    SELECT count(*)::int AS count FROM audited
  `;
  return result?.count ?? 0;
}

// ---------------------------------------------------------------------------
// Generate from teacher assignments
// ---------------------------------------------------------------------------

interface SectionSubjectRow {
  section_id: string;
  grade_level_id: string;
  grade_name: string;
  grade_name_ar: string | null;
  section_name: string;
  section_name_ar: string | null;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  subject_name_ar: string | null;
  teacher_id: string | null;
  existing_class_id: string | null;
  existing_code: string | null;
}

interface CourseChoice {
  id: string;
  code: string;
}

/**
 * Create the term's classes from the year's subjects and teacher assignments.
 *
 * For every section of the term's year (not archived) and every subject it takes (a grade's
 * subject configuration, overridden or excluded by the section's own), one planned class taught to
 * the section, on the subject's course, led by the teacher assigned to that section and subject
 * (the earliest assignment when there are several; teachers who left are passed over). Skipped and
 * reported: a section subject that already has a planned or active class in the term (whatever its
 * course), and one with no teacher.
 *
 * The course: the one already used by a class of the same grade in that subject, else the
 * subject's active (then draft) course with the lowest code, else a new active course named after
 * the subject (code = subject code, made unique; its Arabic name the subject's, 000306) — created
 * once per subject.
 */
export async function generateClassesFromAssignments(
  database: Database,
  tenant: TenantContext,
  options: GenerateClassesOptions,
): Promise<GenerateClassesResult> {
  return runTransaction(database, tenant, options.dryRun, (tx) =>
    executeGenerate(tx, tenant.schoolId, options),
  );
}

async function executeGenerate(
  tx: TransactionSql,
  schoolId: string,
  options: GenerateClassesOptions,
): Promise<GenerateClassesResult> {
  const term = await lockTerm(tx, schoolId, options.termId, "Term not found");
  const { locale } = options;

  const rows = await tx<SectionSubjectRow[]>`
    WITH section_subjects AS (
      SELECT section.id AS section_id, config.subject_id,
             (pg_catalog.array_agg(config.is_excluded ORDER BY (config.section_id IS NULL)))[1]
               AS excluded
      FROM app.sections AS section
      JOIN app.grade_levels AS grade
        ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
      JOIN app.subject_configs AS config
        ON config.school_id = section.school_id
       AND config.academic_year_id = section.academic_year_id
       AND config.grade_level_id = section.grade_level_id
       AND (config.section_id IS NULL OR config.section_id = section.id)
      WHERE section.school_id = ${schoolId}::uuid
        AND section.academic_year_id = ${term.academic_year_id}::uuid
        AND section.archived_at IS NULL
        AND grade.archived_at IS NULL
      GROUP BY section.id, config.subject_id
    )
    SELECT section.id AS section_id, grade.id AS grade_level_id,
           grade.name AS grade_name, grade.name_ar AS grade_name_ar,
           section.name AS section_name, section.name_ar AS section_name_ar,
           subject.id AS subject_id, subject.code AS subject_code,
           subject.name AS subject_name, subject.name_ar AS subject_name_ar,
           (SELECT assignment.teacher_id
            FROM app.section_subject_teachers AS assignment
            JOIN app.teachers AS teacher
              ON teacher.id = assignment.teacher_id AND teacher.school_id = assignment.school_id
            WHERE assignment.school_id = section.school_id
              AND assignment.section_id = section.id
              AND assignment.subject_id = subject.id
              AND teacher.employment_status::text <> ALL (${DEPARTED_TEACHER_STATUSES as unknown as string[]}::text[])
            ORDER BY assignment.created_at, assignment.id
            LIMIT 1) AS teacher_id,
           existing.id AS existing_class_id, existing.code AS existing_code
    FROM section_subjects AS taken
    JOIN app.sections AS section
      ON section.id = taken.section_id AND section.school_id = ${schoolId}::uuid
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    JOIN app.subjects AS subject
      ON subject.id = taken.subject_id AND subject.school_id = section.school_id
    LEFT JOIN LATERAL (
      SELECT class.id, class.code
      FROM app.classes AS class
      JOIN app.courses AS course ON course.id = class.course_id AND course.school_id = class.school_id
      WHERE class.school_id = section.school_id
        AND class.term_id = ${term.id}::uuid
        AND class.section_id = section.id
        AND course.subject_id = subject.id
        AND class.status IN ('planned', 'active')
      ORDER BY class.created_at, class.id
      LIMIT 1
    ) AS existing ON true
    WHERE NOT taken.excluded
    ORDER BY grade.sort_order, grade.name, section.name, subject.name, subject.id
  `;

  const result: GenerateClassesResult = {
    dry_run: options.dryRun,
    academic_year_id: term.academic_year_id,
    term_id: term.id,
    counts: { to_create: 0, already_exist: 0, no_teacher: 0, new_courses: 0, enrollments: 0 },
    to_create: [],
    already_exist: [],
    no_teacher: [],
    new_courses: [],
  };

  const label = (row: SectionSubjectRow): SectionSubjectLabel => ({
    section_id: row.section_id,
    grade_level_id: row.grade_level_id,
    grade_level_name: localized(row.grade_name, row.grade_name_ar, locale),
    section_name: localized(row.section_name, row.section_name_ar, locale),
    subject_id: row.subject_id,
    subject_name: localized(row.subject_name, row.subject_name_ar, locale),
  });

  const pending: SectionSubjectRow[] = [];
  for (const row of rows) {
    if (row.existing_class_id) {
      result.already_exist.push({
        ...label(row),
        class_id: row.existing_class_id,
        code: row.existing_code!,
      });
    } else if (!row.teacher_id) {
      result.no_teacher.push(label(row));
    } else {
      pending.push(row);
    }
  }

  if (pending.length > 0) {
    const subjectIds = [...new Set(pending.map((row) => row.subject_id))];
    const { byGrade, bySubject } = await loadCourseChoices(tx, schoolId, subjectIds);

    // One new course per subject that has none.
    const courseCodes = new Set(
      (
        await tx<
          { code: string }[]
        >`SELECT code FROM app.courses WHERE school_id = ${schoolId}::uuid`
      ).map((row) => row.code.toLowerCase()),
    );
    for (const row of pending) {
      if (bySubject.has(row.subject_id)) continue;
      const code = uniqueCourseCode(row.subject_code, courseCodes);
      const [course] = await tx<{ id: string }[]>`
        INSERT INTO app.courses (school_id, subject_id, code, name, name_ar, status)
        VALUES (${schoolId}::uuid, ${row.subject_id}::uuid, ${code}, ${row.subject_name},
                ${cleanNameAr(row.subject_name_ar)}, 'active'::app.catalog_status)
        RETURNING id
      `;
      await emitAuditLog(tx, {
        action: "insert",
        targetTable: "courses",
        targetId: course!.id,
        newValues: { code, subject_id: row.subject_id, source: "class_generation" },
      });
      bySubject.set(row.subject_id, { id: course!.id, code });
      result.new_courses.push({
        subject_id: row.subject_id,
        subject_name: localized(row.subject_name, row.subject_name_ar, locale),
        code,
        name: row.subject_name,
        course_id: options.dryRun ? null : course!.id,
      });
    }
    const newCourseIds = new Set(
      result.new_courses.map((course) => bySubject.get(course.subject_id)!.id),
    );

    const taken = await takenClassCodes(tx, schoolId);
    const created: string[] = [];
    for (const row of pending) {
      const course =
        byGrade.get(`${row.grade_level_id}:${row.subject_id}`) ?? bySubject.get(row.subject_id)!;
      const names = label(row);
      const code = reserveCode(
        `${names.grade_level_name} ${names.section_name} — ${names.subject_name}`,
        term,
        taken,
      );
      const classId = await insertClass(
        tx,
        schoolId,
        {
          course_id: course.id,
          academic_year_id: term.academic_year_id,
          term_id: term.id,
          lead_teacher_id: row.teacher_id!,
          room_id: null,
          section_id: row.section_id,
          code,
          capacity: null,
        },
        { source: "teacher_assignments" },
      );
      created.push(classId);
      const isNew = newCourseIds.has(course.id);
      result.to_create.push({
        ...names,
        code,
        course_id: options.dryRun && isNew ? null : course.id,
        course_code: course.code,
        new_course: isNew,
        lead_teacher_id: row.teacher_id!,
        class_id: options.dryRun ? null : classId,
      });
    }
    result.counts.enrollments = await enrollNewClasses(tx, schoolId, created);
  }

  result.counts.to_create = result.to_create.length;
  result.counts.already_exist = result.already_exist.length;
  result.counts.no_teacher = result.no_teacher.length;
  result.counts.new_courses = result.new_courses.length;
  return result;
}

async function loadCourseChoices(
  tx: TransactionSql,
  schoolId: string,
  subjectIds: readonly string[],
): Promise<{ byGrade: Map<string, CourseChoice>; bySubject: Map<string, CourseChoice> }> {
  // The course a grade already uses for the subject (its most recent class), so a school with a
  // course per grade ("Mathematics 5", "Mathematics 6") keeps them apart.
  const used = await tx<{ grade_level_id: string; subject_id: string; id: string; code: string }[]>`
    SELECT DISTINCT ON (section.grade_level_id, course.subject_id)
           section.grade_level_id, course.subject_id, course.id, course.code
    FROM app.classes AS class
    JOIN app.sections AS section
      ON section.id = class.section_id AND section.school_id = class.school_id
    JOIN app.courses AS course ON course.id = class.course_id AND course.school_id = class.school_id
    WHERE class.school_id = ${schoolId}::uuid
      AND class.status <> 'cancelled'
      AND course.status IN ('active', 'draft')
      AND course.subject_id = ANY (${subjectIds as string[]}::uuid[])
    ORDER BY section.grade_level_id, course.subject_id, class.created_at DESC, class.id
  `;
  const fallback = await tx<{ subject_id: string; id: string; code: string }[]>`
    SELECT DISTINCT ON (subject_id) subject_id, id, code
    FROM app.courses
    WHERE school_id = ${schoolId}::uuid
      AND status IN ('active', 'draft')
      AND subject_id = ANY (${subjectIds as string[]}::uuid[])
    ORDER BY subject_id, (status = 'active') DESC, code, id
  `;
  return {
    byGrade: new Map(
      used.map((row) => [
        `${row.grade_level_id}:${row.subject_id}`,
        { id: row.id, code: row.code },
      ]),
    ),
    bySubject: new Map(fallback.map((row) => [row.subject_id, { id: row.id, code: row.code }])),
  };
}

function uniqueCourseCode(subjectCode: string, taken: Set<string>): string {
  const base = subjectCode.slice(0, MAX_CODE_LENGTH);
  let code = base;
  for (let n = 2; taken.has(code.toLowerCase()); n += 1) {
    const suffix = `-${n}`;
    code = `${base.slice(0, MAX_CODE_LENGTH - suffix.length)}${suffix}`;
  }
  taken.add(code.toLowerCase());
  return code;
}

// ---------------------------------------------------------------------------
// Copy from another term
// ---------------------------------------------------------------------------

interface SourceClassRow {
  id: string;
  code: string;
  course_id: string;
  course_name: string;
  course_name_ar: string | null;
  subject_id: string;
  subject_name: string;
  subject_name_ar: string | null;
  lead_teacher_id: string;
  teacher_left: boolean;
  room_id: string | null;
  capacity: number | null;
  source_section_id: string | null;
  target_section_id: string | null;
  grade_name: string | null;
  grade_name_ar: string | null;
  section_name: string | null;
  section_name_ar: string | null;
  existing_class_id: string | null;
  existing_code: string | null;
}

/**
 * Copy another term's classes into this one: each planned, active or completed class of the source
 * term becomes a planned class here with the same course, lead teacher, room and capacity, taught
 * to the same section — or, when the terms are in different years, to the target year's section of
 * the same grade and name (the year set-up copy's matching). The code keeps the source's style with
 * the term swapped ("Grade 5 A — Mathematics (T1)" → "… (T2)").
 *
 * Skipped and reported: a class already present in the target term (a planned or active class for
 * the same section and subject; for a class with no section, the same course and lead teacher), a
 * class whose section has no counterpart in the target year, and one whose teacher has left.
 */
export async function copyClassesFromTerm(
  database: Database,
  tenant: TenantContext,
  options: CopyClassesOptions,
): Promise<CopyClassesResult> {
  if (options.sourceTermId === options.targetTermId) {
    throw new CodedHttpException(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      "Choose a different term to copy from",
    );
  }
  return runTransaction(database, tenant, options.dryRun, (tx) =>
    executeCopy(tx, tenant.schoolId, options),
  );
}

async function executeCopy(
  tx: TransactionSql,
  schoolId: string,
  options: CopyClassesOptions,
): Promise<CopyClassesResult> {
  const target = await lockTerm(tx, schoolId, options.targetTermId, "Term not found");
  const [source] = await tx<TermRow[]>`
    SELECT term.id, term.code, term.academic_year_id, year.code AS year_code
    FROM app.terms AS term
    JOIN app.academic_years AS year
      ON year.id = term.academic_year_id AND year.school_id = term.school_id
    WHERE term.id = ${options.sourceTermId}::uuid AND term.school_id = ${schoolId}::uuid
  `;
  if (!source) throw new HTTPException(404, { message: "Term to copy from not found" });
  const { locale } = options;

  const rows = await tx<SourceClassRow[]>`
    WITH source_classes AS (
      SELECT class.*, course.subject_id, course.name AS course_name,
             course.name_ar AS course_name_ar, target_section.id AS target_section_id
      FROM app.classes AS class
      JOIN app.courses AS course ON course.id = class.course_id AND course.school_id = class.school_id
      LEFT JOIN app.sections AS source_section
        ON source_section.id = class.section_id AND source_section.school_id = class.school_id
      LEFT JOIN app.sections AS target_section
        ON target_section.school_id = class.school_id
       AND target_section.academic_year_id = ${target.academic_year_id}::uuid
       AND target_section.archived_at IS NULL
       AND target_section.grade_level_id = source_section.grade_level_id
       AND target_section.name = source_section.name
      WHERE class.school_id = ${schoolId}::uuid
        AND class.term_id = ${source.id}::uuid
        AND class.status IN ('planned', 'active', 'completed')
    )
    SELECT source.id, source.code, source.course_id, source.course_name, source.course_name_ar,
           source.subject_id, subject.name AS subject_name, subject.name_ar AS subject_name_ar,
           source.lead_teacher_id,
           teacher.employment_status::text = ANY (${DEPARTED_TEACHER_STATUSES as unknown as string[]}::text[])
             AS teacher_left,
           source.room_id, source.capacity,
           source.section_id AS source_section_id, source.target_section_id,
           grade.name AS grade_name, grade.name_ar AS grade_name_ar,
           section.name AS section_name, section.name_ar AS section_name_ar,
           existing.id AS existing_class_id, existing.code AS existing_code
    FROM source_classes AS source
    JOIN app.subjects AS subject
      ON subject.id = source.subject_id AND subject.school_id = source.school_id
    JOIN app.teachers AS teacher
      ON teacher.id = source.lead_teacher_id AND teacher.school_id = source.school_id
    LEFT JOIN app.sections AS section
      ON section.id = source.section_id AND section.school_id = source.school_id
    LEFT JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    LEFT JOIN LATERAL (
      SELECT class.id, class.code
      FROM app.classes AS class
      JOIN app.courses AS course ON course.id = class.course_id AND course.school_id = class.school_id
      WHERE class.school_id = source.school_id
        AND class.term_id = ${target.id}::uuid
        AND class.status IN ('planned', 'active')
        AND CASE
              WHEN source.section_id IS NULL
                THEN class.section_id IS NULL AND class.course_id = source.course_id
                     AND class.lead_teacher_id = source.lead_teacher_id
              ELSE class.section_id = source.target_section_id
                   AND course.subject_id = source.subject_id
            END
      ORDER BY class.created_at, class.id
      LIMIT 1
    ) AS existing ON true
    ORDER BY grade.sort_order NULLS LAST, grade.name, section.name, source.code, source.id
  `;

  const result: CopyClassesResult = {
    dry_run: options.dryRun,
    source_term_id: source.id,
    target_term_id: target.id,
    counts: { to_create: 0, already_exist: 0, skipped: 0, enrollments: 0 },
    to_create: [],
    already_exist: [],
    skipped: [],
  };

  const taken = await takenClassCodes(tx, schoolId);
  // A source term's two classes for the same section and subject (or course and teacher) become
  // one: the second is skipped as a duplicate, as a re-run would report it already there.
  const placed = new Set<string>();
  const created: string[] = [];

  for (const row of rows) {
    const labels: CopyClassLabel = {
      source_class_id: row.id,
      source_code: row.code,
      course_id: row.course_id,
      // The course's Arabic name, else its subject's (000306 course name_ar), else the English one.
      course_name: localized(row.course_name, row.course_name_ar ?? row.subject_name_ar, locale),
      subject_id: row.subject_id,
      subject_name: localized(row.subject_name, row.subject_name_ar, locale),
      section_id: row.source_section_id ? row.target_section_id : null,
      grade_level_name: row.grade_name
        ? localized(row.grade_name, row.grade_name_ar, locale)
        : null,
      section_name: row.section_name
        ? localized(row.section_name, row.section_name_ar, locale)
        : null,
    };

    if (row.existing_class_id) {
      result.already_exist.push({
        ...labels,
        class_id: row.existing_class_id,
        code: row.existing_code!,
      });
      continue;
    }
    if (row.source_section_id && !row.target_section_id) {
      result.skipped.push({ ...labels, reason: "no_matching_section" });
      continue;
    }
    if (row.teacher_left) {
      result.skipped.push({ ...labels, reason: "teacher_left" });
      continue;
    }
    const key = row.target_section_id
      ? `section:${row.target_section_id}:${row.subject_id}`
      : `course:${row.course_id}:${row.lead_teacher_id}`;
    if (placed.has(key)) {
      result.skipped.push({ ...labels, reason: "duplicate" });
      continue;
    }

    let base = stripTermLabel(row.code, source.code);
    if (source.academic_year_id !== target.academic_year_id) {
      base = stripTermLabel(base, source.year_code);
    }
    const code = reserveCode(base, target, taken);
    const classId = await insertClass(
      tx,
      schoolId,
      {
        course_id: row.course_id,
        academic_year_id: target.academic_year_id,
        term_id: target.id,
        lead_teacher_id: row.lead_teacher_id,
        room_id: row.room_id,
        section_id: row.target_section_id,
        code,
        capacity: row.capacity,
      },
      { copied_from_class_id: row.id },
    );
    created.push(classId);
    placed.add(key);
    result.to_create.push({
      ...labels,
      code,
      lead_teacher_id: row.lead_teacher_id,
      class_id: options.dryRun ? null : classId,
    });
  }

  result.counts.enrollments = await enrollNewClasses(tx, schoolId, created);
  result.counts.to_create = result.to_create.length;
  result.counts.already_exist = result.already_exist.length;
  result.counts.skipped = result.skipped.length;
  return result;
}
