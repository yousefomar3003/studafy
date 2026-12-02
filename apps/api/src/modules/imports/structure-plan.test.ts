// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import { planStructureImport, readStructureSheets } from "./structure-plan";

import type { PlannedStructureRow, StructureSheet, StructureSnapshot } from "./structure-plan";

const GRADE_1 = "00000000-0000-4000-8000-000000000001";
const GRADE_OLD = "00000000-0000-4000-8000-000000000002";
const SECTION_1A = "00000000-0000-4000-8000-000000000011";
const MATH = "00000000-0000-4000-8000-000000000021";
const TEACHER = "00000000-0000-4000-8000-000000000031";
const GONE = "00000000-0000-4000-8000-000000000032";
const OTHER = "00000000-0000-4000-8000-000000000033";

function snapshot(overrides: Partial<StructureSnapshot> = {}): StructureSnapshot {
  return {
    grades: [
      { id: GRADE_1, name: "Grade 1", name_ar: "الصف الأول", sort_order: 3, archived: false },
      { id: GRADE_OLD, name: "Grade 0", name_ar: null, sort_order: 1, archived: true },
    ],
    sections: [
      { id: SECTION_1A, grade_level_id: GRADE_1, name: "A", name_ar: "أ", archived: false },
    ],
    subjects: [{ id: MATH, code: "MATH", name: "Mathematics", name_ar: "الرياضيات" }],
    gradeConfigs: [{ grade_level_id: GRADE_1, subject_id: MATH }],
    sectionConfigs: [],
    programs: [GRADE_1],
    teachers: [
      { id: TEACHER, email: "t@school.test", employee_number: "EMP-1", name: "Tala", active: true },
      {
        id: GONE,
        email: "gone@school.test",
        employee_number: "EMP-2",
        name: "Gone",
        active: false,
      },
      { id: OTHER, email: "o@school.test", employee_number: "EMP-3", name: "Omar", active: true },
    ],
    assignments: [],
    ...overrides,
  };
}

function plan(
  sheets: Partial<Record<StructureSheet, string>>,
  base: StructureSnapshot = snapshot(),
): PlannedStructureRow[] {
  return planStructureImport(readStructureSheets(sheets).rows, base);
}

const row = (rows: PlannedStructureRow[], sheet: StructureSheet, line: number) =>
  rows.find((candidate) => candidate.sheet === sheet && candidate.line_number === line)!;

describe("readStructureSheets", () => {
  test("finds columns by name in any order, skips blank lines, keeps sheet line numbers", () => {
    const { rows, issues } = readStructureSheets({
      sections: "section,Grade,notes\nA,Grade 1,x\n,,\nB,Grade 1,\n",
    });
    expect(issues).toEqual([]);
    expect(rows).toEqual([
      { sheet: "sections", line_number: 2, source: { grade: "Grade 1", section: "A" } },
      { sheet: "sections", line_number: 4, source: { grade: "Grade 1", section: "B" } },
    ]);
  });

  test("reports a missing required column on the header line", () => {
    const { rows, issues } = readStructureSheets({ teaching: "grade,section,subject\nG,A,M\n" });
    expect(rows).toEqual([]);
    expect(issues).toEqual([
      { sheet: "teaching", line_number: 1, issue: "missing_column", columns: ["teacher"] },
    ]);
  });

  test("accepts Arabic headers", () => {
    const { rows } = readStructureSheets({ sections: "الصف,الشعبة\nالصف الأول,ب\n" });
    expect(rows[0]!.source).toEqual({ grade: "الصف الأول", section: "ب" });
  });
});

