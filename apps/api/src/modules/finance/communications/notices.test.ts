// "New invoice for <child>": the guardian's notice, its words in their language, and where it opens
// in the parent app. Needs a real PostgreSQL with migrations applied; gated on TEST_DATABASE_URL.

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  createSchool,
  createStudent,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
  type TestDatabase,
} from "../../../../tests/harness";

import { feesRoute, notifyInvoiceIssued } from "./service";

import type { TransactionSql } from "postgres";

const describeDb = integrationEnabled ? describe : describe.skip;

let db: TestDatabase;

beforeAll(async () => {
  if (!integrationEnabled) return;
  db = await createTestDatabase();
  await migrateDatabase(db.url);
});

afterAll(async () => {
  if (db?.cleanup) await db.cleanup();
});

/** As the webhook runs it: studafy_admin with the tenant scope set. */
async function asSystem<T>(schoolId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await db.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    result = await fn(tx);
  });
  return result as T;
}

describe("feesRoute", () => {
  test("a child's notice opens their fees; a family notice opens the household's", () => {
    expect(feesRoute("abc")).toBe("/parent/fees/abc");
    expect(feesRoute(null)).toBe("/parent/fees");
    expect(feesRoute()).toBe("/parent/fees");
  });
});

describeDb("notifyInvoiceIssued", () => {
  test("tells each guardian once, in their language, opening the child's fees", async () => {
    const school = await createSchool(db.sql);
    const mother = await createUser(db.sql, school.id, { displayName: "Mother" });
    const child = await createStudent(db.sql, school.id, { firstName: "Lina", lastName: "Haddad" });

    await asSystem(school.id, async (tx) => {
      await tx`UPDATE app.users SET status = 'active' WHERE id = ${mother.id}::uuid`;
      await tx`
        INSERT INTO app.user_notification_settings (school_id, user_id, locale)
        VALUES (${school.id}::uuid, ${mother.id}::uuid, 'ar')
        ON CONFLICT (user_id) DO UPDATE SET locale = EXCLUDED.locale
      `;
      const [family] = await tx<{ id: string }[]>`
        INSERT INTO app.families (school_id, display_name, primary_parent_user_id)
        VALUES (${school.id}::uuid, 'Haddad', ${mother.id}::uuid)
        RETURNING id
      `;
      await tx`
        INSERT INTO app.parent_child_links (school_id, parent_user_id, student_id, relationship, family_id)
        VALUES (${school.id}::uuid, ${mother.id}::uuid, ${child.id}::uuid, 'mother', ${family!.id}::uuid)
      `;
      await tx`
        INSERT INTO app.invoice_cache (
          school_id, student_id, currency_id, erpnext_docname, erpnext_status,
          total_amount_minor, outstanding_amount_minor, issued_date, due_date,
          erpnext_payload, last_synced_at
        ) VALUES (
          ${school.id}::uuid, ${child.id}::uuid, (SELECT id FROM app.currencies WHERE code = 'JOD'),
          'INV-NOTICE-1', 'submitted', 2741175, 2741175, CURRENT_DATE, CURRENT_DATE + 30,
          '{}'::jsonb, now()
        )
      `;
    });

    const first = await asSystem(school.id, (tx) =>
      notifyInvoiceIssued(tx, school.id, "INV-NOTICE-1"),
    );
    const again = await asSystem(school.id, (tx) =>
      notifyInvoiceIssued(tx, school.id, "INV-NOTICE-1"),
    );
    expect(first).toEqual({ delivered: 1, suppressed: 0 });
    expect(again).toEqual({ delivered: 0, suppressed: 0 });

    const rows = await asSystem(
      school.id,
      (tx) =>
        tx<{ notification_type: string; title: string; metadata: Record<string, string> }[]>`
        SELECT notification_type, title, metadata
        FROM app.notifications
        WHERE school_id = ${school.id}::uuid AND user_id = ${mother.id}::uuid
      `,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.notification_type).toBe("FEE_INVOICE_ISSUED");
    expect(rows[0]!.title).toBe("فاتورة جديدة لـ Lina Haddad: 2741.175 JOD");
    expect(rows[0]!.metadata).toEqual({
      student_id: child.id,
      invoice_id: "INV-NOTICE-1",
      route: `/parent/fees/${child.id}`,
    });
  });
});
