import { ERROR_CODES } from "@studafy/constants";
import { getSchoolQuickSetup, localize, templateScaleBands } from "@studafy/grading-engine";

import { CodedHttpException } from "../../coded-http-exception";
import { emitAuditLog } from "../../middleware/auditEmitter";
import { createGradeLevel, createSection } from "../academics/section-service";
import { createSubject } from "../academics/subject-service";
import { createTerm } from "../academics/term-service";

import { assertConfigEditable, requireYear } from "./access";
import { createScale, createSubjectConfig, upsertProgram } from "./config-service";
import { bandsBody, subjectStructure } from "./curriculum-template-service";
import { normalizeDescriptiveInput } from "./descriptor-service";
import { loadYearTerms } from "./engine-config";
import { loadExamSettings } from "./exam-structure";

import type { ProgramInput, SubjectConfigInput } from "./config-service";
import type {
  CurriculumTemplate,
  LocalizedText,
  QuickSetupGrade,
  QuickSetupSubject,
  SchoolQuickSetup,
  SchoolQuickSetupId,
  SubjectRequirement,
  TemplateLocale,
} from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/**
 * School quick setups (packages/grading-engine/src/templates.ts):
 * a school's grades, sections, terms, subjects per grade and their grading, created in one step.
 *
 * Additive only. A grade, section, term, subject, grade program or subject configuration that
 * already exists is reused and never changed: grades and subjects are matched by their English or
 * Arabic name, a grade's sections are topped up to the count asked for, terms are only created in
 * a year that has none, and a grade that already has a grading program keeps it. A preview shows
 * exactly what an apply would create; the apply runs in one transaction, so it creates everything
 * or nothing, except a subject the configuration rules refuse, which is reported and left out.
 */

export const MAX_QUICK_SETUP_SECTIONS = 12;

export interface QuickSetupRequest {
  setup_id: SchoolQuickSetupId;
  /** The grades to set up and how many sections each should have (0 keeps the grade's own). */
  grades: { key: string; sections: number }[];
  /** The subject keys to set up; each goes to the chosen grades that study it. */
  subjects: string[];
  /** Language of the grading names written (scale, categories, assessments); the school's by default. */
  locale?: TemplateLocale;
}

export interface QuickSetupSubjectPlan {
  key: string;
  name: string;
  /** The catalog subject: a new one, or the school's own of the same name. */
  catalog: "create" | "reuse";
  /** `keep`: the grade already has the subject. `error`: set by an apply the rules refused. */
  action: "create" | "keep" | "error";
  requirement: SubjectRequirement;
  error: string | null;
}

export interface QuickSetupGradePlan {
  key: string;
  name: string;
  grade_level_id: string | null;
  /** `archived`: the school has an archived grade of this name; it is left out. */
  action: "create" | "reuse" | "archived";
  grading: "marks" | "descriptive";
  /** `keep`: the grade already has a grading program in this year, which is not changed. */
  program: "create" | "keep";
  sections: { existing: string[]; create: string[] };
  subjects: QuickSetupSubjectPlan[];
}

export interface QuickSetupPlan {
  setup_id: SchoolQuickSetupId;
  setup_name: string;
  academic_year_id: string;
  academic_year_name: string;
  locale: TemplateLocale;
  applied: boolean;
  terms: { action: "create" | "keep"; names: string[] };
  /** The marks scale; null when no marked grade gets a new program. */
  scale: { action: "create" | "reuse"; name: string } | null;
  grades: QuickSetupGradePlan[];
  totals: {
    grades: number;
    sections: number;
    catalog_subjects: number;
    grade_subjects: number;
  };
}

interface NamedRow {
  id: string;
  name: string;
  name_ar: string | null;
}

/** What an apply needs beyond the plan it reports. */
interface BuiltPlan {
  plan: QuickSetupPlan;
  setup: SchoolQuickSetup;
  year: { starts_on: string; mid: string; ends_on: string };
  existingScaleId: string | null;
  /** Subject key → the school's subject it reuses, or the code a new one gets. */
  catalog: Map<string, { id: string | null; code: string; subject: QuickSetupSubject }>;
  /** Grade key → its setup data and the new sections' names. */
  grades: Map<string, { grade: QuickSetupGrade; newSections: LocalizedText[] }>;
}

