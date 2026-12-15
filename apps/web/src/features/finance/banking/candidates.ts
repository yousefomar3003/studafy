import { signedMinor } from "./amounts";

import type { BookEntry, ConfirmMatchVoucher, Reconciliation, StatementLine } from "./queries";

export interface Candidate {
  key: string;
  voucher: ConfirmMatchVoucher;
  date: string;
  label: string;
  amount: string;
}

/**
 * Candidates for a line: book entries moving money the same way, and the account's other statement
 * lines moving it the other way (a returned cheque against the deposit it reverses).
 */
export function matchCandidates(
  data: Reconciliation,
  line: StatementLine,
  describe: (entry: BookEntry) => string,
): Candidate[] {
  const unit = data.currency_minor_unit;
  const moneyIn = signedMinor(line, unit) > 0;
  const entries = data.book_entries
    .filter((entry) => signedMinor(entry, unit) > 0 === moneyIn)
    .map((entry) => ({
      key: `${entry.doctype}:${entry.name}`,
      voucher: { payment_doctype: entry.doctype, payment_name: entry.name },
      date: entry.posting_date,
      label: describe(entry),
      amount: moneyIn ? entry.deposit : entry.withdrawal,
    }));
  const reversals = data.statement_lines
    .filter(
      (other) =>
        other.bank_transaction !== line.bank_transaction &&
        signedMinor(other, unit) > 0 !== moneyIn,
    )
    .map((other) => ({
      key: `Bank Transaction:${other.bank_transaction}`,
      voucher: {
        payment_doctype: "Bank Transaction" as const,
        payment_name: other.bank_transaction,
      },
      date: other.date,
      label: other.description,
      amount: other.unallocated,
    }));
  return [...entries, ...reversals];
}
