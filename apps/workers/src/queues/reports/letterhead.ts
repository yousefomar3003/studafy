/**
 * The school's letterhead on a report card (000308): its name in the report's language, address,
 * phone and logo. The same rules as the API's printed documents
 * (apps/api/src/modules/tenancy/identity/letterhead.ts; the workers image does not carry the API):
 * the logo only once its malware scan passed, PNG or JPEG only (pdf-lib cannot embed WebP), and any
 * storage error leaves it off rather than failing the report.
 */

import { isServableUploadScanStatus } from "@studafy/constants";

import { workerLogger } from "../../log";

import type { WorkerLogger } from "../../log";
import type { TransactionSql } from "postgres";

export interface LetterheadSource {
  name: string;
  nameAr: string | null;
  address: string | null;
  phone: string | null;
  logoKey: string | null;
}

export interface ReportLogo {
  format: "png" | "jpeg";
  bytes: Uint8Array;
}

export interface ReportLetterhead {
  /** The main name first; a bilingual report prints both. */
  names: string[];
  contact: string | null;
  logo: ReportLogo | null;
}

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_READ_TIMEOUT_MS = 5000;

export async function readLetterheadSource(
  tx: TransactionSql,
  schoolId: string,
): Promise<LetterheadSource> {
  const [row] = await tx<
    {
      name: string;
      name_ar: string | null;
      address: string | null;
      phone: string | null;
      logo_storage_key: string | null;
      logo_scan_status: string | null;
    }[]
  >`
    SELECT school.name, school.name_ar, identity.address, identity.phone,
           identity.logo_storage_key, identity.logo_scan_status::text AS logo_scan_status
    FROM app.schools AS school
    LEFT JOIN app.school_identity AS identity ON identity.school_id = school.id
    WHERE school.id = ${schoolId}::uuid
  `;
  if (!row) return { name: "", nameAr: null, address: null, phone: null, logoKey: null };
  return {
    name: row.name,
    nameAr: row.name_ar?.trim() || null,
    address: row.address,
    phone: row.phone,
    logoKey:
      row.logo_storage_key && isServableUploadScanStatus(row.logo_scan_status)
        ? row.logo_storage_key
        : null,
  };
}

export function letterheadNames(
  source: Pick<LetterheadSource, "name" | "nameAr">,
  language: "en" | "ar" | "bilingual",
): string[] {
  if (language === "en") return [source.name];
  if (language === "ar") return [source.nameAr ?? source.name];
  return source.nameAr && source.nameAr !== source.name
    ? [source.name, source.nameAr]
    : [source.name];
}

export function letterheadContact(
  source: Pick<LetterheadSource, "address" | "phone">,
): string | null {
  const parts = [source.address, source.phone]
    .map((part) => part?.trim().replace(/\s*\n\s*/g, ", ") ?? "")
    .filter((part) => part !== "");
  return parts.length > 0 ? parts.join(" - ") : null;
}

export function logoFormat(bytes: Uint8Array): ReportLogo["format"] | null {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  return null;
}

/** Reads one object from the app files bucket (ReportS3Client.get). */
export type ObjectReader = (key: string) => Promise<Uint8Array>;

export async function readReportLogo(
  source: Pick<LetterheadSource, "logoKey">,
  read: ObjectReader | undefined,
  context: { schoolId: string; jobId: string },
  log: WorkerLogger = workerLogger,
): Promise<ReportLogo | null> {
  if (!source.logoKey || !read) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const bytes = await Promise.race([
      read(source.logoKey),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), LOGO_READ_TIMEOUT_MS);
      }),
    ]);
    if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) {
      throw new Error(`unexpected logo size ${bytes.length}`);
    }
    const format = logoFormat(bytes);
    return format ? { format, bytes } : null;
  } catch (error) {
    log.warn(
      {
        school_id: context.schoolId,
        job_id: context.jobId,
        err: error instanceof Error ? error.message : String(error),
      },
      "school logo left off a report card: it could not be read from storage",
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}
