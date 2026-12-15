/**
 * Reading an opening balance sheet (000288): the officer's Excel template, converted to CSV by the
 * browser, into rows the preview can show and the worker can post. Pure: no database, no ERPNext,
 * so the rules a preview applies are tested on their own.
 *
 * Columns are found by header, in English or Arabic, in any order; extra columns are ignored.
 * Amounts accept thousands separators and Arabic-Indic digits ("١٬٢٥٠٫٥٠٠"). Dates accept
 * YYYY-MM-DD, DD/MM/YYYY (the way the region writes them) and an Excel date serial.
 */

import { createHash } from "node:crypto";

import { parseCsv } from "@studafy/student-import";

export const OPENING_BALANCE_MAX_ROWS = 5000;
export const OPENING_BALANCE_DESCRIPTION_MAX = 140;

export type OpeningBalanceField =
  "admission_number" | "student_name" | "amount" | "description" | "due_date";

/** Header spellings recognised per column, compared case- and space-insensitively. */
export const OPENING_BALANCE_HEADERS: Readonly<Record<OpeningBalanceField, readonly string[]>> = {
  admission_number: [
    "admission number",
    "admission no",
    "student number",
    "student no",
    "رقم الطالب",
    "رقم القبول",
  ],
  student_name: ["student name", "name", "student", "اسم الطالب", "الاسم", "الطالب"],
  amount: [
    "amount",
    "amount owed",
    "balance",
    "opening balance",
    "المبلغ",
    "الرصيد",
    "المبلغ المستحق",
  ],
  description: ["description", "details", "note", "الوصف", "البيان", "ملاحظات"],
  due_date: ["original due date", "due date", "due", "تاريخ الاستحقاق الأصلي", "تاريخ الاستحقاق"],
};

export type OpeningBalanceIssue =
  | "missing_admission_number"
  | "unknown_student"
  | "name_mismatch"
  | "missing_amount"
  | "bad_amount"
  | "amount_precision"
  | "bad_due_date"
  | "description_too_long"
  | "duplicate_row";

export interface RawOpeningBalanceRow {
  line_number: number;
  admission_number: string;
  student_name: string;
  amount_text: string;
  description: string;
  due_date_text: string;
}

export interface StudentForMatch {
  id: string;
  admission_number: string;
  /** Every name the student goes by (English and Arabic forms, preferred name). */
  names: readonly string[];
}

export interface ResolvedOpeningBalanceRow extends RawOpeningBalanceRow {
  student_id: string | null;
  amount_minor: bigint | null;
  original_due_date: string | null;
  idempotency_key: string | null;
  issue: OpeningBalanceIssue | null;
}

export class OpeningBalanceSheetError extends Error {
  constructor(
    message: string,
    public readonly reason: "no_header" | "missing_columns" | "too_many_rows" | "empty",
  ) {
    super(message);
    this.name = "OpeningBalanceSheetError";
  }
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function westernDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const arabic = ARABIC_DIGITS.indexOf(digit);
    return String(arabic >= 0 ? arabic : PERSIAN_DIGITS.indexOf(digit));
  });
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .replace(/[()*:]/g, "")
    .trim();
}

/** A name, for comparing: lower case, single spaces, Arabic letter forms folded. */
export function normalizeName(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether the name typed in the sheet plausibly names the student: every word of it is theirs. */
export function nameMatches(given: string, names: readonly string[]): boolean {
  const words = normalizeName(given).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const known = new Set(names.flatMap((name) => normalizeName(name).split(" ").filter(Boolean)));
  return words.every((word) => known.has(word));
}

/**
 * An amount in minor units, or the reason it is not one. Positive only: an opening balance is what
 * the family owes; a credit is recorded as a payment, not here.
 */
export function parseAmount(
  text: string,
  minorUnit: number,
): { minor: bigint } | { issue: "missing_amount" | "bad_amount" | "amount_precision" } {
  let value = westernDigits(text).trim().replace(/\s/g, "");
  if (value === "") return { issue: "missing_amount" };
  // Arabic decimal and thousands separators.
  value = value.replace(/٫/g, ".").replace(/[٬،']/g, "");
  // "1,250.500" and "1,250" -> thousands commas; "1250,5" (one comma, 1-2 digits after) -> decimal.
  if (!value.includes(".") && /^\d+,\d{1,2}$/.test(value)) value = value.replace(",", ".");
  else value = value.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(value)) return { issue: "bad_amount" };
  const [whole, fraction = ""] = value.split(".") as [string, string?];
  const trimmed = fraction.replace(/0+$/, "");
  if (trimmed.length > minorUnit) return { issue: "amount_precision" };
  const minor =
    BigInt(whole) * 10n ** BigInt(minorUnit) + BigInt(trimmed.padEnd(minorUnit, "0") || "0");
  if (minor <= 0n) return { issue: "bad_amount" };
  return { minor };
}

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function iso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A date as YYYY-MM-DD, null when blank, or "bad" when it cannot be read. */
export function parseDueDate(text: string): string | null | "bad" {
  const value = westernDigits(text).trim();
  if (value === "") return null;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value);
  if (match) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return isRealDate(year, month, day) ? iso(year, month, day) : "bad";
  }
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (match) {
    const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return isRealDate(year, month, day) ? iso(year, month, day) : "bad";
  }
  // An Excel serial (days since 1899-12-30), as a date cell reads when converted to text.
  if (/^\d{5}(\.0+)?$/.test(value)) {
    const serial = Math.floor(Number(value));
    if (serial >= 20000 && serial <= 80000) {
      const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      return iso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    }
  }
  return "bad";
}

