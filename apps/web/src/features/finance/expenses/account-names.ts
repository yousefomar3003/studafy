import { useQuery } from "@tanstack/react-query";

import { EXPENSE_ACCOUNTS_QUERY_KEY, fetchExpenseAccountOptions } from "./queries";

/**
 * An expense's category is stored as the ledger account's full name, which carries the company's
 * abbreviation ("Print and Stationery - STUD"). Pages show the account's own name ("Print and
 * Stationery") from the same account list the entry form uses (cached, so this costs nothing once
 * the form has loaded it); until the list arrives, or for an account no longer in it, the stored
 * name shows as it is.
 */
export function useExpenseAccountName(): (account: string) => string {
  const options = useQuery({
    queryKey: EXPENSE_ACCOUNTS_QUERY_KEY,
    queryFn: fetchExpenseAccountOptions,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const names = new Map<string, string>();
  for (const account of [
    ...(options.data?.expense_accounts ?? []),
    ...(options.data?.paid_from_accounts ?? []),
  ]) {
    names.set(account.name, account.account_name);
  }
  return (account) => names.get(account) ?? account;
}
