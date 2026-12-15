/**
 * A school's third-party API credentials (e.g. its government e-invoicing Client-Id and Secret-Key),
 * sealed at rest.
 *
 * They use the records keyring (ADR-019, AES-256-GCM, the platform's one encryption of per-school
 * secrets) under their own subject kind, `school_credential`, bound to the school and the field, so
 * a sealed value cannot be moved to another school or field. This is the only door to that keyring
 * for code that must never touch school-defined record data (finance, see
 * tests/records/record-data-boundary.test.ts): it seals and opens credentials, nothing else.
 */

import { openRecordValue, sealRecordValue, type RecordKeyring } from "@studafy/records";

/** The keyring credentials are sealed with (the records keyring). */
export type SchoolCredentialKeyring = RecordKeyring;

export interface SealedSchoolCredential {
  ciphertext: Uint8Array;
  keyId: string;
  mask: string;
}

function context(schoolId: string, fieldId: string) {
  return { schoolId, subjectKind: "school_credential" as const, subjectId: schoolId, fieldId };
}

export function sealSchoolCredential(
  keyring: SchoolCredentialKeyring,
  schoolId: string,
  fieldId: string,
  value: string,
): SealedSchoolCredential {
  return sealRecordValue(keyring, context(schoolId, fieldId), "short_text", value);
}

/** The plaintext. Callers hand it straight to the provider and never log or return it. */
export function openSchoolCredential(
  keyring: SchoolCredentialKeyring,
  schoolId: string,
  fieldId: string,
  sealed: { ciphertext: Uint8Array; keyId: string; mask: string | null },
): string {
  return String(
    openRecordValue(keyring, context(schoolId, fieldId), {
      ciphertext: sealed.ciphertext,
      keyId: sealed.keyId,
      mask: sealed.mask ?? "",
    }).unwrap(),
  );
}
