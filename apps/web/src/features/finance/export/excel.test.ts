// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

import {
  collectCursorPages,
  collectOffsetPages,
  decimalCell,
  excelRows,
  majorAmount,
} from "./excel";

describe("excel helpers", () => {
  test("excelRows writes the header, then one row per item, blanks for missing cells", () => {
    const rows = excelRows(
      [
        { header: "Name", cell: (row: { name: string; amount?: number }) => row.name },
        { header: "Amount", cell: (row) => row.amount },
      ],
      [{ name: "Nour", amount: 12.5 }, { name: "Saleh" }],
    );
    expect(rows).toEqual([
      ["Name", "Amount"],
      ["Nour", 12.5],
      ["Saleh", ""],
    ]);
  });

  test("majorAmount keeps the currency's precision", () => {
    expect(majorAmount(125500, 3)).toBe(125.5);
    expect(majorAmount(1999, 2)).toBe(19.99);
    expect(majorAmount(7, 0)).toBe(7);
  });

  test("decimalCell turns API decimals into numbers and leaves other text alone", () => {
    expect(decimalCell("125.500")).toBe(125.5);
    expect(decimalCell("")).toBeNull();
    expect(decimalCell(null)).toBeNull();
    expect(decimalCell("n/a")).toBe("n/a");
  });

  test("collectOffsetPages reads every page and stops at the cap", async () => {
    const all = Array.from({ length: 7 }, (_, index) => index);
    const offsets: number[] = [];
    const fetchPage = (offset: number) => {
      offsets.push(offset);
      return Promise.resolve({ items: all.slice(offset, offset + 3), total: all.length });
    };
    expect(await collectOffsetPages(fetchPage)).toEqual({ items: all, truncated: false });
    expect(offsets).toEqual([0, 3, 6]);

    const capped = await collectOffsetPages(fetchPage, 4);
    expect(capped).toEqual({ items: [0, 1, 2, 3], truncated: true });
  });

  test("collectCursorPages follows the cursor and reports a cut-off list", async () => {
    const pages: Record<string, { items: number[]; nextCursor?: string }> = {
      start: { items: [1, 2], nextCursor: "b" },
      b: { items: [3, 4], nextCursor: "c" },
      c: { items: [5] },
    };
    const fetchPage = (cursor: string | undefined) => Promise.resolve(pages[cursor ?? "start"]!);
    expect(await collectCursorPages(fetchPage)).toEqual({
      items: [1, 2, 3, 4, 5],
      truncated: false,
    });
    expect(await collectCursorPages(fetchPage, 3)).toEqual({ items: [1, 2, 3], truncated: true });
  });
});
