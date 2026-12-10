import { calculateOverallResult, calculateSubjectResult } from "@studafy/grading-engine";

import { loadFinalDiplomaCore } from "./diploma-core";
import {
  buildSnapshot,
  effectiveSubjects,
  loadConfigDetails,
  loadMarks,
  loadPlacements,
  loadSubjectChoices,
  loadYearConfigs,
  rosterFrom,
  sectionConfigs,
  toEngineConfig,
  toMarkInputs,
} from "./engine-config";

import type {
  ConfigDetails,
  ConfigSnapshot,
  MarkRow,
  PlacedStudent,
  RosterStudent,
  SectionRow,
  SubjectConfigRow,
} from "./engine-config";
import type {
  DiplomaCoreInput,
  OverallResult,
  SubjectOutcomeForOverall,
  SubjectResult,
} from "@studafy/grading-engine";
import type { TransactionSql } from "postgres";

/**
 * A section's results as the grading engine computes them now from the live academic setup:
 * the API's previews and finalization, and the provisional result families see before a term is
 * finalized (the API and the progress report worker alike). Nothing is stored here.
 */

export interface StudentSubjectComputation {
  subject_id: string;
  subject_name: string;
  subject_code: string;
  config_id: string;
  snapshot: ConfigSnapshot;
  exempt: boolean;
  result: SubjectResult | null;
}

export interface StudentComputation {
  student: { id: string; first_name: string; last_name: string; admission_number: string };
  subjects: StudentSubjectComputation[];
  overall: OverallResult;
}

export interface SectionComputation {
  section: SectionRow;
  term_id: string | null;
  students: StudentComputation[];
  /** Mark sheets for the period(s) not yet approved, as "Subject (term)" labels. */
  unapproved_sheets: string[];
}

/**
 * A student's overall result from their subjects. `core` is the student's final IB Diploma core
 * grades (TOK, EE, CAS); only a points_total grade reads them (see diploma-service).
 */
export function overallFor(
  subjects: StudentSubjectComputation[],
  core?: DiplomaCoreInput,
): OverallResult {
  const outcomes: SubjectOutcomeForOverall[] = subjects.map((subject) => ({
    subjectId: subject.subject_id,
    requirement: subject.snapshot.requirement,
    includeInAverage: subject.snapshot.include_in_average,
    averageWeight: subject.snapshot.average_weight,
    credits: subject.snapshot.credits ?? null,
    courseLevel: subject.snapshot.course_level ?? null,
    exempt: subject.exempt,
    result: subject.result,
  }));
  const first = subjects[0]?.snapshot.program;
  return calculateOverallResult(
    outcomes,
    {
      rounding: first?.rounding ?? { decimals: 2, mode: "half_up" },
      maxFailedSubjectsForSupplementary: first?.max_failed_subjects_for_supplementary ?? 0,
      scale: first?.scale ?? null,
      resultFormat: first?.result_format,
      ...(first?.diploma ? { diploma: first.diploma } : {}),
    },
    core,
  );
}

/** Everything {@link computeLoadedSection} reads, for every section of one year it will compute. */
export interface SectionsGradingData {
  configs: SubjectConfigRow[];
  details: ConfigDetails;
  placements: Map<string, PlacedStudent[]>;
  choices: Map<string, string>;
  marksByStudent: Map<string, MarkRow[]>;
  sheets: Map<string, { subject_id: string; term_id: string | null; status: string }[]>;
  /** Final IB Diploma core grades by student (000263); read only by points_total grades. */
  diplomaCore: Map<string, DiplomaCoreInput>;
}

/**
 * Load, in a fixed number of queries, the configuration, rosters, marks and mark sheets of some
 * sections of one year — instead of a round of queries per section and subject.
 */
export async function loadSectionsGradingData(
  tx: TransactionSql,
  schoolId: string,
  yearId: string,
  sections: readonly Pick<SectionRow, "id" | "grade_level_id">[],
  /** The year's configs and their details when the caller already has them (any superset). */
  preloaded?: Pick<SectionsGradingData, "configs" | "details">,
  /** Only this student's placement, choices and marks (a family's provisional result). */
  onlyStudentId?: string,
): Promise<SectionsGradingData> {
  const sectionIds = sections.map((section) => section.id);
  const configs =
    preloaded?.configs ??
    (await loadYearConfigs(tx, schoolId, yearId, {
      gradeLevelIds: [...new Set(sections.map((section) => section.grade_level_id))],
      sectionIds,
    }));
  const [details, placements, sheetRows] = await Promise.all([
    preloaded?.details ?? loadConfigDetails(tx, schoolId, yearId, configs),
    loadPlacements(tx, schoolId, sectionIds).then((byId) =>
      onlyStudentId === undefined
        ? byId
        : new Map(
            [...byId].map(([sectionId, students]) => [
              sectionId,
              students.filter((student) => student.student_id === onlyStudentId),
            ]),
          ),
    ),
    sectionIds.length === 0
      ? Promise.resolve(
          [] as {
            section_id: string;
            subject_id: string;
            term_id: string | null;
            status: string;
          }[],
        )
      : tx<{ section_id: string; subject_id: string; term_id: string | null; status: string }[]>`
          SELECT section_id, subject_id, term_id, status FROM app.mark_sheets
          WHERE school_id = ${schoolId}::uuid AND section_id = ANY (${sectionIds}::uuid[])
        `,
  ]);
  const studentIds = [...placements.values()].flat().map((student) => student.student_id);
  const assessmentIds = details.assessments
    .filter((assessment) => assessment.status === "active")
    .map((assessment) => assessment.id);
  const [choices, marks, diplomaCore] = await Promise.all([
    loadSubjectChoices(tx, schoolId, yearId, studentIds),
    loadMarks(tx, schoolId, assessmentIds, studentIds),
    loadFinalDiplomaCore(tx, schoolId, yearId, studentIds),
  ]);
  const marksByStudent = new Map<string, MarkRow[]>();
  for (const mark of marks) {
    const list = marksByStudent.get(mark.student_id);
    if (list) list.push(mark);
    else marksByStudent.set(mark.student_id, [mark]);
  }
  const sheets = new Map<
    string,
    { subject_id: string; term_id: string | null; status: string }[]
  >();
  for (const { section_id, ...sheet } of sheetRows) {
    const list = sheets.get(section_id);
    if (list) list.push(sheet);
    else sheets.set(section_id, [sheet]);
  }
  return { configs, details, placements, choices, marksByStudent, sheets, diplomaCore };
}

