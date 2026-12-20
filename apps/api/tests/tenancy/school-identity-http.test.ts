/**
 * School identity (`/api/schools/current/identity`, 000308): the school admin edits the name,
 * Arabic name, address, phone and logo the school shows on its documents.
 *
 * Covers: who may read and write it, validation, the audit trail, and the logo's whole path --
 * staged through the storage gateway, checked again at promote, charged to the quota, shown only
 * after its malware scan, replaced and removed with the old file freed.
 *
 * Requires a live PostgreSQL instance, gated on TEST_DATABASE_URL.
 */

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { withTenantTx } from "../../src/db/tenant-tx";
import { readLetterheadSource } from "../../src/modules/tenancy/identity/letterhead";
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
import { fakeStorage } from "../harness/fake-storage";

import type { UploadScanRequest } from "../../src/lib/storage/upload-scan";
import type { TestApp, TestDatabase } from "../harness";
import type { Role } from "@studafy/constants";

const describeDb = integrationEnabled ? describe : describe.skip;

const storage = fakeStorage();
const scanJobs: UploadScanRequest[] = [];
let database: TestDatabase | undefined;
let harness: TestApp | undefined;

interface Actor {
  schoolId: string;
  userId: string;
  roles: Role[];
  channel: "web";
}

let admin: Actor;
let principal: Actor;
let otherAdmin: Actor;

async function actor(schoolId: string, role: Role): Promise<Actor> {
  const user = await createUser(database!.sql, schoolId, {
    email: `${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@identity.test`,
  });
  await assignRole(database!.sql, schoolId, user.id, role);
  return { schoolId, userId: user.id, roles: [role], channel: "web" };
}

beforeAll(async () => {
  if (!integrationEnabled) return;
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  const school = await createSchool(database.sql, { name: "Al Noor School" });
  const other = await createSchool(database.sql, { name: "Other School" });
  admin = await actor(school.id, "ORG_ADMIN");
  principal = await actor(school.id, "PRINCIPAL");
  otherAdmin = await actor(other.id, "ORG_ADMIN");
  const created = createTestApp({
    database: database.sql,
    storage,
    uploadScanEnqueuer: async (requests) => {
      scanJobs.push(...requests);
    },
  });
  await created.ready;
  harness = created;
}, 60_000);

afterAll(async () => {
  harness?.keyStore.destroy();
  await database?.cleanup();
});

function call(who: Actor, method: string, path: string, body?: unknown) {
  return authenticatedRequest(harness!, method, path, who, {
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

interface IdentityDto {
  name: string;
  name_ar: string | null;
  email: string;
  address: string | null;
  phone: string | null;
  logo: {
    content_type: string;
    size_bytes: number;
    status: "ready" | "checking" | "rejected";
    url: string | null;
  } | null;
}

async function identity(who: Actor = admin): Promise<IdentityDto> {
  const response = await call(who, "GET", "/api/schools/current/identity");
  expect(response.status).toBe(200);
  return (await response.json()) as IdentityDto;
}

/** Stage a file through the gateway, as the browser does, and "upload" it to the fake bucket. */
async function stage(contentType: string, sizeBytes: number, who: Actor = admin) {
  const response = await call(who, "POST", "/api/storage/uploads/request-upload", {
    content_class: "school.logo",
    file_name: "logo.png",
    content_type: contentType,
    size_bytes: Math.min(sizeBytes, 1024),
  });
  if (response.status !== 200 && response.status !== 201) return { response, key: null };
  const { storage_key } = (await response.json()) as { storage_key: string };
  storage.objects.set(storage_key, { contentType, sizeBytes });
  return { response, key: storage_key };
}

async function auditRows(schoolId: string) {
  return database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return tx<{ old_values: Record<string, unknown>; new_values: Record<string, unknown> }[]>`
      SELECT old_values, new_values FROM app.audit_logs
      WHERE target_table = 'school_identity' AND school_id = ${schoolId}
      ORDER BY created_at, id
    `;
  });
}

async function markScanned(schoolId: string, storageKey: string, verdict: "clean" | "failed") {
  await database!.sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL ROLE studafy_admin");
    await tx`SELECT set_config('app.school_id', ${schoolId}, true)`;
    await tx`
      UPDATE app.school_identity SET logo_scan_status = ${verdict}::app.upload_scan_status
      WHERE logo_storage_key = ${storageKey}
    `;
  });
}

