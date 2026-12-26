/**
 * Staging-to-target student import migration (ST-299), against a real database.
 *
 * Stages a non-template CSV (renamed, reordered headers) through the mapping engine exactly as the
 * API does, then drives the worker. Proves: creates/updates/conflicts land as planned; a failure
 * part-way rolls back every write; a retry after that failure succeeds; and a retry after success is
 * a no-op. Skipped (as `skipIf` tests) unless TEST_DATABASE_URL is set.
 */

import { DEVELOPMENT_RECORD_KEYRING, openRecordValue } from "@studafy/records";
import { readCsvSource, stageRows, suggestColumnMapping } from "@studafy/student-import";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";

import { migrateStagedImport } from "./worker";

import type { ImportRecordField } from "@studafy/student-import";
import type { JSONValue, Sql, TransactionSql } from "postgres";

const databaseUrl = process.env.TEST_DATABASE_URL;
const dbTest = test.skipIf(!databaseUrl);

let db: Sql | undefined;

beforeAll(() => {
  if (!databaseUrl) return;
  db = postgres(databaseUrl, { max: 4, ssl: false, prepare: false });
});

// Seeded schools are left in place, as the other worker suites do: the test database is disposable,
// and app.audit_logs is append-only, so a school this suite audited cannot be deleted anyway.
afterAll(async () => {
  await db?.end({ timeout: 5 });
});

// Rejections are captured with .catch() rather than `expect(...).rejects`: under bun 1.3 the latter,
// awaiting a postgres.js-backed promise, left the pool unable to dispatch the next transaction and
// the suite hung until timeout.

function asAdmin<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return db!.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

interface Fixture {
  schoolId: string;
  slug: string;
  adminId: string;
  existingStudentId: string;
  existingParentId: string;
}

async function seedSchool(): Promise<Fixture> {
  const slug = `import-map-${crypto.randomUUID().slice(0, 8)}`;
  const schoolId = await db!.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    const [school] = await tx<{ id: string }[]>`
      INSERT INTO app.schools (slug, name, email, normalized_email, country_id, default_currency_id)
      VALUES (
        ${slug}, ${slug}, ${`${slug}@admin.local`}, ${`${slug}@admin.local`},
        (SELECT id FROM app.countries WHERE alpha2_code = 'US'),
        (SELECT id FROM app.currencies WHERE code = 'USD')
      )
      RETURNING id
    `;
    return school!.id;
  });

  return asAdmin(schoolId, async (tx) => {
    const user = async (email: string, role: string): Promise<string> => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.users (school_id, email, normalized_email, status)
        VALUES (${schoolId}::uuid, ${email}, ${email}, 'active') RETURNING id
      `;
      await tx`
        INSERT INTO app.user_roles (school_id, user_id, role)
        VALUES (${schoolId}::uuid, ${row!.id}::uuid, ${role}::app.user_role)
      `;
      return row!.id;
    };

    const adminId = await user(`admin@${slug}.local`, "ORG_ADMIN");
    await user(`teacher@${slug}.local`, "INSTRUCTOR");
    const existingUserId = await user(`old@${slug}.local`, "STUDENT");
    const existingParentId = await user(`parent@${slug}.local`, "PARENT");

    const [student] = await tx<{ id: string }[]>`
      INSERT INTO app.students (school_id, user_id, admission_number, first_name, last_name, status)
      VALUES (${schoolId}::uuid, ${existingUserId}::uuid, 'OLD-1', 'Old', 'Name', 'applicant')
      RETURNING id
    `;
    const [family] = await tx<{ id: string }[]>`
      INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
      VALUES (${schoolId}::uuid, 'Parent', ${existingParentId}::uuid) RETURNING id
    `;
    await tx`
      INSERT INTO app.parent_child_links
        (school_id, family_id, parent_user_id, student_id, relationship)
      VALUES (${schoolId}::uuid, ${family!.id}::uuid, ${existingParentId}::uuid,
              ${student!.id}::uuid, 'guardian')
    `;

    return { schoolId, slug, adminId, existingStudentId: student!.id, existingParentId };
  });
}

/** Stage a CSV the way the API upload does, with the suggested mapping, as a confirmed import. */
async function stageConfirmedImport(
  fixture: Fixture,
  csv: string,
  recordFields: ImportRecordField[] = [],
): Promise<string> {
  const source = readCsvSource(csv);
  const mapping = suggestColumnMapping(source.headers, recordFields);
  const staged = stageRows(source, mapping, recordFields);
  expect(staged.issues).toEqual([]);

  return asAdmin(fixture.schoolId, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO app.student_imports (
        school_id, uploaded_by, confirmed_by, status, file_name, row_count, valid_rows,
        header_line, source_headers, column_mapping, confirmed_at
      ) VALUES (
        ${fixture.schoolId}::uuid, ${fixture.adminId}::uuid, ${fixture.adminId}::uuid, 'confirmed',
        'sis-export.csv', ${staged.rows.length}, ${staged.rows.length}, ${source.header_line},
        ${tx.json(source.headers)}::jsonb, ${tx.json(mapping as JSONValue)}::jsonb, now()
      )
      RETURNING id
    `;
    for (const stagedRow of staged.rows) {
      await tx`
        INSERT INTO app.student_import_rows (school_id, import_id, line_number, source, record)
        VALUES (
          ${fixture.schoolId}::uuid, ${row!.id}::uuid, ${stagedRow.line_number},
          ${tx.json(stagedRow.source)}::jsonb, ${tx.json(stagedRow.record as unknown as JSONValue)}::jsonb
        )
      `;
    }
    return row!.id;
  });
}

