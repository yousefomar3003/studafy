import { isServableUploadScanStatus } from "@studafy/constants";

import { emitAuditLog } from "../../../middleware/auditEmitter";

import type { UpdateSchoolIdentityBody } from "./schemas";
import type { UploadScanStatus } from "@studafy/constants";
import type { TransactionSql } from "postgres";

/**
 * School identity (000308): the name and Arabic name (app.schools) and the address, phone and logo
 * (app.school_identity) a school shows on its documents. Edited by the school admin from School
 * settings; kept apart from the settings row and its PATCH so each saves and audits on its own.
 *
 * Every function runs in the caller's tenant transaction (app.school_id armed). Storage calls are
 * the route's: the logo is staged, inspected and copied with no transaction open, and only the row
 * naming it is written here (../../storage/staged-promotion.ts).
 */

export const SCHOOL_LOGO_CONTENT_CLASS = "school.logo";

export interface SchoolIdentityRow {
  name: string;
  name_ar: string | null;
  email: string;
  address: string | null;
  phone: string | null;
  logo_storage_key: string | null;
  logo_mime_type: string | null;
  logo_size_bytes: number | null;
  logo_scan_status: UploadScanStatus;
  /** When the identity row last changed; null when the school has none yet. */
  updated_at: Date | null;
}

/** The fields an identity change is audited by (never the storage key itself). */
type AuditedIdentity = Pick<SchoolIdentityRow, "name" | "name_ar" | "address" | "phone">;

export async function getSchoolIdentity(
  tx: TransactionSql,
  schoolId: string,
): Promise<SchoolIdentityRow> {
  const [row] = await tx<
    (Omit<SchoolIdentityRow, "logo_size_bytes" | "logo_scan_status"> & {
      logo_size_bytes: string | null;
      logo_scan_status: UploadScanStatus | null;
    })[]
  >`
    SELECT school.name, school.name_ar, school.email,
           identity.address, identity.phone,
           identity.logo_storage_key, identity.logo_mime_type,
           identity.logo_size_bytes::text AS logo_size_bytes,
           identity.logo_scan_status::text AS logo_scan_status,
           identity.updated_at
    FROM app.schools AS school
    LEFT JOIN app.school_identity AS identity ON identity.school_id = school.id
    WHERE school.id = ${schoolId}::uuid
  `;
  if (!row) throw new Error("The armed school was not found.");
  return {
    ...row,
    logo_size_bytes: row.logo_size_bytes === null ? null : Number(row.logo_size_bytes),
    logo_scan_status: row.logo_scan_status ?? "unscanned",
  };
}

/** `""` (after trimming) clears an optional field; undefined leaves it as it is. */
function cleared(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/**
 * Change the name, Arabic name, address or phone. Only what was sent and differs is written and
 * audited; a change to nothing returns the identity as it is.
 */
export async function updateSchoolIdentity(
  tx: TransactionSql,
  schoolId: string,
  input: UpdateSchoolIdentityBody,
): Promise<SchoolIdentityRow> {
  const before = await getSchoolIdentity(tx, schoolId);
  const next: Partial<AuditedIdentity> = {};
  if (input.name !== undefined && input.name.trim() !== before.name) next.name = input.name.trim();
  for (const key of ["name_ar", "address", "phone"] as const) {
    // eslint-disable-next-line security/detect-object-injection -- `key` is one of three literal field names
    const value = cleared(input[key]);
    // eslint-disable-next-line security/detect-object-injection -- as above
    if (value !== undefined && value !== before[key]) next[key] = value;
  }
  if (Object.keys(next).length === 0) return before;

  if (next.name !== undefined || next.name_ar !== undefined) {
    await tx`
      UPDATE app.schools SET
        name = ${next.name ?? before.name},
        name_ar = ${next.name_ar !== undefined ? next.name_ar : before.name_ar},
        updated_at = GREATEST(CURRENT_TIMESTAMP, created_at)
      WHERE id = ${schoolId}::uuid
    `;
  }
  if (next.address !== undefined || next.phone !== undefined) {
    const address = next.address !== undefined ? next.address : before.address;
    const phone = next.phone !== undefined ? next.phone : before.phone;
    await tx`
      INSERT INTO app.school_identity (school_id, address, phone)
      VALUES (${schoolId}::uuid, ${address}, ${phone})
      ON CONFLICT (school_id) DO UPDATE SET
        address = EXCLUDED.address,
        phone = EXCLUDED.phone,
        updated_at = GREATEST(CURRENT_TIMESTAMP, app.school_identity.created_at)
    `;
  }

  const oldValues: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof AuditedIdentity)[]) {
    // eslint-disable-next-line security/detect-object-injection -- `key` comes from `next`'s own literal keys
    oldValues[key] = before[key];
  }
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_identity",
    targetId: schoolId,
    oldValues,
    newValues: { ...next },
  });
  return getSchoolIdentity(tx, schoolId);
}

