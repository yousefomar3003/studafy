/**
 * On-demand page render (render-material-page) tests.
 *
 * The render itself runs the real unpdf + @napi-rs/canvas path against the committed ai-ingestion
 * fixtures. The processor runs against an in-memory fake S3 and a fake postgres.js `Sql` that
 * answers the worker's one material lookup, so its whole contract -- the key scheme, idempotency,
 * the per-material cap, the type and readiness gates, the delete race -- is covered without a
 * database. The material row's own RLS and tenant filter are the derivation worker's (same query
 * shape, same withSystemTenantTx), which derivation.worker.test.ts exercises against a real one.
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { loadImage } from "@napi-rs/canvas";
import {
  MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL,
  materialPageImageKey,
  materialPageImagePrefix,
} from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { renderPdfPageJpeg } from "./derivation.worker";
import { processMaterialPageRender } from "./page-render.worker";

import type { MaterialDerivationConfig } from "./derivation.worker";
import type { DerivationS3Client } from "./s3";
import type { Job } from "bullmq";
import type { Sql } from "postgres";

const FIXTURE_DIR = join(import.meta.dir, "..", "ai-ingestion", "__fixtures__", "files");
// 8 pages.
const MULTI_PAGE_PDF = "long-readings-chapter.pdf";

async function fixtureBytes(file: string): Promise<Uint8Array> {
  return new Uint8Array(await Bun.file(join(FIXTURE_DIR, file)).bytes());
}

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const MATERIAL_ID = "22222222-2222-4222-8222-222222222222";
const STORAGE_KEY = `permanent/${SCHOOL_ID}/33333333-3333-4333-8333-333333333333/reader.pdf`;

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface MaterialRow {
  storage_key: string | null;
  mime_type: string;
  ingest_status: string;
}

/**
 * A fake postgres.js pool whose every `app.materials` read answers with the next entry of `rows`
 * (the last one repeats), recording the tenant each transaction armed.
 */
function fakeSql(rows: (MaterialRow | undefined)[]) {
  const armedSchools: unknown[] = [];
  let reads = 0;
  const result = (list: unknown[]) =>
    Object.assign(Promise.resolve(list), { execute: () => Promise.resolve(list) });
  const tx = ((strings: TemplateStringsArray, ...params: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("set_config('app.school_id'")) armedSchools.push(params[0]);
    if (text.includes("FROM app.materials")) {
      const row = rows[Math.min(reads, rows.length - 1)];
      reads += 1;
      return result(row ? [row] : []);
    }
    return result([]);
  }) as unknown as Record<string, unknown>;
  tx.unsafe = async () => undefined;
  const sql = { begin: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as unknown as Sql;
  return { sql, armedSchools, reads: () => reads };
}

function fakeS3() {
  const objects = new Map<string, Buffer>();
  const puts: string[] = [];
  const client: DerivationS3Client = {
    async getObject({ Key }) {
      const bytes = objects.get(Key);
      if (!bytes)
        throw Object.assign(new Error("NoSuchKey"), { $metadata: { httpStatusCode: 404 } });
      return {
        Body: (async function* () {
          yield bytes;
        })(),
      };
    },
    async putObject({ Key, Body }) {
      puts.push(Key);
      objects.set(Key, Buffer.from(Body));
    },
    async listKeys({ Prefix }) {
      return [...objects.keys()].filter((key) => key.startsWith(Prefix));
    },
    async deleteObject({ Key }) {
      objects.delete(Key);
    },
  };
  return { client, objects, puts };
}

const readyPdf: MaterialRow = {
  storage_key: STORAGE_KEY,
  mime_type: "application/pdf",
  ingest_status: "ready",
};

function job(page: unknown, data: Record<string, unknown> = {}): Job {
  return {
    id: randomUUID(),
    name: "render-material-page",
    data: { schoolId: SCHOOL_ID, materialId: MATERIAL_ID, page, ...data },
  } as unknown as Job;
}

function config(sql: Sql, s3: DerivationS3Client): MaterialDerivationConfig {
  return { databaseUrl: "postgres://unused", sql, s3, bucket: "test-bucket" };
}

