import { Tabs } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import ArAgingReportPanel from "./ArAgingReportPanel";
import BudgetVsActualReportPanel from "./BudgetVsActualReportPanel";
import CarryOverReportPanel from "./CarryOverReportPanel";
import CollectionsByMethodReportPanel from "./CollectionsByMethodReportPanel";
import CollectionsVsDueReportPanel from "./CollectionsVsDueReportPanel";
import FamilyStatementReportPanel from "./FamilyStatementReportPanel";
import FinancialStatementPanel from "./FinancialStatementPanel";
import GeneralLedgerReportPanel from "./GeneralLedgerReportPanel";
import OutstandingByClassReportPanel from "./OutstandingByClassReportPanel";
import { STATEMENT_KINDS } from "./statements";

import "./reports.css";

/**
 * Report center (`/portal/finance/reports`), gated by `report:viewFinancial` — the same permission
 * the report endpoints themselves require (see `apps/api/src/modules/finance/reports/routes.ts`).
 * One tab per ERPNext-backed report the gateway serves (see
 * `docs/modules/finance-reports-definitions.md`): aging, collections vs due, general ledger, and
 * family statement; the financial statements (trial balance, income statement, balance sheet, cash
 * flow) and budget vs actual; plus three read from Studafy's own records: collections by method, what is
 * outstanding per grade and section, and the year-end summary of what earlier years still owe. `joinvoice_export` is deliberately not here — it's a per-invoice compliance
 * artifact with its own flow, not a report a finance user browses.
 *
 * Each tab owns its own filters, preview run, and download independently — switching tabs never
 * interrupts another tab's in-flight export (see `ExportPanel`'s own doc comment on what "long-running
 * reports don't block UI" means in practice here).
 */
export default function ReportsCenterPage() {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t("financeReports.reports.center.title")}</h1>
      <p>{t("financeReports.reports.center.description")}</p>

      <Tabs defaultValue="ar_aging">
        <Tabs.List>
          <Tabs.Tab value="ar_aging">{t("financeReports.reports.center.tabs.arAging")}</Tabs.Tab>
          <Tabs.Tab value="collections_vs_due">
            {t("financeReports.reports.center.tabs.collections")}
          </Tabs.Tab>
          <Tabs.Tab value="collections_by_method">
            {t("financeReports.reports.center.tabs.collectionsByMethod")}
          </Tabs.Tab>
          <Tabs.Tab value="outstanding_by_class">
            {t("financeReports.reports.center.tabs.outstandingByClass")}
          </Tabs.Tab>
          <Tabs.Tab value="general_ledger">
            {t("financeReports.reports.center.tabs.generalLedger")}
          </Tabs.Tab>
          <Tabs.Tab value="family_statement">
            {t("financeReports.reports.center.tabs.familyStatement")}
          </Tabs.Tab>
          {STATEMENT_KINDS.map((kind) => (
            <Tabs.Tab key={kind} value={kind}>
              {t(`financeReports.statements.tabs.${kind}`)}
            </Tabs.Tab>
          ))}
          <Tabs.Tab value="budget_vs_actual">{t("financeReports.budgets.report.tab")}</Tabs.Tab>
          <Tabs.Tab value="carry_over">
            {t("financeReports.reports.center.tabs.carryOver")}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="ar_aging">
          <ArAgingReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="collections_vs_due">
          <CollectionsVsDueReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="collections_by_method">
          <CollectionsByMethodReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="outstanding_by_class">
          <OutstandingByClassReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="general_ledger">
          <GeneralLedgerReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="family_statement">
          <FamilyStatementReportPanel />
        </Tabs.Panel>
        {STATEMENT_KINDS.map((kind) => (
          <Tabs.Panel key={kind} value={kind}>
            <FinancialStatementPanel kind={kind} />
          </Tabs.Panel>
        ))}
        <Tabs.Panel value="budget_vs_actual">
          <BudgetVsActualReportPanel />
        </Tabs.Panel>
        <Tabs.Panel value="carry_over">
          <CarryOverReportPanel />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
