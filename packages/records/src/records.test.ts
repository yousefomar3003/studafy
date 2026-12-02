import { inspect } from "node:util";

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  RECORD_FIELD_TYPES,
  RECORD_STARTER_SUBJECT_KINDS,
  RECORD_STARTER_TEMPLATES,
  DEVELOPMENT_RECORD_KEYS_JSON,
  DEVELOPMENT_RECORD_KEY_ID,
  RECORD_SUBJECT_FIELD_RULES,
  RecordKeyUnavailableError,
  RecordSealBrokenError,
  isFieldVisibleTo,
  keyringHoldsDevelopmentKey,
  labelSuggestsSensitive,
  maskRecordValue,
  normalizePhoneNumber,
  normalizeRecordFieldLabel,
  normalizeRecordValue,
  openRecordValue,
  parseRecordKeyring,
  recordStarterFor,
  sealRecordValue,
  visibilitiesFor,
} from "./index";

const keyring = parseRecordKeyring(DEVELOPMENT_RECORD_KEYS_JSON, DEVELOPMENT_RECORD_KEY_ID);
const context = {
  schoolId: "11111111-1111-4111-8111-111111111111",
  subjectKind: "student" as const,
  subjectId: "22222222-2222-4222-8222-222222222222",
  fieldId: "33333333-3333-4333-8333-333333333333",
};

describe("sealing", () => {
  test("round-trips and never exposes the plaintext implicitly", () => {
    const sealed = sealRecordValue(keyring, context, "short_text", "A1234567890");
    expect(Buffer.from(sealed.ciphertext).toString("utf8")).not.toContain("A1234567890");
    expect(sealed.mask).toBe("•••• 7890");

    const opened = openRecordValue(keyring, context, sealed);
    expect(opened.unwrap()).toBe("A1234567890");
    expect(`${opened}`).toBe("•••• 7890");
    expect(JSON.stringify({ opened })).toBe('{"opened":"•••• 7890"}');
    expect(inspect(opened)).not.toContain("A1234567890");
  });

  test("a fresh nonce per value", () => {
    const first = sealRecordValue(keyring, context, "short_text", "same");
    const second = sealRecordValue(keyring, context, "short_text", "same");
    expect(Buffer.from(first.ciphertext).equals(Buffer.from(second.ciphertext))).toBe(false);
  });

  test("a ciphertext moved to another row, field or school does not open", () => {
    const sealed = sealRecordValue(keyring, context, "short_text", "secret");
    for (const moved of [
      { ...context, subjectId: "44444444-4444-4444-8444-444444444444" },
      { ...context, fieldId: "44444444-4444-4444-8444-444444444444" },
      { ...context, schoolId: "44444444-4444-4444-8444-444444444444" },
      { ...context, subjectKind: "parent" as const },
    ]) {
      expect(() => openRecordValue(keyring, moved, sealed)).toThrow(RecordSealBrokenError);
    }
  });

  test("a custom list cell opens only as that row's cell, never as a record answer", () => {
    const cell = { ...context, subjectKind: "custom_list_row" as const };
    const sealed = sealRecordValue(keyring, cell, "short_text", "Locker 12");
    expect(openRecordValue(keyring, cell, sealed).unwrap()).toBe("Locker 12");
    expect(() => openRecordValue(keyring, context, sealed)).toThrow(RecordSealBrokenError);
  });

  test("tampering fails authentication", () => {
    const sealed = sealRecordValue(keyring, context, "short_text", "secret");
    const tampered = Buffer.from(sealed.ciphertext);
    tampered[20] = tampered[20]! ^ 0xff;
    expect(() => openRecordValue(keyring, context, { ...sealed, ciphertext: tampered })).toThrow(
      RecordSealBrokenError,
    );
  });

  test("an unknown key id fails closed", () => {
    const sealed = sealRecordValue(keyring, context, "short_text", "secret");
    expect(() => openRecordValue(keyring, context, { ...sealed, keyId: "gone" })).toThrow(
      RecordKeyUnavailableError,
    );
  });

  test("rotation: old ciphertexts still open under a keyring that keeps the old key", () => {
    const sealed = sealRecordValue(keyring, context, "number", 42);
    const rotated = parseRecordKeyring(
      JSON.stringify({
        ...JSON.parse(DEVELOPMENT_RECORD_KEYS_JSON),
        "prod-2": Buffer.alloc(32, 7).toString("base64"),
      }),
      "prod-2",
    );
    expect(openRecordValue(rotated, context, sealed).unwrap()).toBe(42);
    expect(sealRecordValue(rotated, context, "number", 42).keyId).toBe("prod-2");
  });
});

