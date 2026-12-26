import {
  normalizeHeader,
  PARENT_RELATIONSHIPS,
  REQUIRED_STUDENT_IMPORT_FIELDS,
  STUDENT_IMPORT_FIELD_DEFINITIONS,
  STUDENT_IMPORT_FIELDS,
  STUDENT_STATUSES,
} from "@studafy/student-import";

import type { ColumnMapping, StudentImportField } from "@studafy/student-import";
import type { TFunction } from "i18next";

/**
 * Client-side logic for the import's column-mapping step (ST-300). The field list, aliases and
 * header normalisation come from `@studafy/student-import`, the same package the API maps with, so
 * what this page calls an exact or alias match is exactly what the server's suggestion accepts.
 */

export type { ColumnMapping, StudentImportField };

/**
 * Field display names and hints are translation keys, resolved with the caller's `t` at render time
 * so they follow a runtime language switch. The helpers below that build sentences take `t` too.
 */
export const FIELD_LABEL_KEYS: Readonly<Record<StudentImportField, string>> = {
  admission_number: "adminPeople.students.import.fields.admission_number",
  email: "adminPeople.students.import.fields.email",
  first_name: "adminPeople.students.import.fields.first_name",
  middle_name: "adminPeople.students.import.fields.middle_name",
  last_name: "adminPeople.students.import.fields.last_name",
  preferred_name: "adminPeople.students.import.fields.preferred_name",
  first_name_ar: "adminPeople.students.import.fields.first_name_ar",
  middle_name_ar: "adminPeople.students.import.fields.middle_name_ar",
  last_name_ar: "adminPeople.students.import.fields.last_name_ar",
  date_of_birth: "adminPeople.students.import.fields.date_of_birth",
  status: "adminPeople.students.import.fields.status",
  grade: "adminPeople.students.import.fields.grade",
  section: "adminPeople.students.import.fields.section",
  family: "adminPeople.students.import.fields.family",
  parent_email: "adminPeople.students.import.fields.parent_email",
  parent_name: "adminPeople.students.import.fields.parent_name",
  parent_phone: "adminPeople.students.import.fields.parent_phone",
  parent_relationship: "adminPeople.students.import.fields.parent_relationship",
  parent2_email: "adminPeople.students.import.fields.parent2_email",
  parent2_name: "adminPeople.students.import.fields.parent2_name",
  parent2_phone: "adminPeople.students.import.fields.parent2_phone",
  parent2_relationship: "adminPeople.students.import.fields.parent2_relationship",
};

const FIELD_HINT_KEYS: Readonly<Partial<Record<StudentImportField, string>>> = {
  admission_number: "adminPeople.students.import.hints.admission_number",
  email: "adminPeople.students.import.hints.email",
  date_of_birth: "adminPeople.students.import.hints.date_of_birth",
  status: "adminPeople.students.import.hints.status",
  parent_email: "adminPeople.students.import.hints.parent_email",
  parent_name: "adminPeople.students.import.hints.parent_name",
  parent_phone: "adminPeople.students.import.hints.parent_phone",
  parent_relationship: "adminPeople.students.import.hints.parent_relationship",
  grade: "adminPeople.students.import.hints.grade",
  section: "adminPeople.students.import.hints.section",
  family: "adminPeople.students.import.hints.family",
  parent2_email: "adminPeople.students.import.hints.parent_email",
  parent2_name: "adminPeople.students.import.hints.parent_name",
  parent2_phone: "adminPeople.students.import.hints.parent_phone",
  parent2_relationship: "adminPeople.students.import.hints.parent_relationship",
};

export function fieldLabel(field: StudentImportField, t: TFunction): string {
  // eslint-disable-next-line security/detect-object-injection -- `field` is a `StudentImportField`, keyed into this module's own fixed map
  return t(FIELD_LABEL_KEYS[field]);
}

/** The accepted values in the status/relationship hints are the CSV's literal codes, so they stay
 * untranslated inside the localized sentence. */
export function fieldHint(field: StudentImportField, t: TFunction): string | undefined {
  // eslint-disable-next-line security/detect-object-injection -- `field` is a `StudentImportField`, keyed into this module's own fixed map
  const key = FIELD_HINT_KEYS[field];
  if (!key) return undefined;
  if (field === "status") return t(key, { values: STUDENT_STATUSES.join(", ") });
  if (field === "parent_relationship" || field === "parent2_relationship") {
    return t(key, { values: PARENT_RELATIONSHIPS.join(", ") });
  }
  return t(key);
}

