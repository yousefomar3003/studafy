import { Tabs } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader } from "../shared";

import { LedgerOpeningPanel } from "./LedgerOpeningPanel";
import { StudentBalancesPanel } from "./StudentBalancesPanel";

import "./opening-balances.css";

/**
 * Opening balances (`/portal/finance/opening-balances`), `billing:read` to see, `billing:update` to
 * import or post: what students owed before the school moved to Studafy (posted to ERPNext as
 * opening invoices, shown to families as "Previous balance"), and the ledger's opening Journal
 * Entry.
 */
export default function OpeningBalancesPage() {
  const { t } = useTranslation();
  return (
    <div className="opening-balances">
      <FinancePageHeader
        helpTo={helpPath("opening-balances")}
        title={t("finance.openingBalances.title")}
        description={t("finance.openingBalances.intro")}
      />
      <Tabs defaultValue="students">
        <Tabs.List>
          <Tabs.Tab value="students">{t("finance.openingBalances.tabs.students")}</Tabs.Tab>
          <Tabs.Tab value="ledger">{t("finance.openingBalances.tabs.ledger")}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="students">
          <StudentBalancesPanel />
        </Tabs.Panel>
        <Tabs.Panel value="ledger">
          <LedgerOpeningPanel />
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
