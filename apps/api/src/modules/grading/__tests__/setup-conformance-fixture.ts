/**
 * The setup conformance school (plan item 12): one grade whose academic setup differs from every
 * default, so a screen or endpoint that ignores any part of it shows a visibly wrong number.
 *
 *   Grade 7, result out of 20, averages rounded to 3 decimals with floor (not half up), a custom
 *   four-band scale (Distinction 85, Merit 70, Pass 60, Below 0), pass mark 60% (a 55% fails),
 *   Mathematics weighted 3 against Science 1, Mathematics' categories 25/75 (quiz/exam), terms
 *   weighted 40/60, Art graded with descriptors only, class rank on but staff only, conduct hidden
 *   on report cards, mark sheets needing leadership approval and a sheet still waiting for it.
 *
 * Section 7A: Amal and Badr. Section 7B: Carim, whose Mathematics term 1 sheet is submitted but
 * not approved. Amal also has an older-gradebook classwork grade (Homework 13/20, 65%) in a
 * Mathematics class graded with an A-F scheme that would call it a "D"; the setup calls it "Pass".
 *
 * Before term 1 is finalized (as seeded): Science's term 1 sheet still awaits approval, so a
 * family's provisional term result counts Mathematics only (and Art, outside the average):
 *
 *   Amal  so far 77.5%  -> 15.5 / 20, Merit (provisional)
 *   Carim nothing released yet: no average, a provisional display with nothing to show
 *
 * `finalizeTermOne` then approves Science and finalizes term 1. Term 1 (hand-worked; subject
 * percentages floor to 3 decimals, as does the average):
 *
 *   Amal  Math   quiz 17/20 (85)  exam 30/40 (75)    .25*85 + .75*75     = 77.5     Merit  15.5 / 20
 *         Sci    test 20/30                         66.666...           -> 66.666   Pass   13.333 / 20
 *         Art    Excellent (descriptive, outside the average)
 *         Overall (3*77.5 + 66.666...)/4 = 74.7916... -> 74.791 Merit   14.958 / 20   rank 1
 *   Badr  Math   quiz 10/20 (50)  exam 23/40 (57.5)  .25*50 + .75*57.5   = 55.625   Below  fail (60)
 *         Sci    test 21/30 (70)                                         = 70       Merit
 *         Overall (3*55.625 + 70)/4 = 59.21875 -> 59.218 Below           11.843 / 20   rank 2
 *
 * Term 2 (saved and submitted by the fixture, approved only by `approveTermTwoAndFinalizeYear`):
 *
 *   Amal  Math quiz 17/20 exam 35/40 (87.5) -> 87.5*.75 + 85*.25 = 86.875; Sci 25/30 -> 83.333
 *   Badr  Math quiz 12/20 exam 26/40 (65)   -> 63.75;                     Sci 18/30 -> 60
 *
 * The year (terms 40/60):
 *
 *   Amal  Math .4*77.5 + .6*86.875 = 83.125   16.625 / 20    Sci .4*66.666.. + .6*83.333.. = 76.666
 *         Overall (3*83.125 + 76.666...)/4 = 81.5104... -> 81.51   16.302 / 20
 *   Badr  Math .4*55.625 + .6*63.75 = 60.5    Sci .4*70 + .6*60 = 64
 *         Overall (3*60.5 + 64)/4 = 61.375
 *
 * Reusable: `seedConformanceSchool` builds all of it through the services (as an admin would), and
 * `conformanceCall` / `collectDisplays` / `expectDisplaysFollowSetup` check any response.
 */

import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { expect } from "bun:test";

import {
  assignRole,
  authenticatedRequest,
  createClass,
  createCourse,
  createEnrollment,
  createFullTenant,
  createStudent,
  createSubject,
  createTerm,
  createUser,
} from "../../../../tests/harness";
import { withTenantTx } from "../../../db/tenant-tx";
import {
  createGradeLevel,
  createSection,
  placeStudentInSection,
} from "../../academics/section-service";
import { refreshStudentTermSummary } from "../../grades/published/service";
import {
  createScale,
  createSubjectConfig,
  createTeacherAssignment,
  setYearGradingStatus,
  upsertProgram,
} from "../config-service";
import { decideMarkSheet, getMarkSheet, saveMarks, submitMarkSheet } from "../marks-service";
import { saveStudentNotes, updateReportCardSettings } from "../report-card-service";
import { finalizeSection } from "../results-service";