describe("keyring parsing", () => {
  test("rejects malformed configuration without echoing key material", () => {
    expect(() => parseRecordKeyring("not json", "a")).toThrow(/RECORDS_ENCRYPTION_KEYS/);
    expect(() => parseRecordKeyring('{"a":"c2hvcnQ="}', "a")).toThrow(/32 bytes/);
    expect(() =>
      parseRecordKeyring(JSON.stringify({ a: Buffer.alloc(32).toString("base64") }), "b"),
    ).toThrow(/CURRENT_KEY_ID/);
  });

  test("detects the development key", () => {
    expect(keyringHoldsDevelopmentKey(keyring)).toBe(true);
    const real = parseRecordKeyring(
      JSON.stringify({ k: Buffer.alloc(32, 9).toString("base64") }),
      "k",
    );
    expect(keyringHoldsDevelopmentKey(real)).toBe(false);
  });
});

describe("masking", () => {
  test("last four only for long ID-like values; everything else fully masked", () => {
    expect(maskRecordValue("short_text", "784-1990-1234567-1")).toBe("•••• 67-1");
    expect(maskRecordValue("phone", "+971501234567")).toBe("•••• 4567");
    expect(maskRecordValue("short_text", "AB12")).toBe("••••");
    expect(maskRecordValue("long_text", "Type 1 diabetes, insulin at lunch")).toBe("••••");
    expect(maskRecordValue("date", "2020-01-01")).toBe("••••");
    expect(maskRecordValue("multi_choice", ["a", "b"])).toBe("••••");
  });
});

describe("visibility", () => {
  test("is a widening ladder, and sensitive fields reach staff only", () => {
    const field = (visibility: "staff_only" | "finance" | "teachers" | "parent") => ({
      visibility,
      sensitivity: "standard" as const,
    });
    expect(isFieldVisibleTo(field("staff_only"), "staff")).toBe(true);
    expect(isFieldVisibleTo(field("staff_only"), "finance")).toBe(false);
    expect(isFieldVisibleTo(field("teachers"), "finance")).toBe(true);
    expect(isFieldVisibleTo(field("finance"), "teachers")).toBe(false);
    expect(isFieldVisibleTo(field("parent"), "parent")).toBe(true);
    expect(isFieldVisibleTo(field("teachers"), "parent")).toBe(false);
    expect(isFieldVisibleTo({ visibility: "parent", sensitivity: "sensitive" }, "parent")).toBe(
      false,
    );
    expect(visibilitiesFor("teachers")).toEqual(["teachers", "parent"]);
  });

  test("the standard audience reads every non-sensitive field, whatever its visibility", () => {
    expect(
      isFieldVisibleTo({ visibility: "staff_only", sensitivity: "standard" }, "standard"),
    ).toBe(true);
    expect(
      isFieldVisibleTo({ visibility: "staff_only", sensitivity: "sensitive" }, "standard"),
    ).toBe(false);
    expect(visibilitiesFor("standard")).toEqual(["staff_only", "finance", "teachers", "parent"]);
  });

  test("staff fields are staff_only; class fields are never sensitive", () => {
    expect(RECORD_SUBJECT_FIELD_RULES.staff).toEqual({
      visibilities: ["staff_only"],
      sensitive: true,
    });
    expect(RECORD_SUBJECT_FIELD_RULES.class).toEqual({
      visibilities: ["staff_only", "teachers"],
      sensitive: false,
    });
    expect(RECORD_SUBJECT_FIELD_RULES.student.visibilities).toHaveLength(4);
  });
});

describe("values", () => {
  const field = (field_type: Parameters<typeof normalizeRecordValue>[0]["field_type"]) => ({
    field_type,
    options: [
      { value: "red", label_en: "Red route", label_ar: "الخط الأحمر" },
      { value: "blue", label_en: "Blue route", label_ar: "الخط الأزرق" },
    ],
  });

  test("empty is no answer, never an error", () => {
    for (const type of ["short_text", "number", "date", "single_choice", "yes_no"] as const) {
      expect(normalizeRecordValue(field(type), "  ")).toEqual({ ok: true, value: null });
    }
  });

  test("accepts CSV cell forms", () => {
    expect(normalizeRecordValue(field("number"), " 12.5 ")).toEqual({ ok: true, value: 12.5 });
    expect(normalizeRecordValue(field("yes_no"), "نعم")).toEqual({ ok: true, value: true });
    expect(normalizeRecordValue(field("single_choice"), "blue route")).toEqual({
      ok: true,
      value: "blue",
    });
    expect(normalizeRecordValue(field("multi_choice"), "red; الخط الأزرق")).toEqual({
      ok: true,
      value: ["red", "blue"],
    });
  });

  test("rejects invalid values", () => {
    expect(normalizeRecordValue(field("date"), "2024-02-30")).toEqual({
      ok: false,
      error: "RECORD_VALUE_INVALID_DATE",
    });
    expect(normalizeRecordValue(field("single_choice"), "green")).toEqual({
      ok: false,
      error: "RECORD_VALUE_INVALID_CHOICE",
    });
    expect(normalizeRecordValue(field("phone"), "12")).toEqual({
      ok: false,
      error: "RECORD_VALUE_INVALID_PHONE",
    });
    expect(normalizeRecordValue(field("document"), "x")).toEqual({
      ok: false,
      error: "RECORD_VALUE_DOCUMENT_FIELD",
    });
  });

  test("reads a phone number as people type it, Arabic digits included", () => {
    expect(normalizePhoneNumber("  +965 5000-1234 ")).toBe("+965 5000-1234");
    expect(normalizePhoneNumber("(06) 555.1234")).toBe("(06) 555.1234");
    expect(normalizePhoneNumber("٠٧٩١٢٣٤٥٦٧")).toBe("0791234567");
    expect(normalizePhoneNumber("۰۵۰۱۲۳۴۵۶۷")).toBe("0501234567");
    expect(normalizeRecordValue(field("phone"), "٠٧٩١٢٣٤٥٦٧")).toEqual({
      ok: true,
      value: "0791234567",
    });
    for (const invalid of ["", "12345", "call me", "+965 5000 1234 ext 2", "1".repeat(21)]) {
      expect(normalizePhoneNumber(invalid)).toBeNull();
    }
  });
});