const fold = (value: string) => value.trim().toLocaleLowerCase();

/** The row whose English or Arabic name is either of `name`'s. */
function findByName<T extends NamedRow>(rows: readonly T[], name: LocalizedText): T | undefined {
  const wanted = new Set([fold(name.en), fold(name.ar)]);
  return rows.find(
    (row) => wanted.has(fold(row.name)) || (row.name_ar !== null && wanted.has(fold(row.name_ar))),
  );
}

const shownName = (row: NamedRow, locale: TemplateLocale) =>
  locale === "ar" ? (row.name_ar ?? row.name) : row.name;

function invalid(message: string): never {
  throw new CodedHttpException(400, ERROR_CODES.VALIDATION_FAILED, message);
}

async function buildPlan(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
  request: QuickSetupRequest,
): Promise<BuiltPlan> {
  const setup = getSchoolQuickSetup(request.setup_id);
  if (!setup) {
    throw new CodedHttpException(404, ERROR_CODES.RESOURCE_NOT_FOUND, "Quick setup not found");
  }
  const year = await requireYear(tx, schoolId, yearId);
  assertConfigEditable(year);
  const examSettings = await loadExamSettings(tx, schoolId);
  const locale: TemplateLocale =
    request.locale ?? (examSettings.locale.toLowerCase().startsWith("ar") ? "ar" : "en");

  // The request, checked against the setup and kept in the setup's order.
  const sectionsByKey = new Map<string, number>();
  for (const item of request.grades) {
    if (!setup.grades.some((grade) => grade.key === item.key)) invalid(`Unknown grade ${item.key}`);
    if (sectionsByKey.has(item.key)) invalid(`Grade ${item.key} is listed twice`);
    sectionsByKey.set(item.key, item.sections);
  }
  if (sectionsByKey.size === 0) invalid("Choose at least one grade");
  const chosenSubjects = new Set(request.subjects);
  for (const key of chosenSubjects) {
    if (!setup.subjects.some((subject) => subject.key === key)) invalid(`Unknown subject ${key}`);
  }
  const grades = setup.grades.filter((grade) => sectionsByKey.has(grade.key));
  const subjects = setup.subjects.filter((subject) => chosenSubjects.has(subject.key));
  // Alternatives (Islamic or Christian education) a school offers together are each an elective.
  const groupSizes = new Map<string, number>();
  for (const subject of subjects) {
    if (subject.group) groupSizes.set(subject.group, (groupSizes.get(subject.group) ?? 0) + 1);
  }
  const requirementOf = (subject: QuickSetupSubject): SubjectRequirement =>
    subject.group && (groupSizes.get(subject.group) ?? 0) > 1 ? "elective" : "mandatory";

  const [dates] = await tx<{ starts_on: string; mid: string; ends_on: string }[]>`
    SELECT starts_on::text AS starts_on, ends_on::text AS ends_on,
           (starts_on + (ends_on - starts_on) / 2)::text AS mid
    FROM app.academic_years WHERE id = ${yearId}::uuid AND school_id = ${schoolId}::uuid
  `;
  const terms = await loadYearTerms(tx, schoolId, yearId);

  const gradeRows = await tx<(NamedRow & { archived_at: Date | null })[]>`
    SELECT id, name, name_ar, archived_at FROM app.grade_levels WHERE school_id = ${schoolId}::uuid
  `;
  const subjectRows = await tx<(NamedRow & { code: string })[]>`
    SELECT id, code, name, name_ar FROM app.subjects WHERE school_id = ${schoolId}::uuid
  `;
  const sectionRows = await tx<(NamedRow & { grade_level_id: string })[]>`
    SELECT id, name, name_ar, grade_level_id FROM app.sections
    WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid AND archived_at IS NULL
    ORDER BY name
  `;
  const programGrades = new Set(
    (
      await tx<{ grade_level_id: string }[]>`
        SELECT grade_level_id FROM app.grade_programs
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
      `
    ).map((row) => row.grade_level_id),
  );
  const configKeys = new Set(
    (
      await tx<{ grade_level_id: string; subject_id: string }[]>`
        SELECT grade_level_id, subject_id FROM app.subject_configs
        WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid
          AND section_id IS NULL
      `
    ).map((row) => `${row.grade_level_id}:${row.subject_id}`),
  );

  // Catalog subjects: the school's own by name, otherwise a new one with a free code.
  const usedCodes = new Set(subjectRows.map((row) => fold(row.code)));
  const catalog: BuiltPlan["catalog"] = new Map();
  for (const subject of subjects) {
    const existing = [subject.name, ...(subject.formerNames ?? [])]
      .map((name) => findByName(subjectRows, name))
      .find((row) => row !== undefined);
    if (existing) {
      catalog.set(subject.key, { id: existing.id, code: existing.code, subject });
      continue;
    }
    let code = subject.code;
    for (let suffix = 2; usedCodes.has(fold(code)); suffix += 1) code = `${subject.code}-${suffix}`;
    usedCodes.add(fold(code));
    catalog.set(subject.key, { id: null, code, subject });
  }

  const gradeData: BuiltPlan["grades"] = new Map();
  const gradePlans: QuickSetupGradePlan[] = [];
  for (const grade of grades) {
    const existing = findByName(gradeRows, grade.name);
    const archived = existing?.archived_at != null;
    const gradeId = existing && !archived ? existing.id : null;
    const ownSections = gradeId ? sectionRows.filter((row) => row.grade_level_id === gradeId) : [];
    const wanted = Math.max(0, (sectionsByKey.get(grade.key) ?? 0) - ownSections.length);
    const newSections = archived
      ? []
      : setup.sectionNames.filter((name) => !findByName(ownSections, name)).slice(0, wanted);
    const hasProgram = gradeId !== null && programGrades.has(gradeId);
    gradeData.set(grade.key, { grade, newSections });
    gradePlans.push({
      key: grade.key,
      name: existing ? shownName(existing, locale) : localize(grade.name, locale),
      grade_level_id: existing?.id ?? null,
      action: archived ? "archived" : existing ? "reuse" : "create",
      grading: grade.descriptive ? "descriptive" : "marks",
      program: hasProgram || archived ? "keep" : "create",
      sections: {
        existing: ownSections.map((row) => shownName(row, locale)),
        create: newSections.map((name) => localize(name, locale)),
      },
      subjects: archived
        ? []
        : subjects
            .filter((subject) => subject.grades.includes(grade.key))
            .map((subject) => {
              const entry = catalog.get(subject.key)!;
              const kept =
                gradeId !== null && entry.id !== null && configKeys.has(`${gradeId}:${entry.id}`);
              const row = entry.id ? subjectRows.find((s) => s.id === entry.id) : undefined;
              return {
                key: subject.key,
                name: row ? shownName(row, locale) : localize(subject.name, locale),
                catalog: entry.id ? "reuse" : "create",
                action: kept ? "keep" : "create",
                requirement: requirementOf(subject),
                error: null,
              } satisfies QuickSetupSubjectPlan;
            }),
    });
  }

  // The marks scale: reused by name in the year, created only when a new marked program needs it.
  const needsScale = gradePlans.some(
    (grade) =>
      grade.action !== "archived" && grade.grading === "marks" && grade.program === "create",
  );
  let scale: QuickSetupPlan["scale"] = null;
  let existingScaleId: string | null = null;
  if (needsScale && setup.marks.scale) {
    const name = localize(setup.marks.scale.name, locale);
    const [found] = await tx<{ id: string }[]>`
      SELECT id FROM app.grade_scales
      WHERE school_id = ${schoolId}::uuid AND academic_year_id = ${yearId}::uuid AND name = ${name}
    `;
    existingScaleId = found?.id ?? null;
    scale = { action: found ? "reuse" : "create", name };
  }

  const usedCatalog = new Set(
    gradePlans.flatMap((grade) =>
      grade.subjects.filter((s) => s.catalog === "create").map((s) => s.key),
    ),
  );
  const plan: QuickSetupPlan = {
    setup_id: setup.id,
    setup_name: localize(setup.name, locale),
    academic_year_id: year.id,
    academic_year_name: year.name,
    locale,
    applied: false,
    terms:
      terms.length > 0
        ? { action: "keep", names: terms.map((term) => term.name) }
        : { action: "create", names: setup.terms.map((term) => localize(term.name, locale)) },
    scale,
    grades: gradePlans,
    totals: {
      grades: gradePlans.filter((grade) => grade.action === "create").length,
      sections: gradePlans.reduce((total, grade) => total + grade.sections.create.length, 0),
      catalog_subjects: usedCatalog.size,
      grade_subjects: gradePlans.reduce(
        (total, grade) => total + grade.subjects.filter((s) => s.action === "create").length,
        0,
      ),
    },
  };
  return { plan, setup, year: dates!, existingScaleId, catalog, grades: gradeData };
}

