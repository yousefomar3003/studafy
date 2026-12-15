/**
 * Reading a bank statement export into statement lines. Pure: no database, no ERPNext.
 *
 * The browser turns the uploaded CSV or Excel file into rows of cell text (Excel is unpacked there,
 * never on a server, apps/web/src/lib/xlsx.ts) and sends them with a column mapping. Banks in Jordan
 * and the Gulf export very differently: a title block above the header, debit and credit in two
 * columns or one signed amount, dates as 15/12/2026, 12/15/2026, 2026-12-15 or 15-Dec-2026, Arabic
 * digits, "1,250.500 JOD", "(12.000)" or "12.000 DR" for money out. The mapping names which header
 * is which field and how dates and decimals read; everything else is recognised here.
 *
 * Every line gets a dedupe key (sha256 of account, date, signed amount, reference, description and
 * its occurrence among identical lines of the file) so importing the same line twice creates it
 * once (000294).
 */

import { createHash } from "node:crypto";

export type DateOrder = "DMY" | "MDY" | "YMD";

export interface StatementMapping {
  /** 1-based row of the uploaded sheet holding the column headers. */
  header_row: number;
  /** Header text of each column; null or absent when the file has no such column. */
  date: string;
  description?: string | null;
  reference?: string | null;
  /** Money out (withdrawal) and money in (deposit), when the bank uses two columns... */
  debit?: string | null;
  credit?: string | null;
  /** ...or one signed amount column: negative is money out. */
  amount?: string | null;
  balance?: string | null;
  date_order: DateOrder;
  decimal_separator: "." | ",";
}

export interface ParsedStatementLine {
  /** 1-based row of the uploaded sheet. */
  row: number;
  date: string;
  description: string;
  reference: string | null;
  deposit_minor: bigint;
  withdrawal_minor: bigint;
  balance_minor: bigint | null;
  dedupe_key: string;
}

export type StatementErrorCode =
  | "missing_column"
  | "invalid_date"
  | "invalid_amount"
  | "too_precise"
  | "both_sides"
  | "header_row";

export interface StatementError {
  /** 1-based sheet row, or null for an error about the whole file (a missing column). */
  row: number | null;
  column: string | null;
  code: StatementErrorCode;
  message: string;
}

export interface ParsedStatement {
  /** 1-based row the headers were read from. */
  header_row: number;
  lines: ParsedStatementLine[];
  errors: StatementError[];
  /** Data rows with no amount that were passed over: an opening balance line, a totals footer. */
  skipped_rows: number;
  first_date: string | null;
  last_date: string | null;
  /** The balance column of the last line, when the file has one. */
  closing_balance_minor: bigint | null;
}

export const MAX_STATEMENT_ROWS = 5000;

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

