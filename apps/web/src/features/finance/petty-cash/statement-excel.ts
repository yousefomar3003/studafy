import { decimalCell } from "../export/excel";

import type { BoxStatement } from "./queries";
import type { XlsxCell } from "../../../lib/xlsx-write";
import type { TFunction } from "i18next";

/**
 * A box statement as spreadsheet rows, the way the page shows it: headers in the reader's language,
 * an opening balance line, every movement with its running balance, then the totals. Amounts are
 * number cells so the officer can sum them.
 */
export function statementExcelRows(statement: BoxStatement, t: TFunction): XlsxCell[][] {
  const amount = (value: string): XlsxCell => decimalCell(value) ?? "";
  const nonZero = (value: string): XlsxCell => (Number(value) === 0 ? "" : amount(value));
  return [
    [
      t("financeBanking.common.date"),
      t("financeBanking.box.voucher"),
      t("financeBanking.common.description"),
      t("financeBanking.common.moneyIn"),
      t("financeBanking.common.moneyOut"),
      t("financeBanking.pettyCash.balance"),
    ],
    [
      statement.from_date,
      "",
      t("financeBanking.box.opening"),
      "",
      "",
      amount(statement.opening_balance),
    ],
    ...statement.rows.map((row) => [
      row.posting_date,
      row.voucher_no,
      row.description,
      nonZero(row.money_in),
      nonZero(row.money_out),
      amount(row.balance),
    ]),
    [
      statement.to_date,
      "",
      t("financeBanking.box.closing", { currency: statement.currency }),
      amount(statement.total_in),
      amount(statement.total_out),
      amount(statement.closing_balance),
    ],
  ];
}
