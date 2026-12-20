import { isServableUploadScanStatus } from "@studafy/constants";

import type { StorageService } from "../../../lib/storage";
import type { Logger } from "../../../logger";
import type { TransactionSql } from "postgres";

/**
 * The top of a printed document (receipts, invoices, payslips): the school's name in the
 * document's language, its address and phone, and its logo (000308). Read in the caller's tenant
 * transaction; the logo bytes are fetched after it, with no transaction open, and anything that
 * goes wrong there leaves the logo off rather than failing the document.
 */

/** What the school keeps for its letterhead, as read in the tenant transaction. */
export interface LetterheadSource {
  name: string;
  nameAr: string | null;
  address: string | null;
  phone: string | null;
  /** Only a logo whose malware scan passed (the same rule as the identity card's "ready"). */
  logoKey: string | null;
}

/** A logo pdf-lib can draw. WebP (allowed for the logo) cannot be embedded, so it is left off. */
export interface LetterheadLogo {
  format: "png" | "jpeg";
  bytes: Uint8Array;
}

/** What a renderer prints at the top of the page. */
export interface Letterhead {
  /** The name or names to print, first the main one: an Arabic page prints the Arabic name. */
  names: string[];
  /** Address and phone on one line, when the school keeps either. */
  contact: string | null;
  logo: LetterheadLogo | null;
}

/** The logo limit (content class school.logo), so a bad object never reaches the PDF library. */
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_FETCH_TIMEOUT_MS = 3000;
const LOGO_URL_TTL_SECONDS = 60;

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

/** The names a page in `locale` prints: a bilingual page prints both, English first. */
export function letterheadNames(
  source: Pick<LetterheadSource, "name" | "nameAr">,
  locale: "en" | "ar" | "bilingual",
): string[] {
  if (locale === "en") return [source.name];
  if (locale === "ar") return [source.nameAr ?? source.name];
  return source.nameAr && source.nameAr !== source.name
    ? [source.name, source.nameAr]
    : [source.name];
}

export function letterheadContact(
  source: Pick<LetterheadSource, "address" | "phone">,
): string | null {
  // A multi-line address prints on the one line, its lines joined by commas.
  const parts = [source.address, source.phone]
    .map((part) => part?.trim().replace(/\s*\n\s*/g, ", ") ?? "")
    .filter((part) => part !== "");
  return parts.length > 0 ? parts.join(" - ") : null;
}

/** PNG or JPEG by their signatures; anything else (WebP, a corrupt object) is not drawn. */
export function logoFormat(bytes: Uint8Array): LetterheadLogo["format"] | null {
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

export interface LogoFetchOptions {
  log?: Logger | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * The logo's bytes, through a short-lived signed URL (the storage service has no read call).
 * Null with no logo, no storage, a WebP logo, or any storage error (logged as a warning).
 */
export async function fetchLetterheadLogo(
  source: Pick<LetterheadSource, "logoKey">,
  storage: StorageService | null,
  options: LogoFetchOptions = {},
): Promise<LetterheadLogo | null> {
  if (!source.logoKey || !storage) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const { url } = await storage.presign(source.logoKey, "GET", undefined, LOGO_URL_TTL_SECONDS, {
      inline: true,
    });
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(options.timeoutMs ?? LOGO_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`storage answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) {
      throw new Error(`unexpected logo size ${bytes.length}`);
    }
    const format = logoFormat(bytes);
    // A WebP logo is valid; it just cannot go on a PDF. Not worth a warning.
    return format ? { format, bytes } : null;
  } catch (error) {
    options.log?.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "school logo left off a printed document: it could not be read from storage",
    );
    return null;
  }
}

/** The whole letterhead for a page in `locale`. */
export async function buildLetterhead(
  source: LetterheadSource,
  locale: "en" | "ar" | "bilingual",
  storage: StorageService | null,
  options: LogoFetchOptions = {},
): Promise<Letterhead> {
  return {
    names: letterheadNames(source, locale),
    contact: letterheadContact(source),
    logo: await fetchLetterheadLogo(source, storage, options),
  };
}
