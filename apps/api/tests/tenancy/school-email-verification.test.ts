/**
 * A self-registered school verifies its contact email, asks for a new link, and is told when its
 * slug or email is taken. Each of these finds a school before knowing which one it is, and
 * app.schools shows studafy_app only the armed school's row (000243): as studafy_app every one of
 * them silently found nothing, so no emailed link could ever verify a school.
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL:
 *
 *   TEST_DATABASE_URL=postgres://... bun test tests/tenancy/school-email-verification.test.ts
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, expect, test } from "bun:test";

import { createTestApp, createTestDatabase, integrationEnabled, migrateDatabase } from "../harness";

import type { TestApp, TestDatabase } from "../harness";

const integrationTest = test.skipIf(!integrationEnabled);

let database: TestDatabase | undefined;
let harness: TestApp | undefined;
let countryId: string;
let currencyId: string;

beforeAll(async () => {
  if (!integrationEnabled) return;
  // No Turnstile secret: captcha is skipped, as in development.
  delete process.env.TURNSTILE_SECRET_KEY;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  const [reference] = await database.sql<{ country: string; currency: string }[]>`
    SELECT
      (SELECT id FROM app.countries WHERE alpha2_code = 'US') AS country,
      (SELECT id FROM app.currencies WHERE code = 'USD') AS currency
  `;
  countryId = reference!.country;
  currencyId = reference!.currency;
  const created = createTestApp({ database: database.sql });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

function post(path: string, body: unknown) {
  return harness!.app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

function register(unique: string, overrides: Record<string, string> = {}) {
  return post("/api/schools/register", {
    school_name: `Real School ${unique}`,
    slug: `real-school-${unique}`,
    email: `office+${unique}@realschool.example`,
    country_id: countryId,
    default_currency_id: currencyId,
    admin_email: `admin+${unique}@realschool.example`,
    captcha_token: "test-token",
    ...overrides,
  });
}

/** The tokens of the verification emails queued for a school, oldest first. */
async function emailedTokens(schoolId: string): Promise<string[]> {
  const rows = await database!.sql<{ token: string }[]>`
    SELECT payload->>'token' AS token FROM app.outbox_events
     WHERE school_id = ${schoolId} AND event_name = 'school.verificationEmailSent'
     ORDER BY id
  `;
  return rows.map((row) => row.token);
}

const verify = (token: string) =>
  harness!.app.request(`/api/schools/verify-email/${token}`, {
    headers: { "X-Forwarded-For": crypto.randomUUID() },
  });

async function registeredSchool(unique: string): Promise<string> {
  const response = await register(unique);
  expect(response.status).toBe(201);
  return ((await response.json()) as { school: { id: string } }).school.id;
}

integrationTest("the emailed link verifies the school once", async () => {
  const schoolId = await registeredSchool(crypto.randomUUID().slice(0, 8));
  const [token] = await emailedTokens(schoolId);

  const response = await verify(token!);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ state: "verified", school: { id: schoolId } });
  const [school] = await database!.sql<{ status: string }[]>`
    SELECT status FROM app.schools WHERE id = ${schoolId}::uuid
  `;
  expect(school!.status).toBe("active");

  expect((await verify(token!)).status).toBe(400);
});

integrationTest("a resent link replaces the first one", async () => {
  const unique = crypto.randomUUID().slice(0, 8);
  const schoolId = await registeredSchool(unique);
  const resent = await post("/api/schools/resend-verification", {
    email: `office+${unique}@realschool.example`,
  });
  expect(resent.status).toBe(200);

  const [first, second] = await emailedTokens(schoolId);
  expect((await verify(first!)).status).toBe(400);
  expect((await verify(second!)).status).toBe(200);
});

integrationTest("a taken slug or email is refused with its own code", async () => {
  const unique = crypto.randomUUID().slice(0, 8);
  await registeredSchool(unique);

  const slug = await register(unique, { email: `other+${unique}@realschool.example` });
  expect(slug.status).toBe(409);
  expect(((await slug.json()) as { code: string }).code).toBe("SCHOOL_SLUG_DUPLICATE");

  const email = await register(unique, { slug: `another-${unique}` });
  expect(email.status).toBe(409);
  expect(((await email.json()) as { code: string }).code).toBe("SCHOOL_EMAIL_DUPLICATE");
});
