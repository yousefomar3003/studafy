import { PERMISSIONS, ROLES } from "@studafy/constants";

import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups, SummaryStrip } from "../../components/home/SummaryStrip";
import { ViewOnlyProvider } from "../../components/ViewOnly";
import { useAuth, usePermissions } from "../../lib/auth";
import { useFormatters, useTranslation } from "../../lib/i18n";
import { helpPath } from "../help/content";
import { HelpLink } from "../help/HelpLink";
import { SetupProgressBanner } from "../setup-guide/SetupProgressBanner";

import { useOverdueFamiliesPreview } from "./overdue/queries";
import { reportSummaryCards, useCollectionsVsDueQuery } from "./queries";
import { FinanceStatsSection } from "./stats/FinanceStatsSection";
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
 * Day-to-day finance work belongs to the FINANCE role, so only it gets the shortcut menus and the
 * setup banner. Everyone else who reaches this page (the school admin) gets a view-only dashboard
 * (`ViewOnlyProvider`): the figures and tiles, without links into the pages that change things.
 * This is a UX split, not an authorization boundary — the routes keep their own permission checks
 * and the API is unchanged.
 */
const FINANCE_LINK_GROUPS = [
  {
    key: "billing",
    links: [
      { key: "fees", to: "/portal/finance/fees" },
      { key: "invoices", to: "/portal/finance/invoices" },
      { key: "payments", to: "/portal/finance/payments" },
      { key: "families", to: "/portal/finance/families" },
      { key: "students", to: "/portal/finance/students" },
      { key: "refunds", to: "/portal/finance/adjustments/refunds" },
      { key: "scholarships", to: "/portal/finance/scholarships" },
      // What students owed before Studafy, and the ledger's opening entry (000288).
      { key: "openingBalances", to: "/portal/finance/opening-balances" },
    ],
  },
  {
    key: "reports",
    links: [
      { key: "reports", to: "/portal/finance/reports" },
      { key: "expenses", to: "/portal/finance/expenses" },
      { key: "budgets", to: "/portal/finance/budgets" },
      { key: "bankAccounts", to: "/portal/finance/banking" },
      { key: "pettyCash", to: "/portal/finance/petty-cash" },
      // What the school earns from Student AI and owes Studafy (aiRevenueShare:read, which every
      // role reaching this page holds).
      { key: "studentAiEarnings", to: "/portal/finance/student-ai" },
      // Staff salaries: finance and the school admin (payroll:manage), not the principal.
      {
        key: "payroll",
        to: "/portal/finance/payroll",
        permission: PERMISSIONS.PAYROLL_MANAGE,
      },
      // Tonight's late fees and the late fees charged (waiving is billing:update).
      { key: "lateFees", to: "/portal/finance/late-fees" },
      // Government e-invoices, failed ones first.
      { key: "einvoices", to: "/portal/finance/einvoices" },
    ],
  },
  {
    key: "settings",
    links: [
      // VAT is the school admin's to set; the page checks who may save.
      { key: "tax", to: "/portal/finance/settings/tax" },
      // The Student AI line on tuition (000238): finance reads it, billing:update switches it.
      { key: "studentAi", to: "/portal/finance/settings/student-ai" },
      // The financial hold (000289) is the school admin's to set, like VAT.
      {
        key: "financialHold",
        to: "/portal/finance/settings/financial-hold",
      },
      // Late fees and e-invoicing are the school admin's to set, like VAT.
      { key: "lateFeeSettings", to: "/portal/finance/settings/late-fees" },
      { key: "einvoicing", to: "/portal/finance/settings/einvoicing" },
    ],
  },
] as const;

export default function FinanceDashboardPage() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { roles } = useAuth();
  const canManage = roles.includes(ROLES.FINANCE);
  const viewOnly = !canManage;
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
          to: viewOnly ? undefined : "/portal/finance/reports",
          status,
        }))
      : [
          {
            key: "collections",
            label: t("finance.home.stats.collections"),
            value: "—",
            hint: t("finance.tiles.collections.empty"),
            to: viewOnly ? undefined : "/portal/finance/reports",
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
      to: viewOnly ? undefined : "/portal/finance/overdue",
      attention: overdueCount > 0,
      status: overdueStatus,
      errorMessage: t("finance.tiles.overdue.error"),
    },
  ];

  return (
    <ViewOnlyProvider value={viewOnly}>
      <HomeHeader title={t("finance.dashboard.title")} summary={summary}>
        {viewOnly ? <p className="view-only-note">{t("finance.dashboard.viewOnly")}</p> : null}
        <p className="finance-home__guide">
          <HelpLink to={helpPath("workflows")}>{t("finance.dashboard.readGuide")}</HelpLink>
        </p>
      </HomeHeader>

      {viewOnly ? null : (
        <>
          <SetupProgressBanner />

          <HomeShortcutGroups
            groups={FINANCE_LINK_GROUPS.map((group) => ({
              key: group.key,
              label: t(`finance.dashboard.groups.${group.key}`),
              links: group.links
                .filter((link) => !("permission" in link) || permissions.has(link.permission))
                .map((link) => ({
                  key: link.key,
                  to: link.to,
                  label: t(`finance.dashboard.nav.${link.key}`),
                })),
            }))}
          />
        </>
      )}

      {/* The finance statistics' cards cover the summary strip's figures, from Studafy's own
          records; the strip's ERPNext summary stays on the finance team's working view. */}
      {viewOnly ? null : <SummaryStrip items={items} />}

      <FinanceStatsSection />

      <div className="finance-dashboard-grid">
        <OverdueInstallmentsListTile />
        {/* The finance statistics' "How late is what's owed" covers the aging buckets for the
            view-only dashboard; the finance team keeps ERPNext's own report. */}
        {viewOnly ? null : <AgingBucketsChartTile />}
        <RecentPaymentsFeedTile />
        <BudgetSpendTile />
      </div>
    </ViewOnlyProvider>
  );
}