/** Western digits for Arabic-Indic and Persian ones; the Arabic decimal and thousands marks. */
export function westernDigits(value: string): string {
  return value
    .replace(/[٠-٩۰-۹]/gu, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .replace(/٫/gu, ".")
    .replace(/٬/gu, ",");
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * A statement date as YYYY-MM-DD, or null. An ISO date (what the Excel reader writes for a date
 * cell) is read as such whatever the order; a time after the date is ignored.
 */
export function parseStatementDate(raw: string, order: DateOrder): string | null {
  const value = westernDigits(raw)
    .trim()
    .split(/[ T]+(?=\d{1,2}:)/u)[0]!
    .trim();
  if (value === "") return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(value);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const named = /^(\d{1,2})[\s\-/.]*([A-Za-z]{3,9})[\s\-/.,]*(\d{2,4})$/u.exec(value);
  if (named) {
    const word = named[2]!.toLowerCase();
    const month = MONTHS[word] ?? MONTHS[word.slice(0, 3)];
    return month ? isoDate(Number(named[3]), month, Number(named[1])) : null;
  }

  const parts = value.split(/[\s\-/.]+/u);
  if (parts.length !== 3 || parts.some((part) => !/^\d{1,4}$/u.test(part))) return null;
  const [a, b, c] = parts.map(Number) as [number, number, number];
  if (parts[0]!.length === 4) return isoDate(a, b, c);
  switch (order) {
    case "DMY":
      return isoDate(c, b, a);
    case "MDY":
      return isoDate(c, a, b);
    case "YMD":
      return isoDate(a, b, c);
  }
}

export type AmountResult =
  { ok: true; minor: bigint | null } | { ok: false; code: "invalid_amount" | "too_precise" };

/**
 * A money cell as signed minor units; `minor: null` for a blank cell. Currency codes and symbols,
 * spaces and thousands separators are dropped; "(12.000)", "-12.000", "12.000-" and "12.000 DR" are
 * negative, "12.000 CR" positive.
 */
export function parseStatementAmount(
  raw: string,
  minorUnit: number,
  decimalSeparator: "." | ",",
): AmountResult {
  let value = westernDigits(raw).trim();
  if (value === "" || value === "-" || value === "—") return { ok: true, minor: null };

  let negative = false;
  if (/^\(.*\)$/u.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }
  const marker = /\b(DR|CR|Dr|Cr|dr|cr)\.?$/u.exec(value);
  if (marker) {
    if (marker[1]!.toUpperCase() === "DR") negative = !negative;
    value = value.slice(0, marker.index);
  }
  // Currency codes and symbols either side: "JOD", "د.أ", "$".
  value = value
    .replace(/[A-Z]{3}/gu, "")
    .replace(/[\u0600-\u06FF][\u0600-\u06FF.]*/gu, "")
    .replace(/[$\u20AC\u00A3\u00A5]/gu, "")
    .replace(/[\s\u00A0\u202F']/gu, "");
  if (value.endsWith("-")) {
    negative = !negative;
    value = value.slice(0, -1);
  }
  if (value.startsWith("-")) {
    negative = !negative;
    value = value.slice(1);
  } else if (value.startsWith("+")) {
    value = value.slice(1);
  }

  const thousands = decimalSeparator === "." ? "," : ".";
  value = value.split(thousands).join("");
  if (decimalSeparator === ",") value = value.replace(",", ".");
  const parts = value.split(".");
  if (parts.length > 2 || parts.some((part) => !/^\d+$/u.test(part))) {
    return value === "" ? { ok: true, minor: null } : { ok: false, code: "invalid_amount" };
  }

  const [whole, fraction = ""] = value.split(".") as [string, string?];
  const trimmed = fraction.replace(/0+$/u, "");
  if (trimmed.length > minorUnit) return { ok: false, code: "too_precise" };
  const minor =
    BigInt(whole) * 10n ** BigInt(minorUnit) + BigInt(trimmed.padEnd(minorUnit, "0") || "0");
  return { ok: true, minor: negative ? -minor : minor };
}

/** Reference and description as the dedupe key reads them: trimmed, one space, upper case. */
function normalizeText(value: string): string {
  return westernDigits(value).trim().replace(/\s+/gu, " ").toUpperCase();
}

export function dedupeKey(
  bankAccountId: string,
  date: string,
  signedMinor: bigint,
  reference: string | null,
  description: string,
  occurrence: number,
): string {
  return createHash("sha256")
    .update(
      [
        bankAccountId,
        date,
        signedMinor.toString(),
        normalizeText(reference ?? ""),
        normalizeText(description),
        String(occurrence),
      ].join("\u001f"),
    )
    .digest("hex");
}

/** Footer and opening-balance rows a bank adds under or above its lines. */
const SUMMARY_ROW =
  /\b(?:total|opening|closing|balance|brought forward|carried forward)\b|إجمال|مجموع|رصيد/iu;

function headerIndex(headers: readonly string[], name: string | null | undefined): number | null {
  if (!name) return null;
  const wanted = name.trim().toLowerCase();
  const index = headers.findIndex((header) => header.trim().toLowerCase() === wanted);
  return index === -1 ? -1 : index;
}

/** Rows searched for the header when it is not where the mapping says (a saved mapping, a new file). */
const HEADER_SEARCH_ROWS = 30;

/**
 * The 0-based index of the header row: the mapping's, unless that row lacks the date column and a
 * row near the top has it. A bank's export can carry a title block of a different height from one
 * month to the next, and a saved mapping should still read it in one click.
 */
function findHeaderRow(rows: readonly (readonly string[])[], mapping: StatementMapping): number {
  const has = (row: readonly string[] | undefined) =>
    row !== undefined && headerIndex(row, mapping.date) !== -1;
  const stated = mapping.header_row - 1;
  if (has(rows[stated])) return stated;
  const found = rows.slice(0, HEADER_SEARCH_ROWS).findIndex((row) => has(row));
  return found === -1 ? stated : found;
}

/**
 * Apply `mapping` to the uploaded rows. A row with errors is reported and not turned into a line;
 * the caller refuses to import a file that has any.
 */
export function parseStatement(
  rows: readonly (readonly string[])[],
  mapping: StatementMapping,
  options: { bankAccountId: string; minorUnit: number },
): ParsedStatement {
  const errors: StatementError[] = [];
  const empty: ParsedStatement = {
    header_row: mapping.header_row,
    lines: [],
    errors,
    skipped_rows: 0,
    first_date: null,
    last_date: null,
    closing_balance_minor: null,
  };
  const headerAt = findHeaderRow(rows, mapping);
  const headers = rows[headerAt];
  if (!headers) {
    errors.push({
      row: mapping.header_row,
      column: null,
      code: "header_row",
      message: "The file has no row there to read the column headers from",
    });
    return empty;
  }

  const columns = {
    date: headerIndex(headers, mapping.date),
    description: headerIndex(headers, mapping.description),
    reference: headerIndex(headers, mapping.reference),
    debit: headerIndex(headers, mapping.debit),
    credit: headerIndex(headers, mapping.credit),
    amount: headerIndex(headers, mapping.amount),
    balance: headerIndex(headers, mapping.balance),
  };
  for (const [field, index] of Object.entries(columns)) {
    if (index === -1) {
      const header = mapping[field as keyof typeof columns] as string;
      errors.push({
        row: null,
        column: header,
        code: "missing_column",
        message: `The header row has no column "${header}"`,
      });
    }
  }
  if (columns.amount === null && columns.debit === null && columns.credit === null) {
    errors.push({
      row: null,
      column: null,
      code: "missing_column",
      message: "Choose the amount column, or the debit and credit columns",
    });
  }
  if (errors.length > 0) return empty;

  const cell = (row: readonly string[], index: number | null): string =>
    index === null ? "" : (row[index] ?? "").trim();

  const lines: ParsedStatementLine[] = [];
  const occurrences = new Map<string, number>();
  let skipped = 0;

  for (let index = headerAt + 1; index < rows.length; index += 1) {
    const row = rows[index]!;
    const rowNumber = index + 1;
    if (row.every((value) => value.trim() === "")) continue;
    const dateRaw = cell(row, columns.date);
    const date = parseStatementDate(dateRaw, mapping.date_order);
    const description = cell(row, columns.description).slice(0, 1000);
    const reference = cell(row, columns.reference).slice(0, 140) || null;
    // An opening balance or totals row: "Total" (or an Arabic equivalent) where the date or the
    // description goes, and no date.
    if (!date && SUMMARY_ROW.test(`${dateRaw} ${description}`)) {
      skipped += 1;
      continue;
    }

    const rowErrors: StatementError[] = [];
    const amountCell = (column: keyof typeof columns): bigint | null => {
      const raw = cell(row, columns[column]);
      const result = parseStatementAmount(raw, options.minorUnit, mapping.decimal_separator);
      if (result.ok) return result.minor;
      rowErrors.push({
        row: rowNumber,
        column: headers[columns[column]!] ?? null,
        code: result.code,
        message:
          result.code === "too_precise"
            ? `"${raw}" has more decimals than the currency allows`
            : `"${raw}" is not an amount`,
      });
      return null;
    };

    let deposit = 0n;
    let withdrawal = 0n;
    if (columns.amount !== null) {
      const signed = amountCell("amount") ?? 0n;
      if (signed > 0n) deposit = signed;
      else withdrawal = -signed;
    } else {
      // A debit column some banks print negative: its size is what counts.
      const debit = amountCell("debit") ?? 0n;
      const credit = amountCell("credit") ?? 0n;
      withdrawal = debit < 0n ? -debit : debit;
      deposit = credit < 0n ? -credit : credit;
      if (withdrawal > 0n && deposit > 0n) {
        rowErrors.push({
          row: rowNumber,
          column: null,
          code: "both_sides",
          message: "The line has both a debit and a credit",
        });
      }
    }
    const balance = columns.balance === null ? null : amountCell("balance");

    if (deposit === 0n && withdrawal === 0n && rowErrors.length === 0) {
      // No money moved: a balance-only line or a note.
      skipped += 1;
      continue;
    }
    if (!date) {
      rowErrors.push({
        row: rowNumber,
        column: headers[columns.date!] ?? null,
        code: "invalid_date",
        message: dateRaw === "" ? "The line has no date" : `"${dateRaw}" is not a date`,
      });
    }
    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    const signed = deposit > 0n ? deposit : -withdrawal;
    const base = [
      date,
      signed.toString(),
      normalizeText(reference ?? ""),
      normalizeText(description),
    ].join("|");
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    lines.push({
      row: rowNumber,
      date: date!,
      description,
      reference,
      deposit_minor: deposit,
      withdrawal_minor: withdrawal,
      balance_minor: balance,
      dedupe_key: dedupeKey(
        options.bankAccountId,
        date!,
        signed,
        reference,
        description,
        occurrence,
      ),
    });
  }

  const dates = lines.map((line) => line.date).sort();
  // Banks list newest first or oldest first; the closing balance is the newest line's.
  const newestFirst = lines.length > 1 && lines[0]!.date > lines.at(-1)!.date;
  const withBalance = lines.filter((line) => line.balance_minor !== null);
  const closing = newestFirst ? withBalance[0] : withBalance.at(-1);

  return {
    header_row: headerAt + 1,
    lines,
    errors,
    skipped_rows: skipped,
    first_date: dates[0] ?? null,
    last_date: dates.at(-1) ?? null,
    closing_balance_minor: closing?.balance_minor ?? null,
  };
}