import type {
  TestApp,
  TestAuthContext,
  TestDatabase,
  TenantFixture,
} from "../../../../tests/harness";
import type { SubjectConfigInput } from "../config-service";
import type { MarkEntryInput } from "../marks-service";
import type postgres from "postgres";
import type { TransactionSql } from "postgres";

/** The setup's labels, highest first: anything else in a display is a letter from elsewhere. */
export const CONFORMANCE_BANDS = ["Distinction", "Merit", "Pass", "Below"] as const;
export const CONFORMANCE_DESCRIPTORS = ["Excellent", "Very good", "Good", "Needs improvement"];
export const CONFORMANCE_DECIMALS = 3;
export const CONFORMANCE_SCALE_MAX = 20;

export interface ConformanceSchool {
  tenant: TenantFixture;
  client: ReturnType<typeof postgres>;
  ids: {
    year: string;
    term1: string;
    term2: string;
    grade: string;
    section7a: string;
    section7b: string;
    math: string;
    science: string;
    art: string;
    amal: string;
    badr: string;
    carim: string;
    gradebookClass: string;
    /** Term 1's finalization, once `finalizeTermOne` ran (empty before). */
    finalT1: string;
  };
  /** Login user ids. */
  users: { amal: string; badr: string; carim: string; parent: string; teacher: string };
  auth: {
    admin: TestAuthContext;
    teacher: TestAuthContext;
    amal: TestAuthContext;
    carim: TestAuthContext;
    parent: TestAuthContext;
  };
  /** Assessment ids by name ("Quiz 1", "Exam 2", "Test 1", "Skill 1", ...). */
  assessments: Record<string, string>;
  /** Mark sheet ids by `${subject}:${term}` ("math:2"), for sheets waiting for approval. */
  pendingSheets: Record<string, string>;
  /** The annual finalization, once `approveTermTwoAndFinalizeYear` ran. */
  finalYear?: string;
}

const subjectBase = (): Omit<
  SubjectConfigInput,
  "categories" | "assessments" | "term_weights"
> => ({
  requirement: "mandatory",
  include_in_average: true,
  include_on_certificate: true,
  average_weight: 1,
  grading_method: "weighted",
  max_marks: 100,
  pass_percentage: 60,
  final_exam_pass_percentage: null,
  grade_scale_id: null,
  rounding_decimals: CONFORMANCE_DECIMALS,
  rounding_mode: "floor",
  missing_mark_policy: "incomplete",
  absent_policy: "incomplete",
  retake_policy: "none",
  retake_cap_percentage: null,
  teachers_can_add_assessments: false,
  teacher_assessments_require_approval: true,
  instructions: null,
});

const assessment = (category: string, termId: string, name: string, maxMarks: number) => ({
  category_ref: category,
  term_id: termId,
  name,
  max_marks: maxMarks,
  weight: 1,
  is_mandatory: true,
  assessment_date: null,
  due_date: null,
  sort_order: 0,
});

const category = (ref: string, name: string, kind: string, weight: number, sortOrder = 0) => ({
  ref,
  name,
  kind: kind as SubjectConfigInput["categories"][number]["kind"],
  scope: "term" as const,
  weight,
  aggregation: "weighted_average" as const,
  drop_lowest: 0,
  sort_order: sortOrder,
});

