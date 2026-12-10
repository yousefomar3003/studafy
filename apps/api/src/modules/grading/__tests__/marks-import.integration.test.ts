/**
 * Import marks from Excel (000282) over HTTP, on the setup conformance school
 * (setup-conformance-fixture.ts): template, upload -> preview, confirm.
 *
 *   7A Mathematics: every sheet submitted or approved (term 1 approved): locked.
 *   7B Mathematics: Carim's term 1 sheet submitted; term 2 open and empty.
 *   7B Science: open and empty (the tests enter and import Carim's marks there).
 *
 *   TEST_DATABASE_URL=postgres://... bun test src/modules/grading/__tests__/marks-import.integration.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  authenticatedRequest,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../../../../tests/harness";
import { withTenantTx } from "../../../db/tenant-tx";
import { createTeacherAssignment } from "../config-service";
import { readMarksWorkbook } from "../marks-import-workbook";
import { submitAssessmentRelease } from "../marks-service";

import { conformanceCall, seedConformanceSchool } from "./setup-conformance-fixture";

import type { ConformanceSchool } from "./setup-conformance-fixture";
import type { TestApp, TestAuthContext, TestDatabase } from "../../../../tests/harness";
import type { Worksheet } from "exceljs";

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

const base = (sectionId: string, subjectId: string) =>
  `/api/grading/sections/${sectionId}/subjects/${subjectId}`;

async function template(
  sectionId: string,
  subjectId: string,
  auth: TestAuthContext,
  query = "",
): Promise<{ status: number; bytes: Uint8Array; headers: Headers }> {
  const response = await authenticatedRequest(
    harness!,
    "GET",
    `${base(sectionId, subjectId)}/mark-imports/template${query}`,
    auth,
  );
  return {
    status: response.status,
    bytes: new Uint8Array(await response.arrayBuffer()),
    headers: response.headers,
  };
}

/** The template with `edit` applied to its marks sheet (the first sheet). */
async function edited(bytes: Uint8Array, edit: (sheet: Worksheet) => void): Promise<Uint8Array> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
  edit(workbook.worksheets[0]!);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

const upload = (sectionId: string, subjectId: string, auth: TestAuthContext, bytes: Uint8Array) =>
  conformanceCall(harness!, "POST", `${base(sectionId, subjectId)}/mark-imports`, auth, {
    file_name: "marks.xlsx",
    content_base64: Buffer.from(bytes).toString("base64"),
  });

const confirm = (sectionId: string, subjectId: string, auth: TestAuthContext, importId: string) =>
  conformanceCall(
    harness!,
    "POST",
    `${base(sectionId, subjectId)}/mark-imports/${importId}/confirm`,
    auth,
  );

const put = (sectionId: string, subjectId: string, auth: TestAuthContext, entries: unknown[]) =>
  conformanceCall(harness!, "PUT", `${base(sectionId, subjectId)}/marks`, auth, { entries });

async function marksOf(studentId: string, assessmentId: string) {
  return db.sql<{ status: string; score: string | null; remarks: string | null }[]>`
    SELECT status, score, remarks FROM app.student_marks
    WHERE student_id = ${studentId}::uuid AND assessment_id = ${assessmentId}::uuid
  `;
}

async function markAudits() {
  return db.sql<{ new_values: Record<string, unknown>; old_values: Record<string, unknown> }[]>`
    SELECT old_values, new_values FROM app.audit_logs
    WHERE school_id = ${school.tenant.schoolId}::uuid AND target_table = 'student_marks'
    ORDER BY created_at, id
  `;
}

interface Preview {
  id: string;
  status: string;
  can_confirm: boolean;
  saved_count: number | null;
  counts: Record<string, number>;
  students: { student_id: string; changes: Record<string, unknown>[] }[];
  issues: {
    code: string;
    row: number;
    column: string | null;
    message_en: string;
    message_ar: string;
  }[];
}

/** The marks sheet's row of a student (by the hidden id column). */
function rowOf(sheet: Worksheet, studentId: string): number {
  let found = 0;
  sheet.eachRow((row, index) => {
    if (row.getCell(1).value === studentId) found = index;
  });
  if (!found) throw new Error(`no row for ${studentId}`);
  return found;
}

