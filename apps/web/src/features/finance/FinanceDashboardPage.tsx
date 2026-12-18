import { PERMISSIONS, ROLES } from "@studafy/constants";

import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups, SummaryStrip } from "../../components/home/SummaryStrip";
import { ViewOnlyProvider } from "../../components/ViewOnly";
import { useAuth, usePermissions } from "../../lib/auth";
import { useFormatters, useLocale, useTranslation } from "../../lib/i18n";
import { helpPath } from "../help/content";
import { HelpLink } from "../help/HelpLink";
import { SetupProgressBanner } from "../setup-guide/SetupProgressBanner";

import { FinanceQuickActions } from "./home/FinanceQuickActions";
import { visibleLinkGroups, visibleQuickActions } from "./home/links";
import { useOverdueFamiliesPreview } from "./overdue/queries";
import { reportSummaryCards, useCollectionsVsDueQuery } from "./queries";
import { FinanceStatsSection } from "./stats/FinanceStatsSection";
import { AgingBucketsChartTile } from "./tiles/AgingBucketsChartTile";
import { BankBalancesTile } from "./tiles/BankBalancesTile";
import { BudgetSpendTile } from "./tiles/BudgetSpendTile";
import { CollectionsByMonthTile } from "./tiles/CollectionsByMonthTile";
import {
  collectionsWindow,
  summarizeCollections,
  useCollectionsYear,
  useMinorMoney,
} from "./tiles/home-data";
import { OutstandingByClassTile } from "./tiles/OutstandingByClassTile";
import { OverdueInstallmentsListTile } from "./tiles/OverdueInstallmentsListTile";
import { PaymentMethodsTile } from "./tiles/PaymentMethodsTile";
import { PayrollCostTile } from "./tiles/PayrollCostTile";
import { RecentPaymentsFeedTile } from "./tiles/RecentPaymentsFeedTile";

import type { SummaryItem } from "../../components/home/SummaryStrip";
import type { Permission } from "@studafy/constants";

import "../../components/dashboard-tile.css";
import "./finance-dashboard.css";

/**
 * Finance home (`/portal/finance`), gated by `report:viewFinancial` — the permission the finance
 * report endpoints themselves require (see `apps/api/src/modules/finance/reports/routes.ts`), which
 * the FINANCE role and ORG_ADMIN both hold. From the top: the finance officer's everyday actions
 * and a student finder, the grouped shortcuts to every finance page (`home/links.ts`, where the
 * FINANCE / read-only admin split is explained), the headline figures, then three sections of
 * tiles: money coming in, money owed, and money going out.
 *
 * The summary strip shows ERPNext's own `report_summary` cards from the collections-vs-due report
 * verbatim, this month's collections and the count of families owing money past due; the aging
 * chart and the budget tile read ERPNext-backed reports Studafy passes through rather than
 * recomputes (see docs/modules/finance-reports-definitions.md); the monthly collections, payment
 * methods and unpaid-by-class tiles read the report center's local reports (one request serves
 * the first two and the strip); the overdue tile and count read Studafy's own family balances; the
 * payments feed, bank balances and payroll read Studafy's own records. Each figure and tile owns
 * its own loading/error state, and each opens the page or report behind it.
 *
 * Day-to-day finance work belongs to the FINANCE role, so only it gets the quick actions, the
 * shortcut menus, the setup banner and ERPNext's summary strip. Everyone else who reaches this page
 * (the school admin) gets a view-only dashboard (`ViewOnlyProvider`): the finance statistics and
 * the tiles they do not already cover, without links into the pages that change things. This is a
 * UX split, not an authorization boundary — the routes keep their own permission checks.
 */