export interface StoredLogo {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Point the school at a new logo, already copied to permanent/ and charged to the quota by the
 * route. The logo waits for its malware scan before it is served. Returns the replaced logo's key,
 * for the caller to free once this transaction has committed.
 */
export async function setSchoolLogo(
  tx: TransactionSql,
  schoolId: string,
  logo: StoredLogo,
): Promise<{ previousKey: string | null }> {
  const before = await getSchoolIdentity(tx, schoolId);
  await tx`
    INSERT INTO app.school_identity (
      school_id, logo_storage_key, logo_mime_type, logo_size_bytes, logo_scan_status
    ) VALUES (
      ${schoolId}::uuid, ${logo.storageKey}, ${logo.mimeType}, ${logo.sizeBytes},
      'scanning'::app.upload_scan_status
    )
    ON CONFLICT (school_id) DO UPDATE SET
      logo_storage_key = EXCLUDED.logo_storage_key,
      logo_mime_type = EXCLUDED.logo_mime_type,
      logo_size_bytes = EXCLUDED.logo_size_bytes,
      logo_scan_status = EXCLUDED.logo_scan_status,
      updated_at = GREATEST(CURRENT_TIMESTAMP, app.school_identity.created_at)
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_identity",
    targetId: schoolId,
    oldValues: before.logo_storage_key
      ? {
          logo: true,
          logo_mime_type: before.logo_mime_type,
          logo_size_bytes: before.logo_size_bytes,
        }
      : { logo: false },
    newValues: { logo: true, logo_mime_type: logo.mimeType, logo_size_bytes: logo.sizeBytes },
  });
  return {
    previousKey:
      before.logo_storage_key && before.logo_storage_key !== logo.storageKey
        ? before.logo_storage_key
        : null,
  };
}

/** Remove the logo. Returns its key for the caller to free after commit; null when there was none. */
export async function removeSchoolLogo(
  tx: TransactionSql,
  schoolId: string,
): Promise<{ removedKey: string | null }> {
  const before = await getSchoolIdentity(tx, schoolId);
  if (!before.logo_storage_key) return { removedKey: null };
  await tx`
    UPDATE app.school_identity SET
      logo_storage_key = NULL,
      logo_mime_type = NULL,
      logo_size_bytes = NULL,
      updated_at = GREATEST(CURRENT_TIMESTAMP, created_at)
    WHERE school_id = ${schoolId}::uuid
  `;
  await emitAuditLog(tx, {
    action: "update",
    targetTable: "school_identity",
    targetId: schoolId,
    oldValues: {
      logo: true,
      logo_mime_type: before.logo_mime_type,
      logo_size_bytes: before.logo_size_bytes,
    },
    newValues: { logo: false },
  });
  return { removedKey: before.logo_storage_key };
}

/** What the admin is told about a stored logo's scan: served, still being checked, or refused. */
export function logoStatus(scanStatus: UploadScanStatus): "ready" | "checking" | "rejected" {
  if (isServableUploadScanStatus(scanStatus)) return "ready";
  return scanStatus === "scanning" ? "checking" : "rejected";
}
