// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { planMarksImport } from "./marks-import-plan";
import {
  assertXlsxWithinLimits,
  buildMarksTemplate,
  cellFromText,
  InvalidWorkbookError,
  readMarksWorkbook,
  statusOfCode,
} from "./marks-import-workbook";

import type { MarkRow, RosterStudent } from "./engine-config";
import type { PlanAssessment, PlanScope } from "./marks-import-plan";
import type { MarksTemplateInput, ReadWorkbook } from "./marks-import-workbook";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const S3 = "33333333-3333-4333-8333-333333333333";
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const QUIZ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EXAM = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SECTION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SUBJECT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const TERM = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function template(language: "en" | "ar"): MarksTemplateInput {
  return {
    language,
    sectionId: SECTION,
    subjectId: SUBJECT,
    termId: TERM,
    title: "Grade 7 · 7A · Mathematics · Term 1",
    descriptive: false,
    descriptorLabels: [],
    assessments: [
      { id: QUIZ, header: "Quiz 1 (/20)", max_marks: 20, locked: false },
      { id: EXAM, header: "Exam 1 (/40)", max_marks: 40, locked: true },
    ],
    students: [
      {
        student_id: S1,
        admission_number: "A-1",
        name: "Amal Conf",
        exempt: false,
        values: new Map<string, number | string>([
          [QUIZ, 17],
          [EXAM, "ABS"],
        ]),
      },
      {
        student_id: S2,
        admission_number: "A-2",
        name: "Badr Conf",
        exempt: false,
        values: new Map(),
      },
    ],
    generatedAt: new Date("2026-12-10T08:00:00Z"),
  };
}

describe("the marks template", () => {
  test("reads back: metadata, headers and prefilled marks", async () => {
    const file = await readMarksWorkbook(await buildMarksTemplate(template("en")));
    expect(file.meta).toMatchObject({
      kind: "studafy.marks-import",
      version: "1",
      sectionId: SECTION,
      subjectId: SUBJECT,
      termId: TERM,
    });
    expect(file.meta!.assessments).toEqual([
      { id: QUIZ, header: "Quiz 1 (/20)", max_marks: 20 },
      { id: EXAM, header: "Exam 1 (/40)", max_marks: 40 },
    ]);
    expect(file.columns.map((column) => column.header)).toEqual([
      "Student ID (do not change)",
      "Admission no.",
      "Student",
      "Quiz 1 (/20)",
      "Exam 1 (/40)",
    ]);
    expect(file.rows.map((row) => row.row)).toEqual([2, 3]);
    expect(file.rows[0]!.cells.get(1)).toEqual({ kind: "text", value: S1 });
    expect(file.rows[0]!.cells.get(4)).toEqual({ kind: "number", value: 17 });
    expect(file.rows[0]!.cells.get(5)).toEqual({ kind: "text", value: "ABS" });
  });

  test("an Arabic template is right-to-left with a hidden id column and a codes sheet", async () => {
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const bytes = await buildMarksTemplate(template("ar"));
    await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
    const marks = workbook.getWorksheet("العلامات")!;
    expect(marks.views[0]?.rightToLeft).toBe(true);
    expect(marks.getColumn(1).hidden).toBe(true);
    expect(marks.getRow(1).getCell(2).value).toBe("الرقم المدرسي");
    const codes = workbook.getWorksheet("الرموز")!;
    const listed: string[] = [];
    codes.eachRow((row, index) => {
      if (index > 1) listed.push(String(row.getCell(1).value));
    });
    expect(listed).toEqual(expect.arrayContaining(["غ", "ABS", "EXC", "NA", "معذور"]));
    expect(workbook.getWorksheet("studafy")!.state).toBe("veryHidden");
  });
});

