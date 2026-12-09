// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  materialPageImageKey,
  materialPageImagePrefix,
  materialPageRenderJobId,
  parseMaterialPageImageKey,
} from "./material-page-images";

const SCHOOL = "11111111-1111-4111-8111-111111111111";
const OTHER_SCHOOL = "33333333-3333-4333-8333-333333333333";
const MATERIAL = "22222222-2222-4222-8222-222222222222";

describe("material page image keys", () => {
  test("a page sits in the material's own folder, under the page prefix", () => {
    expect(materialPageImageKey(SCHOOL, MATERIAL, 7)).toBe(
      `permanent/${SCHOOL}/${MATERIAL}/page-7.jpg`,
    );
    expect(
      materialPageImageKey(SCHOOL, MATERIAL, 7).startsWith(
        materialPageImagePrefix(SCHOOL, MATERIAL),
      ),
    ).toBe(true);
    // The prefix never matches the folder's thumbnail.jpg / preview.jpg.
    expect(
      `permanent/${SCHOOL}/${MATERIAL}/preview.jpg`.startsWith(
        materialPageImagePrefix(SCHOOL, MATERIAL),
      ),
    ).toBe(false);
  });

  test("parses its own keys back, for the right school only", () => {
    const key = materialPageImageKey(SCHOOL, MATERIAL, 12);
    expect(parseMaterialPageImageKey(key, SCHOOL)).toEqual({ materialId: MATERIAL, page: 12 });
    expect(parseMaterialPageImageKey(key, OTHER_SCHOOL)).toBeNull();
  });

  test("rejects keys that are not a rendered page", () => {
    for (const key of [
      `permanent/${SCHOOL}/${MATERIAL}/thumbnail.jpg`,
      `permanent/${SCHOOL}/${MATERIAL}/page-0.jpg`,
      `permanent/${SCHOOL}/${MATERIAL}/page-01.jpg`,
      `permanent/${SCHOOL}/${MATERIAL}/page-3.png`,
      `permanent/${SCHOOL}/materials/page-3.jpg`,
      `temp/${SCHOOL}/${MATERIAL}/page-3.jpg`,
      `permanent/${SCHOOL}/${MATERIAL}/x/page-3.jpg`,
    ]) {
      expect(parseMaterialPageImageKey(key, SCHOOL)).toBeNull();
    }
  });

  test("the render job id is deterministic and free of ':'", () => {
    const id = materialPageRenderJobId(SCHOOL, MATERIAL, 3);
    expect(id).toBe(materialPageRenderJobId(SCHOOL, MATERIAL, 3));
    expect(id).not.toBe(materialPageRenderJobId(SCHOOL, MATERIAL, 4));
    expect(id).not.toContain(":");
  });
});