describe("sensitive label hint", () => {
  test("suggests ID, passport and medical labels in en and ar", () => {
    for (const label of [
      "National ID number",
      "Passport",
      "Medical notes",
      "رقم الهوية",
      "جواز السفر",
      "ملاحظات طبية",
    ]) {
      expect(labelSuggestsSensitive(label)).toBe(true);
    }
    expect(labelSuggestsSensitive("Bus stop")).toBe(false);
  });
});

describe("starter templates", () => {
  const starters = RECORD_STARTER_SUBJECT_KINDS.map(
    (kind) => [kind, RECORD_STARTER_TEMPLATES[kind]] as const,
  );

  test("a student and a staff starter; parents and classes have none", () => {
    expect(recordStarterFor("student").length).toBeGreaterThan(0);
    expect(recordStarterFor("staff").length).toBeGreaterThan(0);
    expect(recordStarterFor("parent")).toEqual([]);
    expect(recordStarterFor("class")).toEqual([]);
  });

  test.each(starters)("every %s starter field passes its subject's field rules", (kind, fields) => {
    const rules = RECORD_SUBJECT_FIELD_RULES[kind];
    for (const field of fields) {
      expect(RECORD_FIELD_TYPES).toContain(field.field_type);
      expect(rules.visibilities).toContain(field.visibility);
      if (!rules.sensitive) expect(field.sensitivity).toBe("standard");
      const isChoice = field.field_type === "single_choice" || field.field_type === "multi_choice";
      expect(field.options.length > 0).toBe(isChoice);
      const values = field.options.map((option) => option.value);
      expect(new Set(values).size).toBe(values.length);
      for (const label of [field.label_en, field.label_ar]) {
        expect(label.trim()).toBe(label);
        expect(label.length).toBeGreaterThan(0);
        expect(label.length).toBeLessThanOrEqual(200);
      }
    }
  });

  test.each(starters)("every %s field whose label reads as sensitive is sensitive", (_, fields) => {
    for (const field of fields) {
      if (labelSuggestsSensitive(field.label_en) || labelSuggestsSensitive(field.label_ar)) {
        expect({ key: field.key, sensitivity: field.sensitivity }).toEqual({
          key: field.key,
          sensitivity: "sensitive",
        });
      }
    }
  });

  test("ID numbers and medical information are sensitive", () => {
    const sensitive = (kind: "student" | "staff") =>
      RECORD_STARTER_TEMPLATES[kind]
        .filter((field) => field.sensitivity === "sensitive")
        .map((field) => field.key)
        .sort();
    expect(sensitive("student")).toEqual(
      ["allergies", "guardian_national_id", "medical_notes", "medications", "national_id"].sort(),
    );
    expect(sensitive("staff")).toEqual(["medical_notes", "national_id"]);
  });

  test.each(starters)("%s keys and labels are unique", (_, fields) => {
    for (const pick of [
      (f: (typeof fields)[number]) => f.key,
      (f: (typeof fields)[number]) => normalizeRecordFieldLabel(f.label_en),
      (f: (typeof fields)[number]) => normalizeRecordFieldLabel(f.label_ar),
    ]) {
      const values = fields.map(pick);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  test("nothing is required and everything starts staff_only", () => {
    for (const [, fields] of starters) {
      for (const field of fields) {
        expect(field.visibility).toBe("staff_only");
        expect("required" in field).toBe(false);
      }
    }
  });

  test("label comparison ignores case, outer and repeated whitespace", () => {
    expect(normalizeRecordFieldLabel("  National   ID Number ")).toBe("national id number");
    expect(normalizeRecordFieldLabel(" الرقم  الوطني")).toBe("الرقم الوطني");
  });
});
