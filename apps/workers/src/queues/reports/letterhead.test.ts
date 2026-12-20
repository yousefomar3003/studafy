// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import { letterheadContact, letterheadNames, logoFormat, readReportLogo } from "./letterhead";

import type { WorkerLogger } from "../../log";

const PNG_HEAD = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP_HEAD = Uint8Array.from(Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ", "latin1"));
const CONTEXT = { schoolId: "school-1", jobId: "job-1" };

function recordingLogger(): WorkerLogger & { warnings: unknown[] } {
  const warnings: unknown[] = [];
  return {
    info: () => undefined,
    error: () => undefined,
    warn: (fields, message) => warnings.push({ fields, message }),
    warnings,
  };
}

describe("report card letterhead", () => {
  test("names follow the report's language; the address and phone share a line", () => {
    const source = { name: "Al Noor School", nameAr: "مدرسة النور" };
    expect(letterheadNames(source, "en")).toEqual(["Al Noor School"]);
    expect(letterheadNames(source, "ar")).toEqual(["مدرسة النور"]);
    expect(letterheadNames(source, "bilingual")).toEqual(["Al Noor School", "مدرسة النور"]);
    expect(letterheadNames({ ...source, nameAr: null }, "ar")).toEqual(["Al Noor School"]);
    expect(letterheadContact({ address: "Khalda\nAmman", phone: "+962 6 555 0100" })).toBe(
      "Khalda, Amman - +962 6 555 0100",
    );
    expect(letterheadContact({ address: null, phone: null })).toBeNull();
  });

  test("reads a PNG or JPEG logo; WebP is left off quietly", async () => {
    const log = recordingLogger();
    const source = { logoKey: "permanent/school-1/school-logo/logo" };
    expect(await readReportLogo(source, async () => PNG_HEAD, CONTEXT, log)).toEqual({
      format: "png",
      bytes: PNG_HEAD,
    });
    expect(await readReportLogo(source, async () => WEBP_HEAD, CONTEXT, log)).toBeNull();
    expect(logoFormat(WEBP_HEAD)).toBeNull();
    expect(log.warnings).toHaveLength(0);
  });

  test("no logo or no bucket reads nothing; a storage error is logged and the logo left off", async () => {
    const log = recordingLogger();
    let reads = 0;
    const read = async () => {
      reads += 1;
      return PNG_HEAD;
    };
    expect(await readReportLogo({ logoKey: null }, read, CONTEXT, log)).toBeNull();
    expect(await readReportLogo({ logoKey: "k" }, undefined, CONTEXT, log)).toBeNull();
    expect(reads).toBe(0);

    const failing = async () => {
      throw new Error("AccessDenied");
    };
    expect(await readReportLogo({ logoKey: "k" }, failing, CONTEXT, log)).toBeNull();
    expect(log.warnings).toEqual([
      {
        fields: { school_id: "school-1", job_id: "job-1", err: "AccessDenied" },
        message: "school logo left off a report card: it could not be read from storage",
      },
    ]);
  });
});