/** Builds the school. Takes about a second; call once per test file. */
export async function seedConformanceSchool(db: TestDatabase): Promise<ConformanceSchool> {
  const { default: postgresClient } = await import("postgres");
  const tenant = await createFullTenant(db.sql);
  const client = postgresClient(db.url, { max: 1, prepare: false });
  const schoolId = tenant.schoolId;
  const adminId = tenant.users.ORG_ADMIN.id;
  const admin = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
    withTenantTx(client, { schoolId, userId: adminId }, fn);

  const term1 = tenant.term.id;
  const term2 = (
    await createTerm(db.sql, schoolId, tenant.academicYear.id, {
      code: `T2-${tenant.schoolSlug}`,
      sequenceNumber: 2,
    })
  ).id;
  const math = (await createSubject(db.sql, schoolId, { code: "CMATH", name: "Mathematics" })).id;
  const science = (await createSubject(db.sql, schoolId, { code: "CSCI", name: "Science" })).id;
  const art = (await createSubject(db.sql, schoolId, { code: "CART", name: "Art" })).id;

  const students = {} as Record<"amal" | "badr" | "carim", { id: string; userId: string }>;
  for (const name of ["Amal", "Badr", "Carim"] as const) {
    const student = await createStudent(db.sql, schoolId, { firstName: name, lastName: "Conf" });
    await assignRole(db.sql, schoolId, student.userId, ROLES.STUDENT);
    students[name.toLowerCase() as "amal" | "badr" | "carim"] = student;
  }
  const teacher = tenant.teachers[0]!;
  await assignRole(db.sql, schoolId, teacher.userId, ROLES.INSTRUCTOR);
  const parent = await createUser(db.sql, schoolId, { displayName: "Amal's parent" });
  await assignRole(db.sql, schoolId, parent.id, ROLES.PARENT);
  const [family] = await db.sql<{ id: string }[]>`
    INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
    VALUES (${schoolId}::uuid, 'Conformance family', ${parent.id}::uuid)
    RETURNING id
  `;
  await db.sql`
    INSERT INTO app.parent_child_links (school_id, family_id, parent_user_id, student_id, relationship)
    VALUES (${schoolId}::uuid, ${family!.id}::uuid, ${parent.id}::uuid, ${students.amal.id}::uuid, 'mother')
  `;

  const setup = await admin(async (tx) => {
    const grade = await createGradeLevel(tx, schoolId, { name: "Grade 7", sort_order: 7 });
    const scale = await createScale(tx, schoolId, tenant.academicYear.id, {
      name: "Conformance scale",
      bands: [
        { label: "Distinction", min_percentage: 85, gpa_points: 4 },
        { label: "Merit", min_percentage: 70, gpa_points: 3 },
        { label: "Pass", min_percentage: 60, gpa_points: 2 },
        { label: "Below", min_percentage: 0, gpa_points: 0 },
      ],
    });
    await upsertProgram(tx, schoolId, tenant.academicYear.id, grade.id, {
      grade_scale_id: scale.id,
      mark_approval_required: true,
      average_rounding_decimals: CONFORMANCE_DECIMALS,
      average_rounding_mode: "floor",
      result_format: "out_of",
      result_scale_max: CONFORMANCE_SCALE_MAX,
      max_failed_subjects_for_supplementary: 1,
      rank_enabled: true,
      rank_basis: "average",
      rank_scope: "section",
      rank_visibility: "staff",
    });
    const termWeights = [
      { term_id: term1, weight: 40 },
      { term_id: term2, weight: 60 },
    ];
    const scope = (subjectId: string) => ({
      yearId: tenant.academicYear.id,
      gradeLevelId: grade.id,
      sectionId: null,
      subjectId,
    });
    await createSubjectConfig(tx, schoolId, adminId, scope(math), {
      ...subjectBase(),
      average_weight: 3,
      term_weights: termWeights,
      categories: [
        category("quiz", "Quizzes", "quiz", 25),
        category("exam", "Exams", "exam", 75, 1),
      ],
      assessments: [
        assessment("quiz", term1, "Quiz 1", 20),
        assessment("exam", term1, "Exam 1", 40),
        assessment("quiz", term2, "Quiz 2", 20),
        assessment("exam", term2, "Exam 2", 40),
      ],
    });
    await createSubjectConfig(tx, schoolId, adminId, scope(science), {
      ...subjectBase(),
      term_weights: termWeights,
      categories: [category("test", "Tests", "exam", 100)],
      assessments: [
        assessment("test", term1, "Test 1", 30),
        assessment("test", term2, "Test 2", 30),
      ],
    });
    await createSubjectConfig(tx, schoolId, adminId, scope(art), {
      ...subjectBase(),
      grading_method: "descriptive",
      term_weights: termWeights,
      categories: [{ ...category("art", "Art skills", "other", 100), aggregation: "total_points" }],
      assessments: [
        assessment("art", term1, "Skill 1", 10),
        assessment("art", term2, "Skill 2", 10),
      ],
    });
    const sections = {} as Record<"section7a" | "section7b", string>;
    for (const [key, name, members] of [
      ["section7a", "7A", [students.amal.id, students.badr.id]],
      ["section7b", "7B", [students.carim.id]],
    ] as const) {
      const section = await createSection(tx, schoolId, {
        academic_year_id: tenant.academicYear.id,
        grade_level_id: grade.id,
        name,
      });
      sections[key] = section.id;
      for (const studentId of members) {
        await placeStudentInSection(tx, schoolId, section.id, studentId);
      }
    }
    await createTeacherAssignment(tx, schoolId, {
      section_id: sections.section7a,
      subject_id: math,
      teacher_id: teacher.id,
    });
    await setYearGradingStatus(tx, schoolId, tenant.academicYear.id, "active");
    return { grade: grade.id, ...sections };
  });

  const assessments: Record<string, string> = {};
  const descriptors: Record<string, string> = {};
  for (const [sectionId, subjectId] of [
    [setup.section7a, math],
    [setup.section7a, science],
    [setup.section7a, art],
  ] as const) {
    const sheet = await admin((tx) => getMarkSheet(tx, schoolId, sectionId, subjectId));
    for (const row of sheet.assessments) assessments[row.name] = row.id;
    for (const row of sheet.descriptors) descriptors[row.label] = row.id;
  }

  const score = (key: string, studentId: string, value: number): MarkEntryInput => ({
    assessment_id: assessments[key]!,
    student_id: studentId,
    attempt: 1,
    status: "graded",
    score: value,
    remarks: null,
  });
  const describe = (key: string, studentId: string, label: string): MarkEntryInput => ({
    assessment_id: assessments[key]!,
    student_id: studentId,
    attempt: 1,
    status: "graded",
    score: null,
    descriptor_id: descriptors[label]!,
    remarks: null,
  });
  const save = (sectionId: string, subjectId: string, entries: MarkEntryInput[]) =>
    admin((tx) => saveMarks(tx, schoolId, adminId, sectionId, subjectId, entries));
  const submit = (sectionId: string, subjectId: string, termId: string) =>
    admin((tx) => submitMarkSheet(tx, schoolId, adminId, sectionId, subjectId, termId));
  const approve = (sheetId: string) =>
    admin((tx) => decideMarkSheet(tx, schoolId, adminId, sheetId, "approve", null));

  const { amal, badr, carim } = students;
  await save(setup.section7a, math, [
    score("Quiz 1", amal.id, 17),
    score("Exam 1", amal.id, 30),
    score("Quiz 1", badr.id, 10),
    score("Exam 1", badr.id, 23),
    score("Quiz 2", amal.id, 17),
    score("Exam 2", amal.id, 35),
    score("Quiz 2", badr.id, 12),
    score("Exam 2", badr.id, 26),
  ]);
  await save(setup.section7a, science, [
    score("Test 1", amal.id, 20),
    score("Test 1", badr.id, 21),
    score("Test 2", amal.id, 25),
    score("Test 2", badr.id, 18),
  ]);
  await save(setup.section7a, art, [
    describe("Skill 1", amal.id, "Excellent"),
    describe("Skill 1", badr.id, "Good"),
    describe("Skill 2", amal.id, "Very good"),
    describe("Skill 2", badr.id, "Good"),
  ]);
  // Carim's sheet in 7B: submitted, never approved.
  await save(setup.section7b, math, [score("Quiz 1", carim.id, 19), score("Exam 1", carim.id, 39)]);
  const pendingSheets: Record<string, string> = {
    "math:7b": (await submit(setup.section7b, math, term1)).id,
  };
  for (const [key, subjectId] of [
    ["math", math],
    ["science", science],
    ["art", art],
  ] as const) {
    const termOne = await submit(setup.section7a, subjectId, term1);
    // Science's term 1 sheet waits for approval until `finalizeTermOne`.
    if (key === "science") pendingSheets["science:1"] = termOne.id;
    else await approve(termOne.id);
    pendingSheets[`${key}:2`] = (await submit(setup.section7a, subjectId, term2)).id;
  }

  // A teacher rated Amal's conduct, but the school hides conduct on report cards: the options in
  // force at finalization decide what the result keeps, so no result may show it.
  await admin((tx) =>
    saveStudentNotes(tx, schoolId, adminId, setup.section7a, term1, [
      { student_id: amal.id, conduct_code: "excellent", teacher_comment: "Keep it up" },
    ]),
  );
  await admin((tx) => updateReportCardSettings(tx, schoolId, { show_conduct: false }));

  // The older gradebook: Amal's Mathematics class, graded with an A-F scheme saying 65% is a "D".
  const course = await createCourse(db.sql, schoolId, math, { name: "Mathematics 7" });
  const gradebookClass = await createClass(db.sql, schoolId, {
    courseId: course.id,
    academicYearId: tenant.academicYear.id,
    termId: term1,
    leadTeacherId: teacher.id,
    roomId: tenant.room.id,
  });
  await createEnrollment(db.sql, schoolId, gradebookClass.id, amal.id);
  await seedPublishedClasswork(db, {
    schoolId,
    yearId: tenant.academicYear.id,
    termId: term1,
    classId: gradebookClass.id,
    studentId: amal.id,
    teacherUserId: teacher.userId,
    adminId,
  });

  // As the apps call: leadership from the web app, everyone else from the mobile app.
  const auth = (userId: string, role: (typeof ROLES)[keyof typeof ROLES]): TestAuthContext => ({
    schoolId,
    userId,
    roles: [role],
    channel: role === ROLES.ORG_ADMIN ? "web" : "mobile",
  });
  return {
    tenant,
    client,
    ids: {
      year: tenant.academicYear.id,
      term1,
      term2,
      grade: setup.grade,
      section7a: setup.section7a,
      section7b: setup.section7b,
      math,
      science,
      art,
      amal: amal.id,
      badr: badr.id,
      carim: carim.id,
      gradebookClass: gradebookClass.id,
      finalT1: "",
    },
    users: {
      amal: amal.userId,
      badr: badr.userId,
      carim: carim.userId,
      parent: parent.id,
      teacher: teacher.userId,
    },
    auth: {
      admin: auth(adminId, ROLES.ORG_ADMIN),
      teacher: auth(teacher.userId, ROLES.INSTRUCTOR),
      amal: auth(amal.userId, ROLES.STUDENT),
      carim: auth(carim.userId, ROLES.STUDENT),
      parent: auth(parent.id, ROLES.PARENT),
    },
    assessments,
    pendingSheets,
  };
}

