import { parseCsv } from "@studafy/student-import";

import { isXlsxFile, xlsxToCsv } from "../../../lib/xlsx";

import type { StatementMapping } from "./queries";

/**
 * Reading a bank statement in the browser: an Excel workbook (first sheet) or a CSV file becomes the
 * rows of cell text the API parses, and a first guess at which column is which, from the header
 * words banks use in English and Arabic. The API does the real parsing (dates, amounts, totals
 * rows); this only fills the mapping form so most uploads need no typing.
 */

/** Rows the API accepts in one upload (its schema allows a little over its 5,000 line cap). */
export const MAX_UPLOAD_ROWS = 5100;
/** Cells per row the API accepts. */
const MAX_CELLS = 60;
const MAX_CELL_LENGTH = 1000;
/** How far down the sheet a header row is looked for (bank exports open with a title block). */
const HEADER_SEARCH_ROWS = 30;

export class StatementFileError extends Error {
  constructor(readonly reason: "empty" | "too_many_rows") {
    super(reason);
    this.name = "StatementFileError";
  }
}

/** Every non-blank row of the file as trimmed cell text. */
export async function readStatementRows(file: File): Promise<string[][]> {
  const text = isXlsxFile(file)
    ? xlsxToCsv(new Uint8Array(await file.arrayBuffer()))
    : await file.text();
  return statementRowsFromText(text);
}

export function statementRowsFromText(text: string): string[][] {
  const rows = parseCsv(text).map((record) =>
    record.cells.slice(0, MAX_CELLS).map((cell) => cell.trim().slice(0, MAX_CELL_LENGTH)),
  );
  if (rows.length === 0) throw new StatementFileError("empty");
  if (rows.length > MAX_UPLOAD_ROWS) throw new StatementFileError("too_many_rows");
  return rows;
}

type ColumnField = "date" | "description" | "reference" | "debit" | "credit" | "amount" | "balance";

/** Header words per field, checked in this order so "Value date" is a date, not a value. */
const HEADER_PATTERNS: readonly (readonly [ColumnField, RegExp])[] = [
  ["date", /date|تاريخ/iu],
  ["balance", /balance|رصيد/iu],
  ["debit", /debit|withdraw|money out|paid out|مدين|سحب|سحوبات/iu],
  ["credit", /credit|deposit|money in|paid in|دائن|إيداع|ايداع/iu],
  ["reference", /ref|cheque|check|chq|document|مرجع|المرجع|شيك/iu],
  ["description", /descr|detail|narrat|particular|memo|remark|البيان|الوصف|التفاصيل|شرح/iu],
  ["amount", /amount|المبلغ|مبلغ/iu],
];

/** 1-based number of the first row (within the first 30) that names a date column, else 1. */
export function guessHeaderRow(rows: readonly (readonly string[])[]): number {
  const index = rows
    .slice(0, HEADER_SEARCH_ROWS)
    .findIndex((row) => row.some((cell) => cell.length <= 40 && /date|تاريخ/iu.test(cell)));
  return index === -1 ? 1 : index + 1;
}

/** The header cells of `headerRow` (1-based), blanks dropped, each name once. */
export function headerNames(rows: readonly (readonly string[])[], headerRow: number): string[] {
  const row = rows[headerRow - 1] ?? [];
  return [...new Set(row.map((cell) => cell.trim()).filter((cell) => cell !== ""))];
}

function guessDateOrder(samples: readonly string[]): StatementMapping["date_order"] {
  for (const sample of samples) {
    const parts = sample.split(/[\s\-/.]+/u);
    if (parts.length < 3 || parts[0]!.length === 4) continue;
    if (Number(parts[0]) > 12) return "DMY";
    if (Number(parts[1]) > 12) return "MDY";
  }
  // Day first is how banks in the region print dates.
  return "DMY";
}

function guessDecimalSeparator(samples: readonly string[]): StatementMapping["decimal_separator"] {
  const comma = samples.some((sample) => /\d,\d{2}$/u.test(sample));
  const dot = samples.some((sample) => /\d\.\d{1,3}$/u.test(sample));
  return comma && !dot ? "," : ".";
}

/** A first mapping for the file: which header is which, and how its dates and amounts read. */
export function guessMapping(rows: readonly (readonly string[])[]): StatementMapping {
  const headerRow = guessHeaderRow(rows);
  const headers = rows[headerRow - 1] ?? [];
  const found = new Map<ColumnField, number>();
  headers.forEach((cell, index) => {
    const name = cell.trim();
    if (name === "") return;
    const match = HEADER_PATTERNS.find(
      ([field, pattern]) => !found.has(field) && pattern.test(name),
    );
    if (match) found.set(match[0], index);
  });

  const header = (field: ColumnField): string | null => {
    const index = found.get(field);
    return index === undefined ? null : headers[index]!.trim();
  };
  const body = rows.slice(headerRow, headerRow + 50);
  const column = (field: ColumnField): string[] => {
    const index = found.get(field);
    return index === undefined ? [] : body.map((row) => row[index] ?? "").filter(Boolean);
  };
  const hasSides = found.has("debit") || found.has("credit");

  return {
    header_row: headerRow,
    date: header("date") ?? "",
    description: header("description"),
    reference: header("reference"),
    debit: hasSides ? header("debit") : null,
    credit: hasSides ? header("credit") : null,
    amount: hasSides ? null : header("amount"),
    balance: header("balance"),
    date_order: guessDateOrder(column("date")),
    decimal_separator: guessDecimalSeparator([
      ...column("debit"),
      ...column("credit"),
      ...column("amount"),
    ]),
  };
}

/**
 * The saved mapping when it still fits this file (its date header is on the file's header row),
 * else a fresh guess. A bank's export rarely changes, so the saved one usually wins.
 */
export function initialMapping(
  rows: readonly (readonly string[])[],
  saved: StatementMapping | null | undefined,
): StatementMapping {
  if (saved) {
    const headerRow = headerNames(rows, saved.header_row).includes(saved.date)
      ? saved.header_row
      : rows
          .slice(0, HEADER_SEARCH_ROWS)
          .findIndex((row) => row.some((cell) => cell.trim() === saved.date)) + 1;
    if (headerRow > 0) return { ...saved, header_row: headerRow };
  }
  return guessMapping(rows);
}