function mixedCsv(slug: string): string {
  return [
    "SIS export,,,,,,,",
    "Surname,Given Name,Student ID,E-mail,Enrollment Status,Guardian Email,Relationship,Parent Phone",
    // create, with a new parent and a new link
    `Doe,Jane,NEW-1,jane@${slug}.local,Enrolled,mum@${slug}.local,Mother,+965 5000 0001`,
    // create, reusing the parent created on the line above
    `Doe,John,NEW-2,john@${slug}.local,,mum@${slug}.local,mother,+965 5000 0001`,
    // update: status changes; the parent email belongs to an existing account, so it is a
    // PARENT_ACCOUNT_EXISTS parent conflict -- the student updates, no link is made or changed
    `Name,Old,OLD-1,old@${slug}.local,enrolled,parent@${slug}.local,father,+965 5000 0002`,
    // conflict: same admission number as an earlier line
    `Dup,Dup,NEW-1,dup@${slug}.local,,,,`,
    // conflict: a staff account's email
    `Teach,Er,NEW-3,teacher@${slug}.local,,,,`,
  ].join("\n");
}

async function counts(schoolId: string): Promise<Record<string, number>> {
  return asAdmin(schoolId, async (tx) => {
    const [row] = await tx<Record<string, string>[]>`
      SELECT
        (SELECT count(*) FROM app.students WHERE school_id = ${schoolId}::uuid)::text AS students,
        (SELECT count(*) FROM app.users WHERE school_id = ${schoolId}::uuid)::text AS users,
        (SELECT count(*) FROM app.parent_child_links WHERE school_id = ${schoolId}::uuid)::text AS links,
        (SELECT count(*) FROM app.audit_logs WHERE school_id = ${schoolId}::uuid)::text AS audits
    `;
    return Object.fromEntries(Object.entries(row!).map(([k, v]) => [k, Number(v)]));
  });
}

async function importState(
  schoolId: string,
  importId: string,
): Promise<{ status: string; summary: unknown }> {
  return asAdmin(schoolId, async (tx) => {
    const [row] = await tx<{ status: string; summary: unknown }[]>`
      SELECT status::text AS status, summary FROM app.student_imports WHERE id = ${importId}::uuid
    `;
    return row!;
  });
}

