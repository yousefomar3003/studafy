/**
 * QA-040: the shared rule for which audit values a reader may see. Both the explorer
 * (GET /api/audit/logs) and the CSV export (apps/workers audit-export) apply it.
 */

import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from "@studafy/constants";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in
import { describe, expect, test } from "bun:test";

import {
  auditValuesVisibleTo,
  FINANCE_AUDIT_AREAS,
  FINANCE_AUDIT_TABLES,
  FINANCE_HIDDEN_AUDIT_TABLES,
  scopeAuditEntry,
} from "./index";

import type { AuditLogEntry } from "./index";

const entry = (target_table: string): AuditLogEntry => ({
  id: "00000000-0000-4000-8000-000000000001",
  created_at: new Date("2026-11-16T10:00:00Z"),
  action: "update",
  actor_id: null,
  actor_name: null,
  actor_email: null,
  target_table,
  target_id: "00000000-0000-4000-8000-000000000002",
  client_ip: null,
  user_agent: null,
  request_id: null,
  old_values: { score: 41 },
  new_values: { score: 93 },
});

describe("scopeAuditEntry (QA-040)", () => {
  test("school admins see every value", () => {
    for (const role of ["ORG_ADMIN", "SUPER_ADMIN"]) {
      expect(scopeAuditEntry(entry("grades"), [role]).new_values).toEqual({ score: 93 });
    }
  });

  test("FINANCE sees finance values and not grades, discipline or records", () => {
    expect(scopeAuditEntry(entry("payment_cache"), ["FINANCE"]).new_values).toEqual({ score: 93 });
    for (const table of ["grades", "discipline_incidents", "record_answers", "students"]) {
      const scoped = scopeAuditEntry(entry(table), ["FINANCE"]);
      expect([scoped.old_values, scoped.new_values]).toEqual([null, null]);
    }
  });

  test("SUPPORT_AGENT sees the row but no values", () => {
    const scoped = scopeAuditEntry(entry("payment_cache"), ["SUPPORT_AGENT"]);
    expect(scoped.target_table).toBe("payment_cache");
    expect([scoped.old_values, scoped.new_values]).toEqual([null, null]);
  });
});

describe("finance audit tables", () => {
  test("FINANCE reads the values of the tables added with banking, payroll and late fees", () => {
    for (const table of [
      "bank_accounts",
      "bank_statement_lines",
      "einvoice_documents",
      "finance_budgets",
      "late_fee_charges",
      "petty_cash_counts",
      "school_einvoicing_settings",
      "school_late_fee_settings",
      "student_ai_billing_settings",
    ]) {
      expect(scopeAuditEntry(entry(table), ["FINANCE"]).new_values).toEqual({ score: 93 });
    }
  });

  test("the accounting site's provisioning stays hidden from FINANCE", () => {
    const scoped = scopeAuditEntry(entry("erpnext_site_configs"), ["FINANCE"]);
    expect([scoped.old_values, scoped.new_values]).toEqual([null, null]);
  });

  test("every finance table sits in exactly one area, and no hidden table is in one", () => {
    const tables = Object.values(FINANCE_AUDIT_AREAS).flat();
    expect(new Set(tables).size).toBe(tables.length);
    expect(FINANCE_AUDIT_TABLES.size).toBe(tables.length);
    for (const table of FINANCE_HIDDEN_AUDIT_TABLES) {
      expect(FINANCE_AUDIT_TABLES.has(table)).toBe(false);
    }
  });
});

describe("payroll audit values", () => {
  test("FINANCE and the school admin see salary changes; support does not", () => {
    for (const role of ["FINANCE", "ORG_ADMIN", "SUPER_ADMIN"]) {
      expect(scopeAuditEntry(entry("payroll_runs"), [role]).new_values).toEqual({ score: 93 });
    }
    const scoped = scopeAuditEntry(entry("payroll_staff_profiles"), ["SUPPORT_AGENT"]);
    expect([scoped.old_values, scoped.new_values]).toEqual([null, null]);
  });

  test("no role sees payroll values without holding payroll:manage", () => {
    for (const role of Object.values(ROLES)) {
      for (const table of FINANCE_AUDIT_AREAS.payroll) {
        if (auditValuesVisibleTo([role], table)) {
          // eslint-disable-next-line security/detect-object-injection -- role comes from ROLES
          expect(ROLE_PERMISSIONS[role]).toContain(PERMISSIONS.PAYROLL_MANAGE);
        }
      }
    }
  });
});
