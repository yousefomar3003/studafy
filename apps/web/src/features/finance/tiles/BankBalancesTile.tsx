import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { DashboardTile } from "../../../components/DashboardTile";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { amountMinor } from "../banking/amounts";
import { BANK_ACCOUNTS_QUERY_KEY, fetchBankAccounts } from "../banking/queries";

import { HOME_STALE_MS, useMinorMoney } from "./home-data";

/**
 * Each bank account's balance as of its last imported statement (`GET /api/finance/bank-accounts`,
 * Studafy's own records, no ERPNext call). The balance the bank printed, not a live ledger
 * balance: reading that would mean an ERPNext call per account on every home visit. An account with
 * no statement yet says so. Opens the bank accounts page, where statements are imported.
 */
export function BankBalancesTile() {
  const { t } = useTranslation();
  const money = useMinorMoney();
  const { formatDate } = useFormatters();
  // "2026-11-30" as "30 Nov 2026" / "٣٠ نوفمبر ٢٠٢٦", read as a local calendar day.
  const day = (iso: string) => {
    const [year, month, date] = iso.split("-").map(Number);
    return formatDate(new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1), { dateStyle: "medium" });
  };
  const { data, isPending, isError } = useQuery({
    queryKey: BANK_ACCOUNTS_QUERY_KEY,
    queryFn: fetchBankAccounts,
    staleTime: HOME_STALE_MS,
  });
  const accounts = data ?? [];

  return (
    <DashboardTile
      title={t("finance.tiles.banks.title")}
      status={isPending ? "pending" : isError ? "error" : "ready"}
      errorMessage={t("finance.tiles.banks.error")}
    >
      {accounts.length === 0 ? (
        <p className="dashboard-tile__caption">{t("finance.tiles.banks.empty")}</p>
      ) : (
        <ul className="finance-payments-feed" role="list">
          {accounts.map((account) => {
            const balance = account.last_import?.closing_balance ?? null;
            return (
              <li key={account.id} className="finance-payments-feed__item">
                <div>
                  <p className="finance-payments-feed__amount">{account.bank_name}</p>
                  <p className="dashboard-tile__caption">
                    {account.account_name}
                    {" · "}
                    {!account.last_import?.last_date
                      ? t("finance.tiles.banks.noStatement")
                      : balance === null
                        ? t("finance.tiles.banks.noBalance", {
                            date: day(account.last_import.last_date),
                          })
                        : t("finance.tiles.banks.asOf", {
                            date: day(account.last_import.last_date),
                          })}
                  </p>
                </div>
                <bdi className="finance-overdue-list__amount">
                  {balance === null
                    ? "—"
                    : money(
                        amountMinor(balance, account.currency_minor_unit),
                        account.currency_minor_unit,
                        account.currency,
                      )}
                </bdi>
              </li>
            );
          })}
        </ul>
      )}

      <Link className="dashboard-tile__link" to="/portal/finance/banking">
        {t("finance.tiles.banks.open")}
      </Link>
    </DashboardTile>
  );
}
