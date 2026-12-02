/**
 * Ready-made (starter) record templates (docs/modules/student-records.md "Starter templates"):
 * previewing and applying the student and staff starters. Applying only ever adds draft fields --
 * it skips any starter field whose English or Arabic label the school already uses, never edits,
 * archives or publishes -- and the sensitive starter fields are sealed like any other once
 * published. Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/records/record-starters-http.test.ts
 */

import { ROLES } from "@studafy/constants";
import { RECORD_STARTER_TEMPLATES } from "@studafy/records";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  assignRole,
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";

const describeDb = integrationEnabled ? describe : describe.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
  channel: "web";
}

interface TemplateFieldDto {
  id: string;
  field_type: string;
  label_en: string;
  label_ar: string;
  required: boolean;
  visibility: string;
  sensitivity: string;
  archived: boolean;
  published: boolean;
  updated_at: string;
}

interface StarterFieldDto {
  key: string;
  label_en: string;
  sensitivity: string;
  already_on_template: boolean;
}

interface ApplyDto {
  subject_kind: string;
  added: TemplateFieldDto[];
  skipped: StarterFieldDto[];
}

interface TemplateDto {
  published_version: number;
  has_unpublished_changes: boolean;
  fields: TemplateFieldDto[];
}

const STUDENT_STARTER = RECORD_STARTER_TEMPLATES.student;
const STAFF_STARTER = RECORD_STARTER_TEMPLATES.staff;

async function school() {
  const fixture = await createFullTenant(database!.sql);
  await assignRole(database!.sql, fixture.schoolId, fixture.teachers[0]!.userId, ROLES.INSTRUCTOR);
  const actor = (userId: string, role: Role): Actor => ({
    schoolId: fixture.schoolId,
    userId,
    roles: [role],
    channel: "web",
  });
  return {
    fixture,
    admin: actor(fixture.users.ORG_ADMIN.id, ROLES.ORG_ADMIN),
    teacher: actor(fixture.teachers[0]!.userId, ROLES.INSTRUCTOR),
  };
}

