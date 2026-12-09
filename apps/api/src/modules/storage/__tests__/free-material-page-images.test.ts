/**
 * Freeing a deleted material's rendered page images (the pages Ask AI answers cited). No column
 * records them, so the delete lists the material's page prefix and frees what it finds through
 * freeStoredObjects -- the same reference check, HEAD, remove and meter release as every other
 * freed key. Runs over a fake bucket and a fake transaction runner.
 */

import { materialPageImageKey } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import { freeMaterialPageImages } from "../free-objects";

import type { TxRunner } from "../../../db/tenant-tx";
import type { StorageService } from "../../../lib/storage";
import type { TransactionSql } from "postgres";

const SCHOOL = "00000000-0000-4000-8000-000000000001";
const MATERIAL = "00000000-0000-4000-8000-000000000050";
const OTHER_MATERIAL = "00000000-0000-4000-8000-000000000051";

function fakeBucket(keys: Record<string, number>) {
  const objects = new Map(Object.entries(keys));
  const listed: string[] = [];
  const storage = {
    ttlSeconds: 900,
    check: async () => true,
    presign: () => ({ url: "", expiresAt: new Date() }),
    exists: async (key: string) => objects.has(key),
    size: async (key: string) => objects.get(key) ?? 0,
    head: async (key: string) => {
      const size = objects.get(key);
      return size === undefined ? null : { contentType: "image/jpeg", sizeBytes: size };
    },
    checksumSha256: async () => "",
    copy: async () => undefined,
    remove: async (key: string) => {
      objects.delete(key);
    },
    async *list(prefix: string) {
      listed.push(prefix);
      for (const [key, sizeBytes] of objects) {
        if (key.startsWith(prefix)) yield { key, sizeBytes };
      }
    },
  } satisfies StorageService;
  return { storage, objects, listed };
}

/** A runner whose referenced-keys check finds nothing, recording the bytes released. */
function fakeRunner(referenced: string[] = []) {
  const released: number[] = [];
  const runTx: TxRunner = async (fn) => {
    const tx = ((strings: TemplateStringsArray, ...params: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes("referenced_storage_keys")) {
        const asked = params[0] as string[];
        return Promise.resolve(
          asked.filter((key) => referenced.includes(key)).map((key) => ({ key })),
        );
      }
      if (sql.includes("add_storage_usage")) released.push(Number(params[0]));
      return Promise.resolve([]);
    }) as unknown as TransactionSql;
    return fn(tx);
  };
  return { runTx, released };
}

describe("freeMaterialPageImages", () => {
  test("removes every rendered page of the deleted material and nothing else", async () => {
    const page3 = materialPageImageKey(SCHOOL, MATERIAL, 3);
    const page12 = materialPageImageKey(SCHOOL, MATERIAL, 12);
    const otherPage = materialPageImageKey(SCHOOL, OTHER_MATERIAL, 3);
    const preview = `permanent/${SCHOOL}/${MATERIAL}/preview.jpg`;
    const bucket = fakeBucket({ [page3]: 100, [page12]: 200, [otherPage]: 300, [preview]: 400 });
    const runner = fakeRunner();

    const freed = await freeMaterialPageImages(bucket.storage, runner.runTx, SCHOOL, [MATERIAL]);

    expect(freed).toBe(300);
    expect([...bucket.objects.keys()].sort()).toEqual([otherPage, preview].sort());
    expect(bucket.listed).toEqual([`permanent/${SCHOOL}/${MATERIAL}/page-`]);
  });

  test("frees nothing when no storage is configured or no material was deleted", async () => {
    const runner = fakeRunner();
    expect(await freeMaterialPageImages(null, runner.runTx, SCHOOL, [MATERIAL])).toBe(0);
    const bucket = fakeBucket({ [materialPageImageKey(SCHOOL, MATERIAL, 1)]: 10 });
    expect(await freeMaterialPageImages(bucket.storage, runner.runTx, SCHOOL, [])).toBe(0);
    expect(bucket.objects.size).toBe(1);
  });

  test("a bucket that cannot list leaves the pages (for the orphan sweep) without failing", async () => {
    const bucket = fakeBucket({ [materialPageImageKey(SCHOOL, MATERIAL, 1)]: 10 });
    const storage: StorageService = {
      ...bucket.storage,
      // eslint-disable-next-line require-yield -- throws before yielding, like a failed LIST
      async *list() {
        throw new Error("bucket unavailable");
      },
    };

    expect(await freeMaterialPageImages(storage, fakeRunner().runTx, SCHOOL, [MATERIAL])).toBe(0);
    expect(bucket.objects.size).toBe(1);
  });
});