/** Homework 13/20 (65%), published, in a gradebook whose A-F scheme calls 65% a "D". */
async function seedPublishedClasswork(
  db: TestDatabase,
  options: {
    schoolId: string;
    yearId: string;
    termId: string;
    classId: string;
    studentId: string;
    teacherUserId: string;
    adminId: string;
  },
): Promise<void> {
  await db.sql.begin(async (tx) => {
    await tx`SELECT set_config('app.school_id', ${options.schoolId}, true)`;
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    const [scheme] = await tx<{ id: string }[]>`
      INSERT INTO app.grading_schemes
        (school_id, term_id, academic_year_id, version, name, scheme_type, created_by_user_id)
      VALUES (${options.schoolId}::uuid, ${options.termId}::uuid, ${options.yearId}::uuid, 1,
              'Old A-F', 'gpa', ${options.adminId}::uuid)
      RETURNING id
    `;
    for (const [position, [label, min, points]] of (
      [
        ["A", 90, 4],
        ["B", 80, 3],
        ["C", 70, 2],
        ["D", 60, 1],
        ["F", 0, 0],
      ] as const
    ).entries()) {
      await tx`
        INSERT INTO app.grading_scheme_boundaries
          (school_id, grading_scheme_id, position, label, min_percentage, max_percentage, gpa_points)
        VALUES (${options.schoolId}::uuid, ${scheme!.id}::uuid, ${position}, ${label}, ${min}, 100,
                ${points})
      `;
    }
    const [gradebook] = await tx<{ id: string }[]>`
      INSERT INTO app.gradebooks (school_id, class_id, status, grading_scheme_id)
      VALUES (${options.schoolId}::uuid, ${options.classId}::uuid, 'active', ${scheme!.id}::uuid)
      RETURNING id
    `;
    const [submission] = await tx<{ id: string }[]>`
      INSERT INTO app.grade_submissions (school_id, gradebook_id, student_id)
      VALUES (${options.schoolId}::uuid, ${gradebook!.id}::uuid, ${options.studentId}::uuid)
      RETURNING id
    `;
    await tx`
      INSERT INTO app.grades (school_id, grade_submission_id, label, score, max_score, weight)
      VALUES (${options.schoolId}::uuid, ${submission!.id}::uuid, 'Homework', 13, 20, 1)
    `;
    await tx`
      UPDATE app.grade_submissions
      SET status = 'submitted', submitted_by_user_id = ${options.teacherUserId}::uuid
      WHERE id = ${submission!.id}::uuid
    `;
    await tx`
      UPDATE app.grade_submissions
      SET status = 'approved', decided_by_user_id = ${options.adminId}::uuid
      WHERE id = ${submission!.id}::uuid
    `;
    await tx`UPDATE app.grade_submissions SET status = 'published' WHERE id = ${submission!.id}::uuid`;
    await refreshStudentTermSummary(tx, options.schoolId, options.studentId, gradebook!.id);
  });
}