export { REQUIRED_STUDENT_IMPORT_FIELDS, STUDENT_IMPORT_FIELDS };

/**
 * How closely a source header's name matches the field it is mapped to. This is a statement about
 * the header text, not about the data in the column:
 * - `exact`: the header is the field's own name (`First Name` for `first_name`).
 * - `alias`: the header is a known alternative (`Surname` for `last_name`).
 * - `partial`: the header contains the field's name or an alias (`Student Last Name`). Only this
 *   page suggests these; the server never does, so they always need a look.
 * - `manual`: no name relation; someone chose it.
 */
export type MatchConfidence = "exact" | "alias" | "partial" | "manual";

/** Names shorter than this are too generic to look for inside a longer header ("dob", "last"). */
const MIN_PARTIAL_KEY_LENGTH = 5;

function fieldKeys(field: StudentImportField): { name: string; aliases: string[] } {
  return {
    name: normalizeHeader(field),
    aliases: STUDENT_IMPORT_FIELD_DEFINITIONS[field].aliases.map(normalizeHeader),
  };
}

/**
 * Words that put a header about someone other than the student: "Parent First Name" contains
 * "firstname" but is the parent's, and guessing it for the student's first name gave the student
 * their parent's name. Normalized like headers (lower case, no spaces).
 */
const OTHER_PERSON_WORDS = [
  "parent",
  "guardian",
  "father",
  "mother",
  "emergency",
  "ولي",
  "والد",
  "الأب",
  "الاب",
  "الأم",
  "الام",
].map(normalizeHeader);

function namesAnotherPerson(key: string): boolean {
  return OTHER_PERSON_WORDS.some((word) => key.includes(word));
}

export function matchConfidence(field: StudentImportField, header: string): MatchConfidence {
  const key = normalizeHeader(header);
  const { name, aliases } = fieldKeys(field);
  if (key === name) return "exact";
  if (aliases.includes(key)) return "alias";
  // A student field is never guessed from a header about a parent or other contact.
  if (STUDENT_IMPORT_FIELD_DEFINITIONS[field].target === "students" && namesAnotherPerson(key)) {
    return "manual";
  }
  const partial = [name, ...aliases].some(
    (candidate) => candidate.length >= MIN_PARTIAL_KEY_LENGTH && key.includes(candidate),
  );
  return partial ? "partial" : "manual";
}

/**
 * The server's mapping plus a `partial` suggestion for each field it left unmapped, taken from the
 * first header no field has claimed yet. Only for a fresh upload: after a re-map, the applied
 * mapping is what the admin chose and is shown unchanged.
 */
export function withPartialSuggestions(
  mapping: ColumnMapping,
  headers: readonly string[],
): ColumnMapping {
  const suggested: ColumnMapping = { ...mapping };
  const claimed = new Set(mappedHeaders(suggested));
  for (const field of STUDENT_IMPORT_FIELDS) {
    if (suggested[field] !== undefined) continue;
    const header = headers.find(
      (candidate) => !claimed.has(candidate) && matchConfidence(field, candidate) === "partial",
    );
    if (header === undefined) continue;
    suggested[field] = header;
    claimed.add(header);
  }
  return suggested;
}

/** Every source header the mapping reads: fixed fields and student record template columns. */
export function mappedHeaders(mapping: ColumnMapping): string[] {
  return [
    ...STUDENT_IMPORT_FIELDS.flatMap((field) =>
      mapping[field] === undefined ? [] : [mapping[field]!],
    ),
    ...Object.values(mapping.records ?? {}),
  ];
}

/** `mapping` with `header` released from whatever fixed field or template column held it. */
function releaseHeader(mapping: ColumnMapping, header: string | undefined): ColumnMapping {
  const next: ColumnMapping = {};
  for (const field of STUDENT_IMPORT_FIELDS) {
    const current = mapping[field];
    if (current !== undefined && current !== header) next[field] = current;
  }
  const records = Object.fromEntries(
    Object.entries(mapping.records ?? {}).filter(([, current]) => current !== header),
  );
  if (Object.keys(records).length > 0) next.records = records;
  return next;
}

/** Map `field` to `header` (or unmap it with `undefined`). A column feeds one field only, so a
 * header already mapped elsewhere (a fixed field or a template column) moves to `field`. */
