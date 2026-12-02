/**
 * The Excel template a school fills in to import its structure (structure-import-service.ts).
 *
 * One bilingual workbook:
 *   - "Grades", "Sections", "Subjects", "Teaching": one header row each, in the column names the
 *     import reads (structure-plan.ts STRUCTURE_COLUMNS), every header with an English and Arabic
 *     note. The Grades sheet starts with the school's existing grades, so the grade dropdowns of the
 *     other sheets offer them; the import keeps them as they are. Grade cells on the other sheets
 *     drop down the Grades sheet's names, and Teaching's subject cell the Subjects sheet's.
 *   - "Instructions": how to fill it in, in English and Arabic.
 *   - "Example": a worked example, never imported (the upload reads only the four sheets above).
 *     Its grades, sections and subjects come from the Jordanian quick setup
 *     (@studafy/grading-engine JORDAN_PRIVATE_SCHOOL), so the template stays in step with it.
 *
 * Nothing about any person is in the file: teachers are typed by email or staff number.
 * exceljs is loaded on first use, as for the student template.
 */

import { JORDAN_PRIVATE_SCHOOL } from "@studafy/grading-engine";

import { STRUCTURE_COLUMNS } from "./structure-plan";

import type { StructureSheet } from "./structure-plan";
import type { TransactionSql } from "postgres";

/** Rows the dropdowns cover: the import's 5,000-row cap plus the header. */
const LAST_ROW = 5_001;

export const STRUCTURE_SHEET_NAMES: Readonly<Record<StructureSheet, string>> = {
  grades: "Grades",
  sections: "Sections",
  subjects: "Subjects",
  teaching: "Teaching",
};

const WIDTHS: Readonly<Record<string, number>> = {
  name_en: 22,
  name_ar: 22,
  order: 10,
  grade: 20,
  section: 12,
  subject_en: 24,
  subject_ar: 24,
  code: 12,
  subject: 24,
  teacher: 32,
};

/** Header notes, English then Arabic. */
const NOTES: Readonly<Record<StructureSheet, Readonly<Record<string, string>>>> = {
  grades: {
    name_en:
      "The grade's name in English, e.g. Grade 1. Give an English or an Arabic name (or both).\n" +
      "اسم الصف بالإنجليزية، مثل Grade 1. اكتب اسمًا بالإنجليزية أو بالعربية (أو كليهما).",
    name_ar: "The grade's name in Arabic. Optional.\nاسم الصف بالعربية. اختياري.",
    order:
      "Optional. A whole number: grades are listed in this order.\n" +
      "اختياري. رقم صحيح: تُعرض الصفوف بهذا الترتيب.",
  },
  sections: {
    grade:
      "Pick from the list: a grade from the Grades sheet or one the school already has.\n" +
      "اختر من القائمة: صف من ورقة الصفوف أو صف موجود في المدرسة.",
    section: "The section's name, e.g. A.\nاسم الشعبة، مثل أ.",
  },
  subjects: {
    grade:
      "Pick from the list. One row per subject per grade.\nاختر من القائمة. صف لكل مادة في كل صف.",
    subject_en:
      "The subject's name in English. Give an English or an Arabic name (or both).\n" +
      "اسم المادة بالإنجليزية. اكتب اسمًا بالإنجليزية أو بالعربية (أو كليهما).",
    subject_ar: "The subject's name in Arabic. Optional.\nاسم المادة بالعربية. اختياري.",
    code:
      "Optional. A short code for a new subject, e.g. MATH. Made for you when left blank.\n" +
      "اختياري. رمز قصير لمادة جديدة، مثل MATH. يُنشأ تلقائيًا إذا تُرك فارغًا.",
  },
  teaching: {
    grade: "Pick from the list.\nاختر من القائمة.",
    section: "A section of that grade.\nشعبة من ذلك الصف.",
    subject: "Pick from the list: a subject the grade studies.\nاختر من القائمة: مادة يدرسها الصف.",
    teacher:
      "The teacher's email or staff number, as on their Studafy account.\n" +
      "البريد الإلكتروني للمعلم أو رقمه الوظيفي كما في حسابه على Studafy.",
  },
};

const INSTRUCTIONS: readonly string[] = [
  "How to import your school structure",
  "",
  "1. Grades: one row per grade. The grades the school already has are listed; leave them as they are.",
  "2. Sections: one row per section of each grade, in the academic year you import into.",
  "3. Subjects: one row per subject per grade. A subject studied by five grades has five rows.",
  "4. Teaching: one row per section, subject and teacher. Type the teacher's email or staff number.",
  "5. Upload the file on the Import data page. You see a preview before anything is saved.",
  "",
  "Nothing the school already has is changed: grades, sections and subjects with the same name, and",
  "teachers already assigned, are kept exactly as they are. Only what is missing is created.",
  "Keep the header rows and sheet names as they are. The Example sheet is never imported.",
  "",
  "كيف تستورد هيكل مدرستك",
  "",
  "1. الصفوف: صف واحد لكل صف دراسي. الصفوف الموجودة في المدرسة مدرجة مسبقًا؛ اتركها كما هي.",
  "2. الشعب: صف واحد لكل شعبة في كل صف، في العام الدراسي الذي تستورد إليه.",
  "3. المواد: صف واحد لكل مادة في كل صف. المادة التي تدرسها خمسة صفوف لها خمسة صفوف.",
  "4. التدريس: صف واحد لكل شعبة ومادة ومعلم. اكتب البريد الإلكتروني للمعلم أو رقمه الوظيفي.",
  "5. ارفع الملف في صفحة استيراد البيانات. سترى معاينة قبل حفظ أي شيء.",
  "",
  "لا يتغير شيء موجود في المدرسة: الصفوف والشعب والمواد ذات الأسماء نفسها، والمعلمون المسندون،",
  "تبقى كما هي تمامًا. يُنشأ فقط ما هو غير موجود.",
  "اترك صفوف العناوين وأسماء الأوراق كما هي. ورقة المثال لا تُستورد أبدًا.",
];