/** Approves Science's waiting term 1 sheet of 7A and finalizes term 1. */
export async function finalizeTermOne(school: ConformanceSchool): Promise<string> {
  const { schoolId } = school.tenant;
  const adminId = school.tenant.users.ORG_ADMIN.id;
  const admin = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
    withTenantTx(school.client, { schoolId, userId: adminId }, fn);
  await admin((tx) =>
    decideMarkSheet(tx, schoolId, adminId, school.pendingSheets["science:1"]!, "approve", null),
  );
  const finalization = await admin((tx) =>
    finalizeSection(tx, schoolId, adminId, school.ids.section7a, school.ids.term1, {
      allowIncomplete: false,
    }),
  );
  school.ids.finalT1 = finalization.id;
  return finalization.id;
}

/** Approves the waiting term 2 sheets of 7A and finalizes the year (term weights 40/60). */
export async function approveTermTwoAndFinalizeYear(school: ConformanceSchool): Promise<string> {
  const { schoolId } = school.tenant;
  const adminId = school.tenant.users.ORG_ADMIN.id;
  const admin = <T>(fn: (tx: TransactionSql) => Promise<T>) =>
    withTenantTx(school.client, { schoolId, userId: adminId }, fn);
  for (const key of ["math:2", "science:2", "art:2"]) {
    await admin((tx) =>
      decideMarkSheet(tx, schoolId, adminId, school.pendingSheets[key]!, "approve", null),
    );
  }
  const finalization = await admin((tx) =>
    finalizeSection(tx, schoolId, adminId, school.ids.section7a, null, { allowIncomplete: false }),
  );
  school.finalYear = finalization.id;
  return finalization.id;
}

