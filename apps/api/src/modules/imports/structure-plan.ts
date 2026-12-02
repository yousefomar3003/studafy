/**
 * The school structure import's plan: reading the workbook's sheets and classifying every row
 * against the school's live structure. Pure -- no database -- so the rules are unit-tested on their
 * own (structure-plan.test.ts); structure-import-service.ts loads the snapshot and applies the plan.
 *
 * Additive only, with the quick setup's matching rules (grading/quick-setup-service.ts): grades and
 * subjects are matched by their English or Arabic name, sections by name within their grade and
 * year. Every row is one of
 *   - `create`: missing, and the confirm would create it;
 *   - `exists`: already there; kept exactly as it is (never renamed, re-ordered or re-coded);
 *   - `error`:  with an issue code the web translates. An error row never blocks the others; rows
 *               that depend on it (a section of a grade that failed) report their own error.
 */

import { parseCsv } from "@studafy/student-import";

export const STRUCTURE_SHEETS = ["grades", "sections", "subjects", "teaching"] as const;
export type StructureSheet = (typeof STRUCTURE_SHEETS)[number];

export type StructureAction = "create" | "exists" | "error";

export const STRUCTURE_ISSUES = [
  "missing_column",
  "missing_value",
  "value_too_long",
  "invalid_order",
  "duplicate_in_file",
  "name_conflict",
  "grade_archived",
  "section_archived",
  "unknown_grade",
  "unknown_section",
  "unknown_subject",
  "subject_not_in_grade",
  "unknown_teacher",
  "teacher_inactive",
  "code_in_use",
] as const;
export type StructureIssue = (typeof STRUCTURE_ISSUES)[number];

/** Data rows accepted per workbook, all sheets together: far above any one school's structure. */
export const MAX_STRUCTURE_ROWS = 5_000;

const MAX_NAME_LENGTH = 200;
const MAX_CODE_LENGTH = 50;
const MAX_ORDER = 10_000;

interface ColumnSpec {
  key: string;
  /** Header spellings recognised besides the key itself (compared folded). */
  aliases: readonly string[];
  required: boolean;
}

/** Each sheet's columns, in template order. The template writes the keys as headers. */
export const STRUCTURE_COLUMNS: Readonly<Record<StructureSheet, readonly ColumnSpec[]>> = {
  grades: [
    {
      key: "name_en",
      aliases: ["name", "grade", "name (english)", "الاسم بالإنجليزية"],
      required: false,
    },
    {
      key: "name_ar",
      aliases: ["name (arabic)", "الاسم بالعربية", "الاسم بالعربي"],
      required: false,
    },
    { key: "order", aliases: ["sort order", "sort_order", "الترتيب"], required: false },
  ],
  sections: [
    { key: "grade", aliases: ["الصف"], required: true },
    { key: "section", aliases: ["name", "الشعبة"], required: true },
  ],
  subjects: [
    { key: "grade", aliases: ["الصف"], required: true },
    { key: "subject_en", aliases: ["subject", "name_en", "المادة بالإنجليزية"], required: false },
    { key: "subject_ar", aliases: ["name_ar", "المادة بالعربية"], required: false },
    { key: "code", aliases: ["subject code", "الرمز"], required: false },
  ],
  teaching: [
    { key: "grade", aliases: ["الصف"], required: true },
    { key: "section", aliases: ["الشعبة"], required: true },
    { key: "subject", aliases: ["المادة"], required: true },
    {
      key: "teacher",
      aliases: ["teacher email or staff number", "teacher email", "staff number", "المعلم"],
      required: true,
    },
  ],
};

/** One data line of a sheet, as uploaded. */
export interface StructureSourceRow {
  sheet: StructureSheet;
  line_number: number;
  /** Cells by column key; blank cells are left out. */
  source: Record<string, string>;
}

/** A sheet-level problem (a required column missing), reported on its header line. */
export interface StructureSheetIssue {
  sheet: StructureSheet;
  line_number: number;
  issue: "missing_column";
  columns: string[];
}

const fold = (value: string): string => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();

const headerKey = (value: string): string => fold(value).replace(/[\s_]+/g, "_");

/**
 * The sheets' CSV text (the browser converts the workbook) as rows. The first non-blank line of a
 * sheet is its header; columns are found by name, in any order; unknown columns are ignored.
 */