describe("student import staging migration", () => {
  dbTest("migrates a mapped, non-template CSV and is a no-op on retry", async () => {
    const fixture = await seedSchool();
    const importId = await stageConfirmedImport(fixture, mixedCsv(fixture.slug));
    const before = await counts(fixture.schoolId);

    const summary = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );

    expect(summary).toEqual({
      students_created: 2,
      students_updated: 1,
      students_skipped: 2,
      conflicts: 2,
      parents_created: 1,
      parents_linked: 2,
      parent_conflicts: 1,
      placed: 0,
      placement_conflicts: 0,
      record_answers: 0,
    });
    expect(await importState(fixture.schoolId, importId)).toEqual({ status: "completed", summary });

    const after = await counts(fixture.schoolId);
    expect(after.students - before.students).toBe(2);
    expect(after.users - before.users).toBe(3); // Jane, John, and their new parent
    expect(after.links - before.links).toBe(2);

    await asAdmin(fixture.schoolId, async (tx) => {
      const [old] = await tx<{ status: string; relationship: string }[]>`
        SELECT s.status::text AS status, l.relationship::text AS relationship
        FROM app.students AS s
        JOIN app.parent_child_links AS l ON l.student_id = s.id AND l.school_id = s.school_id
        WHERE s.id = ${fixture.existingStudentId}::uuid
      `;
      // The existing parent was never matched by email: the old link keeps its relationship.
      expect(old).toEqual({ status: "enrolled", relationship: "guardian" });

      const [jane] = await tx<{ status: string }[]>`
        SELECT status::text AS status FROM app.students
        WHERE school_id = ${fixture.schoolId}::uuid AND admission_number = 'NEW-1'
      `;
      expect(jane!.status).toBe("enrolled");

      const actors = await tx<{ actor_id: string; target_table: string }[]>`
        SELECT actor_id, target_table FROM app.audit_logs
        WHERE school_id = ${fixture.schoolId}::uuid
      `;
      expect(actors.every((a) => a.actor_id === fixture.adminId)).toBe(true);
      expect(new Set(actors.map((a) => a.target_table))).toEqual(
        new Set([
          "users",
          "user_roles",
          "students",
          "families",
          "parent_child_links",
          "student_imports",
        ]),
      );
    });

    const retried = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    expect(retried).toEqual(summary);
    expect(await counts(fixture.schoolId)).toEqual(after);
  });

  dbTest("a failure part-way rolls back every write, and the retry then succeeds", async () => {
    const fixture = await seedSchool();
    const importId = await stageConfirmedImport(fixture, mixedCsv(fixture.slug));
    const before = await counts(fixture.schoolId);

    // Corrupt the last valid line past what validation would allow, so the INSERT fails after the
    // earlier lines have already been written inside the migration transaction.
    await asAdmin(
      fixture.schoolId,
      (tx) => tx`
      UPDATE app.student_import_rows
      SET record = jsonb_set(record, '{first_name}', '" padded "')
      WHERE import_id = ${importId}::uuid AND record->>'admission_number' = 'NEW-2'
    `,
    );
    const failure = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    ).catch((error: unknown) => error);
    expect(String(failure)).toContain("ck_users_display_name");
    expect((await importState(fixture.schoolId, importId)).status).toBe("failed");
    expect(await counts(fixture.schoolId)).toEqual(before);

    await asAdmin(
      fixture.schoolId,
      (tx) => tx`
      UPDATE app.student_import_rows
      SET record = jsonb_set(record, '{first_name}', '"John"')
      WHERE import_id = ${importId}::uuid AND record->>'admission_number' = 'NEW-2'
    `,
    );

    const summary = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    expect(summary.students_created).toBe(2);
    expect((await importState(fixture.schoolId, importId)).status).toBe("completed");
  });

  dbTest("refuses an import that was never confirmed, without marking it failed", async () => {
    const fixture = await seedSchool();
    const importId = await stageConfirmedImport(fixture, mixedCsv(fixture.slug));
    await asAdmin(
      fixture.schoolId,
      (tx) => tx`
      UPDATE app.student_imports SET status = 'validated' WHERE id = ${importId}::uuid
    `,
    );

    const refusal = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    ).catch((error: unknown) => error);
    expect(String(refusal)).toContain("not confirmed");
    expect((await importState(fixture.schoolId, importId)).status).toBe("validated");
  });
});

/** An academic year with Grade 1 (sections A, B) and Grade 2 (one section, Blue). */
async function seedSections(fixture: Fixture): Promise<Record<string, string>> {
  return asAdmin(fixture.schoolId, async (tx) => {
    const [year] = await tx<{ id: string }[]>`
      INSERT INTO app.academic_years (school_id, code, name, starts_on, ends_on, status)
      VALUES (${fixture.schoolId}::uuid, 'Y1', 'Year 1', CURRENT_DATE - 30, CURRENT_DATE + 300,
              'active')
      RETURNING id
    `;
    const grade = async (name: string, order: number) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.grade_levels (school_id, name, sort_order)
        VALUES (${fixture.schoolId}::uuid, ${name}, ${order}) RETURNING id
      `;
      return row!.id;
    };
    const section = async (gradeId: string, name: string) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.sections (school_id, academic_year_id, grade_level_id, name)
        VALUES (${fixture.schoolId}::uuid, ${year!.id}::uuid, ${gradeId}::uuid, ${name})
        RETURNING id
      `;
      return row!.id;
    };
    const one = await grade("Grade 1", 1);
    const two = await grade("Grade 2", 2);
    return {
      "1A": await section(one, "A"),
      "1B": await section(one, "B"),
      "2Blue": await section(two, "Blue"),
    };
  });
}