/** What the quick setup would create in the year. Writes nothing. */
export async function previewQuickSetup(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
  request: QuickSetupRequest,
): Promise<QuickSetupPlan> {
  return (await buildPlan(tx, schoolId, yearId, request)).plan;
}

/** A new grade subject on the template's rules and term structure. */
function newSubjectInput(
  template: CurriculumTemplate,
  requirement: SubjectRequirement,
  structure: Pick<SubjectConfigInput, "term_weights" | "categories" | "assessments">,
  includeInAverage = true,
): SubjectConfigInput {
  const { subject } = template;
  return normalizeDescriptiveInput({
    requirement,
    include_in_average: includeInAverage,
    include_on_certificate: true,
    average_weight: 1,
    credits: null,
    course_level: null,
    gpa_boost: 0,
    grading_method: subject.method,
    max_marks: subject.maxMarks,
    pass_percentage: subject.passPercentage,
    final_exam_pass_percentage: null,
    // Subjects take the grade's scale.
    grade_scale_id: null,
    rounding_decimals: subject.rounding.decimals,
    rounding_mode: subject.rounding.mode,
    missing_mark_policy: "incomplete",
    absent_policy: "incomplete",
    retake_policy: "none",
    retake_cap_percentage: null,
    teachers_can_add_assessments: false,
    teacher_assessments_require_approval: true,
    instructions: null,
    ...structure,
  });
}