/** {@link computeSection} over loaded data: no queries. */
export function computeLoadedSection(
  data: SectionsGradingData,
  section: SectionRow,
  termId: string | null,
  /**
   * soFar: each subject over the marks given (see calculateSubjectResult), and the overall over
   * the subjects with something to count. A provisional view for families, never finalized.
   */
  options: { soFar?: boolean } = {},
): SectionComputation {
  const sectionId = section.id;
  const program = data.details.program(section.grade_level_id);
  const programScale = data.details.scale(program.grade_scale_id).bands;
  const subjects = effectiveSubjects(sectionConfigs(data.configs, section)).filter(
    (subject) => subject.config_id !== null,
  );

  const placed = data.placements.get(sectionId) ?? [];
  const perStudent = new Map<string, StudentSubjectComputation[]>(
    placed.map((s) => [s.student_id, []]),
  );
  const unapproved: string[] = [];
  const sheets = data.sheets.get(sectionId) ?? [];
  const terms = data.details.terms;

  for (const subject of subjects) {
    const loaded = data.details.get(subject.config_id!);
    const engine = toEngineConfig(loaded, { sectionId });
    // A term report covers the subjects graded in that term; an annual-only subject has nothing to
    // report for a term and must not make every student's term result incomplete.
    if (termId !== null && !engine.assessments.some((assessment) => assessment.termId === termId)) {
      continue;
    }
    const snapshot = buildSnapshot(loaded, subject.source, engine, program, programScale);
    const roster: RosterStudent[] = rosterFrom(
      placed,
      data.choices,
      subject.subject_id,
      subject.requirement,
    );

    // Every period that feeds this computation needs an approved sheet (when approval is on).
    const periods = new Set(
      engine.assessments
        .filter((assessment) =>
          termId === null
            ? // Total-points and descriptive subjects count every term; weighted ones only weighted terms.
              engine.method !== "weighted" ||
              assessment.termId === null ||
              (engine.terms.find((term) => term.termId === assessment.termId)?.weight ?? 0) > 0
            : assessment.termId === termId,
        )
        .map((assessment) => assessment.termId),
    );
    for (const period of periods) {
      const sheet = sheets.find((s) => s.subject_id === subject.subject_id && s.term_id === period);
      if (sheet?.status !== "approved") {
        const label =
          period === null ? "annual" : (terms.find((t) => t.id === period)?.name ?? "term");
        unapproved.push(`${subject.subject_name} (${label})`);
      }
    }

    const assessmentIds = new Set(engine.assessments.map((assessment) => assessment.id));
    for (const student of roster) {
      const list = perStudent.get(student.student_id);
      if (!list) continue;
      const exempt = student.status === "exempt";
      const marks = (data.marksByStudent.get(student.student_id) ?? []).filter((mark) =>
        assessmentIds.has(mark.assessment_id),
      );
      list.push({
        subject_id: subject.subject_id,
        subject_name: subject.subject_name,
        subject_code: subject.subject_code,
        config_id: subject.config_id!,
        snapshot,
        exempt,
        result: exempt
          ? null
          : calculateSubjectResult(engine, toMarkInputs(marks, student.student_id), {
              ...(termId === null ? {} : { termId }),
              ...(options.soFar ? { soFar: true } : {}),
            }),
      });
    }
  }

  return {
    section,
    term_id: termId,
    unapproved_sheets: program.mark_approval_required ? unapproved : [],
    students: placed.map((student) => {
      const subjectsOfStudent = perStudent.get(student.student_id) ?? [];
      return {
        student: {
          id: student.student_id,
          first_name: student.first_name,
          last_name: student.last_name,
          admission_number: student.admission_number,
        },
        subjects: subjectsOfStudent,
        overall: overallFor(
          // So far, a subject with nothing to count yet is left out instead of holding back the rest.
          options.soFar
            ? subjectsOfStudent.filter(
                (subject) => subject.exempt || subject.result?.status === "complete",
              )
            : subjectsOfStudent,
          data.diplomaCore.get(student.student_id),
        ),
      };
    }),
  };
}