describe("imports without email, with families and placement", () => {
  const csv = [
    "Student ID,First Name,Last Name,Grade,Section,Family,Parent 1 Name,Parent 1 Relationship,Parent 1 Phone,Parent 2 Name,Parent 2 Relationship,Parent 2 Phone",
    // Creates both of family F1's parents, and is placed in Grade 1 A.
    "S-1,Ali,Hassan,Grade 1,A,F1,Mona Hassan,الأم,٠٥٠١٢٣٤٥٦٧,Omar Hassan,father,+965 5000 5678",
    // A blank family line: joins both F1 parents, with the relationships line 2 gave.
    "S-2,Sara,Hassan,grade 1,b,F1,,,,,,",
    // An unknown grade: imported, with its parent, but unplaced.
    "S-3,Lina,Khaled,Grade 9,,F2,Rana Khaled,mother,+965 5000 9012,,,",
    // A grade with one section needs no section column.
    "S-4,Zaid,Khaled,Grade 2,,,,,,,,",
  ].join("\n");

  dbTest(
    "creates email-less students and parents, shares family parents, places students",
    async () => {
      const fixture = await seedSchool();
      const sections = await seedSections(fixture);
      const importId = await stageConfirmedImport(fixture, csv);

      const summary = await migrateStagedImport(
        db!,
        { importId, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );
      expect(summary).toMatchObject({
        students_created: 4,
        parents_created: 3,
        parents_linked: 5,
        placed: 3,
        placement_conflicts: 1,
        conflicts: 0,
      });

      await asAdmin(fixture.schoolId, async (tx) => {
        const students = await tx<
          {
            admission_number: string;
            email: string | null;
            code: string;
            section_id: string | null;
          }[]
        >`
        SELECT s.admission_number, u.email, mc.code, ss.section_id
        FROM app.students AS s
        JOIN app.users AS u ON u.id = s.user_id AND u.school_id = s.school_id
        JOIN app.member_codes AS mc ON mc.user_id = u.id AND mc.kind = 'STU'
        LEFT JOIN app.student_sections AS ss ON ss.student_id = s.id AND ss.school_id = s.school_id
        WHERE s.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'S-%'
        ORDER BY s.admission_number
      `;
        expect(students.map((s) => [s.admission_number, s.email, s.section_id])).toEqual([
          ["S-1", null, sections["1A"]],
          ["S-2", null, sections["1B"]],
          ["S-3", null, null],
          ["S-4", null, sections["2Blue"]],
        ]);
        // Every student got a member ID to sign in with.
        expect(students.every((s) => s.code.startsWith("STU-"))).toBe(true);

        const links = await tx<
          {
            admission_number: string;
            parent: string;
            email: string | null;
            phone: string | null;
            code: string;
            relationship: string;
            family_id: string;
          }[]
        >`
        SELECT s.admission_number, u.display_name AS parent, u.email, u.phone, mc.code,
               l.relationship::text AS relationship, l.family_id
        FROM app.parent_child_links AS l
        JOIN app.students AS s ON s.id = l.student_id AND s.school_id = l.school_id
        JOIN app.users AS u ON u.id = l.parent_user_id AND u.school_id = l.school_id
        JOIN app.member_codes AS mc ON mc.user_id = u.id AND mc.kind = 'PAR'
        WHERE l.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'S-%'
        ORDER BY s.admission_number, l.relationship
      `;
        expect(links.map((l) => [l.admission_number, l.parent, l.relationship])).toEqual([
          ["S-1", "Mona Hassan", "mother"],
          ["S-1", "Omar Hassan", "father"],
          ["S-2", "Mona Hassan", "mother"],
          ["S-2", "Omar Hassan", "father"],
          ["S-3", "Rana Khaled", "mother"],
        ]);
        // Every parent's phone is saved, Arabic digits read as 0-9.
        expect(links.map((l) => [l.parent, l.phone])).toEqual([
          ["Mona Hassan", "0501234567"],
          ["Omar Hassan", "+965 5000 5678"],
          ["Mona Hassan", "0501234567"],
          ["Omar Hassan", "+965 5000 5678"],
          ["Rana Khaled", "+965 5000 9012"],
        ]);
        expect(links.every((l) => l.email === null && l.code.startsWith("PAR-"))).toBe(true);
        // Both Hassan parents, for both children, in one household.
        expect(new Set(links.slice(0, 4).map((l) => l.family_id)).size).toBe(1);
      });

      // The same file again: nothing new -- no duplicate parents, nobody moved.
      const again = await stageConfirmedImport(fixture, csv);
      const repeat = await migrateStagedImport(
        db!,
        { importId: again, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );
      expect(repeat).toMatchObject({
        students_created: 0,
        students_updated: 0,
        parents_created: 0,
        parents_linked: 0,
        placed: 0,
      });
    },
  );
});

/** Publish a one-version student record template straight into the tables, as a publish would. */
async function publishStudentTemplate(
  fixture: Fixture,
  fields: { label: string; sensitive: boolean }[],
): Promise<ImportRecordField[]> {
  return asAdmin(fixture.schoolId, async (tx) => {
    const [template] = await tx<{ id: string }[]>`
      INSERT INTO app.record_templates (school_id, subject_kind, published_version)
      VALUES (${fixture.schoolId}::uuid, 'student', 1) RETURNING id
    `;
    const [version] = await tx<{ id: string }[]>`
      INSERT INTO app.record_template_versions (school_id, template_id, version, published_by)
      VALUES (${fixture.schoolId}::uuid, ${template!.id}::uuid, 1, ${fixture.adminId}::uuid)
      RETURNING id
    `;
    const out: ImportRecordField[] = [];
    for (const [index, field] of fields.entries()) {
      const sensitivity = field.sensitive ? "sensitive" : "standard";
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO app.record_fields (school_id, template_id, field_type, label_en, label_ar,
                                       sensitivity, sort_order, created_by, first_published_at)
        VALUES (${fixture.schoolId}::uuid, ${template!.id}::uuid, 'short_text', ${field.label},
                ${field.label}, ${sensitivity}::app.record_field_sensitivity, ${index},
                ${fixture.adminId}::uuid, now())
        RETURNING id
      `;
      await tx`
        INSERT INTO app.record_field_versions (school_id, template_version_id, field_id, field_type,
          label_en, label_ar, required, options, sort_order, visibility, sensitivity, has_expiry)
        VALUES (${fixture.schoolId}::uuid, ${version!.id}::uuid, ${row!.id}::uuid, 'short_text',
                ${field.label}, ${field.label}, false, '[]'::jsonb, ${index}, 'staff_only',
                ${sensitivity}::app.record_field_sensitivity, false)
      `;
      out.push({
        id: row!.id,
        field_type: "short_text",
        options: [],
        label_en: field.label,
        label_ar: field.label,
        sensitivity,
      });
    }
    return out;
  });
}

describe("parents are never matched by email", () => {
  dbTest(
    "an existing account's email imports the student unlinked; siblings share one new parent",
    async () => {
      const fixture = await seedSchool();
      const csv = [
        "Surname,Given Name,Student ID,E-mail,Guardian Email,Relationship,Parent Phone",
        // Two siblings sharing one new parent email: one parent, one household, two links.
        `Haddad,Rana,SIB-1,rana@${fixture.slug}.local,new-dad@${fixture.slug}.local,father,0501110001`,
        `Haddad,Omar,SIB-2,omar@${fixture.slug}.local,NEW-DAD@${fixture.slug}.local,father,0501110001`,
        // An email that belongs to an existing parent account: imported, never linked to it.
        `Saleh,Huda,EXIST-1,huda@${fixture.slug}.local,parent@${fixture.slug}.local,mother,0501110002`,
        // An email that belongs to a staff account: same rule.
        `Saleh,Ali,EXIST-2,ali@${fixture.slug}.local,teacher@${fixture.slug}.local,father,0501110003`,
      ].join("\n");
      const importId = await stageConfirmedImport(fixture, csv);

      const summary = await migrateStagedImport(
        db!,
        { importId, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );
      expect(summary).toMatchObject({
        students_created: 4,
        parents_created: 1,
        parents_linked: 2,
        parent_conflicts: 2,
      });

      await asAdmin(fixture.schoolId, async (tx) => {
        const links = await tx<{ admission_number: string; email: string; family_id: string }[]>`
        SELECT s.admission_number, u.normalized_email AS email, l.family_id
        FROM app.parent_child_links AS l
        JOIN app.students AS s ON s.id = l.student_id AND s.school_id = l.school_id
        JOIN app.users AS u ON u.id = l.parent_user_id AND u.school_id = l.school_id
        WHERE l.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'SIB-%'
           OR (l.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'EXIST-%')
        ORDER BY s.admission_number
      `;
        expect(links.map((l) => l.admission_number)).toEqual(["SIB-1", "SIB-2"]);
        expect(new Set(links.map((l) => l.email))).toEqual(
          new Set([`new-dad@${fixture.slug}.local`]),
        );
        expect(new Set(links.map((l) => l.family_id)).size).toBe(1);

        // The existing parent gained no child and no role change.
        const [existing] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM app.parent_child_links
        WHERE school_id = ${fixture.schoolId}::uuid AND parent_user_id = ${fixture.existingParentId}::uuid
      `;
        expect(existing!.count).toBe(1);
        const [staffParent] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM app.user_roles AS r
        JOIN app.users AS u ON u.id = r.user_id AND u.school_id = r.school_id
        WHERE r.school_id = ${fixture.schoolId}::uuid AND u.normalized_email = ${`teacher@${fixture.slug}.local`}
          AND r.role = 'PARENT'
      `;
        expect(staffParent!.count).toBe(0);

        // The applied import's staged cells are gone.
        const [staged] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM app.student_import_rows WHERE import_id = ${importId}::uuid
      `;
        expect(staged!.count).toBe(0);
      });
    },
  );
});