/** Create everything the preview lists, in the caller's transaction. */
export async function applyQuickSetup(
  tx: TransactionSql,
  schoolId: string,
  userId: string,
  yearId: string,
  request: QuickSetupRequest,
): Promise<QuickSetupPlan> {
  const built = await buildPlan(tx, schoolId, yearId, request);
  const { plan, setup } = built;
  const { locale } = plan;

  if (plan.terms.action === "create") {
    const [first, second] = setup.terms;
    // Two terms split the year at its midpoint; a school moves the dates afterwards.
    const spans = [
      { term: first!, starts_on: built.year.starts_on, ends_on: built.year.mid },
      { term: second!, starts_on: nextDay(built.year.mid), ends_on: built.year.ends_on },
    ];
    for (const [index, span] of spans.entries()) {
      await createTerm(tx, schoolId, {
        academic_year_id: yearId,
        code: span.term.code,
        name: span.term.name.en,
        name_ar: span.term.name.ar,
        sequence_number: index + 1,
        starts_on: span.starts_on,
        ends_on: span.ends_on,
      });
    }
  }
  const terms = await loadYearTerms(tx, schoolId, yearId);
  const examSettings = await loadExamSettings(tx, schoolId);
  const structures = {
    marks: subjectStructure(setup.marks, terms, examSettings, locale),
    descriptive: subjectStructure(setup.descriptive, terms, examSettings, locale),
  };

  let scaleId = built.existingScaleId;
  if (plan.scale?.action === "create") {
    scaleId = (
      await createScale(tx, schoolId, yearId, {
        name: plan.scale.name,
        bands: bandsBody(templateScaleBands(setup.marks, locale)),
      })
    ).id;
  }

  // Catalog subjects only once some grade uses them.
  for (const entry of built.catalog.values()) {
    const used = plan.grades.some((grade) =>
      grade.subjects.some((subject) => subject.key === entry.subject.key),
    );
    if (entry.id !== null || !used) continue;
    entry.id = (
      await createSubject(tx, schoolId, {
        code: entry.code,
        name: entry.subject.name.en,
        name_ar: entry.subject.name.ar,
        status: "active",
      })
    ).id;
  }

  for (const gradePlan of plan.grades) {
    if (gradePlan.action === "archived") continue;
    const { grade, newSections } = built.grades.get(gradePlan.key)!;
    if (gradePlan.action === "create") {
      gradePlan.grade_level_id = (
        await createGradeLevel(tx, schoolId, {
          name: grade.name.en,
          name_ar: grade.name.ar,
          sort_order: grade.sortOrder,
        })
      ).id;
    }
    const gradeId = gradePlan.grade_level_id!;
    for (const name of newSections) {
      await createSection(tx, schoolId, {
        academic_year_id: yearId,
        grade_level_id: gradeId,
        name: name.en,
        name_ar: name.ar,
      });
    }

    const template = grade.descriptive ? setup.descriptive : setup.marks;
    if (gradePlan.program === "create") {
      const format = template.resultFormat;
      const programInput: ProgramInput = {
        result_format: format.format,
        result_scale_max: format.format === "percentage" ? null : format.max,
        average_rounding_decimals: template.overallRounding.decimals,
        average_rounding_mode: template.overallRounding.mode,
        ...(template.scale ? { grade_scale_id: scaleId } : {}),
        ...(template.descriptors
          ? {
              descriptors: template.descriptors.map((descriptor) => ({
                label: localize(descriptor.label, locale),
                points: descriptor.points,
                not_achieved: descriptor.notAchieved,
              })),
            }
          : {}),
      };
      await upsertProgram(tx, schoolId, yearId, gradeId, programInput);
    }

    const structure = grade.descriptive ? structures.descriptive : structures.marks;
    for (const subjectPlan of gradePlan.subjects) {
      if (subjectPlan.action !== "create") continue;
      const entry = built.catalog.get(subjectPlan.key)!;
      // Each subject saves on its own savepoint: one the rules refuse is reported, the rest go on.
      try {
        await tx.savepoint((sp) =>
          createSubjectConfig(
            sp,
            schoolId,
            userId,
            { yearId, gradeLevelId: gradeId, sectionId: null, subjectId: entry.id! },
            newSubjectInput(
              template,
              subjectPlan.requirement,
              structure,
              entry.subject.inAverage ?? true,
            ),
          ),
        );
      } catch (error) {
        if (!(error instanceof CodedHttpException)) throw error;
        Object.assign(subjectPlan, { action: "error", error: error.message });
      }
    }
  }

  plan.applied = true;
  await emitAuditLog(tx, {
    action: "insert",
    targetTable: "grade_programs",
    targetId: yearId,
    newValues: {
      event: "school_quick_setup_applied",
      setup_id: setup.id,
      locale,
      terms: plan.terms.action,
      scale: plan.scale?.action ?? null,
      totals: plan.totals,
      grades: plan.grades.map((grade) => ({
        key: grade.key,
        grade_level_id: grade.grade_level_id,
        action: grade.action,
        program: grade.program,
        sections_created: grade.sections.create,
        subjects_created: grade.subjects.filter((s) => s.action === "create").map((s) => s.key),
        subjects_refused: grade.subjects.filter((s) => s.action === "error").map((s) => s.key),
      })),
    },
  });
  return plan;
}

/** The ISO date after `date` (YYYY-MM-DD). */
function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
