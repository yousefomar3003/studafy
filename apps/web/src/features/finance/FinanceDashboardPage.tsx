import { PERMISSIONS, ROLES } from "@studafy/constants";

import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups, SummaryStrip } from "../../components/home/SummaryStrip";
import { useAuth, usePermissions } from "../../lib/auth";
import { useFormatters, useTranslation } from "../../lib/i18n";
import { helpPath } from "../help/content";
import { HelpLink } from "../help/HelpLink";
import { SetupProgressBanner } from "../setup-guide/SetupProgressBanner";

import { useOverdueFamiliesPreview } from "./overdue/queries";
import { reportSummaryCards, useCollectionsVsDueQuery } from "./queries";
import { AgingBucketsChartTile } from "./tiles/AgingBucketsChartTile";
import { BudgetSpendTile } from "./tiles/BudgetSpendTile";
import { OverdueInstallmentsListTile } from "./tiles/OverdueInstallmentsListTile";
import { RecentPaymentsFeedTile } from "./tiles/RecentPaymentsFeedTile";

import type { SummaryItem } from "../../components/home/SummaryStrip";

import "../../components/dashboard-tile.css";
import "./finance-dashboard.css";

/**
 * Finance home (`/portal/finance`), gated by `report:viewFinancial` — the permission the finance
 * report endpoints themselves require (see `apps/api/src/modules/finance/reports/routes.ts`), which
 * the FINANCE role and ORG_ADMIN both hold. The summary strip shows ERPNext's own `report_summary`
 * cards from the collections-vs-due report verbatim, beside the count of families owing money past
 * due; the aging chart reads an ERPNext-backed report Studafy passes through rather than recomputes
 * (see docs/modules/finance-reports-definitions.md); the overdue tile and count read Studafy's own
 * family balances, the list `/portal/finance/overdue` shows; the payments feed reads the local
 * payment cache. Each figure and tile owns its own loading/error state.
 *
 * Day-to-day finance work belongs to the FINANCE role, so only it gets the full set of management
 * links. Everyone else who reaches this page (school and super admins) gets a read-only overview:
 * the tiles, the reports, refunds and scholarships, the last two kept because approving a refund or
 * a scholarship award is the admin's sign-off (`billing:refund`, `billing:approveScholarship`, which
 * FINANCE does not hold). This is a UX split, not an
 * authorization boundary — both roles hold the same `billing:*` permissions and the API is unchanged.
 */
const FINANCE_LINK_GROUPS = [
  {
    key: "billing",
    links: [
      { key: "fees", to: "/portal/finance/fees", managementOnly: true },
      { key: "invoices", to: "/portal/finance/invoices", managementOnly: true },
      { key: "payments", to: "/portal/finance/payments", managementOnly: true },
      { key: "families", to: "/portal/finance/families", managementOnly: false },
      { key: "students", to: "/portal/finance/students", managementOnly: false },
      { key: "refunds", to: "/portal/finance/adjustments/refunds", managementOnly: false },
      { key: "scholarships", to: "/portal/finance/scholarships", managementOnly: false },
      // What students owed before Studafy, and the ledger's opening entry (000288).
      { key: "openingBalances", to: "/portal/finance/opening-balances", managementOnly: true },
    ],
  },
  {
    key: "reports",
    links: [
      { key: "reports", to: "/portal/finance/reports", managementOnly: false },
      { key: "expenses", to: "/portal/finance/expenses", managementOnly: true },
      { key: "budgets", to: "/portal/finance/budgets", managementOnly: false },
      { key: "bankAccounts", to: "/portal/finance/banking", managementOnly: true },
      { key: "pettyCash", to: "/portal/finance/petty-cash", managementOnly: true },
      // What the school earns from Student AI and owes Studafy (aiRevenueShare:read, which every
      // role reaching this page holds).
      { key: "studentAiEarnings", to: "/portal/finance/student-ai", managementOnly: false },
      // Staff salaries: finance and the school admin (payroll:manage), not the principal.
      {
        key: "payroll",
        to: "/portal/finance/payroll",
        managementOnly: false,
        permission: PERMISSIONS.PAYROLL_MANAGE,
      },
      // Tonight's late fees and the late fees charged (waiving is billing:update).
      { key: "lateFees", to: "/portal/finance/late-fees", managementOnly: false },
      // Government e-invoices, failed ones first.
      { key: "einvoices", to: "/portal/finance/einvoices", managementOnly: false },
    ],
  },
  {
    key: "settings",
    links: [
      // VAT is the school admin's to set, so both audiences get the link.
      { key: "tax", to: "/portal/finance/settings/tax", managementOnly: false },
      // The Student AI line on tuition (000238): finance reads it, billing:update switches it.
      { key: "studentAi", to: "/portal/finance/settings/student-ai", managementOnly: false },
      // The financial hold (000289) is the school admin's to set, like VAT.
      {
        key: "financialHold",
        to: "/portal/finance/settings/financial-hold",
        managementOnly: false,
      },
      // Late fees and e-invoicing are the school admin's to set, like VAT.
      { key: "lateFeeSettings", to: "/portal/finance/settings/late-fees", managementOnly: false },
      { key: "einvoicing", to: "/portal/finance/settings/einvoicing", managementOnly: false },
      // Who did what in finance (auditLog:read).
      {
        key: "activity",
        to: "/portal/finance/activity",
        managementOnly: false,
        permission: PERMISSIONS.AUDIT_LOG_READ,
      },
    ],
  },
] as const;