/** The worked example: two grades of the quick setup, two sections each, their main subjects. */
function exampleRows(): Record<StructureSheet, string[][]> {
  const grades = JORDAN_PRIVATE_SCHOOL.grades.filter((grade) => !grade.descriptive).slice(0, 2);
  const sections = JORDAN_PRIVATE_SCHOOL.sectionNames.slice(0, 2);
  const subjects = JORDAN_PRIVATE_SCHOOL.subjects.filter((subject) => subject.selected).slice(0, 3);
  const firstGrade = grades[0]!;
  const firstSection = sections[0]!;
  return {
    grades: grades.map((grade) => [grade.name.en, grade.name.ar, String(grade.sortOrder)]),
    sections: grades.flatMap((grade) => sections.map((section) => [grade.name.en, section.en])),
    subjects: grades.flatMap((grade) =>
      subjects
        .filter((subject) => subject.grades.includes(grade.key))
        .map((subject) => [grade.name.en, subject.name.en, subject.name.ar, subject.code]),
    ),
    teaching: subjects
      .filter((subject) => subject.grades.includes(firstGrade.key))
      .map((subject, index) => [
        firstGrade.name.en,
        firstSection.en,
        subject.name.en,
        index === 0 ? "teacher@example.com" : `EMP-00${index + 1}`,
      ]),
  };
}

interface ValidationTarget {
  dataValidations: { add: (address: string, validation: Record<string, unknown>) => void };
}

function columnLetter(column: number): string {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

export async function buildStructureImportTemplate(
  tx: TransactionSql,
  schoolId: string,
): Promise<Uint8Array> {
  const { default: ExcelJS } = await import("exceljs");
  const grades = await tx<{ name: string; name_ar: string | null; sort_order: number }[]>`
    SELECT name, name_ar, sort_order FROM app.grade_levels
    WHERE school_id = ${schoolId}::uuid AND archived_at IS NULL
    ORDER BY sort_order, name
  `;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Studafy";
  const sheetNames = STRUCTURE_SHEET_NAMES;
  const gradeList = `'${sheetNames.grades}'!$A$2:$A$${LAST_ROW}`;
  const subjectList = `'${sheetNames.subjects}'!$B$2:$B$${LAST_ROW}`;
  const dropdowns: Partial<Record<StructureSheet, Record<string, string>>> = {
    sections: { grade: gradeList },
    subjects: { grade: gradeList },
    teaching: { grade: gradeList, subject: subjectList },
  };

  for (const sheet of Object.keys(sheetNames) as StructureSheet[]) {
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    const worksheet = workbook.addWorksheet(sheetNames[sheet], {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    const columns = STRUCTURE_COLUMNS[sheet];
    const header = worksheet.getRow(1);
    header.values = columns.map((column) => column.key);
    header.font = { bold: true };
    header.height = 22;
    const validated = worksheet as unknown as ValidationTarget;
    columns.forEach((column, index) => {
      const number = index + 1;
      worksheet.getColumn(number).width = WIDTHS[column.key] ?? 16;
      // Text format: codes and staff numbers keep their leading zeros.
      worksheet.getColumn(number).numFmt = "@";
      const cell = header.getCell(number);
      if (column.required) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE699" } };
      }
      // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
      const note = NOTES[sheet][column.key];
      if (note) cell.note = note;
      // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
      const list = dropdowns[sheet]?.[column.key];
      if (list) {
        const letter = columnLetter(number);
        validated.dataValidations.add(`${letter}2:${letter}${LAST_ROW}`, {
          type: "list",
          allowBlank: true,
          formulae: [list],
          // A hint, not a stop: a grade the school already has may be typed in either language.
          showErrorMessage: false,
        });
      }
    });
    if (sheet === "grades") {
      grades.forEach((grade, index) => {
        worksheet.getRow(index + 2).values = [
          grade.name,
          grade.name_ar ?? "",
          String(grade.sort_order),
        ];
      });
    }
  }

  const instructions = workbook.addWorksheet("Instructions");
  instructions.getColumn(1).width = 110;
  INSTRUCTIONS.forEach((line, index) => {
    const cell = instructions.getCell(`A${index + 1}`);
    cell.value = line;
    if (index === 0 || line === INSTRUCTIONS[12]) cell.font = { bold: true, size: 14 };
  });

  const example = workbook.addWorksheet("Example");
  const examples = exampleRows();
  let line = 1;
  for (const sheet of Object.keys(sheetNames) as StructureSheet[]) {
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    example.getCell(`A${line}`).value = sheetNames[sheet];
    example.getCell(`A${line}`).font = { bold: true, size: 13 };
    line += 1;
    const header = example.getRow(line);
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    header.values = STRUCTURE_COLUMNS[sheet].map((column) => column.key);
    header.font = { bold: true };
    line += 1;
    // eslint-disable-next-line security/detect-object-injection -- closed list of sheet names
    for (const values of examples[sheet]) {
      example.getRow(line).values = values;
      line += 1;
    }
    line += 1;
  }
  [22, 22, 24, 24].forEach((width, index) => {
    example.getColumn(index + 1).width = width;
  });

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