/** What printed documents (receipts, invoices, payslips) read for their letterhead. */
function letterheadSource(who: Actor = admin) {
  return withTenantTx(database!.sql, { schoolId: who.schoolId, userId: who.userId }, (tx) =>
    readLetterheadSource(tx, who.schoolId),
  );
}

describeDb("school identity: name, address and phone", () => {
  test("starts with the registered name and nothing else", async () => {
    const body = await identity();
    expect(body).toMatchObject({
      name: "Al Noor School",
      name_ar: null,
      address: null,
      phone: null,
      logo: null,
    });
    expect(body.email).toContain("@");
  });

  test("the admin saves the names, address and phone, and the change is audited", async () => {
    const response = await call(admin, "PATCH", "/api/schools/current/identity", {
      name: "  Al Noor International School ",
      name_ar: "مدرسة النور الدولية",
      address: "Wasfi Al-Tal St. 15\nKhalda, Amman",
      phone: "+962 6 555-0100",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      name: "Al Noor International School",
      name_ar: "مدرسة النور الدولية",
      address: "Wasfi Al-Tal St. 15\nKhalda, Amman",
      phone: "+962 6 555-0100",
    });

    const audits = await auditRows(admin.schoolId);
    expect(audits.at(-1)).toMatchObject({
      old_values: { name: "Al Noor School", name_ar: null, address: null, phone: null },
      new_values: {
        name: "Al Noor International School",
        name_ar: "مدرسة النور الدولية",
        phone: "+962 6 555-0100",
      },
    });

    // Receipts and documents read the name from app.schools: it changed there.
    const [school] = await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      return tx<{ name: string }[]>`SELECT name FROM app.schools WHERE id = ${admin.schoolId}`;
    });
    expect(school!.name).toBe("Al Noor International School");
  });

  test("an empty value clears an optional field; an unchanged save writes no audit row", async () => {
    const before = (await auditRows(admin.schoolId)).length;
    const unchanged = await call(admin, "PATCH", "/api/schools/current/identity", {
      name: "Al Noor International School",
    });
    expect(unchanged.status).toBe(200);
    expect((await auditRows(admin.schoolId)).length).toBe(before);

    const response = await call(admin, "PATCH", "/api/schools/current/identity", { phone: "" });
    expect(response.status).toBe(200);
    expect(((await response.json()) as IdentityDto).phone).toBeNull();
    expect((await auditRows(admin.schoolId)).at(-1)).toMatchObject({
      old_values: { phone: "+962 6 555-0100" },
      new_values: { phone: null },
    });
  });

  test("refuses a blank name, a bad phone, an over-long address and unknown fields", async () => {
    for (const body of [
      { name: "   " },
      { phone: "call us" },
      { phone: "12" },
      { address: "x".repeat(501) },
      { email: "new@school.test" },
      {},
    ]) {
      const response = await call(admin, "PATCH", "/api/schools/current/identity", body);
      expect({ body, status: response.status }).toEqual({ body, status: 400 });
    }
  });

  test("the letterhead starts with the registered name and no logo; another school sees its own", async () => {
    const response = await call(otherAdmin, "GET", "/api/schools/current/letterhead");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: "Other School",
      name_ar: null,
      address: null,
      phone: null,
      logo_url: null,
      logo_url_expires_at: null,
    });
  });

  test("only the school admin may read or change it", async () => {
    expect((await call(principal, "GET", "/api/schools/current/identity")).status).toBe(403);
    expect(
      (await call(principal, "PATCH", "/api/schools/current/identity", { name: "Hijack" })).status,
    ).toBe(403);
  });

  test("another school's admin sees and changes only their own school", async () => {
    const response = await call(otherAdmin, "PATCH", "/api/schools/current/identity", {
      address: "Elsewhere",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: "Other School", address: "Elsewhere" });
    expect((await identity()).address).toBe("Wasfi Al-Tal St. 15\nKhalda, Amman");
  });
});