describe("reading cells", () => {
  test("numbers in Arabic digits or with a decimal comma; codes in either language", () => {
    expect(cellFromText("17,5")).toEqual({ kind: "number", value: 17.5 });
    expect(cellFromText("١٨٫٥")).toEqual({ kind: "number", value: 18.5 });
    expect(cellFromText(" 12 ")).toEqual({ kind: "number", value: 12 });
    expect(cellFromText("1e3")).toEqual({ kind: "text", value: "1e3" });
    expect(cellFromText("")).toEqual({ kind: "blank" });
    expect(statusOfCode("abs")).toBe("absent");
    expect(statusOfCode("غ")).toBe("absent");
    expect(statusOfCode("N/A")).toBe("not_applicable");
    expect(statusOfCode("maybe")).toBeNull();
  });

  test("a file that is no zip is refused before it is unpacked", () => {
    expect(() => assertXlsxWithinLimits(new TextEncoder().encode("name,mark\nAmal,17"))).toThrow(
      InvalidWorkbookError,
    );
  });
});

const roster: RosterStudent[] = [
  {
    student_id: S1,
    first_name: "Amal",
    last_name: "Conf",
    admission_number: "A-1",
    status: "enrolled",
  },
  {
    student_id: S2,
    first_name: "Badr",
    last_name: "Conf",
    admission_number: "A-2",
    status: "enrolled",
  },
  {
    student_id: S3,
    first_name: "Dina",
    last_name: "Conf",
    admission_number: "A-3",
    status: "exempt",
  },
];

const mark = (
  assessment: string,
  student: string,
  score: number | null,
  status = "graded",
): MarkRow => ({
  id: `${assessment.slice(0, 8)}-0000-4000-8000-${student.slice(0, 12)}`,
  assessment_id: assessment,
  student_id: student,
  attempt: 1,
  status: status as MarkRow["status"],
  score: score === null ? null : String(score),
  descriptor_id: null,
  remarks: "kept remark",
  updated_at: new Date("2026-12-01T10:00:00Z"),
});

const assessments = (lockExam = false): PlanAssessment[] => [
  { id: QUIZ, name: "Quiz 1", term_id: TERM, max_marks: 20, header: "Quiz 1 (/20)", lock: null },
  {
    id: EXAM,
    name: "Exam 1",
    term_id: TERM,
    max_marks: 40,
    header: "Exam 1 (/40)",
    lock: lockExam
      ? { kind: "sheet", status: "submitted", period: { en: "Term 1", ar: "الفصل 1" } }
      : null,
  },
];

function scope(overrides: Partial<PlanScope> = {}): PlanScope {
  return {
    descriptive: false,
    descriptors: [],
    assessments: assessments(),
    identityHeaders: new Map([
      ["student_id", "Student ID (do not change)"],
      ["admission_number", "Admission no."],
      ["name", "Student"],
    ]),
    roster,
    marks: [mark(QUIZ, S1, 17), mark(EXAM, S1, 30)],
    others: { byId: new Map([[OUTSIDER, "Carim Conf"]]), byAdmission: new Map() },
    ...overrides,
  };
}

type Cell = string | number | null;
function file(rows: Cell[][], extraHeaders: string[] = []): ReadWorkbook {
  const headers = [
    "Student ID (do not change)",
    "Admission no.",
    "Student",
    "Quiz 1 (/20)",
    "Exam 1 (/40)",
    ...extraHeaders,
  ];
  return {
    meta: null,
    columns: headers.map((header, index) => ({
      column: index + 1,
      letter: String.fromCharCode(65 + index),
      header,
    })),
    rows: rows.map((values, index) => ({
      row: index + 2,
      cells: new Map(
        values.flatMap((value, column) =>
          value === null
            ? []
            : [
                [
                  column + 1,
                  typeof value === "number"
                    ? { kind: "number" as const, value }
                    : cellFromText(value),
                ],
              ],
        ),
      ),
    })),
  };
}

