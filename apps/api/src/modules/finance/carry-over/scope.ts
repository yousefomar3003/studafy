/**
 * Year-end carry-over (000290), as the finance queries filter it: an invoice is "previous years'"
 * when app.invoice_is_previous_year says so (an opening balance, or an invoice whose academic year,
 * else issue date, starts before the school's active year). Nothing moves in the ledger; this is
 * which column a debt is shown in.
 */

import type { TransactionSql } from "postgres";

export type YearScope = "previous_years" | "current_year";

/** The SQL test, for an invoice_cache row aliased `ic`. */
export function previousYearSql(tx: TransactionSql) {
  return tx.unsafe(
    "app.invoice_is_previous_year(ic.school_id, ic.academic_year_id, ic.issued_date, " +
      "ic.erpnext_payload)",
  );
}

/** `AND ...` restricting invoice_cache rows (aliased `ic`) to a scope; empty for none. */
export function yearScopeFilter(tx: TransactionSql, scope: YearScope | undefined) {
  if (scope === "previous_years") return tx`AND ${previousYearSql(tx)}`;
  if (scope === "current_year") return tx`AND NOT ${previousYearSql(tx)}`;
  return tx``;
}