describeDb("import marks from Excel", () => {
  test("the template: roster, one column per assessment with its maximum, marks prefilled", async () => {
    const { ids, auth } = school;
    const english = await template(
      ids.section7a,
      ids.math,
      auth.admin,
      `?term_id=${ids.term1}&lang=en`,
    );
    expect(english.status).toBe(200);
    expect(english.headers.get("Content-Disposition")).toContain(".xlsx");
    const file = await readMarksWorkbook(english.bytes);
    expect(file.meta).toMatchObject({
      kind: "studafy.marks-import",
      version: "1",
      sectionId: ids.section7a,
      subjectId: ids.math,
      termId: ids.term1,
    });
    expect(file.columns.map((column) => column.header)).toEqual([
      "Student ID (do not change)",
      "Admission no.",
      "Student",
      "Exam 1 (/40)",
      "Quiz 1 (/20)",
    ]);
    const amal = file.rows.find((row) => {
      const id = row.cells.get(1);
      return id?.kind === "text" && id.value === ids.amal;
    })!;
    expect(amal.cells.get(3)).toEqual({ kind: "text", value: "Amal Conf" });
    expect(amal.cells.get(4)).toEqual({ kind: "number", value: 30 });
    expect(amal.cells.get(5)).toEqual({ kind: "number", value: 17 });
    expect(file.rows).toHaveLength(2);

    // Arabic, the whole subject: every term's assessments, each header naming its term.
    const arabic = await template(ids.section7a, ids.math, auth.admin, "?lang=ar");
    const whole = await readMarksWorkbook(arabic.bytes);
    expect(whole.meta!.termId).toBeNull();
    expect(whole.columns.slice(1, 3).map((column) => column.header)).toEqual([
      "الرقم المدرسي",
      "الطالب",
    ]);
    expect(whole.columns.slice(3).map((column) => column.header)).toHaveLength(4);
    expect(whole.columns[3]!.header).toContain("(من 40)");
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(arabic.bytes.buffer as ArrayBuffer);
    expect(workbook.worksheets[0]!.views[0]?.rightToLeft).toBe(true);
    // Accept-Language picks the language when lang is not given.
    const byHeader = await authenticatedRequest(
      harness!,
      "GET",
      `${base(ids.section7a, ids.math)}/mark-imports/template`,
      auth.admin,
      { headers: { "Accept-Language": "ar" } },
    );
    const read = await readMarksWorkbook(new Uint8Array(await byHeader.arrayBuffer()));
    expect(read.columns[2]!.header).toBe("الطالب");
  });

  test("permission scope: exactly who may type the marks", async () => {
    const { ids, auth } = school;
    // The teacher teaches 7A Mathematics only.
    expect(
      (await template(ids.section7a, ids.math, auth.teacher, `?term_id=${ids.term1}`)).status,
    ).toBe(200);
    expect((await template(ids.section7b, ids.math, auth.teacher)).status).toBe(403);
    expect((await template(ids.section7a, ids.math, auth.amal)).status).toBe(403);
    expect((await template(ids.section7a, ids.math, auth.parent)).status).toBe(403);
    const own = await template(ids.section7a, ids.math, auth.admin, `?term_id=${ids.term1}`);
    expect((await upload(ids.section7b, ids.math, auth.teacher, own.bytes)).status).toBe(403);

    // Assigned to 7B Mathematics, the teacher imports Carim's term 2 marks.
    const adminId = school.tenant.users.ORG_ADMIN.id;
    await withTenantTx(school.client, { schoolId: school.tenant.schoolId, userId: adminId }, (tx) =>
      createTeacherAssignment(tx, school.tenant.schoolId, {
        section_id: ids.section7b,
        subject_id: ids.math,
        teacher_id: school.tenant.teachers[0]!.id,
      }),
    );
    const term2 = await template(ids.section7b, ids.math, auth.teacher, `?term_id=${ids.term2}`);
    expect(term2.status).toBe(200);
    const filled = await edited(term2.bytes, (sheet) => {
      const row = rowOf(sheet, ids.carim);
      sheet.getRow(row).getCell(4).value = 33;
      sheet.getRow(row).getCell(5).value = 15;
    });
    const preview = await upload(ids.section7b, ids.math, auth.teacher, filled);
    expect(preview.status, JSON.stringify(preview.body)).toBe(201);
    const body = preview.body as unknown as Preview;
    expect(body.can_confirm).toBe(true);

    // Another user cannot see or confirm the teacher's import, even school leadership.
    const path = `${base(ids.section7b, ids.math)}/mark-imports/${body.id}`;
    expect((await conformanceCall(harness!, "GET", path, auth.admin)).status).toBe(404);
    expect((await confirm(ids.section7b, ids.math, auth.admin, body.id)).status).toBe(404);
    expect((await conformanceCall(harness!, "GET", path, auth.teacher)).status).toBe(200);

    const done = await confirm(ids.section7b, ids.math, auth.teacher, body.id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.saved).toBe(2);
    expect((await marksOf(ids.carim, school.assessments["Exam 2"]!))[0]).toMatchObject({
      status: "graded",
      score: "33.00",
    });
  });

  test("locked and approved sheets: unchanged cells pass, changed ones are refused", async () => {
    const { ids, auth } = school;
    const original = await template(ids.section7a, ids.math, auth.admin, `?term_id=${ids.term1}`);
    // The template as downloaded: nothing changes, nothing is wrong.
    const asIs = (await upload(ids.section7a, ids.math, auth.admin, original.bytes))
      .body as unknown as Preview;
    expect(asIs.issues).toEqual([]);
    expect(asIs.counts).toMatchObject({ changes: 0, unchanged: 4, errors: 0 });
    expect(asIs.can_confirm).toBe(false);

    const changed = await edited(original.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.amal)).getCell(4).value = 19;
    });
    const preview = (await upload(ids.section7a, ids.math, auth.admin, changed))
      .body as unknown as Preview;
    expect(preview.issues.map((issue) => issue.code)).toEqual(["sheet_locked"]);
    expect(preview.issues[0]!.message_en).toContain("mark sheet is approved");
    expect(preview.can_confirm).toBe(false);
    const refused = await confirm(ids.section7a, ids.math, auth.admin, preview.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("MARKS_IMPORT_HAS_ERRORS");
    expect((await marksOf(ids.amal, school.assessments["Quiz 1"]!))[0]!.score).toBe("17.00");

    // 7B Mathematics term 1 is submitted (awaiting approval).
    const submitted = await template(ids.section7b, ids.math, auth.admin, `?term_id=${ids.term1}`);
    const edit7b = await edited(submitted.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = 1;
    });
    const sheetLocked = (await upload(ids.section7b, ids.math, auth.admin, edit7b))
      .body as unknown as Preview;
    expect(sheetLocked.issues[0]!.message_en).toContain("mark sheet is submitted");
  });

  test("every error type, at its row and column, in English and Arabic", async () => {
    const { ids, auth } = school;
    const adminId = school.tenant.users.ORG_ADMIN.id;
    // Test 2 sent for approval on its own: its marks are locked.
    expect(
      (
        await put(ids.section7b, ids.science, auth.admin, [
          {
            assessment_id: school.assessments["Test 2"],
            student_id: ids.carim,
            status: "graded",
            score: 22,
          },
        ])
      ).status,
    ).toBe(200);
    await withTenantTx(school.client, { schoolId: school.tenant.schoolId, userId: adminId }, (tx) =>
      submitAssessmentRelease(
        tx,
        school.tenant.schoolId,
        adminId,
        ids.section7b,
        ids.science,
        school.assessments["Test 2"]!,
      ),
    );

    const whole = await template(ids.section7b, ids.science, auth.admin);
    const file = await edited(whole.bytes, (sheet) => {
      const carim = rowOf(sheet, ids.carim);
      sheet.getRow(carim).getCell(4).value = 31; // Test 1 is out of 30
      sheet.getRow(carim).getCell(5).value = 20; // Test 2 is locked (22 recorded)
      const add = (row: number, values: (string | number | null)[]) => {
        sheet.getRow(row).values = values;
      };
      add(3, [ids.amal, "", "Amal Conf", 10]); // another section's student
      add(4, ["99999999-9999-4999-8999-999999999999", "", "Ghost", 10]);
      add(5, [ids.carim, "", "Carim again", 5]);
      add(6, ["", "", "Typed in", "lots"]);
      add(7, [null, null, null, null, null, "extra"]); // a column of data with no assessment
      sheet.getRow(1).getCell(6).value = "Bonus";
    });
    const response = await upload(ids.section7b, ids.science, auth.admin, file);
    expect(response.status).toBe(201);
    const preview = response.body as unknown as Preview;
    expect(preview.issues.map((issue) => [issue.code, issue.row, issue.column])).toEqual([
      ["unknown_column", 1, "F"],
      ["score_above_max", 2, "D"],
      ["assessment_locked", 2, "E"],
      ["student_not_in_section", 3, null],
      ["unknown_student", 4, null],
      ["duplicate_student", 5, null],
      ["unknown_student", 6, null],
    ]);
    for (const issue of preview.issues) {
      expect(issue.message_en.length).toBeGreaterThan(10);
      expect(issue.message_ar).toMatch(/[؀-ۿ]/);
    }
    expect(preview.issues[2]!.message_en).toContain("awaiting approval");
    expect(preview.counts.errors).toBe(7);

    // Not a number and not a code; below 0.
    const bad = await edited(whole.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = "twenty";
    });
    const badPreview = (await upload(ids.section7b, ids.science, auth.admin, bad))
      .body as unknown as Preview;
    expect(badPreview.issues.map((issue) => issue.code)).toEqual(["invalid_value"]);
    const negative = await edited(whole.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = -3;
    });
    expect(
      (
        (await upload(ids.section7b, ids.science, auth.admin, negative)).body as unknown as Preview
      ).issues.map((issue) => issue.code),
    ).toEqual(["score_below_zero"]);

    // Wrong section / subject, no template, an older template, not a workbook.
    const wrongSubject = await upload(ids.section7b, ids.math, auth.admin, whole.bytes);
    expect([wrongSubject.status, wrongSubject.body.code]).toEqual([
      400,
      "MARKS_IMPORT_WRONG_TEMPLATE",
    ]);
    const { default: ExcelJS } = await import("exceljs");
    const plain = new ExcelJS.Workbook();
    plain.addWorksheet("Marks").getRow(1).values = ["Student", "Quiz"];
    const notTemplate = await upload(
      ids.section7b,
      ids.science,
      auth.admin,
      new Uint8Array(await plain.xlsx.writeBuffer()),
    );
    expect([notTemplate.status, notTemplate.body.code]).toEqual([
      400,
      "MARKS_IMPORT_WRONG_TEMPLATE",
    ]);
    const older = new ExcelJS.Workbook();
    await older.xlsx.load(whole.bytes.buffer as ArrayBuffer);
    older.getWorksheet("studafy")!.getRow(2).getCell(2).value = "0";
    const outdated = await upload(
      ids.section7b,
      ids.science,
      auth.admin,
      new Uint8Array(await older.xlsx.writeBuffer()),
    );
    expect([outdated.status, outdated.body.code]).toEqual([409, "MARKS_IMPORT_TEMPLATE_OUTDATED"]);
    const garbage = await upload(
      ids.section7b,
      ids.science,
      auth.admin,
      new TextEncoder().encode("a,b\n1,2"),
    );
    expect([garbage.status, garbage.body.code]).toEqual([400, "MARKS_IMPORT_INVALID_FILE"]);
  });

  test("blank cells keep marks; confirm writes exactly what typing writes, audit included", async () => {
    const { ids, auth } = school;
    const test1 = school.assessments["Test 1"]!;
    const typed = await put(ids.section7b, ids.science, auth.admin, [
      {
        assessment_id: test1,
        student_id: ids.carim,
        status: "graded",
        score: 20,
        remarks: "Good effort",
      },
    ]);
    expect(typed.status).toBe(200);

    // The Test 1 cell emptied: the mark stays.
    const termOne = await template(ids.section7b, ids.science, auth.admin, `?term_id=${ids.term1}`);
    const blank = await edited(termOne.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = null;
    });
    const kept = (await upload(ids.section7b, ids.science, auth.admin, blank))
      .body as unknown as Preview;
    expect(kept.counts).toMatchObject({ changes: 0, errors: 0 });
    const nothing = await confirm(ids.section7b, ids.science, auth.admin, kept.id);
    expect([nothing.status, nothing.body.saved]).toEqual([200, 0]);
    expect((await marksOf(ids.carim, test1))[0]).toMatchObject({
      score: "20.00",
      remarks: "Good effort",
    });

    // Import 25: the preview shows 20 -> 25.
    const file = await edited(termOne.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = 25;
    });
    const preview = (await upload(ids.section7b, ids.science, auth.admin, file))
      .body as unknown as Preview;
    expect(preview.students).toHaveLength(1);
    expect(preview.students[0]!.changes[0]).toMatchObject({
      old_score: 20,
      new_score: 25,
      old_text: "20",
      new_text: "25",
      cell: "D2",
    });
    const auditsBefore = (await markAudits()).length;
    const done = await confirm(ids.section7b, ids.science, auth.admin, preview.id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.saved).toBe(1);
    expect((done.body.import as Preview).status).toBe("confirmed");
    const sheet = done.body.sheet as {
      students: { student_id: string; marks: { assessment_id: string; score: number }[] }[];
    };
    expect(
      sheet.students
        .find((s) => s.student_id === ids.carim)!
        .marks.find((m) => m.assessment_id === test1)!.score,
    ).toBe(25);
    const imported = (await markAudits()).slice(auditsBefore);
    expect(imported).toHaveLength(1);
    const importedRow = await marksOf(ids.carim, test1);
    expect(importedRow[0]).toMatchObject({ score: "25.00", remarks: "Good effort" });

    // Typing the same change from the same state writes the same row and the same audit entry.
    await put(ids.section7b, ids.science, auth.admin, [
      {
        assessment_id: test1,
        student_id: ids.carim,
        status: "graded",
        score: 20,
        remarks: "Good effort",
      },
    ]);
    const typedBefore = (await markAudits()).length;
    await put(ids.section7b, ids.science, auth.admin, [
      {
        assessment_id: test1,
        student_id: ids.carim,
        status: "graded",
        score: 25,
        remarks: "Good effort",
      },
    ]);
    const typedAudit = (await markAudits()).slice(typedBefore);
    expect(typedAudit).toHaveLength(1);
    expect(imported[0]!.new_values).toEqual(typedAudit[0]!.new_values);
    expect(imported[0]!.old_values).toEqual(typedAudit[0]!.old_values);
    expect(await marksOf(ids.carim, test1)).toEqual(importedRow);
  });

  test("a stale preview is refused; a retried confirm writes nothing again", async () => {
    const { ids, auth } = school;
    const test1 = school.assessments["Test 1"]!;
    const termOne = await template(ids.section7b, ids.science, auth.admin, `?term_id=${ids.term1}`);
    const file = await edited(termOne.bytes, (sheet) => {
      sheet.getRow(rowOf(sheet, ids.carim)).getCell(4).value = 28;
    });

    // Someone types a mark after the preview.
    const stale = (await upload(ids.section7b, ids.science, auth.admin, file))
      .body as unknown as Preview;
    await put(ids.section7b, ids.science, auth.admin, [
      { assessment_id: test1, student_id: ids.carim, status: "absent", score: null },
    ]);
    const refused = await confirm(ids.section7b, ids.science, auth.admin, stale.id);
    expect([refused.status, refused.body.code]).toEqual([409, "MARKS_IMPORT_STALE"]);
    expect((await marksOf(ids.carim, test1))[0]!.status).toBe("absent");

    // Uploaded again: absent -> 28. Confirmed twice: the second answer is the first's.
    const fresh = (await upload(ids.section7b, ids.science, auth.admin, file))
      .body as unknown as Preview;
    expect(fresh.students[0]!.changes[0]).toMatchObject({ old_status: "absent", new_score: 28 });
    const first = await confirm(ids.section7b, ids.science, auth.admin, fresh.id);
    expect([first.status, first.body.saved]).toEqual([200, 1]);
    const audits = (await markAudits()).length;
    const again = await confirm(ids.section7b, ids.science, auth.admin, fresh.id);
    expect([again.status, again.body.saved]).toEqual([200, 1]);
    expect((again.body.import as Preview).saved_count).toBe(1);
    expect((await markAudits()).length).toBe(audits);
    expect((await marksOf(ids.carim, test1))[0]).toMatchObject({
      status: "graded",
      score: "28.00",
    });
  });
});