describe("the preview", () => {
  test("blank cells keep the mark, equal cells are unchanged, changes keep remarks", () => {
    const plan = planMarksImport(
      file([
        [S1, "A-1", "Amal Conf", 18, null],
        [S2, "A-2", "Badr Conf", "abs", 25],
      ]),
      scope(),
    );
    expect(plan.preview.issues).toEqual([]);
    expect(plan.preview.counts).toEqual({
      rows: 2,
      students_with_changes: 2,
      changes: 3,
      unchanged: 0,
      errors: 0,
    });
    expect(plan.entries).toContainEqual({
      assessment_id: QUIZ,
      student_id: S1,
      attempt: 1,
      status: "graded",
      score: 18,
      descriptor_id: null,
      remarks: "kept remark",
      expected_updated_at: "2026-12-01T10:00:00.000Z",
    });
    // Amal's exam (30) is blank in the file: not touched.
    expect(plan.entries.some((e) => e.assessment_id === EXAM && e.student_id === S1)).toBe(false);
    expect(plan.preview.students[0]!.changes[0]).toMatchObject({
      cell: "D2",
      old_score: 17,
      old_text: "17",
      new_score: 18,
      new_text: "18",
    });
    expect(plan.preview.students[1]!.changes[0]).toMatchObject({
      old_status: null,
      new_status: "absent",
      new_text: "ABS",
    });
  });

  test("an unchanged cell in a locked column is fine; a changed one is refused", () => {
    const plan = planMarksImport(
      file([
        [S1, "A-1", "Amal Conf", null, 30],
        [S2, "A-2", "Badr Conf", null, 20],
      ]),
      scope({ assessments: assessments(true) }),
    );
    expect(plan.preview.counts.unchanged).toBe(1);
    expect(plan.entries).toEqual([]);
    expect(plan.preview.issues.map((issue) => [issue.code, issue.cell])).toEqual([
      ["sheet_locked", "E3"],
    ]);
    expect(plan.preview.issues[0]!.message_en).toContain("Term 1 mark sheet is submitted");
    expect(plan.preview.issues[0]!.message_ar).toContain("الفصل 1");
  });

  test("every cell and row error, with its row and column", () => {
    const plan = planMarksImport(
      file(
        [
          [S1, "A-1", "Amal Conf", 21, -1],
          [S2, "A-2", "Badr Conf", "lots", 12.345],
          [OUTSIDER, "C-1", "Carim Conf", 10, null],
          [null, "Z-9", "Nobody", 10, null],
          [S1, "A-1", "Amal again", 5, null],
          [S3, "A-3", "Dina Conf", 5, null],
          [S2, "A-2", "Badr Conf", null, null, "note"],
        ],
        ["Bonus"],
      ),
      scope(),
    );
    expect(plan.preview.issues.map((issue) => [issue.code, issue.row, issue.column])).toEqual([
      ["unknown_column", 1, "F"],
      ["score_above_max", 2, "D"],
      ["score_below_zero", 2, "E"],
      ["invalid_value", 3, "D"],
      ["too_many_decimals", 3, "E"],
      ["student_not_in_section", 4, null],
      ["unknown_student", 5, null],
      ["duplicate_student", 6, null],
      ["student_exempt", 7, null],
      ["duplicate_student", 8, null],
    ]);
    expect(plan.preview.issues[1]!.message_en).toBe(
      "D2: 21 is above the maximum of 20 for Quiz 1.",
    );
    expect(plan.preview.issues[1]!.message_ar).toBe("D2: 21 أعلى من العلامة القصوى 20 في Quiz 1.");
    expect(plan.preview.issues[5]!.message_en).toBe("Row 4: Carim Conf is not in this section.");
    expect(plan.preview.counts.errors).toBe(10);
  });

  test("a row without its hidden id is matched by admission number", () => {
    const plan = planMarksImport(file([[null, "a-2", "Badr", 11, null]]), scope());
    expect(plan.preview.issues).toEqual([]);
    expect(plan.entries[0]).toMatchObject({ student_id: S2, score: 11 });
  });

  test("a descriptive subject takes descriptor labels and codes", () => {
    const plan = planMarksImport(file([[S2, "A-2", "Badr", "excellent", "Great"]]), {
      ...scope({ marks: [] }),
      descriptive: true,
      descriptors: [{ id: QUIZ.replace("a", "f"), label: "Excellent" }],
    });
    expect(plan.entries[0]).toMatchObject({
      status: "graded",
      score: null,
      descriptor_id: QUIZ.replace("a", "f"),
    });
    expect(plan.preview.issues.map((issue) => issue.code)).toEqual(["invalid_value"]);
    expect(plan.preview.issues[0]!.message_en).toContain("is not a descriptor");
  });
});