/** Read the sheet's CSV into raw rows, by header. */
export function readOpeningBalanceSheet(csv: string): RawOpeningBalanceRow[] {
  const records = parseCsv(csv);
  if (records.length === 0) throw new OpeningBalanceSheetError("The sheet is empty", "empty");
  const header = records[0]!;
  const columns = new Map<OpeningBalanceField, number>();
  header.cells.forEach((cell, index) => {
    const name = normalizeHeader(cell);
    for (const [field, spellings] of Object.entries(OPENING_BALANCE_HEADERS) as [
      OpeningBalanceField,
      readonly string[],
    ][]) {
      if (!columns.has(field) && spellings.some((spelling) => normalizeHeader(spelling) === name)) {
        columns.set(field, index);
      }
    }
  });
  if (!columns.has("admission_number") || !columns.has("amount")) {
    throw new OpeningBalanceSheetError(
      "The sheet needs an admission number column and an amount column",
      columns.size === 0 ? "no_header" : "missing_columns",
    );
  }
  const data = records.slice(1);
  if (data.length > OPENING_BALANCE_MAX_ROWS) {
    throw new OpeningBalanceSheetError(
      `At most ${OPENING_BALANCE_MAX_ROWS} rows can be imported at once`,
      "too_many_rows",
    );
  }
  const cell = (cells: string[], field: OpeningBalanceField): string => {
    const index = columns.get(field);
    return index === undefined ? "" : (cells[index] ?? "").trim();
  };
  return (
    data
      .map((record) => ({
        line_number: record.line,
        admission_number: cell(record.cells, "admission_number"),
        student_name: cell(record.cells, "student_name"),
        amount_text: cell(record.cells, "amount"),
        description: cell(record.cells, "description"),
        due_date_text: cell(record.cells, "due_date"),
      }))
      // A template row with a student but no amount is a student who owes nothing: not a row.
      .filter((row) => row.amount_text !== "" || row.description !== "" || row.due_date_text !== "")
  );
}

const NAMESPACE = "8f0c3c3e-6a52-5b7b-9c39-0b7f6e1d2a10";

/** RFC 4122 version 5 (SHA-1) UUID of `name` in `namespace`. */
export function uuidV5(name: string, namespace: string = NAMESPACE): string {
  const hash = createHash("sha1")
    .update(Buffer.from(namespace.replace(/-/g, ""), "hex"))
    .update(name, "utf8")
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The opening balance's idempotency key: the same student owing the same amount, due the same day,
 * for the same reason, is the same balance however many times it is uploaded.
 */
export function openingBalanceKey(params: {
  schoolId: string;
  studentId: string;
  amountMinor: bigint;
  currency: string;
  dueDate: string | null;
  description: string;
}): string {
  return uuidV5(
    [
      "opening-balance",
      params.schoolId,
      params.studentId,
      params.amountMinor.toString(),
      params.currency.toUpperCase(),
      params.dueDate ?? "",
      normalizeName(params.description),
    ].join("\u0000"),
  );
}

/**
 * Resolve raw rows against the school's students: the first problem found per row is its issue.
 * Two rows with the same key are the same balance typed twice: the second is a duplicate.
 */
export function resolveOpeningBalanceRows(
  rows: readonly RawOpeningBalanceRow[],
  students: readonly StudentForMatch[],
  context: { schoolId: string; currency: string; minorUnit: number },
): ResolvedOpeningBalanceRow[] {
  const byAdmission = new Map(
    students.map((student) => [student.admission_number.trim().toLowerCase(), student]),
  );
  const seen = new Set<string>();
  return rows.map((row): ResolvedOpeningBalanceRow => {
    const result: ResolvedOpeningBalanceRow = {
      ...row,
      student_id: null,
      amount_minor: null,
      original_due_date: null,
      idempotency_key: null,
      issue: null,
    };
    const fail = (issue: OpeningBalanceIssue): ResolvedOpeningBalanceRow => ({ ...result, issue });

    if (row.admission_number === "") return fail("missing_admission_number");
    const student = byAdmission.get(westernDigits(row.admission_number).trim().toLowerCase());
    if (!student) return fail("unknown_student");
    result.student_id = student.id;
    if (row.student_name !== "" && !nameMatches(row.student_name, student.names)) {
      return fail("name_mismatch");
    }
    const amount = parseAmount(row.amount_text, context.minorUnit);
    if ("issue" in amount) return fail(amount.issue);
    result.amount_minor = amount.minor;
    const due = parseDueDate(row.due_date_text);
    if (due === "bad") return fail("bad_due_date");
    result.original_due_date = due;
    if (row.description.length > OPENING_BALANCE_DESCRIPTION_MAX) {
      return fail("description_too_long");
    }
    const key = openingBalanceKey({
      schoolId: context.schoolId,
      studentId: student.id,
      amountMinor: amount.minor,
      currency: context.currency,
      dueDate: due,
      description: row.description,
    });
    if (seen.has(key)) return fail("duplicate_row");
    seen.add(key);
    result.idempotency_key = key;
    return result;
  });
}