async function withPdf(s3: ReturnType<typeof fakeS3>) {
  s3.objects.set(STORAGE_KEY, Buffer.from(await fixtureBytes(MULTI_PAGE_PDF)));
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

describe("renderPdfPageJpeg", () => {
  test("renders a page other than the first, fit within the preview's 1280px", async () => {
    const jpeg = await renderPdfPageJpeg(await fixtureBytes(MULTI_PAGE_PDF), 5);
    const image = await loadImage(jpeg);
    expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(1280);
    expect(Math.min(image.width, image.height)).toBeGreaterThan(0);
    // JPEG magic number.
    expect([...jpeg.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  test("refuses a page past the document's end", async () => {
    await expect(renderPdfPageJpeg(await fixtureBytes(MULTI_PAGE_PDF), 9)).rejects.toThrow(
      /out of range/,
    );
  });

  test("refuses bytes that are not a PDF", async () => {
    await expect(renderPdfPageJpeg(await fixtureBytes("corrupt-not-a-pdf.pdf"), 1)).rejects.toThrow(
      /not a valid PDF/,
    );
  });
});

// ---------------------------------------------------------------------------
// Processor
// ---------------------------------------------------------------------------

describe("processMaterialPageRender", () => {
  test("renders the page to the material's deterministic page key, in its own school", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    await withPdf(s3);

    const result = await processMaterialPageRender(job(3), config(db.sql, s3.client));

    expect(result).toEqual({ processed: true, outcome: "rendered" });
    const key = `permanent/${SCHOOL_ID}/${MATERIAL_ID}/page-3.jpg`;
    expect(materialPageImageKey(SCHOOL_ID, MATERIAL_ID, 3)).toBe(key);
    expect(s3.puts).toEqual([key]);
    expect((await loadImage(new Uint8Array(s3.objects.get(key)!))).width).toBeGreaterThan(0);
    // The original is only read.
    expect(
      s3.objects.get(STORAGE_KEY)!.equals(Buffer.from(await fixtureBytes(MULTI_PAGE_PDF))),
    ).toBe(true);
    // Every read ran in a transaction armed with the job's school.
    expect(db.armedSchools.every((school) => school === SCHOOL_ID)).toBe(true);
  });

  test("is idempotent: a duplicate or retried job finds the page and writes nothing", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    await withPdf(s3);

    await processMaterialPageRender(job(2), config(db.sql, s3.client));
    const again = await processMaterialPageRender(job(2), config(db.sql, s3.client));

    expect(again).toEqual({ processed: true, outcome: "rendered" });
    expect(s3.puts).toHaveLength(1);
  });

  test("skips once the material has its cap of rendered pages", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    await withPdf(s3);
    for (let page = 100; page < 100 + MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL; page += 1) {
      s3.objects.set(materialPageImageKey(SCHOOL_ID, MATERIAL_ID, page), Buffer.from("x"));
    }

    const result = await processMaterialPageRender(job(1), config(db.sql, s3.client));

    expect(result).toMatchObject({ processed: true, outcome: "skipped" });
    expect(s3.puts).toEqual([]);
  });

  test("a page already rendered is still served at the cap", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    await withPdf(s3);
    for (let page = 1; page <= MATERIAL_PAGE_IMAGE_MAX_PER_MATERIAL; page += 1) {
      s3.objects.set(materialPageImageKey(SCHOOL_ID, MATERIAL_ID, page), Buffer.from("x"));
    }

    const result = await processMaterialPageRender(job(4), config(db.sql, s3.client));

    expect(result).toEqual({ processed: true, outcome: "rendered" });
    expect(s3.puts).toEqual([]);
  });

  test("skips a page past the PDF's end without writing", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    await withPdf(s3);

    const result = await processMaterialPageRender(job(42), config(db.sql, s3.client));

    expect(result).toEqual({ processed: true, outcome: "skipped", reason: "page is out of range" });
    expect(s3.puts).toEqual([]);
  });

  test("skips a material that is not a PDF, not ready, gone, or has no file", async () => {
    for (const row of [
      { ...readyPdf, mime_type: "image/png" },
      {
        ...readyPdf,
        mime_type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
      { ...readyPdf, ingest_status: "scanning" },
      { ...readyPdf, storage_key: null },
      undefined,
    ]) {
      const s3 = fakeS3();
      await withPdf(s3);
      const result = await processMaterialPageRender(job(1), config(fakeSql([row]).sql, s3.client));
      expect(result).toMatchObject({ processed: true, outcome: "skipped" });
      expect(s3.puts).toEqual([]);
    }
  });

  test("skips a missing or corrupt source instead of failing", async () => {
    const missing = fakeS3();
    expect(
      await processMaterialPageRender(job(1), config(fakeSql([readyPdf]).sql, missing.client)),
    ).toMatchObject({ outcome: "skipped" });

    const corrupt = fakeS3();
    corrupt.objects.set(STORAGE_KEY, Buffer.from(await fixtureBytes("corrupt-not-a-pdf.pdf")));
    expect(
      await processMaterialPageRender(job(1), config(fakeSql([readyPdf]).sql, corrupt.client)),
    ).toMatchObject({ outcome: "skipped" });
  });

  test("removes the page it just wrote when the material was deleted during the render", async () => {
    const db = fakeSql([readyPdf, undefined]);
    const s3 = fakeS3();
    await withPdf(s3);

    const result = await processMaterialPageRender(job(1), config(db.sql, s3.client));

    expect(result).toEqual({ processed: true, outcome: "skipped", reason: "material was deleted" });
    expect(s3.puts).toHaveLength(1);
    expect(
      [...s3.objects.keys()].filter((key) =>
        key.startsWith(materialPageImagePrefix(SCHOOL_ID, MATERIAL_ID)),
      ),
    ).toEqual([]);
  });

  test("rejects invalid job data without touching storage or the database", async () => {
    const db = fakeSql([readyPdf]);
    const s3 = fakeS3();
    for (const bad of [job(0), job(1.5), job("2"), job(1, { materialId: "not-a-uuid" })]) {
      expect(await processMaterialPageRender(bad, config(db.sql, s3.client))).toEqual({
        processed: false,
        reason: "invalid job data",
      });
    }
    expect(db.reads()).toBe(0);
  });

  test("throws (so BullMQ retries) when storage is not configured", async () => {
    await expect(
      processMaterialPageRender(job(1), {
        databaseUrl: "postgres://unused",
        sql: fakeSql([readyPdf]).sql,
        s3: null,
      }),
    ).rejects.toThrow(/not configured/);
  });
});
