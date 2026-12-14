import { todayIsoDate } from "../queries";

import type { XlsxCell } from "../../../lib/xlsx-write";
import type { CursorPage } from "@studafy/ui";

/**
 * Excel downloads of the finance lists (invoices, families, overdue) and of reports already on the
 * page. Built in the browser from the same API the screen reads, so a download is exactly the
 * filtered list the officer is looking at, every page of it, without a server export job.
 */

/** Most rows one download fetches: a whole school's invoices for a term, with room. */
export const EXCEL_ROW_CAP = 5000;

export interface ExcelColumn<T> {
  header: string;
  /** A number becomes a number cell (summable in Excel); null or undefined a blank one. */
  cell: (row: T) => XlsxCell | null | undefined;
}

export interface ExcelTable {
  rows: XlsxCell[][];
  /** True when the list had more rows than `EXCEL_ROW_CAP` and the rest were left out. */
  truncated: boolean;
}

/** The header row, then one row per item. */
export function excelRows<T>(
  columns: readonly ExcelColumn<T>[],
  items: readonly T[],
): XlsxCell[][] {
  return [
    columns.map((column) => column.header),
    ...items.map((item) => columns.map((column) => column.cell(item) ?? "")),
  ];
}

/** A minor-units amount as a number at the currency's precision (125500, 3 → 125.5). */
export function majorAmount(minor: number, minorUnit: number): number {
  return Number((minor / 10 ** minorUnit).toFixed(minorUnit));
}

/** A decimal string from the API ("125.500") as a number; text that is not one stays text. */
export function decimalCell(value: string | null | undefined): XlsxCell | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : value;
}

/** "invoices-2026-12-14.xlsx". */
export function excelFilename(base: string): string {
  return `${base}-${todayIsoDate()}.xlsx`;
}

/** Every page of an offset-paged list, up to `cap` rows. */
export async function collectOffsetPages<T>(
  fetchPage: (offset: number) => Promise<{ items: readonly T[]; total: number }>,
  cap = EXCEL_ROW_CAP,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  for (;;) {
    const page = await fetchPage(items.length);
    items.push(...page.items);
    if (page.items.length === 0 || items.length >= page.total || items.length >= cap) {
      return { items: items.slice(0, cap), truncated: page.total > cap };
    }
  }
}

/** Every page of a cursor-paged list, up to `cap` rows. */
export async function collectCursorPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<CursorPage<T>>,
  cap = EXCEL_ROW_CAP,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    cursor = page.nextCursor;
    if (!cursor || page.items.length === 0 || items.length >= cap) break;
  }
  return { items: items.slice(0, cap), truncated: items.length > cap || Boolean(cursor) };
}