describe("student record template columns", () => {
  dbTest(
    "writes answers, sealing the sensitive ones, and audits them without the value",
    async () => {
      const fixture = await seedSchool();
      const [busStop, nationalId] = await publishStudentTemplate(fixture, [
        { label: "Bus stop", sensitive: false },
        { label: "National ID", sensitive: true },
      ]);
      const csv = [
        "Surname,Given Name,Student ID,E-mail,Bus stop,National ID",
        `Nasser,Layla,REC-1,layla@${fixture.slug}.local,Gate 3,784-1990-1234567-1`,
      ].join("\n");
      const importId = await stageConfirmedImport(fixture, csv, [busStop!, nationalId!]);

      const summary = await migrateStagedImport(
        db!,
        { importId, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );
      expect(summary).toMatchObject({ students_created: 1, record_answers: 2 });

      await asAdmin(fixture.schoolId, async (tx) => {
        const answers = await tx<
          {
            field_id: string;
            subject_id: string;
            value: unknown;
            value_ciphertext: Uint8Array | null;
            value_key_id: string | null;
            value_mask: string | null;
          }[]
        >`
        SELECT field_id, subject_id, value, value_ciphertext, value_key_id, value_mask
        FROM app.record_answers WHERE school_id = ${fixture.schoolId}::uuid
      `;
        const plain = answers.find((a) => a.field_id === busStop!.id)!;
        expect(plain.value).toBe("Gate 3");
        const sealed = answers.find((a) => a.field_id === nationalId!.id)!;
        expect(sealed.value).toBeNull();
        const opened = openRecordValue(
          DEVELOPMENT_RECORD_KEYRING,
          {
            schoolId: fixture.schoolId,
            subjectKind: "student",
            subjectId: sealed.subject_id,
            fieldId: nationalId!.id,
          },
          {
            ciphertext: sealed.value_ciphertext!,
            keyId: sealed.value_key_id!,
            mask: sealed.value_mask!,
          },
        );
        expect(opened.unwrap()).toBe("784-1990-1234567-1");

        const audits = await tx<{ payload: string }[]>`
        SELECT coalesce(old_values::text, '') || coalesce(new_values::text, '') AS payload
        FROM app.audit_logs
        WHERE school_id = ${fixture.schoolId}::uuid AND target_table IN ('record_answers', 'student_imports')
      `;
        expect(audits.some((a) => a.payload.includes(nationalId!.id))).toBe(true);
        for (const audit of audits) expect(audit.payload).not.toContain("1234567");
      });
    },
  );
});

describe("leftover cells of a completed import", () => {
  dbTest(
    "keeps only unmapped, non-empty cells, on lines this run wrote, tagged with whom",
    async () => {
      const fixture = await seedSchool();
      const s = fixture.slug;
      const csv = [
        "Surname,Given Name,Student ID,E-mail,Guardian Email,Relationship,Parent Phone,Blood Type,Notes",
        // create, with a new parent
        `Doe,Jane,NEW-1,jane@${s}.local,mum@${s}.local,mother,0501110001,A+,Likes chess`,
        // create, the sibling of the line above: same new parent
        `Doe,John,NEW-2,john@${s}.local,mum@${s}.local,mother,0501110001,B+,`,
        // update of an existing student (a new given name); its parent email belongs to an
        // account, so no parent is linked or recorded
        `Name,Olivia,OLD-1,old@${s}.local,parent@${s}.local,father,0501110002,O-,`,
        // conflict (duplicate admission number): writes no one, so keeps nothing
        `Dup,Dup,NEW-1,dup@${s}.local,,,,AB+,Secret`,
        // create, but with nothing in the unmapped columns: nothing to keep
        `Solo,Sam,NEW-4,sam@${s}.local,,,,,`,
      ].join("\n");
      const importId = await stageConfirmedImport(fixture, csv);

      await migrateStagedImport(
        db!,
        { importId, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );

      await asAdmin(fixture.schoolId, async (tx) => {
        const rows = await tx<
          {
            line_number: number;
            student_id: string | null;
            parent_user_id: string | null;
            source: Record<string, string>;
            record: unknown;
          }[]
        >`
          SELECT line_number, student_id, parent_user_id, source, record
          FROM app.student_import_rows
          WHERE school_id = ${fixture.schoolId}::uuid AND import_id = ${importId}::uuid
          ORDER BY line_number
        `;
        const students = await tx<{ id: string; admission_number: string }[]>`
          SELECT id, admission_number FROM app.students WHERE school_id = ${fixture.schoolId}::uuid
        `;
        const admission = new Map(students.map((row) => [row.id, row.admission_number]));
        expect(
          rows.map((row) => [row.line_number, admission.get(row.student_id!), row.source]),
        ).toEqual([
          [2, "NEW-1", { "Blood Type": "A+", Notes: "Likes chess" }],
          [3, "NEW-2", { "Blood Type": "B+" }],
          [4, "OLD-1", { "Blood Type": "O-" }],
        ]);
        expect(rows.every((row) => row.record === null)).toBe(true);
        expect(rows[3 - 2]!.student_id).not.toBe(rows[2 - 2]!.student_id);
        // Both siblings carry the one parent the import created; the existing account is never used.
        expect(rows[0]!.parent_user_id).not.toBeNull();
        expect(rows[1]!.parent_user_id).toBe(rows[0]!.parent_user_id);
        expect(rows[2]!.parent_user_id).toBeNull();
        expect(rows[0]!.parent_user_id).not.toBe(fixture.existingParentId);
        expect(rows[2]!.student_id).toBe(fixture.existingStudentId);
      });
    },
  );

  dbTest("keeps nothing when every column was mapped", async () => {
    const fixture = await seedSchool();
    const importId = await stageConfirmedImport(fixture, mixedCsv(fixture.slug));
    await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    const [left] = await asAdmin(
      fixture.schoolId,
      (tx) => tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM app.student_import_rows WHERE import_id = ${importId}::uuid
      `,
    );
    expect(left!.n).toBe(0);
  });
});

describe("students and parents end up on the right accounts", () => {
  dbTest("a new student never takes over an existing parent's account", async () => {
    const fixture = await seedSchool();
    const csv = [
      "Student ID,First Name,Last Name,Email",
      `KID-1,Bader,Alhindi,parent@${fixture.slug}.local`,
    ].join("\n");
    const importId = await stageConfirmedImport(fixture, csv);
    const summary = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    expect(summary).toMatchObject({ students_created: 0, conflicts: 1 });

    await asAdmin(fixture.schoolId, async (tx) => {
      const roles = await tx<{ role: string }[]>`
        SELECT role::text AS role FROM app.user_roles
        WHERE school_id = ${fixture.schoolId}::uuid AND user_id = ${fixture.existingParentId}::uuid
      `;
      expect(roles.map((r) => r.role)).toEqual(["PARENT"]);
    });
  });

  dbTest(
    "one parent as parent 1 on a line and parent 2 on another is linked as themselves",
    async () => {
      const fixture = await seedSchool();
      const csv = [
        "Student ID,First Name,Last Name,Parent 1 Name,Parent 1 Email,Parent 1 Relationship,Parent 1 Phone,Parent 2 Name,Parent 2 Email,Parent 2 Relationship,Parent 2 Phone",
        `P-1,Ali,Hassan,Mona Hassan,mona@${fixture.slug}.local,mother,0501110001,,,,`,
        `P-2,Sara,Hassan,Omar Hassan,omar@${fixture.slug}.local,father,0501110002,Mona Hassan,mona@${fixture.slug}.local,mother,0501110001`,
      ].join("\n");
      const importId = await stageConfirmedImport(fixture, csv);
      const summary = await migrateStagedImport(
        db!,
        { importId, schoolId: fixture.schoolId },
        DEVELOPMENT_RECORD_KEYRING,
      );
      expect(summary).toMatchObject({ students_created: 2, parents_created: 2, parents_linked: 3 });

      await asAdmin(fixture.schoolId, async (tx) => {
        const links = await tx<
          { admission_number: string; parent: string; relationship: string }[]
        >`
          SELECT s.admission_number, u.display_name AS parent, l.relationship::text AS relationship
          FROM app.parent_child_links AS l
          JOIN app.students AS s ON s.id = l.student_id AND s.school_id = l.school_id
          JOIN app.users AS u ON u.id = l.parent_user_id AND u.school_id = l.school_id
          WHERE l.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'P-%'
          ORDER BY s.admission_number, u.display_name
        `;
        expect(links.map((l) => [l.admission_number, l.parent, l.relationship])).toEqual([
          ["P-1", "Mona Hassan", "mother"],
          ["P-2", "Mona Hassan", "mother"],
          ["P-2", "Omar Hassan", "father"],
        ]);
      });
    },
  );

  dbTest("a family's lines that name different parents first keep each parent", async () => {
    const fixture = await seedSchool();
    const csv = [
      "Student ID,First Name,Last Name,Family,Parent 1 Name,Parent 1 Relationship,Parent 1 Phone",
      "H-1,Ali,Hassan,F9,Ahmed Hassan,father,0501110003",
      "H-2,Sara,Hassan,F9,Sara Khaled,mother,0501110004",
      "H-3,Omar,Hassan,F9,ahmed  hassan,father,0501110003",
    ].join("\n");
    const importId = await stageConfirmedImport(fixture, csv);
    const summary = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    expect(summary).toMatchObject({ students_created: 3, parents_created: 2, parents_linked: 3 });

    await asAdmin(fixture.schoolId, async (tx) => {
      const links = await tx<{ admission_number: string; parent: string }[]>`
        SELECT s.admission_number, u.display_name AS parent
        FROM app.parent_child_links AS l
        JOIN app.students AS s ON s.id = l.student_id AND s.school_id = l.school_id
        JOIN app.users AS u ON u.id = l.parent_user_id AND u.school_id = l.school_id
        WHERE l.school_id = ${fixture.schoolId}::uuid AND s.admission_number LIKE 'H-%'
        ORDER BY s.admission_number
      `;
      expect(links.map((l) => [l.admission_number, l.parent])).toEqual([
        ["H-1", "Ahmed Hassan"],
        ["H-2", "Sara Khaled"],
        ["H-3", "Ahmed Hassan"],
      ]);
    });
  });

  dbTest("a re-import that corrects a name also corrects the account's name", async () => {
    const fixture = await seedSchool();
    const first = await stageConfirmedImport(
      fixture,
      ["Student ID,First Name,Last Name", "R-1,Alhindi,Alhindi"].join("\n"),
    );
    await migrateStagedImport(
      db!,
      { importId: first, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    const fix = await stageConfirmedImport(
      fixture,
      ["Student ID,First Name,Last Name", "R-1,Bader,Alhindi"].join("\n"),
    );
    await migrateStagedImport(
      db!,
      { importId: fix, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );

    await asAdmin(fixture.schoolId, async (tx) => {
      const [row] = await tx<{ first_name: string; display_name: string }[]>`
        SELECT s.first_name, u.display_name
        FROM app.students AS s JOIN app.users AS u ON u.id = s.user_id AND u.school_id = s.school_id
        WHERE s.school_id = ${fixture.schoolId}::uuid AND s.admission_number = 'R-1'
      `;
      expect(row).toEqual({ first_name: "Bader", display_name: "Bader Alhindi" });
    });
  });
});

describe("placement by Arabic names", () => {
  dbTest("a grade and section typed in Arabic place the student", async () => {
    const fixture = await seedSchool();
    const sections = await seedSections(fixture);
    await asAdmin(fixture.schoolId, async (tx) => {
      await tx`UPDATE app.grade_levels SET name_ar = 'الصف الأول'
               WHERE school_id = ${fixture.schoolId}::uuid AND name = 'Grade 1'`;
      await tx`UPDATE app.sections SET name_ar = 'أ' WHERE id = ${sections["1A"]!}::uuid`;
    });
    const importId = await stageConfirmedImport(
      fixture,
      ["رقم الطالب,الاسم الأول,اسم العائلة,الصف,الشعبة", "AR-1,بدر,الهندي,الصف الأول,أ"].join("\n"),
    );
    const summary = await migrateStagedImport(
      db!,
      { importId, schoolId: fixture.schoolId },
      DEVELOPMENT_RECORD_KEYRING,
    );
    expect(summary).toMatchObject({ students_created: 1, placed: 1, placement_conflicts: 0 });

    await asAdmin(fixture.schoolId, async (tx) => {
      const [row] = await tx<{ section_id: string }[]>`
        SELECT ss.section_id FROM app.student_sections AS ss
        JOIN app.students AS s ON s.id = ss.student_id AND s.school_id = ss.school_id
        WHERE s.school_id = ${fixture.schoolId}::uuid AND s.admission_number = 'AR-1'
      `;
      expect(row?.section_id).toBe(sections["1A"]!);
    });
  });
});