export default function FinanceDashboardPage() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { roles } = useAuth();
  const canManage = roles.includes(ROLES.FINANCE);
  const permissions = usePermissions();

  const collections = useCollectionsVsDueQuery();
  const status = collections.isPending ? "pending" : collections.isError ? "error" : "ready";
  const cards = collections.data ? reportSummaryCards(collections.data) : [];
  // Families owing money past due, from Studafy's own invoice records (the overdue page's list).
  const overdue = useOverdueFamiliesPreview();
  const overdueCount = overdue.data?.total ?? 0;
  const overdueStatus = overdue.isPending ? "pending" : overdue.isError ? "error" : "ready";

  const summary = useSummarySentence(
    [overdueCount > 0 ? t("finance.home.summary.overdue", { count: overdueCount }) : null],
    { loading: overdue.isPending, failed: overdue.isError },
  );

  const collectionItems: SummaryItem[] =
    status === "ready" && cards.length > 0
      ? cards.map((card, index) => ({
          key: `collections-${index}`,
          label: card.labelKey ? t(card.labelKey) : card.label || "—",
          value: card.display,
          hint: t("finance.home.stats.thisTerm"),
          to: "/portal/finance/reports",
          status,
        }))
      : [
          {
            key: "collections",
            label: t("finance.home.stats.collections"),
            value: "—",
            hint: t("finance.tiles.collections.empty"),
            to: "/portal/finance/reports",
            status,
            errorMessage: t("finance.tiles.collections.error"),
          },
        ];

  const items: SummaryItem[] = [
    ...collectionItems,
    {
      key: "overdue",
      label: t("finance.tiles.overdue.title"),
      value: formatNumber(overdueCount),
      hint: t("finance.home.stats.overdueHint"),
      to: "/portal/finance/overdue",
      attention: overdueCount > 0,
      status: overdueStatus,
      errorMessage: t("finance.tiles.overdue.error"),
    },
  ];

  return (
    <>
      <HomeHeader title={t("finance.dashboard.title")} summary={summary}>
        <p className="finance-home__guide">
          <HelpLink to={helpPath("workflows")}>{t("finance.dashboard.readGuide")}</HelpLink>
        </p>
      </HomeHeader>

      <SetupProgressBanner />

      <HomeShortcutGroups
        groups={FINANCE_LINK_GROUPS.map((group) => ({
          key: group.key,
          label: t(`finance.dashboard.groups.${group.key}`),
          links: group.links
            .filter((link) => canManage || !link.managementOnly)
            .filter((link) => !("permission" in link) || permissions.has(link.permission))
            .map((link) => ({
              key: link.key,
              to: link.to,
              label: t(`finance.dashboard.nav.${link.key}`),
            })),
        }))}
      />

      <SummaryStrip items={items} />

      <div className="finance-dashboard-grid">
        <OverdueInstallmentsListTile />
        <AgingBucketsChartTile />
        <RecentPaymentsFeedTile />
        <BudgetSpendTile />
      </div>
    </>
  );
}
