import { useQuery } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import type { components, paths } from "@studafy/api-client";

export type RecordSubjectKind = components["schemas"]["RecordSubjectKind"];
export type RecordFieldType = components["schemas"]["RecordFieldType"];
export type RecordFieldVisibility = components["schemas"]["RecordFieldVisibility"];
export type RecordFieldSensitivity = components["schemas"]["RecordFieldSensitivity"];
export type RecordFieldOption = components["schemas"]["RecordFieldOption"];
// Restated with plain arrays, as `../../finance/unlinked/queries.ts` does, because the generated
// `readonly` arrays lose their array prototype through `api.GET`'s response typing.
export type RecordTemplateField = Omit<components["schemas"]["RecordTemplateField"], "options"> & {
  options: RecordFieldOption[];
};
export type RecordTemplate = Omit<components["schemas"]["RecordTemplate"], "fields"> & {
  fields: RecordTemplateField[];
};

export const RECORD_FIELD_TYPES: readonly RecordFieldType[] = [
  "short_text",
  "long_text",
  "number",
  "date",
  "single_choice",
  "multi_choice",
  "yes_no",
  "phone",
  "email",
  "document",
];

export const RECORD_FIELD_VISIBILITIES: readonly RecordFieldVisibility[] = [
  "staff_only",
  "finance",
  "teachers",
  "parent",
];

/**
 * What a field on each subject's template may be, mirroring the API's RECORD_SUBJECT_FIELD_RULES
 * (packages/records): a staff record is read by role, not by visibility, so its fields are
 * staff_only; a class record is read by leadership and the class's teachers, and a class is not a
 * person, so nothing on it is sensitive.
 */
export const RECORD_SUBJECT_RULES: Readonly<
  Record<RecordSubjectKind, { visibilities: readonly RecordFieldVisibility[]; sensitive: boolean }>
> = {
  student: { visibilities: RECORD_FIELD_VISIBILITIES, sensitive: true },
  parent: { visibilities: RECORD_FIELD_VISIBILITIES, sensitive: true },
  staff: { visibilities: ["staff_only"], sensitive: true },
  class: { visibilities: ["staff_only", "teachers"], sensitive: false },
};

/** Months a sensitive answer is kept after the person leaves when the school sets none. */
export const DEFAULT_RETENTION_MONTHS = 12;

export function isChoiceType(type: RecordFieldType): boolean {
  return type === "single_choice" || type === "multi_choice";
}

export function recordTemplateKey(kind: RecordSubjectKind) {
  return ["records", "template", kind] as const;
}

export async function fetchRecordTemplate(kind: RecordSubjectKind): Promise<RecordTemplate> {
  const { data } = await api.GET("/api/record-templates/{subjectKind}", {
    params: { path: { subjectKind: kind } },
  });
  if (!data) throw new Error("Record template fetch returned no data.");
  return data as RecordTemplate;
}

export function useRecordTemplateQuery(kind: RecordSubjectKind) {
  return useQuery({ queryKey: recordTemplateKey(kind), queryFn: () => fetchRecordTemplate(kind) });
}

/** The `{subjectKind}` the starter routes accept (an inline enum in the OpenAPI document). */
export type RecordStarterSubjectKind =
  paths["/api/record-templates/{subjectKind}/starter"]["get"]["parameters"]["path"]["subjectKind"];
export type RecordStarterField = Omit<components["schemas"]["RecordStarterField"], "options"> & {
  options: RecordFieldOption[];
};
export interface RecordStarter {
  subject_kind: RecordSubjectKind;
  fields: RecordStarterField[];
}

/** The subjects with a ready-made template, mirroring RECORD_STARTER_SUBJECT_KINDS (packages/records). */
export const RECORD_STARTER_SUBJECT_KINDS: readonly RecordStarterSubjectKind[] = [
  "student",
  "staff",
];

export function hasRecordStarter(kind: RecordSubjectKind): kind is RecordStarterSubjectKind {
  return (RECORD_STARTER_SUBJECT_KINDS as readonly RecordSubjectKind[]).includes(kind);
}

export function recordStarterKey(kind: RecordSubjectKind) {
  return ["records", "starter", kind] as const;
}

/** `GET .../starter` — the ready-made fields, each marked if the draft already has its label. */
export function useRecordStarterQuery(kind: RecordStarterSubjectKind, enabled: boolean) {
  return useQuery({
    queryKey: recordStarterKey(kind),
    enabled,
    queryFn: async (): Promise<RecordStarter> => {
      const { data } = await api.GET("/api/record-templates/{subjectKind}/starter", {
        params: { path: { subjectKind: kind } },
      });
      if (!data) throw new Error("Record starter fetch returned no data.");
      return data as RecordStarter;
    },
  });
}
