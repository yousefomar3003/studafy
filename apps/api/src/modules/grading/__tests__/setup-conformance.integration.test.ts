/**
 * Plan item 12: every endpoint a screen reads applies the whole academic setup. The school is
 * `setup-conformance-fixture.ts` (out of 20, 60% pass mark, 3 decimals floored, custom letters,
 * unequal weights, a descriptive subject, rank staff only, conduct hidden, a sheet awaiting
 * approval); each test is one role's screens. Numbers are hand-worked in the fixture's header.
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/grading/__tests__/setup-conformance.integration.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../../../../tests/harness";
import { withTenantTx } from "../../../db/tenant-tx";
import { familyTermResultFor, provisionalTermResult } from "../provisional-service";
import { getStudentSubjectMarks } from "../student-subject-service";

import {
  approveTermTwoAndFinalizeYear,
  collectDisplays,
  conformanceCall,
  expectDisplaysFollowSetup,
  finalizeTermOne,
  seedConformanceSchool,
} from "./setup-conformance-fixture";

import type { ConformanceSchool, DisplayLike } from "./setup-conformance-fixture";
import type { TestApp, TestAuthContext, TestDatabase } from "../../../../tests/harness";

const describeDb = integrationEnabled ? describe : describe.skip;

let db: TestDatabase;
let harness: TestApp | undefined;
let school: ConformanceSchool;

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  school = await seedConformanceSchool(db);
  const created = createTestApp({ database: db.sql });
  await created.ready;
  harness = created;
}, 180_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  if (school?.client) await school.client.end({ timeout: 1 });
  if (db?.cleanup) await db.cleanup();
});

const get = async (path: string, auth: TestAuthContext) => {
  const response = await conformanceCall(harness!, "GET", path, auth);
  expect(response.status, `${path}: ${JSON.stringify(response.body)}`).toBe(200);
  return response.body;
};

/** Amal's term 1 result as the progress report worker reads it: as her parent, who asked for it. */
const reportTermResult = () =>
  withTenantTx(
    school.client,
    { schoolId: school.tenant.schoolId, userId: school.users.parent },
    (tx) => familyTermResultFor(tx, school.tenant.schoolId, school.ids.amal, school.ids.term1),
  );

/** A display's visible parts, for comparing endpoints with each other. */
const shown = (display: DisplayLike | null | undefined) =>
  display === null || display === undefined
    ? display
    : { text: display.text, label: display.label, status: display.status };

interface ReleasedPeriodBody {
  term_id: string | null;
  subjects: {
    subject_id: string;
    categories: {
      assessments: { name: string; display: DisplayLike; attempts: { display: DisplayLike }[] }[];
    }[];
  }[];
}

const releasedAssessments = (body: Record<string, unknown>) =>
  (body.periods as ReleasedPeriodBody[]).flatMap((period) =>
    period.subjects.flatMap((subject) =>
      subject.categories.flatMap((category) => category.assessments),
    ),
  );

interface ResultBody {
  term_id: string | null;
  result: {
    status: string;
    average_percentage: number | null;
    display: DisplayLike;
    class_rank: unknown;
    report: { conduct: unknown; teacher_comment: string | null } | null;
    subjects: { subject_id: string; percentage: number | null; display: DisplayLike }[];
  };
}

const termOneResult = async (studentId: string, auth: TestAuthContext) => {
  const body = await get(`/api/grading/students/${studentId}/results`, auth);
  const results = body.results as ResultBody[];
  return results.find((entry) => entry.term_id === school.ids.term1)!.result;
};

