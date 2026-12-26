/**
 * Announcement edit / cancel / withdraw HTTP tests.
 *
 * Full HTTP path with RLS armed, as announcements-http.test.ts: editing and cancelling a scheduled
 * announcement, withdrawing a published one (and that it leaves the recipient's notifications and
 * unread count while the admin history keeps it), the race between cancelling and the publish
 * sweep's claim, and who may do each.
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/announcements/announcements-lifecycle-http.test.ts
 */

import { publishAnnouncement } from "@studafy/announcements";
import { ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  authenticatedRequest,
  createFullTenant,
  createTestApp,
  createTestDatabase,
  integrationEnabled,
  migrateDatabase,
} from "../harness";

import type { TenantFixture, TestApp, TestAuthContext, TestDatabase } from "../harness";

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

interface AnnouncementResponse {
  id: string;
  title: string;
  status: "scheduled" | "published" | "cancelled" | "withdrawn";
  audience_type: string;
  audience_role: string | null;
  scheduled_at: string;
  published_at: string | null;
  cancelled_at: string | null;
  withdrawn_at: string | null;
  recipient_count: number;
  notified_count: number;
}

type Actor = TestAuthContext;

function admin(fixture: TenantFixture): Actor {
  return {
    schoolId: fixture.schoolId,
    userId: fixture.users.ORG_ADMIN.id,
    roles: [ROLES.ORG_ADMIN],
  };
}

function teacher(fixture: TenantFixture): Actor {
  return {
    schoolId: fixture.schoolId,
    userId: fixture.teachers[0]!.userId,
    roles: [ROLES.INSTRUCTOR],
  };
}

async function call(
  actor: Actor,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await authenticatedRequest(
    harness!,
    method,
    path,
    actor,
    body === undefined
      ? undefined
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

async function scheduleOne(
  fixture: TenantFixture,
  overrides: Record<string, unknown> = {},
  actor: Actor = admin(fixture),
): Promise<AnnouncementResponse> {
  const { status, body } = await call(actor, "POST", "/api/announcements", {
    title: `Scheduled ${crypto.randomUUID().slice(0, 8)}`,
    body: "Not yet.",
    mandatory: true,
    audience_type: "role",
    audience_role: "INSTRUCTOR",
    scheduled_at: inAnHour(),
    ...overrides,
  });
  expect(status).toBe(201);
  return body as unknown as AnnouncementResponse;
}

async function publishOne(fixture: TenantFixture, title: string): Promise<AnnouncementResponse> {
  const { status, body } = await call(admin(fixture), "POST", "/api/announcements", {
    title,
    body: "Instructors: staff meeting moved.",
    mandatory: false,
    audience_type: "role",
    audience_role: "INSTRUCTOR",
  });
  expect(status).toBe(201);
  expect(body.status).toBe("published");
  return body as unknown as AnnouncementResponse;
}

async function inboxTitles(fixture: TenantFixture, userId: string): Promise<string[]> {
  const { status, body } = await call(
    { schoolId: fixture.schoolId, userId },
    "GET",
    "/api/notifications?limit=100",
  );
  expect(status).toBe(200);
  return (body.notifications as { title: string }[]).map((n) => n.title);
}

async function unreadCount(fixture: TenantFixture, userId: string): Promise<number> {
  const { status, body } = await call(
    { schoolId: fixture.schoolId, userId },
    "GET",
    "/api/notifications/unread-count",
  );
  expect(status).toBe(200);
  return body.unread_count as number;
}

async function auditRows(schoolId: string, announcementId: string) {
  return database!.sql<{ action: string; old_values: unknown; new_values: unknown }[]>`
    SELECT action::text AS action, old_values, new_values
    FROM app.audit_logs
    WHERE school_id = ${schoolId} AND target_table = 'announcements'
      AND target_id = ${announcementId}
    ORDER BY created_at
  `;
}

async function statusOf(announcementId: string): Promise<string> {
  const [row] = await database!.sql<{ status: string }[]>`
    SELECT status FROM app.announcements WHERE id = ${announcementId}::uuid
  `;
  return row!.status;
}

describeDb("editing a scheduled announcement", () => {
  test("replaces its content and schedule, and is audited", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const { status, body } = await call(
      admin(fixture),
      "PATCH",
      `/api/announcements/${created.id}`,
      {
        title: "Edited title",
        body: "Edited body.",
        mandatory: false,
        audience_type: "school",
        scheduled_at: later,
      },
    );

    expect(status).toBe(200);
    expect(body).toMatchObject({
      id: created.id,
      title: "Edited title",
      status: "scheduled",
      audience_type: "school",
      audience_role: null,
      recipient_count: 0,
    });
    expect(new Date(body.scheduled_at as string).toISOString()).toBe(later);

    const audit = await auditRows(fixture.schoolId, created.id);
    expect(audit.map((row) => row.action)).toEqual(["insert", "update"]);
    expect(audit[1]!.old_values).toMatchObject({ audience_type: "role", mandatory: true });
    expect(audit[1]!.new_values).toMatchObject({ title: "Edited title", audience_type: "school" });
  });

  test("without a future schedule it publishes now, with the edited content", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);
    const title = `Sent on edit ${crypto.randomUUID().slice(0, 8)}`;

    const { status, body } = await call(
      admin(fixture),
      "PATCH",
      `/api/announcements/${created.id}`,
      { title, body: "Now.", mandatory: true, audience_type: "role", audience_role: "INSTRUCTOR" },
    );

    expect(status).toBe(200);
    expect(body.status).toBe("published");
    expect(body.recipient_count).toBe(1);
    expect(await inboxTitles(fixture, fixture.users.INSTRUCTOR.id)).toContain(title);
  });

  test("is validated as compose is", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);

    const { status } = await call(admin(fixture), "PATCH", `/api/announcements/${created.id}`, {
      title: "Missing role",
      body: "No role named.",
      mandatory: true,
      audience_type: "role",
    });

    expect(status).toBe(400);
  });

  test("is refused once published, and for an unknown id", async () => {
    const fixture = await createFullTenant(database!.sql);
    const published = await publishOne(fixture, "Already out");
    const edit = {
      title: "Too late",
      body: "Already sent.",
      mandatory: true,
      audience_type: "school",
    };

    const conflict = await call(
      admin(fixture),
      "PATCH",
      `/api/announcements/${published.id}`,
      edit,
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("ANNOUNCEMENT_STATUS_CONFLICT");

    const missing = await call(
      admin(fixture),
      "PATCH",
      `/api/announcements/${crypto.randomUUID()}`,
      edit,
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("ANNOUNCEMENT_NOT_FOUND");
  });
});

