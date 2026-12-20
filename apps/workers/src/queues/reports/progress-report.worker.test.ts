/**
 * The progress report's term result (plan item 12): before the term is finalized it prints the
 * provisional result so far, labelled as not final in the report's language; once finalized, the
 * official result. The numbers come from @studafy/grades-reporting's familyTermResultFor, which the
 * API's setup conformance suite checks against a real database as a parent, before and after
 * finalization; these tests pin how the report prints them. The values are that suite's school:
 * out of 20, 3 decimals floored, Distinction / Merit / Pass / Below, a descriptive Art subject.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";
import { PDFDocument } from "pdf-lib";

import { renderProgressReportPdf, termResultLines } from "./progress-report.worker";

import type {
  ProgressReportRenderInput,
  ReportLanguage,
  ReportTermResult,
} from "./progress-report.worker";

type Display = ReportTermResult["display"];

const outOf20 = (
  value: number,
  percentage: number,
  label: string,
  status: Display["status"],
  provisional: boolean,
): Display => ({
  format: "out_of",
  value,
  max: 20,
  percentage,
  decimals: 3,
  text: `${value} / 20`,
  percentage_text: `${percentage}%`,
  label,
  gpa_points: null,
  status,
  passed: status === "pass",
  provisional,
  tone: status === "pass" ? "success" : "danger",
});

const descriptor = (label: string, provisional: boolean): Display => ({
  format: "descriptor",
  value: null,
  max: null,
  percentage: null,
  decimals: 3,
  text: label,
  percentage_text: null,
  label,
  gpa_points: null,
  status: "pass",
  passed: true,
  provisional,
  tone: "success",
});

/** Before term 1 is finalized: Science's sheet awaits approval, so only Math and Art count. */
const soFar: ReportTermResult = {
  provisional: true,
  display: outOf20(15.5, 77.5, "Merit", "pass", true),
  credits: 0,
  subjects: [
    { name: "Art", name_ar: "الفنون", display: descriptor("Excellent", true) },
    {
      name: "Mathematics",
      name_ar: "الرياضيات",
      display: outOf20(15.5, 77.5, "Merit", "pass", true),
    },
  ],
};

/** After term 1 is finalized: the official result over every subject. */
const finalized: ReportTermResult = {
  provisional: false,
  display: outOf20(14.958, 74.791, "Merit", "pass", false),
  credits: 0,
  subjects: [
    { name: "Art", name_ar: "الفنون", display: descriptor("Excellent", false) },
    {
      name: "Mathematics",
      name_ar: "الرياضيات",
      display: outOf20(15.5, 77.5, "Merit", "pass", false),
    },
    {
      name: "Science",
      name_ar: null,
      display: outOf20(12.5, 62.5, "Pass", "pass", false),
    },
  ],
};

const texts = (result: ReportTermResult, language: ReportLanguage) =>
  termResultLines(result, language).map((line) => line.text);

/** Drop the directional isolate marks the Arabic lines carry, to compare the words. */
const plain = (value: string) => value.replace(/[⁦-⁩]/gu, "");

describe("progress report term result before the term is finalized", () => {
  test("English: the result so far, labelled not final, with the subjects released so far", () => {
    const lines = termResultLines(soFar, "en");
    expect(lines.map((line) => line.text)).toEqual([
      "Term result: 15.5 / 20 (77.5%) — Merit — Pass | Credits: 0",
      "Result so far, not final",
      "Subject results",
      "Art: Excellent — Pass",
      "Mathematics: 15.5 / 20 (77.5%) — Merit — Pass",
    ]);
    expect(lines[1]).toEqual({ text: "Result so far, not final", bold: true, note: true });
  });

  test("Arabic: the Arabic label and names, with each value kept in reading order", () => {
    const lines = texts(soFar, "ar");
    expect(lines.map(plain)).toEqual([
      "نتيجة الفصل: 15.5 / 20 (77.5%) — Merit — ناجح | الساعات المعتمدة: 0",
      "النتيجة حتى الآن، غير نهائية",
      "نتائج المواد",
      "الفنون: Excellent — ناجح",
      "الرياضيات: 15.5 / 20 (77.5%) — Merit — ناجح",
    ]);
    // "15.5 / 20" sits in its own isolate, so a right-to-left line cannot print it as "20 / 15.5".
    expect(lines[0]).toContain("⁨15.5 / 20 (77.5%)⁩");
  });

  test("bilingual: every line in English, then in Arabic", () => {
    const lines = texts(soFar, "bilingual").map(plain);
    expect(lines.slice(0, 4)).toEqual([
      "Term result: 15.5 / 20 (77.5%) — Merit — Pass | Credits: 0",
      "نتيجة الفصل: 15.5 / 20 (77.5%) — Merit — ناجح | الساعات المعتمدة: 0",
      "Result so far, not final",
      "النتيجة حتى الآن، غير نهائية",
    ]);
    expect(lines).toHaveLength(10);
  });

  test("nothing released yet: said so, still labelled not final, no subjects", () => {
    const nothing: ReportTermResult = {
      provisional: true,
      display: {
        ...outOf20(0, 0, "", "incomplete", true),
        value: null,
        percentage: null,
        text: null,
        percentage_text: null,
        label: null,
        passed: null,
        tone: "neutral",
      },
      credits: 0,
      subjects: [],
    };
    expect(texts(nothing, "en")).toEqual([
      "Term result: No marks released yet | Credits: 0",
      "Result so far, not final",
    ]);
    expect(texts(nothing, "ar").map(plain)).toEqual([
      "نتيجة الفصل: لم تُعتمد أي درجات بعد | الساعات المعتمدة: 0",
      "النتيجة حتى الآن، غير نهائية",
    ]);
  });
});

