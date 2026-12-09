// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withTenantTx } from "../../src/db/tenant-tx";
import { createLogger } from "../../src/logger";
import { createInvitationService } from "../../src/modules/auth/invitation/service";
import {
  assignRole,
  authenticatedRequest,
  createSchool,
  createTestApp,
  createTestDatabase,
  createUser,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TestApp, TestDatabase } from "../harness";
import type { SchoolRecord, UserRecord } from "../harness/factories";

/**
 * Inviting, or creating an account for, an email the school already has. Both used to insert and
 * let the unique index throw, which surfaced as a 500 ("invite failed") — and the invite path
 * emailed nothing only because the insert happened to fail first. Each refusal is now a 409 with a
 * code the dashboard can explain, decided before anything is written or emailed.
 */

const integrationTest = test.skipIf(!integrationEnabled);

let database: TestDatabase | undefined;
let harness: TestApp | undefined;
let school: SchoolRecord | undefined;
let otherSchool: SchoolRecord | undefined;
let admin: UserRecord | undefined;

const uniqueEmail = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}@test.local`;

function adminAuth() {
  // The web channel: user management is a dashboard-only power.
  return {
    schoolId: school!.id,
    userId: admin!.id,
    roles: ["ORG_ADMIN" as const],
    channel: "web" as const,
  };
}

function post(path: string, body: Record<string, unknown>) {
  return authenticatedRequest(harness!, "POST", path, adminAuth(), {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

/** `invitation.sent` outbox rows — what the workers turn into an email — for this address. */
async function invitationEmailsQueued(email: string): Promise<number> {
  const [row] = await database!.sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM app.outbox_events
    WHERE event_name = 'invitation.sent' AND lower(payload->>'email') = ${email.toLowerCase()}
  `;
  return row!.count;
}