export default function FinanceDashboardPage() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const money = useMinorMoney();
  const { roles } = useAuth();
  const canManage = roles.includes(ROLES.FINANCE);
  const viewOnly = !canManage;
  const permissions = usePermissions();
  const has = (permission: Permission) => permissions.has(permission);

  const collections = useCollectionsVsDueQuery();
  const status = collections.isPending ? "pending" : collections.isError ? "error" : "ready";
  const { locale } = useLocale();
  const cards = collections.data ? reportSummaryCards(collections.data, locale) : [];
  // Families owing money past due, from Studafy's own invoice records (the overdue page's list).
  const overdue = useOverdueFamiliesPreview();
  const overdueCount = overdue.data?.total ?? 0;
  const overdueStatus = overdue.isPending ? "pending" : overdue.isError ? "error" : "ready";
  // This month's money in, from the same request as the collections chart below.
  const year = useCollectionsYear();
  const yearSummary = year.data
    ? summarizeCollections(year.data, collectionsWindow().months)
    : null;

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
          to: viewOnly ? undefined : "/portal/finance/reports?tab=collections_vs_due",
          status,
        }))
      : [
          {
            key: "collections",
            label: t("finance.home.stats.collections"),
            value: "—",
            hint: t("finance.tiles.collections.empty"),
            to: viewOnly ? undefined : "/portal/finance/reports?tab=collections_vs_due",
            status,
            errorMessage: t("finance.tiles.collections.error"),
          },
        ];

  const items: SummaryItem[] = [
    ...collectionItems,
    {
      key: "collectedThisMonth",
      label: t("finance.home.stats.collectedThisMonth"),
      value: yearSummary
        ? money(yearSummary.months.at(-1)?.minor ?? 0, yearSummary.unit, yearSummary.currency)
        : formatNumber(0),
      hint: t("finance.home.stats.collectedThisMonthHint"),
      to: viewOnly ? undefined : "/portal/finance/payments",
      status: year.isPending ? "pending" : year.isError ? "error" : "ready",
      errorMessage: t("finance.tiles.collectedByMonth.error"),
    },
    {
      key: "overdue",
      label: t("finance.tiles.overdue.title"),
      value: formatNumber(overdueCount),
      hint: t("finance.home.stats.overdueHint"),
      to: viewOnly ? undefined : "/portal/finance/families/overdue",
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

          <FinanceQuickActions
            actions={visibleQuickActions(canManage, has)}
            showFinder={has(PERMISSIONS.BILLING_READ)}
          />

          <HomeShortcutGroups
            groups={visibleLinkGroups(canManage, has).map((group) => ({
              key: group.key,
              label: t(`finance.dashboard.groups.${group.key}`),
              links: group.links.map((link) => ({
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

      {/* On the view-only dashboard the finance statistics above already chart collections by
          month, payment methods, the aging buckets and what each grade owes, so those tiles are
          left to the finance team's working view. */}
      <section className="home-section" aria-labelledby="finance-home-in">
        <h2 id="finance-home-in" className="home-section-heading">
          {t("finance.home.sections.moneyIn")}
        </h2>
        <div className="finance-dashboard-grid">
          {viewOnly ? null : <CollectionsByMonthTile />}
          {viewOnly ? null : <PaymentMethodsTile />}
          <RecentPaymentsFeedTile />
        </div>
      </section>

      <section className="home-section" aria-labelledby="finance-home-owed">
        <h2 id="finance-home-owed" className="home-section-heading">
          {t("finance.home.sections.owed")}
        </h2>
        <div className="finance-dashboard-grid">
          <OverdueInstallmentsListTile />
          {viewOnly ? null : <AgingBucketsChartTile />}
          {viewOnly ? null : <OutstandingByClassTile />}
        </div>
      </section>

      <section className="home-section" aria-labelledby="finance-home-out">
        <h2 id="finance-home-out" className="home-section-heading">
          {t("finance.home.sections.moneyOut")}
        </h2>
        <div className="finance-dashboard-grid">
          <BudgetSpendTile />
          {has(PERMISSIONS.BILLING_READ) ? <BankBalancesTile /> : null}
          {has(PERMISSIONS.PAYROLL_MANAGE) ? <PayrollCostTile /> : null}
        </div>
      </section>
    </ViewOnlyProvider>
  );
}