export function readStructureSheets(sheets: Partial<Record<StructureSheet, string>>): {
  rows: StructureSourceRow[];
  issues: StructureSheetIssue[];
} {
  const rows: StructureSourceRow[] = [];
  const issues: StructureSheetIssue[] = [];
  for (const sheet of STRUCTURE_SHEETS) {
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    const csv = sheets[sheet];
    if (!csv || csv.trim() === "") continue;
    const [header, ...records] = parseCsv(csv);
    if (!header) continue;
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    const specs = STRUCTURE_COLUMNS[sheet];
    const positions = new Map<string, number>();
    header.cells.forEach((cell, index) => {
      const key = headerKey(cell);
      if (key === "") return;
      const spec = specs.find(
        (candidate) =>
          candidate.key === key || candidate.aliases.some((alias) => headerKey(alias) === key),
      );
      if (spec && !positions.has(spec.key)) positions.set(spec.key, index);
    });
    const missing = specs
      .filter((spec) => spec.required && !positions.has(spec.key))
      .map((spec) => spec.key);
    // A grades sheet needs a name in one of the two languages; a subjects sheet likewise.
    if (sheet === "grades" && !positions.has("name_en") && !positions.has("name_ar")) {
      missing.push("name_en");
    }
    if (sheet === "subjects" && !positions.has("subject_en") && !positions.has("subject_ar")) {
      missing.push("subject_en");
    }
    if (missing.length > 0) {
      issues.push({ sheet, line_number: header.line, issue: "missing_column", columns: missing });
      continue;
    }
    for (const record of records) {
      const source: Record<string, string> = {};
      for (const [key, index] of positions) {
        const value = record.cells[index]?.trim() ?? "";
        // eslint-disable-next-line security/detect-object-injection -- key from the closed column list
        if (value !== "") source[key] = value;
      }
      if (Object.keys(source).length === 0) continue;
      rows.push({ sheet, line_number: record.line, source });
    }
  }
  return { rows, issues };
}

// ---------------------------------------------------------------------------
// The school's live structure
// ---------------------------------------------------------------------------