async function invitationRows(email: string): Promise<number> {
  const [row] = await database!.sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM app.invitations
    WHERE normalized_email = ${email.toLowerCase()}
  `;
  return row!.count;
}

describe("inviting or creating an email the school already has", () => {
  beforeAll(async () => {
    if (!integrationEnabled) return;

    database = await createTestDatabase();
    await migrateDatabase(database.url);
    school = await createSchool(database.sql, { slug: `dup-${crypto.randomUUID().slice(0, 8)}` });
    otherSchool = await createSchool(database.sql, {
      slug: `dup-other-${crypto.randomUUID().slice(0, 8)}`,
    });
    admin = await createUser(database.sql, school.id, { email: uniqueEmail("admin") });
    await assignRole(database.sql, school.id, admin.id, "ORG_ADMIN");

    const created = createTestApp({ database: database.sql });
    await created.ready;
    harness = created;
  }, 60_000);

  afterAll(async () => {
    harness?.keyStore.destroy();
    await database?.cleanup();
  });

  describe("POST /api/invitations", () => {
    integrationTest(
      "an existing member of the school is a 409 USER_EMAIL_DUPLICATE and emails no one",
      async () => {
        const email = uniqueEmail("member");
        await createUser(database!.sql, school!.id, { email });

        // Typed differently: the comparison is on the normalized address.
        const res = await post("/api/invitations", {
          email: `  ${email.toUpperCase()}`.trim(),
          role: "PRINCIPAL",
        });

        expect(res.status).toBe(409);
        expect(res.headers.get("content-type")).toBe("application/problem+json");
        expect(await res.json()).toMatchObject({ status: 409, code: "USER_EMAIL_DUPLICATE" });
        expect(await invitationRows(email)).toBe(0);
        expect(await invitationEmailsQueued(email)).toBe(0);
      },
    );

    integrationTest(
      "a pending invitation is a 409 INVITATION_ALREADY_PENDING, in any role, with no second email",
      async () => {
        const email = uniqueEmail("pending");
        const first = await post("/api/invitations", { email, role: "PRINCIPAL" });
        expect(first.status).toBe(201);
        expect(await invitationEmailsQueued(email)).toBe(1);

        for (const role of ["PRINCIPAL", "FINANCE"]) {
          const again = await post("/api/invitations", { email, role });
          expect(again.status).toBe(409);
          expect(await again.json()).toMatchObject({ code: "INVITATION_ALREADY_PENDING" });
        }

        expect(await invitationRows(email)).toBe(1);
        expect(await invitationEmailsQueued(email)).toBe(1);
      },
    );

    integrationTest("a revoked invitation no longer blocks a new one", async () => {
      const email = uniqueEmail("revoked");
      const first = await post("/api/invitations", { email, role: "FINANCE" });
      const { invitation } = (await first.json()) as { invitation: { id: string } };
      const revoked = await post(`/api/invitations/${invitation.id}/revoke`, {});
      expect(revoked.status).toBe(200);

      const again = await post("/api/invitations", { email, role: "FINANCE" });
      expect(again.status).toBe(201);
    });

    integrationTest(
      "the same email in another school does not block it: accounts are per school",
      async () => {
        const email = uniqueEmail("elsewhere");
        await createUser(database!.sql, otherSchool!.id, { email });

        const res = await post("/api/invitations", { email, role: "PRINCIPAL" });
        expect(res.status).toBe(201);
        expect(await invitationEmailsQueued(email)).toBe(1);
      },
    );

    integrationTest(
      "a concurrent duplicate that slips past the check still maps to INVITATION_ALREADY_PENDING",
      async () => {
        const email = uniqueEmail("race");
        const service = createInvitationService();
        const logger = createLogger({ destination: () => undefined });
        const create = () =>
          withTenantTx(database!.sql, { schoolId: school!.id, userId: admin!.id }, (tx) =>
            service.create(tx, { email, role: "PRINCIPAL" }, logger),
          );

        await create();
        // The service alone (no pre-check) hits uq_invitations_active.
        await expect(create()).rejects.toMatchObject({
          status: 409,
          code: "INVITATION_ALREADY_PENDING",
        });
        expect(await invitationEmailsQueued(email)).toBe(1);
      },
    );
  });

  describe("POST /api/invitations/bulk", () => {
    interface Recipient {
      email: string;
      status: string;
      invitation_id: string | null;
      error_message: string | null;
    }

    async function recipientsOf(bulkInviteId: string): Promise<Map<string, Recipient>> {
      const res = await authenticatedRequest(
        harness!,
        "GET",
        `/api/invitations/bulk/${bulkInviteId}/recipients?limit=100`,
        adminAuth(),
      );
      expect(res.status).toBe(200);
      const { recipients } = (await res.json()) as { recipients: Recipient[] };
      return new Map(recipients.map((r) => [r.email.toLowerCase(), r]));
    }

    integrationTest(
      "skips a member and a pending invitation with a reason each, and invites a repeated email once",
      async () => {
        const member = uniqueEmail("bulk-member");
        await createUser(database!.sql, school!.id, { email: member });
        const pending = uniqueEmail("bulk-pending");
        expect((await post("/api/invitations", { email: pending, role: "FINANCE" })).status).toBe(
          201,
        );
        const fresh = uniqueEmail("bulk-fresh");
        const elsewhere = uniqueEmail("bulk-elsewhere");
        await createUser(database!.sql, otherSchool!.id, { email: elsewhere });

        const res = await post("/api/invitations/bulk", {
          role: "INSTRUCTOR",
          recipients: [
            { email: member.toUpperCase() },
            { email: pending },
            { email: fresh },
            { email: fresh.toUpperCase() },
            { email: elsewhere },
            { email: fresh },
          ],
        });

        expect(res.status).toBe(201);
        const batch = (await res.json()) as {
          id: string;
          total_count: number;
          failed_count: number;
          duplicate_emails: string[];
        };
        // The repeats of `fresh` are reported as typed, and not counted as recipients.
        expect(batch.duplicate_emails).toEqual([fresh.toUpperCase(), fresh]);
        expect(batch.total_count).toBe(4);
        expect(batch.failed_count).toBe(2);

        const recipients = await recipientsOf(batch.id);
        expect(recipients.size).toBe(4);
        expect(recipients.get(member)).toMatchObject({
          status: "failed",
          invitation_id: null,
          error_message: "USER_EMAIL_DUPLICATE",
        });
        expect(recipients.get(pending)).toMatchObject({
          status: "failed",
          invitation_id: null,
          error_message: "INVITATION_ALREADY_PENDING",
        });
        // Left for the worker to send: the fresh address, and one that is only in another school.
        expect(recipients.get(fresh)).toMatchObject({ status: "pending", error_message: null });
        expect(recipients.get(elsewhere)).toMatchObject({ status: "pending", error_message: null });

        // Nothing written or emailed for the skipped rows.
        expect(await invitationRows(member)).toBe(0);
        expect(await invitationEmailsQueued(member)).toBe(0);
        expect(await invitationRows(pending)).toBe(1);
        expect(await invitationEmailsQueued(pending)).toBe(1);
      },
    );

    integrationTest(
      "a batch whose every address the school already has is still created, all skipped",
      async () => {
        const member = uniqueEmail("bulk-all");
        await createUser(database!.sql, school!.id, { email: member });

        const res = await post("/api/invitations/bulk", {
          role: "INSTRUCTOR",
          recipients: [{ email: member }],
        });

        expect(res.status).toBe(201);
        expect(await res.json()).toMatchObject({
          total_count: 1,
          sent_count: 0,
          failed_count: 1,
          duplicate_emails: [],
        });
      },
    );
  });

  describe("POST /api/users", () => {
    integrationTest("an existing member is a 409 USER_EMAIL_DUPLICATE, not a 500", async () => {
      const email = uniqueEmail("taken");
      await createUser(database!.sql, school!.id, { email });

      const res = await post("/api/users", {
        email: email.toUpperCase(),
        display_name: "Second Account",
        role: "PRINCIPAL",
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ status: 409, code: "USER_EMAIL_DUPLICATE" });
    });

    integrationTest("a pending invitation is a 409 INVITATION_ALREADY_PENDING", async () => {
      const email = uniqueEmail("invited");
      expect((await post("/api/invitations", { email, role: "PRINCIPAL" })).status).toBe(201);

      const res = await post("/api/users", {
        email,
        display_name: "Invited Already",
        role: "PRINCIPAL",
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "INVITATION_ALREADY_PENDING" });
      const [{ count }] = await database!.sql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM app.users WHERE normalized_email = ${email}
      `;
      expect(count).toBe(0);
      expect(await invitationEmailsQueued(email)).toBe(1);
    });

    integrationTest("the same email in another school is allowed", async () => {
      const email = uniqueEmail("shared");
      await createUser(database!.sql, otherSchool!.id, { email });

      const res = await post("/api/users", {
        email,
        display_name: "Shared Email",
        role: "PRINCIPAL",
      });
      expect(res.status).toBe(201);
    });
  });
});
