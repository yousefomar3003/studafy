// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, mock, test } from "bun:test";

import {
  buildLetterhead,
  fetchLetterheadLogo,
  letterheadContact,
  letterheadNames,
  logoFormat,
} from "./letterhead";

import type { StorageService } from "../../../lib/storage";
import type { Logger } from "../../../logger";

/** A 1x1 PNG. */
const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const JPEG_HEAD = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_HEAD = Uint8Array.from(Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ", "latin1"));

const SOURCE = {
  name: "Al Noor School",
  nameAr: "مدرسة النور",
  address: "Wasfi Al-Tal St. 15\nKhalda, Amman",
  phone: "+962 6 555 0100",
  logoKey: "permanent/school-1/school-logo/logo.png",
};

function storageStub(presign?: () => never): StorageService {
  return {
    presign: presign ?? ((key: string) => ({ url: `https://storage.test/${key}?signed` })),
  } as unknown as StorageService;
}

function logger(): Logger & { warnings: unknown[] } {
  const warnings: unknown[] = [];
  return { warn: (...args: unknown[]) => warnings.push(args), warnings } as unknown as Logger & {
    warnings: unknown[];
  };
}

const answering = (body: Uint8Array | null, status = 200) =>
  mock(() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;

describe("letterhead text", () => {
  test("an Arabic page prints the Arabic name, falling back to the name; bilingual prints both", () => {
    expect(letterheadNames(SOURCE, "en")).toEqual(["Al Noor School"]);
    expect(letterheadNames(SOURCE, "ar")).toEqual(["مدرسة النور"]);
    expect(letterheadNames(SOURCE, "bilingual")).toEqual(["Al Noor School", "مدرسة النور"]);
    expect(letterheadNames({ ...SOURCE, nameAr: null }, "ar")).toEqual(["Al Noor School"]);
    expect(letterheadNames({ ...SOURCE, nameAr: null }, "bilingual")).toEqual(["Al Noor School"]);
  });

  test("address and phone share one line; a multi-line address is joined with commas", () => {
    expect(letterheadContact(SOURCE)).toBe("Wasfi Al-Tal St. 15, Khalda, Amman - +962 6 555 0100");
    expect(letterheadContact({ address: null, phone: "+962 6 555 0100" })).toBe("+962 6 555 0100");
    expect(letterheadContact({ address: "  ", phone: null })).toBeNull();
  });

  test("only PNG and JPEG can go on a PDF", () => {
    expect(logoFormat(PNG_1X1)).toBe("png");
    expect(logoFormat(JPEG_HEAD)).toBe("jpeg");
    expect(logoFormat(WEBP_HEAD)).toBeNull();
  });
});

describe("fetchLetterheadLogo", () => {
  test("reads the logo through a signed URL", async () => {
    const fetchImpl = answering(PNG_1X1);
    const logo = await fetchLetterheadLogo(SOURCE, storageStub(), { fetchImpl });
    expect(logo).toEqual({ format: "png", bytes: PNG_1X1 });
    expect((fetchImpl as unknown as ReturnType<typeof mock>).mock.calls[0]![0]).toBe(
      `https://storage.test/${SOURCE.logoKey}?signed`,
    );
  });

  test("no logo, or no storage: nothing is fetched", async () => {
    const fetchImpl = answering(PNG_1X1);
    expect(await fetchLetterheadLogo({ logoKey: null }, storageStub(), { fetchImpl })).toBeNull();
    expect(await fetchLetterheadLogo(SOURCE, null, { fetchImpl })).toBeNull();
    expect((fetchImpl as unknown as ReturnType<typeof mock>).mock.calls).toHaveLength(0);
  });

  test("a storage error leaves the logo off and is logged", async () => {
    for (const [storage, fetchImpl] of [
      [storageStub(), answering(null, 403)],
      [storageStub(), mock(() => Promise.reject(new Error("timeout"))) as unknown as typeof fetch],
      [
        storageStub(() => {
          throw new Error("no credentials");
        }),
        answering(PNG_1X1),
      ],
    ] as const) {
      const log = logger();
      expect(await fetchLetterheadLogo(SOURCE, storage, { fetchImpl, log })).toBeNull();
      expect(log.warnings).toHaveLength(1);
    }
  });

  test("a WebP logo is left off quietly", async () => {
    const log = logger();
    const fetchImpl = answering(WEBP_HEAD);
    expect(await fetchLetterheadLogo(SOURCE, storageStub(), { fetchImpl, log })).toBeNull();
    expect(log.warnings).toHaveLength(0);
  });

  test("buildLetterhead puts it together for the page's language", async () => {
    const letterhead = await buildLetterhead(SOURCE, "ar", storageStub(), {
      fetchImpl: answering(PNG_1X1),
    });
    expect(letterhead).toEqual({
      names: ["مدرسة النور"],
      contact: "Wasfi Al-Tal St. 15, Khalda, Amman - +962 6 555 0100",
      logo: { format: "png", bytes: PNG_1X1 },
    });
  });
});