export interface StructureSnapshot {
  grades: readonly {
    id: string;
    name: string;
    name_ar: string | null;
    sort_order: number;
    archived: boolean;
  }[];
  /** The target year's sections. */
  sections: readonly {
    id: string;
    grade_level_id: string;
    name: string;
    name_ar: string | null;
    archived: boolean;
  }[];
  subjects: readonly { id: string; code: string; name: string; name_ar: string | null }[];
  /** The year's grade-default subject configurations. */
  gradeConfigs: readonly { grade_level_id: string; subject_id: string }[];
  /** The year's section overrides; an excluded one means the section does not take the subject. */
  sectionConfigs: readonly { section_id: string; subject_id: string; excluded: boolean }[];
  /** Grades with a grading program in the year. */
  programs: readonly string[];
  teachers: readonly {
    id: string;
    email: string | null;
    employee_number: string;
    name: string | null;
    active: boolean;
  }[];
  /** The year's teacher assignments. */
  assignments: readonly { section_id: string; subject_id: string; teacher_id: string }[];
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

/** What the confirm needs to create a row; refs are `db:<uuid>` or `new:<sheet>:<line>`. */
export type StructureApply =
  | { sheet: "grades"; key: string; name: string; name_ar: string | null; sort_order: number }
  | { sheet: "sections"; key: string; grade: string; name: string }
  | {
      sheet: "subjects";
      grade: string;
      subject: string;
      /** Set when the catalog subject is new and this is the first row that needs it. */
      new_subject: { key: string; code: string; name: string; name_ar: string | null } | null;
    }
  | { sheet: "teaching"; section: string; subject: string; teacher_id: string };

export interface PlannedStructureRow {
  sheet: StructureSheet;
  line_number: number;
  source: Record<string, string>;
  action: StructureAction;
  issue: StructureIssue | null;
  /** The values as the preview shows them, and what they resolved to. */
  parsed: Record<string, string | number | boolean | null>;
  /** Only on `create` rows. */
  apply: StructureApply | null;
}

/** `db:<uuid>` -> the uuid; null for a ref to something the import creates. */
export function existingId(ref: string): string | null {
  return ref.startsWith("db:") ? ref.slice(3) : null;
}

const dbRef = (id: string): string => `db:${id}`;
const newRef = (sheet: StructureSheet, line: number): string => `new:${sheet}:${line}`;

interface Named {
  name: string;
  name_ar: string | null;
}

function matchesName(row: Named, names: readonly string[]): boolean {
  return names.some(
    (name) => fold(row.name) === name || (row.name_ar !== null && fold(row.name_ar) === name),
  );
}

/** A new subject's catalog code, from its English name: MATHEMATICS -> MATH. */
function codeFromName(name: string | null): string {
  const letters = (name ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return letters.slice(0, 4) || "SUBJ";
}

interface Failure {
  issue: StructureIssue;
}
const fail = (issue: StructureIssue): Failure => ({ issue });
const isFailure = (value: unknown): value is Failure =>
  typeof value === "object" && value !== null && "issue" in value;

/**
 * Classify every row. Sheets are processed in dependency order (grades, sections, subjects,
 * teaching), each by line, so a later sheet can refer to what an earlier one creates.
 */
export function planStructureImport(
  rows: readonly StructureSourceRow[],
  snapshot: StructureSnapshot,
): PlannedStructureRow[] {
  const ordered = [...rows].sort(
    (a, b) =>
      STRUCTURE_SHEETS.indexOf(a.sheet) - STRUCTURE_SHEETS.indexOf(b.sheet) ||
      a.line_number - b.line_number,
  );

  // Grades and subjects the file names (created or kept), by folded name.
  const fileGrades: { ref: string; names: string[] }[] = [];
  const newSections = new Map<string, string>(); // `${gradeRef}|${name}` -> ref
  const fileSubjects: { ref: string; names: string[] }[] = [];
  const seenGradeNames = new Set<string>();
  const seenSections = new Set<string>();
  const seenConfigs = new Set<string>();
  const seenAssignments = new Set<string>();
  // Grade + subject pairs the grade takes after the import (existing or created).
  const taught = new Set<string>();
  // Section + subject pairs the file gives a teacher.
  const fileTeachers = new Map<string, Set<string>>();

  const usedCodes = new Set(snapshot.subjects.map((subject) => fold(subject.code)));
  let nextSortOrder = Math.max(0, ...snapshot.grades.map((grade) => grade.sort_order)) + 1;

  const gradeConfigs = new Set(
    snapshot.gradeConfigs.map((config) => `${config.grade_level_id}|${config.subject_id}`),
  );
  const sectionConfigs = new Map(
    snapshot.sectionConfigs.map((config) => [
      `${config.section_id}|${config.subject_id}`,
      config.excluded,
    ]),
  );
  const programs = new Set(snapshot.programs);

  function resolveGrade(value: string): string | Failure {
    const name = fold(value);
    const existing = snapshot.grades.find((grade) => matchesName(grade, [name]));
    if (existing) return existing.archived ? fail("grade_archived") : dbRef(existing.id);
    const created = fileGrades.find((grade) => grade.names.includes(name));
    return created ? created.ref : fail("unknown_grade");
  }

  function resolveSection(gradeRef: string, value: string): string | Failure {
    const name = fold(value);
    const gradeId = existingId(gradeRef);
    if (gradeId) {
      const existing = snapshot.sections.find(
        (section) => section.grade_level_id === gradeId && matchesName(section, [name]),
      );
      if (existing) return existing.archived ? fail("section_archived") : dbRef(existing.id);
    }
    return newSections.get(`${gradeRef}|${name}`) ?? fail("unknown_section");
  }

  function resolveSubject(value: string): string | Failure {
    const name = fold(value);
    const existing =
      snapshot.subjects.find((subject) => matchesName(subject, [name])) ??
      snapshot.subjects.find((subject) => fold(subject.code) === name);
    if (existing) return dbRef(existing.id);
    const created = fileSubjects.find((subject) => subject.names.includes(name));
    return created ? created.ref : fail("unknown_subject");
  }

  function tooLong(values: readonly (string | undefined)[], max = MAX_NAME_LENGTH): boolean {
    return values.some((value) => value !== undefined && value.length > max);
  }

  const planned: PlannedStructureRow[] = [];
  for (const row of ordered) {
    const { source } = row;
    const result: PlannedStructureRow = {
      sheet: row.sheet,
      line_number: row.line_number,
      source,
      action: "error",
      issue: null,
      parsed: {},
      apply: null,
    };
    planned.push(result);
    const error = (issue: StructureIssue): void => {
      result.action = "error";
      result.issue = issue;
      result.apply = null;
    };

    switch (row.sheet) {
      case "grades": {
        const nameEn = source.name_en ?? null;
        const nameAr = source.name_ar ?? null;
        result.parsed = { name_en: nameEn, name_ar: nameAr, order: source.order ?? null };
        if (!nameEn && !nameAr) {
          error("missing_value");
          break;
        }
        if (tooLong([source.name_en, source.name_ar])) {
          error("value_too_long");
          break;
        }
        let order: number | null = null;
        if (source.order !== undefined) {
          order = Number(source.order);
          if (!Number.isInteger(order) || order < 0 || order > MAX_ORDER) {
            error("invalid_order");
            break;
          }
          result.parsed.order = order;
        }
        const names = [nameEn, nameAr].filter((name): name is string => name !== null).map(fold);
        if (names.some((name) => seenGradeNames.has(name))) {
          error("duplicate_in_file");
          break;
        }
        names.forEach((name) => seenGradeNames.add(name));
        const matches = new Set(
          snapshot.grades.filter((grade) => matchesName(grade, names)).map((grade) => grade.id),
        );
        if (matches.size > 1) {
          error("name_conflict");
          break;
        }
        const existing = snapshot.grades.find((grade) => matches.has(grade.id));
        if (existing) {
          if (existing.archived) {
            error("grade_archived");
            break;
          }
          result.action = "exists";
          result.parsed.grade_level_id = existing.id;
          // Other sheets may name it the way this row does (an English name the school's grade
          // does not carry, matched here by its Arabic one).
          fileGrades.push({ ref: dbRef(existing.id), names });
          break;
        }
        const ref = newRef("grades", row.line_number);
        fileGrades.push({ ref, names });
        const sortOrder = order ?? nextSortOrder;
        nextSortOrder = Math.max(nextSortOrder, sortOrder) + 1;
        result.action = "create";
        result.parsed.order = sortOrder;
        result.apply = {
          sheet: "grades",
          key: ref,
          name: nameEn ?? nameAr!,
          name_ar: nameAr,
          sort_order: sortOrder,
        };
        break;
      }

      case "sections": {
        const grade = source.grade;
        const name = source.section;
        result.parsed = { grade: grade ?? null, section: name ?? null };
        if (!grade || !name) {
          error("missing_value");
          break;
        }
        if (tooLong([name])) {
          error("value_too_long");
          break;
        }
        const gradeRef = resolveGrade(grade);
        if (isFailure(gradeRef)) {
          error(gradeRef.issue);
          break;
        }
        const key = `${gradeRef}|${fold(name)}`;
        if (seenSections.has(key)) {
          error("duplicate_in_file");
          break;
        }
        seenSections.add(key);
        const existing = resolveSection(gradeRef, name);
        if (!isFailure(existing)) {
          result.action = "exists";
          result.parsed.section_id = existingId(existing);
          break;
        }
        if (existing.issue === "section_archived") {
          error("section_archived");
          break;
        }
        const ref = newRef("sections", row.line_number);
        newSections.set(key, ref);
        result.action = "create";
        result.apply = { sheet: "sections", key: ref, grade: gradeRef, name };
        break;
      }

      case "subjects": {
        const grade = source.grade;
        const nameEn = source.subject_en ?? null;
        const nameAr = source.subject_ar ?? null;
        const code = source.code ?? null;
        result.parsed = { grade: grade ?? null, subject_en: nameEn, subject_ar: nameAr, code };
        if (!grade || (!nameEn && !nameAr)) {
          error("missing_value");
          break;
        }
        if (
          tooLong([source.subject_en, source.subject_ar]) ||
          tooLong([source.code], MAX_CODE_LENGTH)
        ) {
          error("value_too_long");
          break;
        }
        const gradeRef = resolveGrade(grade);
        if (isFailure(gradeRef)) {
          error(gradeRef.issue);
          break;
        }
        const names = [nameEn, nameAr].filter((name): name is string => name !== null).map(fold);
        const matches = snapshot.subjects.filter((subject) => matchesName(subject, names));
        if (new Set(matches.map((subject) => subject.id)).size > 1) {
          error("name_conflict");
          break;
        }
        let subjectRef: string;
        let newSubject: Extract<StructureApply, { sheet: "subjects" }>["new_subject"] = null;
        const earlier = fileSubjects.find((subject) =>
          names.some((name) => subject.names.includes(name)),
        );
        const earlierId = earlier ? existingId(earlier.ref) : null;
        const existing =
          matches[0] ?? snapshot.subjects.find((subject) => subject.id === earlierId);
        if (existing) {
          // An existing subject keeps its own code; the file's is not applied.
          subjectRef = dbRef(existing.id);
          result.parsed.code = existing.code;
          result.parsed.subject_exists = true;
          fileSubjects.push({ ref: subjectRef, names });
        } else {
          if (earlier) {
            subjectRef = earlier.ref;
            const first = planned.find(
              (candidate) =>
                candidate.apply?.sheet === "subjects" &&
                candidate.apply.new_subject?.key === earlier.ref,
            );
            result.parsed.code = (first?.parsed.code as string | undefined) ?? code;
          } else {
            let chosen: string;
            if (code) {
              if (usedCodes.has(fold(code))) {
                error("code_in_use");
                break;
              }
              chosen = code;
            } else {
              const base = codeFromName(nameEn);
              chosen = base;
              for (let suffix = 2; usedCodes.has(fold(chosen)); suffix += 1) {
                chosen = `${base}-${suffix}`;
              }
            }
            usedCodes.add(fold(chosen));
            subjectRef = newRef("subjects", row.line_number);
            fileSubjects.push({ ref: subjectRef, names });
            newSubject = {
              key: subjectRef,
              code: chosen,
              name: nameEn ?? nameAr!,
              name_ar: nameAr,
            };
            result.parsed.code = chosen;
          }
          result.parsed.subject_exists = false;
        }
        const pair = `${gradeRef}|${subjectRef}`;
        if (seenConfigs.has(pair)) {
          error("duplicate_in_file");
          // The new subject (if any) stays registered: the first row of the pair creates it.
          break;
        }
        seenConfigs.add(pair);
        taught.add(pair);
        const gradeId = existingId(gradeRef);
        const subjectId = existingId(subjectRef);
        if (gradeId && subjectId && gradeConfigs.has(`${gradeId}|${subjectId}`)) {
          result.action = "exists";
          break;
        }
        result.action = "create";
        result.parsed.creates_program = gradeId === null || !programs.has(gradeId);
        result.apply = {
          sheet: "subjects",
          grade: gradeRef,
          subject: subjectRef,
          new_subject: newSubject,
        };
        break;
      }

      case "teaching": {
        const { grade, section, subject, teacher } = source;
        result.parsed = {
          grade: grade ?? null,
          section: section ?? null,
          subject: subject ?? null,
          teacher: teacher ?? null,
        };
        if (!grade || !section || !subject || !teacher) {
          error("missing_value");
          break;
        }
        const gradeRef = resolveGrade(grade);
        if (isFailure(gradeRef)) {
          error(gradeRef.issue);
          break;
        }
        const sectionRef = resolveSection(gradeRef, section);
        if (isFailure(sectionRef)) {
          error(sectionRef.issue);
          break;
        }
        const subjectRef = resolveSubject(subject);
        if (isFailure(subjectRef)) {
          error(subjectRef.issue);
          break;
        }
        const sectionId = existingId(sectionRef);
        const subjectId = existingId(subjectRef);
        const gradeId = existingId(gradeRef);
        const override =
          sectionId && subjectId ? sectionConfigs.get(`${sectionId}|${subjectId}`) : undefined;
        const takes =
          override !== undefined
            ? !override
            : (gradeId !== null &&
                subjectId !== null &&
                gradeConfigs.has(`${gradeId}|${subjectId}`)) ||
              taught.has(`${gradeRef}|${subjectRef}`);
        if (!takes) {
          error("subject_not_in_grade");
          break;
        }
        const wanted = fold(teacher);
        const found = wanted.includes("@")
          ? snapshot.teachers.find(
              (candidate) => candidate.email && fold(candidate.email) === wanted,
            )
          : snapshot.teachers.find((candidate) => fold(candidate.employee_number) === wanted);
        if (!found) {
          error("unknown_teacher");
          break;
        }
        result.parsed.teacher_name = found.name;
        if (!found.active) {
          error("teacher_inactive");
          break;
        }
        const slot = `${sectionRef}|${subjectRef}`;
        const key = `${slot}|${found.id}`;
        if (seenAssignments.has(key)) {
          error("duplicate_in_file");
          break;
        }
        seenAssignments.add(key);
        const others = new Set(fileTeachers.get(slot) ?? []);
        if (sectionId && subjectId) {
          for (const assignment of snapshot.assignments) {
            if (assignment.section_id === sectionId && assignment.subject_id === subjectId) {
              others.add(assignment.teacher_id);
            }
          }
        }
        fileTeachers.set(slot, new Set([...(fileTeachers.get(slot) ?? []), found.id]));
        if (others.has(found.id)) {
          result.action = "exists";
          break;
        }
        result.action = "create";
        // Another teacher already teaches it: this one is added alongside, never instead.
        result.parsed.adds_co_teacher = others.size > 0;
        result.apply = {
          sheet: "teaching",
          section: sectionRef,
          subject: subjectRef,
          teacher_id: found.id,
        };
        break;
      }
    }
  }
  return planned;
}
