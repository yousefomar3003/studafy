import { useTranslation } from "../../../lib/i18n";

import "./financial-hold.css";

/**
 * "Previous balance" on an opening-balance invoice (what the family owed before Studafy), or
 * "Previous year" on an unpaid invoice carried over from an earlier academic year (000288/000290).
 */
export function CarryOverTag({
  invoice,
}: {
  invoice: { is_opening_balance?: boolean; is_previous_year?: boolean };
}) {
  const { t } = useTranslation();
  if (invoice.is_opening_balance) {
    return <span className="finance-carry-tag">{t("finance.carryOver.previousBalance")}</span>;
  }
  if (invoice.is_previous_year) {
    return <span className="finance-carry-tag">{t("finance.carryOver.previousYear")}</span>;
  }
  return null;
}
