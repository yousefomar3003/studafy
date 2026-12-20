import { PERMISSIONS } from "@studafy/constants";

import { familiesAreaPath } from "../families/area";

import type { Permission } from "@studafy/constants";

export interface FinanceHomeLink {
  key: string;
  to: string;
  /** Day-to-day finance work: shown to the FINANCE role only (see the note on the groups below). */
  managementOnly: boolean;
  /** Shown only to a caller holding this permission (payroll, the activity log). */
  permission?: Permission;
}

export interface FinanceHomeLinkGroup {
  key: "billing" | "families" | "money" | "payroll" | "reports" | "settings";
  links: readonly FinanceHomeLink[];
}

/**
 * The finance home's shortcuts, grouped the way a school's finance office thinks about its work:
 * what is billed, who owes it, the money coming in and going out, staff pay, the reports, and the
 * settings. Every top-level page under `/portal/finance` is here (detail and "new" pages are
 * reached from their list); `FinanceDashboardPage.test.tsx` checks that against `routes.tsx`.
 *
 * Day-to-day finance work belongs to the FINANCE role, so only it gets the full set of management
 * links. Everyone else who reaches the home (school and super admins) gets a read-only overview:
 * the tiles, the reports, who owes what, refunds and scholarships, the last two kept because
 * approving a refund or a scholarship award is the admin's sign-off (`billing:refund`,
 * `billing:approveScholarship`, which FINANCE does not hold), and the settings that are the
 * admin's to set (VAT, the financial hold, the late-fee rule, e-invoicing). This is a UX split, not
 * an authorization boundary: both roles hold the same `billing:*` permissions and the API is
 * unchanged. Payroll and the activity log go by their own permission instead.
 */
export const FINANCE_LINK_GROUPS: readonly FinanceHomeLinkGroup[] = [
  {
    key: "billing",
    links: [
      { key: "fees", to: "/portal/finance/fees", managementOnly: true },
      { key: "invoices", to: "/portal/finance/invoices", managementOnly: true },
      // Past "create invoices" runs and each student's result.
      { key: "invoiceBatches", to: "/portal/finance/invoices/batches", managementOnly: true },
      // Tonight's late fees and the late fees charged (waiving is billing:update).
      { key: "lateFees", to: "/portal/finance/late-fees", managementOnly: false },
      // Government e-invoices, failed ones first.
      { key: "einvoices", to: "/portal/finance/einvoices", managementOnly: false },
    ],
  },
  {
    key: "families",
    links: [
      // The Families & students area's four tabs (families/area.ts), each opened directly.
      { key: "families", to: familiesAreaPath("families"), managementOnly: false },
      { key: "students", to: familiesAreaPath("students"), managementOnly: false },
      { key: "overdue", to: familiesAreaPath("overdue"), managementOnly: false },
      // Students with no family and parents with no children: fixing them is finance's work.
      { key: "unlinked", to: familiesAreaPath("unlinked"), managementOnly: true },
      { key: "scholarships", to: "/portal/finance/scholarships", managementOnly: false },
      { key: "refunds", to: "/portal/finance/adjustments/refunds", managementOnly: false },
      // What students owed before Studafy, and the ledger's opening entry (000288).
      { key: "openingBalances", to: "/portal/finance/opening-balances", managementOnly: true },
    ],
  },
  {
    key: "money",
    links: [
      { key: "payments", to: "/portal/finance/payments", managementOnly: true },
      { key: "expenses", to: "/portal/finance/expenses", managementOnly: true },
      // Who supplier bills are from (000309).
      { key: "suppliers", to: "/portal/finance/expenses/suppliers", managementOnly: true },
      { key: "bankAccounts", to: "/portal/finance/banking", managementOnly: true },
      { key: "pettyCash", to: "/portal/finance/petty-cash", managementOnly: true },
      { key: "budgets", to: "/portal/finance/budgets", managementOnly: false },
    ],
  },
  {
    // Staff salaries: finance and the school admin (payroll:manage), not the principal.
    key: "payroll",
    links: [
      {
        key: "payroll",
        to: "/portal/finance/payroll",
        managementOnly: false,
        permission: PERMISSIONS.PAYROLL_MANAGE,
      },
      {
        key: "payrollStaff",
        to: "/portal/finance/payroll/staff",
        managementOnly: false,
        permission: PERMISSIONS.PAYROLL_MANAGE,
      },
    ],
  },
  {
    key: "reports",
    links: [
      { key: "reports", to: "/portal/finance/reports", managementOnly: false },
      // What the school earns from Student AI and owes Studafy (aiRevenueShare:read, which every
      // role reaching this page holds).
      { key: "studentAiEarnings", to: "/portal/finance/student-ai", managementOnly: false },
      // Who did what in finance (auditLog:read).
      {
        key: "activity",
        to: "/portal/finance/activity",
        managementOnly: false,
        permission: PERMISSIONS.AUDIT_LOG_READ,
      },
    ],
  },
  {
    key: "settings",
    links: [
      // VAT is the school admin's to set, so both audiences get the link.
      { key: "tax", to: "/portal/finance/settings/tax", managementOnly: false },
      // The Student AI line on tuition (000238): finance reads it, billing:update switches it.
      { key: "studentAi", to: "/portal/finance/settings/student-ai", managementOnly: false },
      // Late fees and e-invoicing are the school admin's to set, like VAT.
      { key: "lateFeeSettings", to: "/portal/finance/settings/late-fees", managementOnly: false },
      { key: "einvoicing", to: "/portal/finance/settings/einvoicing", managementOnly: false },
      // The financial hold (000289) is the school admin's to set, like VAT.
      {
        key: "financialHold",
        to: "/portal/finance/settings/financial-hold",
        managementOnly: false,
      },
      {
        key: "payrollSettings",
        to: "/portal/finance/payroll/settings",
        managementOnly: false,
        permission: PERMISSIONS.PAYROLL_MANAGE,
      },
    ],
  },
];

export interface FinanceQuickAction {
  key: "recordPayment" | "createInvoices" | "recordExpense";
  to: string;
  permission: Permission;
}

/**
 * The finance officer's most frequent tasks, one click from the home. Each one writes to the
 * ledger, so it is management work (FINANCE only, like the management links) and also needs
 * `billing:update`, the gate on its page and its API.
 */
export const FINANCE_QUICK_ACTIONS: readonly FinanceQuickAction[] = [
  {
    key: "recordPayment",
    to: "/portal/finance/payments/new",
    permission: PERMISSIONS.BILLING_UPDATE,
  },
  {
    key: "createInvoices",
    to: "/portal/finance/invoices/batches/new",
    permission: PERMISSIONS.BILLING_UPDATE,
  },
  {
    key: "recordExpense",
    to: "/portal/finance/expenses/new",
    permission: PERMISSIONS.BILLING_UPDATE,
  },
];

/** The groups as one caller sees them: management links for FINANCE, then by permission. */
export function visibleLinkGroups(
  canManage: boolean,
  has: (permission: Permission) => boolean,
): FinanceHomeLinkGroup[] {
  return FINANCE_LINK_GROUPS.map((group) => ({
    key: group.key,
    links: group.links
      .filter((link) => canManage || !link.managementOnly)
      .filter((link) => !link.permission || has(link.permission)),
  }));
}

/** The quick actions one caller sees: none for a non-FINANCE caller. */
export function visibleQuickActions(
  canManage: boolean,
  has: (permission: Permission) => boolean,
): FinanceQuickAction[] {
  if (!canManage) return [];
  return FINANCE_QUICK_ACTIONS.filter((action) => has(action.permission));
}