function call(who: Actor, method: string, path: string, body?: unknown) {
  return authenticatedRequest(harness!, method, path, who, {
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function apply(who: Actor, kind: string): Promise<ApplyDto> {
  const response = await call(who, "POST", `/api/record-templates/${kind}/starter`);
  expect(response.status).toBe(200);
  return (await response.json()) as ApplyDto;
}

async function template(who: Actor, kind: string): Promise<TemplateDto> {
  const response = await call(who, "GET", `/api/record-templates/${kind}`);
  expect(response.status).toBe(200);
  return (await response.json()) as TemplateDto;
}

async function addField(who: Actor, kind: string, body: Record<string, unknown>) {
  const response = await call(who, "POST", `/api/record-templates/${kind}/fields`, body);
  expect(response.status).toBe(201);
  return (await response.json()) as TemplateFieldDto;
}

async function publish(who: Actor, kind: string) {
  const response = await call(who, "POST", `/api/record-templates/${kind}/publish`);
  expect(response.status).toBe(201);
}

async function fieldInsertAudits(schoolId: string): Promise<number> {
  const [row] = await database!.sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM app.audit_logs
    WHERE school_id = ${schoolId}::uuid AND target_table = 'record_fields' AND action = 'insert'
  `;
  return row!.count;
}

describeDb("starter templates", () => {
  test("the preview lists the starter; parents and classes have none", async () => {
    const { admin } = await school();
    const response = await call(admin, "GET", "/api/record-templates/student/starter");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { fields: StarterFieldDto[] };
    expect(body.fields.map((field) => field.key)).toEqual(STUDENT_STARTER.map((f) => f.key));
    expect(body.fields.every((field) => !field.already_on_template)).toBe(true);
    // Previewing creates nothing.
    expect((await template(admin, "student")).fields).toEqual([]);

    for (const kind of ["parent", "class"]) {
      expect((await call(admin, "GET", `/api/record-templates/${kind}/starter`)).status).toBe(400);
      expect((await call(admin, "POST", `/api/record-templates/${kind}/starter`)).status).toBe(400);
    }
  });

  test("applying on an empty template adds every field as an unpublished draft", async () => {
    const { admin, fixture } = await school();
    const result = await apply(admin, "student");
    expect(result.skipped).toEqual([]);
    expect(result.added.map((field) => field.label_en)).toEqual(
      STUDENT_STARTER.map((field) => field.label_en),
    );
    for (const [index, field] of result.added.entries()) {
      const starter = STUDENT_STARTER[index]!;
      expect(field).toMatchObject({
        field_type: starter.field_type,
        label_ar: starter.label_ar,
        sensitivity: starter.sensitivity,
        visibility: "staff_only",
        required: false,
        published: false,
        archived: false,
      });
    }

    const draft = await template(admin, "student");
    expect(draft.published_version).toBe(0);
    expect(draft.has_unpublished_changes).toBe(true);
    expect(draft.fields).toHaveLength(STUDENT_STARTER.length);
    // The same path as adding a field by hand: one audit row per field.
    expect(await fieldInsertAudits(fixture.schoolId)).toBe(STUDENT_STARTER.length);

    const staff = await apply(admin, "staff");
    expect(staff.added).toHaveLength(STAFF_STARTER.length);
    expect(staff.added.every((field) => field.visibility === "staff_only")).toBe(true);
  });

  test("re-applying adds nothing", async () => {
    const { admin, fixture } = await school();
    await apply(admin, "student");
    const before = await template(admin, "student");
    const audits = await fieldInsertAudits(fixture.schoolId);

    const again = await apply(admin, "student");
    expect(again.added).toEqual([]);
    expect(again.skipped.map((field) => field.key)).toEqual(STUDENT_STARTER.map((f) => f.key));
    expect(await template(admin, "student")).toEqual(before);
    expect(await fieldInsertAudits(fixture.schoolId)).toBe(audits);

    const preview = await call(admin, "GET", "/api/record-templates/student/starter");
    const body = (await preview.json()) as { fields: StarterFieldDto[] };
    expect(body.fields.every((field) => field.already_on_template)).toBe(true);
  });

  test("a school's own field with the same label is left untouched and not duplicated", async () => {
    const { admin } = await school();
    // English label matches modulo case and spacing; Arabic label is the school's own.
    const ownId = await addField(admin, "student", {
      field_type: "number",
      label_en: "  NATIONAL id   Number ",
      label_ar: "رقم القيد المدرسي",
      required: true,
      visibility: "parent",
    });
    // Arabic label matches; English is the school's own.
    const ownAllergies = await addField(admin, "student", {
      field_type: "short_text",
      label_en: "Food intolerances",
      label_ar: "الحساسية",
      visibility: "teachers",
    });
    await publish(admin, "student");
    const before = await template(admin, "student");

    const result = await apply(admin, "student");
    expect(result.skipped.map((field) => field.key).sort()).toEqual(["allergies", "national_id"]);
    expect(result.added).toHaveLength(STUDENT_STARTER.length - 2);

    const after = await template(admin, "student");
    // The school's fields are byte-for-byte what they were, still first, still published.
    expect(after.fields.slice(0, 2)).toEqual(before.fields);
    expect(after.fields.find((f) => f.id === ownId.id)).toMatchObject({
      field_type: "number",
      sensitivity: "standard",
      required: true,
      visibility: "parent",
      published: true,
    });
    expect(after.fields.find((f) => f.id === ownAllergies.id)?.label_en).toBe("Food intolerances");
    expect(after.fields.filter((f) => /national id number/i.test(f.label_en))).toHaveLength(1);
    expect(after.fields.filter((f) => f.label_ar === "الحساسية")).toHaveLength(1);
    // Nothing was published by applying.
    expect(after.published_version).toBe(1);
    expect(after.has_unpublished_changes).toBe(true);
  });

  test("an archived field does not block its starter field, and stays archived", async () => {
    const { admin } = await school();
    const old = await addField(admin, "staff", {
      field_type: "short_text",
      label_en: "Medical notes",
      label_ar: "ملاحظات",
    });
    const archive = await call(admin, "PATCH", `/api/record-templates/staff/fields/${old.id}`, {
      archived: true,
    });
    expect(archive.status).toBe(200);

    const result = await apply(admin, "staff");
    expect(result.skipped).toEqual([]);
    const after = await template(admin, "staff");
    expect(after.fields.find((f) => f.id === old.id)).toMatchObject({
      archived: true,
      sensitivity: "standard",
    });
    expect(after.fields.filter((f) => f.label_en === "Medical notes")).toHaveLength(2);
  });

  test("sensitive starter fields are sealed once published", async () => {
    const { admin, fixture } = await school();
    const result = await apply(admin, "student");
    await publish(admin, "student");
    const nationalId = result.added.find((field) => field.label_en === "National ID number")!;
    const medications = result.added.find((field) => field.label_en === "Medications")!;
    const guardian = result.added.find((field) => field.label_en === "Guardian name")!;

    const [version] = await database!.sql<{ sensitive: string[] }[]>`
      SELECT array_agg(fv.label_en ORDER BY fv.label_en) AS sensitive
      FROM app.record_field_versions AS fv
      WHERE fv.school_id = ${fixture.schoolId}::uuid AND fv.sensitivity = 'sensitive'
    `;
    expect(version!.sensitive).toEqual(
      STUDENT_STARTER.filter((field) => field.sensitivity === "sensitive")
        .map((field) => field.label_en)
        .sort(),
    );

    const studentId = fixture.students[0]!.id;
    const write = await call(admin, "PUT", `/api/students/${studentId}/records`, {
      answers: [
        { field_id: nationalId.id, value: "9981234567" },
        { field_id: medications.id, value: "Salbutamol inhaler" },
        { field_id: guardian.id, value: "Rana Haddad" },
      ],
    });
    expect(write.status).toBe(200);
    const text = await write.text();
    expect(text).not.toContain("9981234567");
    expect(text).not.toContain("Salbutamol");

    const stored = await database!.sql<
      { field_id: string; value: unknown; value_ciphertext: Uint8Array | null }[]
    >`
      SELECT field_id, value, value_ciphertext FROM app.record_answers
      WHERE school_id = ${fixture.schoolId}::uuid AND subject_id = ${studentId}::uuid
    `;
    const byField = new Map(stored.map((row) => [row.field_id, row]));
    for (const id of [nationalId.id, medications.id]) {
      expect(byField.get(id)!.value).toBeNull();
      expect(byField.get(id)!.value_ciphertext).not.toBeNull();
    }
    expect(byField.get(guardian.id)).toMatchObject({
      value: "Rana Haddad",
      value_ciphertext: null,
    });
  });

  test("needs recordTemplate:manage", async () => {
    const { teacher } = await school();
    expect((await call(teacher, "GET", "/api/record-templates/student/starter")).status).toBe(403);
    expect((await call(teacher, "POST", "/api/record-templates/student/starter")).status).toBe(403);
  });
});