describeDb("academic setup conformance (plan item 12)", () => {
  test("before term 1 is finalized, families see a provisional result over released marks only", async () => {
    // Science's sheet awaits approval: so far Amal's term is Mathematics alone, 77.5% (15.5 / 20).
    const soFar = { provisional: true, format: "out_of", text: "15.5 / 20", label: "Merit" };

    const comparison = await get(
      `/api/reports/children/comparison?term_id=${school.ids.term1}`,
      school.auth.parent,
    );
    const child = (
      comparison.children as {
        student_id: string;
        grade: Record<string, unknown> & { display?: DisplayLike };
        grade_trend: { term_id: string; display?: DisplayLike }[];
      }[]
    ).find((row) => row.student_id === school.ids.amal)!;
    expect(child.grade).toMatchObject({
      source: "academic_setup",
      term_average_percentage: 77.5,
      term_gpa: null,
    });
    expect(child.grade.display).toMatchObject(soFar);
    expect(child.grade_trend.at(-1)).toMatchObject({
      term_id: school.ids.term1,
      display: expect.objectContaining(soFar),
    });

    const breakdown = await get(
      `/api/reports/children/${school.ids.amal}/breakdown?term_id=${school.ids.term1}`,
      school.auth.parent,
    );
    expectDisplaysFollowSetup(breakdown);
    const grade = breakdown.grade as {
      term_summary: { calculated_at: string | null; display?: DisplayLike };
      subject_results: { subject_id: string; display: DisplayLike }[];
    };
    expect(grade.term_summary.calculated_at).toBeNull();
    expect(grade.term_summary.display).toMatchObject(soFar);
    const bySubject = new Map(grade.subject_results.map((row) => [row.subject_id, row.display]));
    expect(bySubject.get(school.ids.math)).toMatchObject(soFar);
    // Science's marks are not released: the subject waits, and the unreleased 20/30 never counts.
    expect(bySubject.has(school.ids.science)).toBe(false);
    expect(bySubject.get(school.ids.art)).toMatchObject({
      provisional: true,
      format: "descriptor",
    });

    // The student's own grades screen shows the same so-far result.
    const published = await get(
      `/api/grades/published/students/${school.ids.amal}/terms/${school.ids.term1}`,
      school.auth.amal,
    );
    expect(published.term_summary).toMatchObject({
      source: "academic_setup",
      term_average_percentage: 77.5,
      display: expect.objectContaining(soFar),
    });
    expect(
      (published.subject_results as { subject_id: string }[]).map((row) => row.subject_id).sort(),
    ).toEqual([school.ids.art, school.ids.math].sort());

    // Staff can read the unreleased Science marks, yet the provisional result still leaves them out.
    const asStaff = await withTenantTx(
      school.client,
      { schoolId: school.tenant.schoolId, userId: school.tenant.users.ORG_ADMIN.id },
      (tx) => provisionalTermResult(tx, school.tenant.schoolId, school.ids.amal, school.ids.term1),
    );
    expect(asStaff).toMatchObject({
      average_percentage: 77.5,
      display: expect.objectContaining(soFar),
    });
    expect(asStaff!.subjects.map((row) => row.subject_id).sort()).toEqual(
      [school.ids.art, school.ids.math].sort(),
    );

    // Carim's only sheet is unapproved: a provisional display with nothing in it, not a blank.
    const carim = await get(
      `/api/grades/published/students/${school.ids.carim}/terms/${school.ids.term1}`,
      school.auth.carim,
    );
    expect(carim.term_summary).toMatchObject({
      source: "academic_setup",
      term_average_percentage: null,
      display: expect.objectContaining({ provisional: true, text: null }),
    });

    // The progress report PDF (workers) prints the same result, read through familyTermResultFor
    // as the parent who asked for it.
    const forReport = await reportTermResult();
    expect(forReport).toMatchObject({
      finalized_at: null,
      average_percentage: 77.5,
      display: expect.objectContaining(soFar),
    });
    expect(forReport!.subjects.map((row) => row.subject_id).sort()).toEqual(
      [school.ids.art, school.ids.math].sort(),
    );
    expect(forReport!.subjects.every((row) => row.display.provisional)).toBe(true);
  });

  test("once term 1 is finalized, the official result replaces the provisional one", async () => {
    await finalizeTermOne(school);
    const comparison = await get(
      `/api/reports/children/comparison?term_id=${school.ids.term1}`,
      school.auth.parent,
    );
    const child = (
      comparison.children as { student_id: string; grade: { display?: DisplayLike } }[]
    ).find((row) => row.student_id === school.ids.amal)!;
    expect(child.grade.display).toMatchObject({ provisional: false, text: "14.958 / 20" });
    const published = await get(
      `/api/grades/published/students/${school.ids.amal}/terms/${school.ids.term1}`,
      school.auth.amal,
    );
    expect(published.term_summary).toMatchObject({
      term_average_percentage: 74.791,
      display: expect.objectContaining({ provisional: false, text: "14.958 / 20" }),
    });
    expect(
      (published.subject_results as { display: DisplayLike }[]).every(
        (row) => row.display.provisional === false,
      ),
    ).toBe(true);

    // The progress report now prints the official result, every subject included.
    const forReport = await reportTermResult();
    expect(forReport).toMatchObject({
      finalized_at: expect.any(Date),
      average_percentage: 74.791,
      display: expect.objectContaining({ provisional: false, text: "14.958 / 20" }),
    });
    expect(forReport!.subjects.map((row) => row.subject_id).sort()).toEqual(
      [school.ids.art, school.ids.math, school.ids.science].sort(),
    );
    expect(forReport!.subjects.every((row) => !row.display.provisional)).toBe(true);
  });

  test("student: released marks show the raw mark under the setup's pass mark; unapproved marks stay hidden", async () => {
    const body = await get(`/api/grading/students/${school.ids.amal}/marks`, school.auth.amal);
    expectDisplaysFollowSetup(body);
    const byName = new Map(releasedAssessments(body).map((row) => [row.name, row]));
    // Term 2's sheets wait for approval: none of their marks reach the family.
    expect([...byName.keys()].sort()).toEqual(["Exam 1", "Quiz 1", "Skill 1", "Test 1"]);
    expect(byName.get("Quiz 1")!.display).toMatchObject({
      format: "marks",
      text: "17 / 20",
      value: 17,
      max: 20,
      percentage: 85,
      label: "Distinction",
      status: "pass",
      tone: "success",
    });
    expect(byName.get("Test 1")!.display).toMatchObject({
      text: "20 / 30",
      percentage: 66.666,
      percentage_text: "66.666%",
      label: "Pass",
      status: "pass",
    });
    // A descriptor is its own text; achieved unless the scale marks it "not achieved".
    expect(byName.get("Skill 1")!.display).toMatchObject({
      format: "descriptor",
      text: "Excellent",
      label: "Excellent",
      percentage: null,
      status: "pass",
    });
    // Carim's only sheet is submitted, not approved.
    const carim = await get(`/api/grading/students/${school.ids.carim}/marks`, school.auth.carim);
    expect(releasedAssessments(carim)).toEqual([]);
  });

  test("Badr's 55.625% fails at a 60% pass mark, and his 10/20 quiz is a fail", async () => {
    const body = await get(`/api/grading/students/${school.ids.badr}/marks`, school.auth.admin);
    const quiz = releasedAssessments(body).find((row) => row.name === "Quiz 1")!;
    expect(quiz.display).toMatchObject({
      text: "10 / 20",
      label: "Below",
      status: "fail",
      tone: "danger",
    });
    const result = await termOneResult(school.ids.badr, school.auth.admin);
    const math = result.subjects.find((subject) => subject.subject_id === school.ids.math)!;
    expect(math.percentage).toBe(55.625);
    expect(math.display).toMatchObject({
      format: "out_of",
      text: "11.125 / 20",
      label: "Below",
      status: "fail",
    });
    expect(result.average_percentage).toBe(59.218);
    expect(result.display).toMatchObject({ text: "11.843 / 20", label: "Below" });
  });

  test("student and parent: the term result is out of 20, floored to 3 decimals, without the rank or conduct", async () => {
    for (const auth of [school.auth.amal, school.auth.parent]) {
      const result = await termOneResult(school.ids.amal, auth);
      expectDisplaysFollowSetup(result);
      expect(result.average_percentage).toBe(74.791);
      expect(result.display).toMatchObject({
        format: "out_of",
        value: 14.958,
        max: 20,
        text: "14.958 / 20",
        percentage_text: "74.791%",
        label: "Merit",
        status: "pass",
      });
      const bySubject = new Map(result.subjects.map((subject) => [subject.subject_id, subject]));
      expect(bySubject.get(school.ids.math)!.display).toMatchObject({
        text: "15.5 / 20",
        label: "Merit",
      });
      expect(bySubject.get(school.ids.science)!.percentage).toBe(66.666);
      expect(bySubject.get(school.ids.science)!.display).toMatchObject({
        text: "13.333 / 20",
        label: "Pass",
      });
      expect(bySubject.get(school.ids.art)!.display).toMatchObject({ format: "descriptor" });
      // rank_visibility staff.
      expect(result.class_rank).toBeNull();
      // Conduct was rated but is hidden on report cards: no result shows it.
      expect(result.report?.conduct ?? null).toBeNull();
      expect(result.report?.teacher_comment).toBe("Keep it up");
    }
  });

  test("leadership: the finalization shows the same result, with the rank", async () => {
    const detail = await get(`/api/grading/finalizations/${school.ids.finalT1}`, school.auth.admin);
    expectDisplaysFollowSetup(detail);
    const results = detail.results as (ResultBody["result"] & { student_id: string })[];
    const amal = results.find((row) => row.student_id === school.ids.amal)!;
    expect(shown(amal.display)).toEqual({ text: "14.958 / 20", label: "Merit", status: "pass" });
    expect(amal.class_rank).toMatchObject({ status: "ranked", rank: 1, cohort_size: 2 });
    expect(amal.report?.conduct ?? null).toBeNull();

    const top = await get(
      `/api/grading/years/${school.ids.year}/programs/${school.ids.grade}/top-students?term_id=${school.ids.term1}`,
      school.auth.admin,
    );
    const students = (
      top.groups as { students: { student_id: string; display: DisplayLike }[] }[]
    ).flatMap((group) => group.students);
    expect(students.map((row) => row.student_id)).toEqual([school.ids.amal, school.ids.badr]);
    expect(students[0]!.display).toMatchObject({ format: "out_of", text: "14.958 / 20" });
  });

  test("teacher: the mark sheet and the student page show marks and the running result per the setup", async () => {
    const sheet = await get(
      `/api/grading/sections/${school.ids.section7a}/subjects/${school.ids.math}/marks`,
      school.auth.teacher,
    );
    const displays = expectDisplaysFollowSetup(sheet);
    // The teacher sees term 2's marks too (they entered them), each ready to show.
    expect(displays.some((display) => display.text === "35 / 40")).toBe(true);

    const page = await withTenantTx(
      school.client,
      { schoolId: school.tenant.schoolId, userId: school.users.teacher },
      (tx) =>
        getStudentSubjectMarks(
          tx,
          school.tenant.schoolId,
          school.ids.section7a,
          school.ids.math,
          school.ids.amal,
          school.ids.term1,
        ),
    );
    expect(typeof page).toBe("object");
    if (typeof page !== "object") return;
    expectDisplaysFollowSetup(page);
    expect(page.term_display).toMatchObject({ text: "15.5 / 20", label: "Merit" });
  });

  test("parent home: comparison, breakdown and recent grades use the setup result and letters", async () => {
    const comparison = await get(
      `/api/reports/children/comparison?term_id=${school.ids.term1}`,
      school.auth.parent,
    );
    const child = (
      comparison.children as {
        student_id: string;
        grade: {
          source: string;
          term_average_percentage: number | null;
          term_gpa: number | null;
          display: DisplayLike | null;
        };
      }[]
    ).find((row) => row.student_id === school.ids.amal)!;
    expect(child.grade).toMatchObject({
      source: "academic_setup",
      term_average_percentage: 74.791,
      // The grade shows its result out of 20, not as a GPA.
      term_gpa: null,
    });
    expect(shown(child.grade.display)).toEqual({
      text: "14.958 / 20",
      label: "Merit",
      status: "pass",
    });

    const breakdown = await get(
      `/api/reports/children/${school.ids.amal}/breakdown?term_id=${school.ids.term1}`,
      school.auth.parent,
    );
    expectDisplaysFollowSetup(breakdown);
    const grade = breakdown.grade as {
      grades: { label: string; grade_label: string | null; grade_source: string }[];
      term_summary: { source: string; display: DisplayLike | null };
      subject_results: { subject_id: string; display: DisplayLike }[];
    };
    expect(grade.term_summary.source).toBe("academic_setup");
    expect(grade.term_summary.display?.text).toBe("14.958 / 20");
    expect(
      grade.subject_results.find((row) => row.subject_id === school.ids.math)!.display.text,
    ).toBe("15.5 / 20");
    // Homework 13/20 is 65%: "Pass" on the setup's scale, not the old scheme's "D".
    expect(grade.grades.find((row) => row.label === "Homework")).toMatchObject({
      grade_label: "Pass",
      grade_source: "academic_setup",
    });

    const recent = await get(`/api/reports/children/recent-grades?limit=20`, school.auth.parent);
    const items = recent.items as { kind: string; name: string; display: DisplayLike }[];
    expectDisplaysFollowSetup(items);
    expect(items.map((item) => item.name)).not.toContain("Quiz 2");
    expect(items.find((item) => item.name === "Quiz 1")!.display.text).toBe("17 / 20");
    expect(items.find((item) => item.name === "Homework")!.display).toMatchObject({
      label: "Pass",
    });
  });

  test("student: published classwork letters come from the setup scale; the old settings field changes nothing", async () => {
    const path = `/api/grades/published/students/${school.ids.amal}/terms/${school.ids.term1}`;
    const before = await get(path, school.auth.amal);
    // Accepted for older clients, then ignored.
    const saved = await conformanceCall(
      harness!,
      "PATCH",
      "/api/schools/current/settings",
      school.auth.admin,
      { grading_scheme: "pass_fail" },
    );
    expect(saved.status).toBe(200);
    const after = await get(path, school.auth.amal);
    expect(after).toEqual(before);
    expectDisplaysFollowSetup(after);
    const homework = (
      after.grades as { label: string; grade_label: string; display: DisplayLike }[]
    ).find((row) => row.label === "Homework")!;
    expect(homework.grade_label).toBe("Pass");
    expect(homework.display).toMatchObject({ label: "Pass", percentage_text: "65%" });
    expect(after.term_summary).toMatchObject({ source: "academic_setup" });
    expect((after.term_summary as { display: DisplayLike }).display.text).toBe("14.958 / 20");
  });

  test("ministry export: the result in the grade's format beside the average", async () => {
    const template = await conformanceCall(
      harness!,
      "POST",
      "/api/grading/ministry-export-templates",
      school.auth.admin,
      {
        name: "Conformance",
        file_format: "csv",
        encoding: "utf8",
        row_kind: "overall",
        decimal_places: 3,
        national_id_field_id: null,
        subject_codes: [],
        columns: [
          { header: "Student", field: "full_name" },
          { header: "Average", field: "percentage" },
          { header: "Result", field: "result" },
          { header: "Out of", field: "result_max" },
        ],
      },
    );
    expect(template.status, JSON.stringify(template.body)).toBe(201);
    const preview = await conformanceCall(
      harness!,
      "POST",
      "/api/grading/ministry-exports/preview",
      school.auth.admin,
      {
        template_id: template.body.id,
        academic_year_id: school.ids.year,
        term_id: school.ids.term1,
      },
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const rows = (preview.body.rows as { cells: string[] }[]).map((row) => row.cells);
    // Numbers take the template's 3 decimal places, the maximum too (as max_mark always has).
    expect(rows).toContainEqual([expect.stringContaining("Amal"), "74.791", "14.958", "20.000"]);
    expect(rows).toContainEqual([expect.stringContaining("Badr"), "59.218", "11.843", "20.000"]);
  });

  test("the year: term weights 40/60, then documents carry the same result", async () => {
    const finalYear = await approveTermTwoAndFinalizeYear(school);
    // Term 2's marks reach the family once approved.
    const marks = await get(`/api/grading/students/${school.ids.amal}/marks`, school.auth.amal);
    expect(releasedAssessments(marks).map((row) => row.name)).toContain("Exam 2");

    const detail = await get(`/api/grading/finalizations/${finalYear}`, school.auth.admin);
    const amal = (detail.results as (ResultBody["result"] & { student_id: string })[]).find(
      (row) => row.student_id === school.ids.amal,
    )!;
    expect(amal.average_percentage).toBe(81.51);
    expect(shown(amal.display)).toEqual({ text: "16.302 / 20", label: "Merit", status: "pass" });
    expect(
      amal.subjects.find((subject) => subject.subject_id === school.ids.math)!.display.text,
    ).toBe("16.625 / 20");

    const issued = await conformanceCall(
      harness!,
      "POST",
      `/api/grading/finalizations/${finalYear}/certificates`,
      school.auth.admin,
      { student_ids: [school.ids.amal] },
    );
    expect(issued.status, JSON.stringify(issued.body)).toBeLessThan(300);
    const certificateId = (issued.body.issued as string[])[0]!;
    const certificate = await get(`/api/grading/certificates/${certificateId}`, school.auth.amal);
    expectDisplaysFollowSetup(certificate);
    const content = certificate.content as {
      overall: { display: DisplayLike };
      subjects: { display?: DisplayLike }[];
    };
    expect(shown(content.overall.display)).toEqual(shown(amal.display));
    expect("class_rank" in content.overall).toBe(false);

    const transcript = await conformanceCall(
      harness!,
      "POST",
      `/api/grading/students/${school.ids.amal}/transcripts`,
      school.auth.admin,
      {},
    );
    expect(transcript.status, JSON.stringify(transcript.body)).toBeLessThan(300);
    const transcriptBody = await get(
      `/api/grading/transcripts/${transcript.body.id as string}`,
      school.auth.amal,
    );
    expectDisplaysFollowSetup(transcriptBody);
    const transcriptContent = transcriptBody.content as {
      years: { overall: { display: DisplayLike } }[];
      cumulative: { display: DisplayLike | null };
    };
    expect(shown(transcriptContent.years[0]!.overall.display)).toEqual(shown(amal.display));
    expect(transcriptContent.cumulative.display).toMatchObject({
      format: "out_of",
      text: "16.302 / 20",
    });
  });

  test("the display check itself finds nested displays and refuses a fourth decimal", () => {
    const display = (text: string) => ({
      format: "out_of",
      value: null,
      max: 20,
      percentage: null,
      decimals: 3,
      text,
      percentage_text: null,
      label: null,
      status: "none",
      tone: "neutral",
    });
    expect(collectDisplays({ a: [{ term_display: display("1 / 20") }] })).toHaveLength(1);
    expect(() => expectDisplaysFollowSetup({ display: display("14.9583 / 20") })).toThrow();
  });
});
