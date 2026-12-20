/**
 * A new school's time zone follows its country (setup guide plan F2.2): a Jordanian school starts
 * on Asia/Amman, not the Africa/Casablanca column default, and a country with no entry keeps the
 * default. The language is left alone (English).
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, expect, test } from "bun:test";

import { createTestApp, createTestDatabase, integrationEnabled, migrateDatabase } from "../harness";

import type { TestApp, TestDatabase } from "../harness";

const testDb = integrationEnabled ? test : test.skip;

let database: TestDatabase | undefined;
let harness: TestApp | undefined;

beforeAll(async () => {
  if (!integrationEnabled) return;
  delete process.env.TURNSTILE_SECRET_KEY;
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

async function register(alpha2: string): Promise<string> {
  const [reference] = await database!.sql<{ country: string; currency: string }[]>`
    SELECT
      (SELECT id FROM app.countries WHERE alpha2_code = ${alpha2}) AS country,
      (SELECT id FROM app.currencies WHERE code = 'USD') AS currency
  `;
  const unique = crypto.randomUUID().slice(0, 8);
  const response = await harness!.app.request("/api/schools/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": crypto.randomUUID() },
    body: JSON.stringify({
      school_name: `Zone School ${unique}`,
      slug: `zone-school-${unique}`,
      email: `office+${unique}@zone.example`,
      country_id: reference!.country,
      default_currency_id: reference!.currency,
      admin_email: `admin+${unique}@zone.example`,
      captcha_token: "test-token",
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { school: { id: string } };
  return body.school.id;
}

async function settingsOf(schoolId: string) {
  const [row] = await database!.sql<{ timezone: string; locale: string }[]>`
    SELECT timezone, locale FROM app.school_settings WHERE school_id = ${schoolId}
  `;
  const [audit] = await database!.sql<{ timezone: string }[]>`
    SELECT new_values->>'timezone' AS timezone FROM app.audit_logs
    WHERE school_id = ${schoolId} AND target_table = 'school_settings' AND action = 'insert'
  `;
  return { ...row!, auditedTimezone: audit?.timezone };
}

testDb("a Jordanian school starts on Asia/Amman, in English", async () => {
  const settings = await settingsOf(await register("JO"));
  expect(settings).toEqual({ timezone: "Asia/Amman", locale: "en", auditedTimezone: "Asia/Amman" });
});

testDb("a Saudi school starts on Asia/Riyadh", async () => {
  expect((await settingsOf(await register("SA"))).timezone).toBe("Asia/Riyadh");
});

testDb("a country with no mapped zone keeps the column default", async () => {
  const settings = await settingsOf(await register("US"));
  expect(settings.timezone).toBe("Africa/Casablanca");
  expect(settings.auditedTimezone).toBe("Africa/Casablanca");
});