/** One API call as the given user; the JSON body parsed (empty object for no body). */
export async function conformanceCall(
  harness: TestApp,
  method: string,
  path: string,
  auth: TestAuthContext,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await authenticatedRequest(
    harness,
    method,
    path,
    auth,
    body === undefined
      ? undefined
      : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
  );
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

export interface DisplayLike {
  format: string;
  value: number | null;
  max: number | null;
  percentage: number | null;
  decimals: number;
  text: string | null;
  percentage_text: string | null;
  label: string | null;
  status: string;
  provisional: boolean;
  tone: string;
}

const isDisplay = (value: unknown): value is DisplayLike =>
  typeof value === "object" &&
  value !== null &&
  "format" in value &&
  "text" in value &&
  "status" in value &&
  "tone" in value;

/** Every GradeDisplay in a response, wherever it sits ("display", "term_display", ...). */
export function collectDisplays(body: unknown, found: DisplayLike[] = []): DisplayLike[] {
  if (Array.isArray(body)) {
    for (const item of body) collectDisplays(item, found);
  } else if (typeof body === "object" && body !== null) {
    for (const [key, value] of Object.entries(body)) {
      if (key.endsWith("display") && isDisplay(value)) found.push(value);
      collectDisplays(value, found);
    }
  }
  return found;
}

const tooManyDecimals = (text: string) =>
  [...text.matchAll(/\d+\.(\d+)/g)].some((match) => match[1]!.length > CONFORMANCE_DECIMALS);

/**
 * The rules every display of the conformance school follows, whatever the endpoint: at most 3
 * decimals, only the setup's letters or descriptors, results out of 20 (marks keep their own
 * maximum), and a pass/fail decided at 60%.
 */
export function expectDisplaysFollowSetup(body: unknown, minimum = 1): DisplayLike[] {
  const displays = collectDisplays(body);
  expect(displays.length).toBeGreaterThanOrEqual(minimum);
  for (const display of displays) {
    if (display.text !== null) expect(tooManyDecimals(display.text)).toBe(false);
    if (display.percentage_text !== null) {
      expect(tooManyDecimals(display.percentage_text)).toBe(false);
    }
    if (display.label !== null) {
      expect([...CONFORMANCE_BANDS, ...CONFORMANCE_DESCRIPTORS]).toContain(display.label);
    }
    if (display.format === "out_of") expect(display.max).toBe(CONFORMANCE_SCALE_MAX);
    if (display.percentage !== null && (display.status === "pass" || display.status === "fail")) {
      expect(display.status).toBe(display.percentage >= 60 ? "pass" : "fail");
    }
  }
  return displays;
}