describe("progress report term result once the term is finalized", () => {
  test("the official result and every subject, with no 'so far' label", () => {
    const lines = texts(finalized, "en");
    expect(lines).toEqual([
      "Term result: 14.958 / 20 (74.791%) — Merit — Pass | Credits: 0",
      "Subject results",
      "Art: Excellent — Pass",
      "Mathematics: 15.5 / 20 (77.5%) — Merit — Pass",
      "Science: 12.5 / 20 (62.5%) — Pass — Pass",
    ]);
    expect(termResultLines(finalized, "bilingual").some((line) => line.note)).toBe(false);
  });

  test("Arabic falls back to the English subject name when the school keeps no Arabic one", () => {
    expect(texts(finalized, "ar").map(plain).at(-1)).toBe(
      "Science: 12.5 / 20 (62.5%) — Pass — ناجح",
    );
  });
});

describe("renderProgressReportPdf with a setup term result", () => {
  const base: ProgressReportRenderInput = {
    generatedAt: new Date("2026-12-10T08:00:00.000Z"),
    student: { studentId: "s-1", studentName: "Amal Haddad", admissionNumber: "A-001" },
    term: { termId: "t-1", termName: "Term 1", startsOn: "2026-09-01", endsOn: "2026-12-20" },
    grades: [],
    termSummary: { term_average_percentage: null, term_gpa: null, total_credits: 0 },
    attendance: {
      summary: {
        totals: {
          total_records: 0,
          present_count: 0,
          absent_count: 0,
          late_count: 0,
          excused_count: 0,
          present_percent: 0,
          absent_percent: 0,
          late_percent: 0,
          excused_percent: 0,
        },
        items: [],
        total_groups: 0,
      },
      trends: [],
    },
    comments: [],
    sections: { attendance: false, comments: false },
  };

  for (const [name, result] of [
    ["provisional", soFar],
    ["finalized", finalized],
  ] as const) {
    for (const language of ["en", "ar", "bilingual"] as const) {
      test(`${name}, ${language}: renders a valid PDF`, async () => {
        const bytes = await renderProgressReportPdf({
          ...base,
          termSummary: { ...base.termSummary, setup_result: result },
          language,
        });
        const document = await PDFDocument.load(bytes);
        expect(document.getPageCount()).toBe(1);
        expect(document.getTitle()).toBe("Studafy Progress Report");
      });
    }
  }
});

describe("renderProgressReportPdf with the school's letterhead", () => {
  const png = Uint8Array.from(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const base: ProgressReportRenderInput = {
    generatedAt: new Date("2026-12-10T08:00:00.000Z"),
    student: { studentId: "s-1", studentName: "Amal Haddad", admissionNumber: "A-001" },
    term: { termId: "t-1", termName: "Term 1", startsOn: "2026-09-01", endsOn: "2026-12-20" },
    grades: [],
    termSummary: { term_average_percentage: null, term_gpa: null, total_credits: 0 },
    attendance: {
      summary: {
        totals: {
          total_records: 0,
          present_count: 0,
          absent_count: 0,
          late_count: 0,
          excused_count: 0,
          present_percent: 0,
          absent_percent: 0,
          late_percent: 0,
          excused_percent: 0,
        },
        items: [],
        total_groups: 0,
      },
      trends: [],
    },
    comments: [],
    sections: { attendance: false, comments: false },
  };
  const images = (bytes: Uint8Array) =>
    Buffer.from(bytes).toString("latin1").split("/Subtype /Image").length - 1;

  test("draws the logo above both names and the address on a bilingual report", async () => {
    const plain = await renderProgressReportPdf({ ...base, language: "bilingual" });
    expect(images(plain)).toBe(0);
    const bytes = await renderProgressReportPdf({
      ...base,
      language: "bilingual",
      letterhead: {
        names: ["Al Noor School", "مدرسة النور"],
        contact: "Khalda, Amman - +962 6 555 0100",
        logo: { format: "png", bytes: png },
      },
    });
    expect(images(bytes)).toBeGreaterThan(0);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  test("a logo pdf-lib cannot read is left off; the report still renders", async () => {
    const bytes = await renderProgressReportPdf({
      ...base,
      language: "ar",
      letterhead: {
        names: ["مدرسة النور"],
        contact: null,
        logo: { format: "jpeg", bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0x00]) },
      },
    });
    expect(images(bytes)).toBe(0);
    expect((await PDFDocument.load(bytes)).getTitle()).toBe("Studafy Progress Report");
  });
});