describeDb("cancelling a scheduled announcement", () => {
  test("stops it for good: the publisher skips it, and it can't be edited or cancelled again", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);

    const { status, body } = await call(
      admin(fixture),
      "POST",
      `/api/announcements/${created.id}/cancel`,
    );
    expect(status).toBe(200);
    expect(body.status).toBe("cancelled");
    expect(body.cancelled_at).not.toBeNull();

    // The sweep's claim, run as if its time had come: nothing to publish.
    const outcome = await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      return publishAnnouncement(
        tx,
        fixture.schoolId,
        created.id,
        new Date(Date.now() + 2 * 60 * 60 * 1000),
      );
    });
    expect(outcome.published).toBe(false);
    expect(await statusOf(created.id)).toBe("cancelled");
    expect(await inboxTitles(fixture, fixture.users.INSTRUCTOR.id)).not.toContain(created.title);

    const again = await call(admin(fixture), "POST", `/api/announcements/${created.id}/cancel`);
    expect(again.status).toBe(409);
    const edit = await call(admin(fixture), "PATCH", `/api/announcements/${created.id}`, {
      title: "Revive",
      body: "No.",
      mandatory: true,
      audience_type: "school",
    });
    expect(edit.status).toBe(409);

    const audit = await auditRows(fixture.schoolId, created.id);
    expect(audit.at(-1)).toMatchObject({
      action: "update",
      old_values: { status: "scheduled" },
      new_values: { status: "cancelled" },
    });

    const history = await call(admin(fixture), "GET", "/api/announcements?status=cancelled");
    expect((history.body.items as { id: string }[]).map((item) => item.id)).toEqual([created.id]);
  });

  test("loses to a publish that already claimed the row: 409, and the announcement goes out", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let claimed!: () => void;
    const claimedRow = new Promise<void>((resolve) => (claimed = resolve));

    // The sweep claims the row and holds its transaction open.
    const sweep = database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      const result = await publishAnnouncement(
        tx,
        fixture.schoolId,
        created.id,
        new Date(Date.now() + 2 * 60 * 60 * 1000),
      );
      claimed();
      await released;
      return result;
    });
    await claimedRow;

    // The cancel blocks on the row lock until the sweep commits, then sees 'published'.
    const cancelling = call(admin(fixture), "POST", `/api/announcements/${created.id}/cancel`);
    await Bun.sleep(300);
    release();

    expect((await sweep).published).toBe(true);
    const cancel = await cancelling;
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe("ANNOUNCEMENT_STATUS_CONFLICT");
    expect(await statusOf(created.id)).toBe("published");
    expect(await inboxTitles(fixture, fixture.users.INSTRUCTOR.id)).toContain(created.title);
  });

  test("wins against a publish that comes after it: the publisher claims nothing", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);

    const cancel = await call(admin(fixture), "POST", `/api/announcements/${created.id}/cancel`);
    expect(cancel.status).toBe(200);

    // The immediate-publish path's claim (edit/compose) can't revive it either.
    const outcome = await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      return publishAnnouncement(tx, fixture.schoolId, created.id, new Date(Date.now() + 7.2e6));
    });
    expect(outcome).toEqual({ published: false, recipientCount: 0, notifiedCount: 0 });
  });
});

