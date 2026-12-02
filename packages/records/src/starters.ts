/**
 * Ready-made ("starter") record templates: a sensible first set of fields a school can add to an
 * empty student or staff form instead of building it field by field (docs/modules/student-records.md
 * "Starter templates"). Data only -- the API adds them through its ordinary create-field path, as
 * drafts, skipping any whose label the school already uses, and never publishes.
 *
 * Rules every starter field keeps (records.test.ts):
 *   - it is valid for its subject (RECORD_SUBJECT_FIELD_RULES): a staff field is staff_only;
 *   - an ID number, medical note, allergy or medication is sensitive (ADR-019), and so is every
 *     field whose label `labelSuggestsSensitive` would flag;
 *   - nothing is required, so publishing a starter never makes existing records "missing";
 *   - visibility starts at staff_only: the school widens a field deliberately, never by default.
 */

import type {
  RecordFieldOption,
  RecordFieldSensitivity,
  RecordFieldType,
  RecordFieldVisibility,
  RecordSubjectKind,
} from "./fields";

export interface RecordStarterField {
  /** Stable within its starter; not stored anywhere. */
  key: string;
  field_type: RecordFieldType;
  label_en: string;
  label_ar: string;
  help_en: string | null;
  help_ar: string | null;
  options: readonly RecordFieldOption[];
  visibility: RecordFieldVisibility;
  sensitivity: RecordFieldSensitivity;
}

/** The subjects that have a starter. Parents and classes start from an empty form. */
export const RECORD_STARTER_SUBJECT_KINDS = ["student", "staff"] as const;
export type RecordStarterSubjectKind = (typeof RECORD_STARTER_SUBJECT_KINDS)[number] &
  RecordSubjectKind;

function field(
  key: string,
  field_type: RecordFieldType,
  label_en: string,
  label_ar: string,
  extra: Partial<Omit<RecordStarterField, "key" | "field_type" | "label_en" | "label_ar">> = {},
): RecordStarterField {
  return {
    key,
    field_type,
    label_en,
    label_ar,
    help_en: null,
    help_ar: null,
    options: [],
    visibility: "staff_only",
    sensitivity: "standard",
    ...extra,
  };
}

const NATIONAL_ID = field("national_id", "short_text", "National ID number", "الرقم الوطني", {
  sensitivity: "sensitive",
  help_en: "The 10-digit national number, or the passport or residency number for non-Jordanians.",
  help_ar: "الرقم الوطني المكوّن من 10 خانات، أو رقم جواز السفر أو الإقامة لغير الأردنيين.",
});

const EMERGENCY_NAME = field(
  "emergency_contact_name",
  "short_text",
  "Emergency contact name",
  "اسم جهة الاتصال في حالات الطوارئ",
);

const EMERGENCY_PHONE = field(
  "emergency_contact_phone",
  "phone",
  "Emergency contact phone",
  "هاتف جهة الاتصال في حالات الطوارئ",
);

const MEDICAL_NOTES = field("medical_notes", "long_text", "Medical notes", "ملاحظات طبية", {
  sensitivity: "sensitive",
  help_en: "Conditions the school should know about, and what to do in an emergency.",
  help_ar: "الحالات الصحية التي يجب أن تعرفها المدرسة، وما يجب فعله في حالة الطوارئ.",
});

export const RECORD_STARTER_TEMPLATES: Readonly<
  Record<RecordStarterSubjectKind, readonly RecordStarterField[]>
> = {
  student: [
    NATIONAL_ID,
    field("guardian_name", "short_text", "Guardian name", "اسم ولي الأمر"),
    field("guardian_relationship", "single_choice", "Guardian relationship", "صلة القرابة", {
      options: [
        { value: "father", label_en: "Father", label_ar: "الأب" },
        { value: "mother", label_en: "Mother", label_ar: "الأم" },
        { value: "grandparent", label_en: "Grandparent", label_ar: "الجد / الجدة" },
        { value: "sibling", label_en: "Brother or sister", label_ar: "الأخ / الأخت" },
        {
          value: "uncle_aunt",
          label_en: "Uncle or aunt",
          label_ar: "العم / الخال / العمة / الخالة",
        },
        { value: "other", label_en: "Other", label_ar: "أخرى" },
      ],
    }),
    field("guardian_phone", "phone", "Guardian phone", "هاتف ولي الأمر"),
    field(
      "guardian_national_id",
      "short_text",
      "Guardian national ID number",
      "الرقم الوطني لولي الأمر",
      { sensitivity: "sensitive" },
    ),
    EMERGENCY_NAME,
    EMERGENCY_PHONE,
    MEDICAL_NOTES,
    field("allergies", "long_text", "Allergies", "الحساسية", {
      sensitivity: "sensitive",
      help_en: "Food, medicine or other allergies, and the reaction to expect.",
      help_ar: "الحساسية من الطعام أو الأدوية أو غيرها، وأعراضها المتوقعة.",
    }),
    field("medications", "long_text", "Medications", "الأدوية", {
      sensitivity: "sensitive",
      help_en: "Medicines taken regularly or during school hours, with the dose.",
      help_ar: "الأدوية التي يتناولها بانتظام أو خلال الدوام المدرسي، مع الجرعة.",
    }),
  ],
  staff: [
    NATIONAL_ID,
    EMERGENCY_NAME,
    EMERGENCY_PHONE,
    field("qualifications", "long_text", "Qualifications", "المؤهلات العلمية", {
      help_en: "Degrees, diplomas and teaching certificates, with the year obtained.",
      help_ar: "الشهادات الجامعية والدبلومات وشهادات التدريس، مع سنة الحصول عليها.",
    }),
    MEDICAL_NOTES,
  ],
};

/** The starter for a subject, or an empty list when it has none. */
export function recordStarterFor(kind: RecordSubjectKind): readonly RecordStarterField[] {
  return (
    (RECORD_STARTER_TEMPLATES as Partial<Record<RecordSubjectKind, readonly RecordStarterField[]>>)[
      kind
    ] ?? []
  );
}

/**
 * How labels are compared when deciding whether a school already has a starter field: trimmed,
 * inner whitespace collapsed, case-folded, Unicode NFC. "  national  ID Number" matches
 * "National ID number"; Arabic has no case, so only whitespace and normalisation apply.
 */
export function normalizeRecordFieldLabel(label: string): string {
  return label.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}