describeDb("school identity: logo", () => {
  let firstKey: string;

  test("an uploaded logo is kept, scanned, and shown only once clean", async () => {
    const staged = await stage("image/png", 40_000);
    expect(staged.key).not.toBeNull();

    const response = await call(admin, "PUT", "/api/schools/current/identity/logo", {
      upload_key: staged.key,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as IdentityDto;
    expect(body.logo).toMatchObject({
      content_type: "image/png",
      size_bytes: 40_000,
      status: "checking",
      url: null,
    });

    firstKey = staged.key!.replace(/^temp\//, "permanent/");
    expect(storage.objects.has(firstKey)).toBe(true);
    expect(storage.objects.has(staged.key!)).toBe(false);
    expect(scanJobs).toContainEqual({
      target: "school_logo",
      schoolId: admin.schoolId,
      storageKey: firstKey,
    });

    await markScanned(admin.schoolId, firstKey, "clean");
    const shown = await identity();
    expect(shown.logo?.status).toBe("ready");
    expect(shown.logo?.url).toContain(firstKey);
    // Printed documents use the logo once its scan passed, with the names, address and phone.
    expect(await letterheadSource()).toEqual({
      name: shown.name,
      nameAr: shown.name_ar,
      address: shown.address,
      phone: shown.phone,
      logoKey: firstKey,
    });
    // Anyone in the school (here the principal, who cannot edit the identity) reads the letterhead
    // that certificates and transcripts print.
    const letterhead = await call(principal, "GET", "/api/schools/current/letterhead");
    expect(letterhead.status).toBe(200);
    expect(letterhead.headers.get("Cache-Control")).toBe("private, no-store");
    const printed = (await letterhead.json()) as { logo_url: string | null; name: string };
    expect(printed).toMatchObject({
      name: shown.name,
      logo_url: expect.stringContaining(firstKey),
    });

    expect((await auditRows(admin.schoolId)).at(-1)).toMatchObject({
      old_values: { logo: false },
      new_values: { logo: true, logo_mime_type: "image/png", logo_size_bytes: 40_000 },
    });
  });

  test("a replacement frees the old file; a failed scan is reported, never served", async () => {
    const staged = await stage("image/webp", 20_000);
    const response = await call(admin, "PUT", "/api/schools/current/identity/logo", {
      upload_key: staged.key,
    });
    expect(response.status).toBe(200);
    expect(storage.objects.has(firstKey)).toBe(false);

    const secondKey = staged.key!.replace(/^temp\//, "permanent/");
    // Still being scanned: documents print without it.
    expect((await letterheadSource()).logoKey).toBeNull();
    const checking = await call(principal, "GET", "/api/schools/current/letterhead");
    expect(((await checking.json()) as { logo_url: string | null }).logo_url).toBeNull();
    await markScanned(admin.schoolId, secondKey, "failed");
    expect((await identity()).logo).toMatchObject({ status: "rejected", url: null });
    expect((await letterheadSource()).logoKey).toBeNull();
  });

  test("the stored file must fit the class: an SVG or an oversize image is refused", async () => {
    const svg = await call(admin, "POST", "/api/storage/uploads/request-upload", {
      content_class: "school.logo",
      file_name: "logo.svg",
      content_type: "image/svg+xml",
      size_bytes: 1000,
    });
    expect(svg.status).toBe(400);

    // Claimed small, stored big: refused at promote, and nothing is written.
    const staged = await stage("image/png", 3 * 1024 * 1024);
    const before = await identity();
    const response = await call(admin, "PUT", "/api/schools/current/identity/logo", {
      upload_key: staged.key,
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect((await identity()).logo).toEqual(before.logo);
  });

  test("a key from another school cannot be attached", async () => {
    const staged = await stage("image/png", 1000, otherAdmin);
    const response = await call(admin, "PUT", "/api/schools/current/identity/logo", {
      upload_key: staged.key,
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  test("the principal may not stage or set a logo", async () => {
    const staged = await stage("image/png", 1000, principal);
    expect(staged.response.status).toBe(403);
    const response = await call(principal, "PUT", "/api/schools/current/identity/logo", {
      upload_key: "temp/whatever/logo.png",
    });
    expect(response.status).toBe(403);
  });

  test("removing the logo deletes its file and is audited", async () => {
    const current = await database!.sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE studafy_admin");
      await tx`SELECT set_config('app.school_id', ${admin.schoolId}, true)`;
      return tx<{ key: string }[]>`
        SELECT logo_storage_key AS key FROM app.school_identity WHERE school_id = ${admin.schoolId}
      `;
    });
    const key = current[0]!.key;
    expect(storage.objects.has(key)).toBe(true);

    const response = await call(admin, "DELETE", "/api/schools/current/identity/logo");
    expect(response.status).toBe(200);
    expect(((await response.json()) as IdentityDto).logo).toBeNull();
    expect(storage.objects.has(key)).toBe(false);
    expect((await auditRows(admin.schoolId)).at(-1)).toMatchObject({
      old_values: { logo: true },
      new_values: { logo: false },
    });

    // Removing again is a no-op.
    expect((await call(admin, "DELETE", "/api/schools/current/identity/logo")).status).toBe(200);
  });
});
