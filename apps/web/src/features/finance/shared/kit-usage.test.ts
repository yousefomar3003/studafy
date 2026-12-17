import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { describe, expect, test } from "bun:test";

const financeDir = join(import.meta.dir, "..");

/**
 * Every page and panel under features/finance, tests and the kit itself left out. readdirSync
 * answers with the platform's separator (shared\ on Windows), so the kit folder is matched on `/`.
 */
function financeSources(): string[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed folder inside this repo, resolved against this file
  return (readdirSync(financeDir, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .filter((file) => !file.replaceAll("\\", "/").startsWith("shared/"))
    .map((file) => join(financeDir, file));
}

describe("finance kit usage", () => {
  test("every finance list is a FinanceDataGrid, so a wide table scrolls with an edge shadow", () => {
    const plain = financeSources().filter((file) =>
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- files listed above, inside this repo
      /<DataGrid\b/u.test(readFileSync(file, "utf8")),
    );
    expect(plain.map((file) => relative(financeDir, file))).toEqual([]);
  });
});

const localesDir = join(import.meta.dir, "..", "..", "..", "lib", "i18n", "locales");

/** What school staff read: the finance office's namespaces. (Platform operators' say ERPNext.) */
const SCHOOL_FINANCE_NAMESPACES = ["finance", "financeReports", "financeBanking", "payroll"];

function strings(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    strings(inner, path ? `${path}.${key}` : key),
  );
}

describe("finance wording", () => {
  test("no finance screen names the accounting software to school staff", () => {
    const named: string[] = [];
    for (const locale of ["en", "ar"]) {
      for (const namespace of SCHOOL_FINANCE_NAMESPACES) {
        const file = join(localesDir, locale, `${namespace}.json`);
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed locale files inside this repo
        const catalog: unknown = JSON.parse(readFileSync(file, "utf8"));
        for (const [key, text] of strings(catalog)) {
          if (/ERPNext|إي آر بي/u.test(text)) named.push(`${locale}/${namespace}: ${key}`);
        }
      }
    }
    expect(named).toEqual([]);
  });
});
