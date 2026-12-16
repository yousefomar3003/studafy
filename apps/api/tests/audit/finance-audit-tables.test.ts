/**
 * Every table the finance module audits is classified for the finance activity log.
 *
 * FINANCE reads an audit row's before/after values only for the tables in FINANCE_AUDIT_TABLES
 * (QA-040), and the finance activity log (/portal/finance/activity) lists only those tables. When
 * banking, payroll, late fees and e-invoicing shipped, their tables were never added: FINANCE saw
 * empty details for its own work, and the log would have left those changes out. This scans the
 * finance module for the tables it audits and fails on one that is neither a finance area's table
 * nor deliberately hidden, naming it, so the list cannot fall behind again.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { FINANCE_AUDIT_TABLES, FINANCE_HIDDEN_AUDIT_TABLES } from "@studafy/audit-reporting";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

const FINANCE_DIR = resolve(import.meta.dir, "../../src/modules/finance");

const AUDITED_TABLE_PATTERNS = [
  /auditAction\(\s*"[a-z_]+"\s*,\s*"([a-z_]+)"/g,
  /targetTable:\s*"([a-z_]+)"/g,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

function auditedTables(): Set<string> {
  const tables = new Set<string>();
  for (const file of sourceFiles(FINANCE_DIR)) {
    const source = readFileSync(file, "utf8");
    for (const pattern of AUDITED_TABLE_PATTERNS) {
      for (const match of source.matchAll(pattern)) tables.add(match[1]!);
    }
  }
  return tables;
}

describe("finance audit tables", () => {
  test("the scan finds the finance module's audited tables", () => {
    const tables = auditedTables();
    // A blind scanner would pass the check below vacuously.
    for (const known of ["payment_cache", "refund_requests", "payroll_runs", "bank_accounts"]) {
      expect(tables.has(known)).toBe(true);
    }
  });

  test("every table the finance module audits is a finance area's table or hidden on purpose", () => {
    const unclassified = [...auditedTables()].filter(
      (table) => !FINANCE_AUDIT_TABLES.has(table) && !FINANCE_HIDDEN_AUDIT_TABLES.has(table),
    );
    // Add each to FINANCE_AUDIT_AREAS (packages/audit-reporting) or, if FINANCE must not read its
    // values, to FINANCE_HIDDEN_AUDIT_TABLES.
    expect(unclassified).toEqual([]);
  });
});