export function assignColumn(
  mapping: ColumnMapping,
  field: StudentImportField,
  header: string | undefined,
): ColumnMapping {
  const next = releaseHeader(mapping, header);
  delete next[field];
  if (header !== undefined) next[field] = header;
  return next;
}

/** The same, for a student record template field (by id). */
export function assignRecordColumn(
  mapping: ColumnMapping,
  fieldId: string,
  header: string | undefined,
): ColumnMapping {
  const next = releaseHeader(mapping, header);
  const records = { ...(next.records ?? {}) };
  // eslint-disable-next-line security/detect-object-injection -- `fieldId` is a field id from the school's own published form
  delete records[fieldId];
  // eslint-disable-next-line security/detect-object-injection -- as above
  if (header !== undefined) records[fieldId] = header;
  if (Object.keys(records).length > 0) next.records = records;
  else delete next.records;
  return next;
}

export function missingRequiredFields(mapping: ColumnMapping): StudentImportField[] {
  return REQUIRED_STUDENT_IMPORT_FIELDS.filter((field) => mapping[field] === undefined);
}

export function isSameMapping(a: ColumnMapping, b: ColumnMapping): boolean {
  const recordsA = a.records ?? {};
  const recordsB = b.records ?? {};
  const ids = new Set([...Object.keys(recordsA), ...Object.keys(recordsB)]);
  return (
    STUDENT_IMPORT_FIELDS.every((field) => a[field] === b[field]) &&
    // eslint-disable-next-line security/detect-object-injection -- ids come from the two mappings' own keys
    [...ids].every((id) => recordsA[id] === recordsB[id])
  );
}

/** Whether every column a saved mapping reads exists in this file. Headers compare the way the
 * server compares them, so `Student ID` in the mapping matches `student id` in the file. */
export function mappingFitsHeaders(mapping: ColumnMapping, headers: readonly string[]): boolean {
  const keys = new Set(headers.map(normalizeHeader));
  return mappedHeaders(mapping).every((header) => keys.has(normalizeHeader(header)));
}

const PARENT_COLUMNS = [
  {
    email: "parent_email",
    name: "parent_name",
    phone: "parent_phone",
    relationship: "parent_relationship",
  },
  {
    email: "parent2_email",
    name: "parent2_name",
    phone: "parent2_phone",
    relationship: "parent2_relationship",
  },
] as const;

/**
 * A parent is all or nothing on the server: a name or an email, a relationship and a phone. A
 * mapping that gives a parent's name or email but no relationship (or the reverse), or no phone,
 * rejects every row that uses it, so it is flagged before upload. A relationship alone is fine with
 * a family column: blank family lines join the parents another line names.
 */
export function parentPairWarning(mapping: ColumnMapping, t: TFunction): string | null {
  for (const slot of PARENT_COLUMNS) {
    const hasPerson = mapping[slot.email] !== undefined || mapping[slot.name] !== undefined;
    const hasRelationship = mapping[slot.relationship] !== undefined;
    if (hasPerson !== hasRelationship) {
      return t("adminPeople.students.import.parentPairWarning", {
        name: fieldLabel(slot.name, t),
        email: fieldLabel(slot.email, t),
        relationship: fieldLabel(slot.relationship, t),
      });
    }
    if (hasPerson && mapping[slot.phone] === undefined) {
      return t("adminPeople.students.import.parentPhoneWarning", {
        phone: fieldLabel(slot.phone, t),
      });
    }
  }
  return null;
}

export function joinLabels(fields: readonly StudentImportField[], t: TFunction): string {
  return fields.map((field) => fieldLabel(field, t)).join(t("adminPeople.common.listSeparator"));
}

/**
 * Why confirm is blocked, checked in the order an admin would fix things; `null` means it isn't.
 * `draft` is what the panel shows; `applied` is what the server staged and validated.
 */
export function confirmBlocker(
  draft: ColumnMapping,
  applied: ColumnMapping,
  validRows: number,
  t: TFunction,
): string | null {
  const missing = missingRequiredFields(draft);
  if (missing.length > 0) {
    return t("adminPeople.students.import.blocker.missing", { fields: joinLabels(missing, t) });
  }
  if (!isSameMapping(draft, applied)) {
    return t("adminPeople.students.import.blocker.unapplied");
  }
  if (validRows === 0) return t("adminPeople.students.import.blocker.noValidRows");
  return null;
}