describeDb("withdrawing a published announcement", () => {
  test("removes it from the recipient's notifications and unread count, keeps it in the history", async () => {
    const fixture = await createFullTenant(database!.sql);
    const recipient = fixture.users.INSTRUCTOR.id;
    const unreadBefore = await unreadCount(fixture, recipient);
    const title = `Withdraw me ${crypto.randomUUID().slice(0, 8)}`;
    const published = await publishOne(fixture, title);

    expect(await inboxTitles(fixture, recipient)).toContain(title);
    expect(await unreadCount(fixture, recipient)).toBe(unreadBefore + 1);

    const { status, body } = await call(
      admin(fixture),
      "POST",
      `/api/announcements/${published.id}/withdraw`,
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: "withdrawn",
      recipient_count: published.recipient_count,
      notified_count: published.notified_count,
    });
    expect(body.withdrawn_at).not.toBeNull();
    expect(body.published_at).not.toBeNull();

    expect(await inboxTitles(fixture, recipient)).not.toContain(title);
    expect(await unreadCount(fixture, recipient)).toBe(unreadBefore);

    const history = await call(admin(fixture), "GET", "/api/announcements?limit=10");
    const row = (history.body.items as AnnouncementResponse[]).find(
      (item) => item.id === published.id,
    );
    expect(row?.status).toBe("withdrawn");
    const publishedOnly = await call(admin(fixture), "GET", "/api/announcements?status=published");
    expect((publishedOnly.body.items as { id: string }[]).map((item) => item.id)).not.toContain(
      published.id,
    );

    const audit = await auditRows(fixture.schoolId, published.id);
    expect(audit.at(-1)).toMatchObject({
      action: "update",
      old_values: { status: "published" },
      new_values: { status: "withdrawn", removed_notifications: 1 },
    });

    const again = await call(admin(fixture), "POST", `/api/announcements/${published.id}/withdraw`);
    expect(again.status).toBe(409);
  });

  test("is refused for a scheduled announcement (cancel it instead)", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);

    const { status, body } = await call(
      admin(fixture),
      "POST",
      `/api/announcements/${created.id}/withdraw`,
    );
    expect(status).toBe(409);
    expect(body.code).toBe("ANNOUNCEMENT_STATUS_CONFLICT");
  });

  test("the notification-removal function refuses an announcement that is not withdrawn", async () => {
    const fixture = await createFullTenant(database!.sql);
    const published = await publishOne(fixture, "Still live");

    const attempt = database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_app");
      await tx`SELECT set_config('app.school_id', ${fixture.schoolId}, true)`;
      await tx`SELECT set_config('app.user_id', ${fixture.users.ORG_ADMIN.id}, true)`;
      await tx`SELECT app.withdraw_announcement_notifications(${published.id}::uuid)`;
    });
    await expect(attempt).rejects.toThrow(/not withdrawn/);
    expect(await inboxTitles(fixture, fixture.users.INSTRUCTOR.id)).toContain("Still live");
  });
});

describeDb("who may edit, cancel and withdraw", () => {
  test("a caller holding neither notification permission may not", async () => {
    const fixture = await createFullTenant(database!.sql);
    const created = await scheduleOne(fixture);
    const student = {
      schoolId: fixture.schoolId,
      userId: fixture.users.STUDENT.id,
      roles: [ROLES.STUDENT],
    };

    expect((await call(student, "POST", `/api/announcements/${created.id}/cancel`)).status).toBe(
      403,
    );
    expect((await call(student, "POST", `/api/announcements/${created.id}/withdraw`)).status).toBe(
      403,
    );
    expect(await statusOf(created.id)).toBe("scheduled");
  });

  test("a teacher may cancel their own class announcement, not an admin's", async () => {
    const fixture = await createFullTenant(database!.sql);
    const classNotice = {
      mandatory: false,
      audience_type: "class",
      audience_role: undefined,
      audience_class_id: fixture.cls.id,
    };
    const own = await scheduleOne(fixture, classNotice, teacher(fixture));
    const admins = await scheduleOne(fixture, classNotice);

    const forbidden = await call(
      teacher(fixture),
      "POST",
      `/api/announcements/${admins.id}/cancel`,
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe("ANNOUNCEMENT_SCOPE_FORBIDDEN");
    expect(await statusOf(admins.id)).toBe("scheduled");

    const allowed = await call(teacher(fixture), "POST", `/api/announcements/${own.id}/cancel`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.status).toBe("cancelled");
  });

  test("a teacher's edit keeps the scoped rules: no school-wide audience", async () => {
    const fixture = await createFullTenant(database!.sql);
    const own = await scheduleOne(
      fixture,
      {
        mandatory: false,
        audience_type: "class",
        audience_role: undefined,
        audience_class_id: fixture.cls.id,
      },
      teacher(fixture),
    );

    const { status, body } = await call(teacher(fixture), "PATCH", `/api/announcements/${own.id}`, {
      title: "Wider",
      body: "To everyone.",
      mandatory: false,
      audience_type: "school",
      scheduled_at: inAnHour(),
    });
    expect(status).toBe(403);
    expect(body.code).toBe("ANNOUNCEMENT_SCOPE_FORBIDDEN");
  });
});