describe("planStructureImport", () => {
  test("an existing grade matched by its Arabic name is kept, not renamed", () => {
    const rows = plan({ grades: "name_en,name_ar,order\nFirst Grade,الصف الأول,9\nGrade 2,,\n" });
    expect(row(rows, "grades", 2)).toMatchObject({
      action: "exists",
      apply: null,
      parsed: { grade_level_id: GRADE_1 },
    });
    expect(row(rows, "grades", 3)).toMatchObject({
      action: "create",
      // After the school's highest sort order.
      apply: { sheet: "grades", name: "Grade 2", name_ar: null, sort_order: 4 },
    });
  });

  test("errors: duplicate, archived, missing value, bad order, conflicting names", () => {
    const rows = plan({
      grades:
        "name_en,name_ar,order\nGrade 5,,\ngrade 5,,\nGrade 0,,\n,,7\nGrade 6,,x\nGrade 1,Grade 0,\n",
    });
    expect(row(rows, "grades", 2).action).toBe("create");
    expect(row(rows, "grades", 3).issue).toBe("duplicate_in_file");
    expect(row(rows, "grades", 4).issue).toBe("grade_archived");
    expect(row(rows, "grades", 5).issue).toBe("missing_value");
    expect(row(rows, "grades", 6).issue).toBe("invalid_order");
    // Grade 0 was already named on line 4.
    expect(row(rows, "grades", 7).issue).toBe("duplicate_in_file");
    // English and Arabic names that are two different grades of the school.
    const conflict = plan({ grades: "name_en,name_ar\nGrade 1,Grade 0\n" });
    expect(row(conflict, "grades", 2).issue).toBe("name_conflict");
  });

  test("sections resolve grades from the school or the file; unknown grades are errors", () => {
    const rows = plan({
      grades: "name_en\nGrade 2\n",
      sections: "grade,section\nGrade 1,a\nGrade 1,B\nGrade 2,A\nGrade 9,A\nGrade 1,B\n",
    });
    expect(row(rows, "sections", 2)).toMatchObject({
      action: "exists",
      parsed: { section_id: SECTION_1A },
    });
    expect(row(rows, "sections", 3)).toMatchObject({
      action: "create",
      apply: { grade: `db:${GRADE_1}`, name: "B" },
    });
    expect(row(rows, "sections", 4)).toMatchObject({
      action: "create",
      apply: { grade: "new:grades:2", name: "A" },
    });
    expect(row(rows, "sections", 5).issue).toBe("unknown_grade");
    expect(row(rows, "sections", 6).issue).toBe("duplicate_in_file");
  });

  test("a section of a grade whose row failed reports its own error", () => {
    const rows = plan({
      grades: "name_en,order\nGrade 2,-1\n",
      sections: "grade,section\nGrade 2,A\n",
    });
    expect(row(rows, "grades", 2).issue).toBe("invalid_order");
    expect(row(rows, "sections", 2).issue).toBe("unknown_grade");
  });

  test("subjects: existing config kept, existing subject reused without its code, new ones coded", () => {
    const rows = plan({
      grades: "name_en\nGrade 2\n",
      subjects:
        "grade,subject_en,subject_ar,code\n" +
        "Grade 1,Maths,الرياضيات,NEW\n" +
        "Grade 2,Mathematics,,\n" +
        "Grade 2,Music,,\n" +
        "Grade 1,Music,الموسيقى,\n" +
        "Grade 1,Art,,MATH\n" +
        "Grade 1,,,\n",
    });
    expect(row(rows, "subjects", 2)).toMatchObject({ action: "exists", parsed: { code: "MATH" } });
    expect(row(rows, "subjects", 3)).toMatchObject({
      action: "create",
      parsed: { subject_exists: true, creates_program: true },
      apply: { subject: `db:${MATH}`, new_subject: null },
    });
    expect(row(rows, "subjects", 4)).toMatchObject({
      action: "create",
      parsed: { code: "MUSI", subject_exists: false },
      apply: { new_subject: { key: "new:subjects:4", code: "MUSI", name: "Music" } },
    });
    // The same new subject for another grade: created once, by the first row.
    expect(row(rows, "subjects", 5)).toMatchObject({
      action: "create",
      parsed: { creates_program: false },
      apply: { subject: "new:subjects:4", new_subject: null },
    });
    expect(row(rows, "subjects", 6).issue).toBe("code_in_use");
    expect(row(rows, "subjects", 7).issue).toBe("missing_value");
  });

  test("teaching: matches teachers by email or staff number and checks the grade takes the subject", () => {
    const rows = plan(
      {
        subjects: "grade,subject_en\nGrade 1,Science\n",
        teaching:
          "grade,section,subject,teacher\n" +
          "Grade 1,A,Mathematics,T@School.test\n" +
          "Grade 1,A,Science,emp-1\n" +
          "Grade 1,A,History,EMP-1\n" +
          "Grade 1,Z,Mathematics,EMP-1\n" +
          "Grade 1,A,Mathematics,nobody@school.test\n" +
          "Grade 1,A,Mathematics,EMP-2\n" +
          "Grade 1,A,Mathematics,EMP-3\n" +
          "Grade 1,A,Mathematics,t@school.test\n",
      },
      snapshot({
        assignments: [{ section_id: SECTION_1A, subject_id: MATH, teacher_id: TEACHER }],
      }),
    );
    expect(row(rows, "teaching", 2)).toMatchObject({
      action: "exists",
      parsed: { teacher_name: "Tala" },
    });
    expect(row(rows, "teaching", 3)).toMatchObject({
      action: "create",
      apply: { section: `db:${SECTION_1A}`, subject: "new:subjects:2", teacher_id: TEACHER },
    });
    expect(row(rows, "teaching", 4).issue).toBe("unknown_subject");
    expect(row(rows, "teaching", 5).issue).toBe("unknown_section");
    expect(row(rows, "teaching", 6).issue).toBe("unknown_teacher");
    expect(row(rows, "teaching", 7).issue).toBe("teacher_inactive");
    // A second teacher is added alongside the existing one, never instead of them.
    expect(row(rows, "teaching", 8)).toMatchObject({
      action: "create",
      parsed: { adds_co_teacher: true },
    });
    expect(row(rows, "teaching", 9).issue).toBe("duplicate_in_file");
  });

  test("a section that opted out of a subject cannot be given a teacher for it", () => {
    const rows = plan(
      { teaching: "grade,section,subject,teacher\nGrade 1,A,Mathematics,EMP-1\n" },
      snapshot({ sectionConfigs: [{ section_id: SECTION_1A, subject_id: MATH, excluded: true }] }),
    );
    expect(row(rows, "teaching", 2).issue).toBe("subject_not_in_grade");
  });

  test("re-planning a structure that now exists creates nothing", () => {
    const rows = plan(
      {
        grades: "name_en\nGrade 1\n",
        sections: "grade,section\nGrade 1,A\n",
        subjects: "grade,subject_en\nGrade 1,Mathematics\n",
        teaching: "grade,section,subject,teacher\nGrade 1,A,Mathematics,EMP-1\n",
      },
      snapshot({
        assignments: [{ section_id: SECTION_1A, subject_id: MATH, teacher_id: TEACHER }],
      }),
    );
    expect(rows.map((r) => r.action)).toEqual(["exists", "exists", "exists", "exists"]);
  });

  test("a grade or subject kept by its Arabic name is found by the file's English name too", () => {
    const rows = plan({
      grades: "name_en,name_ar\nFirst Grade,الصف الأول\n",
      sections: "grade,section\nFirst Grade,A\n",
      subjects: "grade,subject_en,subject_ar\nFirst Grade,Maths,الرياضيات\nFirst Grade,Maths,\n",
      teaching: "grade,section,subject,teacher\nFirst Grade,A,Maths,EMP-1\n",
    });
    expect(row(rows, "grades", 2).action).toBe("exists");
    expect(row(rows, "sections", 2).action).toBe("exists");
    expect(row(rows, "subjects", 2).action).toBe("exists");
    // The same subject named again for the same grade.
    expect(row(rows, "subjects", 3).issue).toBe("duplicate_in_file");
    expect(row(rows, "teaching", 2)).toMatchObject({
      action: "create",
      apply: { section: `db:${SECTION_1A}`, subject: `db:${MATH}` },
    });
  });
});
