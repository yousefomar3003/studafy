/**
 * Suggested matches between unreconciled bank statement lines and the book entries (Payment and
 * Journal Entries) that hit the same bank ledger. Pure: the officer confirms every suggestion before
 * anything is written.
 *
 *   - One line, one entry: same direction, same amount, dates within MATCH_WINDOW_DAYS (the posting
 *     date or, for a cheque, its reference date). A reference or cheque number found on the line
 *     raises the score; so does a closer date.
 *   - One line, several entries: a deposit of several cheques (or several transfers the bank booked
 *     as one), when no single entry matches: the smallest set of entries in the window whose amounts
 *     add up exactly.
 *   - A bounced cheque: the bank returns a cheque unpaid as a withdrawal of the same amount after the
 *     deposit. Studafy reverses the payment (its Payment Entry is cancelled, and ERPNext takes it off
 *     the deposit line), so the deposit and the return are matched to each other.
 *
 * Each line and each entry is used by at most one suggestion; the best-scoring go first.
 */

export const MATCH_WINDOW_DAYS = 3;
/** How long after a cheque is deposited its return may come back. */
export const BOUNCE_WINDOW_DAYS = 45;
const MAX_GROUP_CANDIDATES = 16;
const MAX_GROUP_SIZE = 6;
const MAX_GROUP_STEPS = 20_000;

export interface MatchLine {
  name: string;
  date: string;
  deposit_minor: bigint;
  withdrawal_minor: bigint;
  /** What is left to reconcile (ERPNext's unallocated_amount). */
  unallocated_minor: bigint;
  reference: string | null;
  description: string;
}

export interface MatchEntry {
  doctype: "Payment Entry" | "Journal Entry";
  name: string;
  posting_date: string;
  reference_date: string | null;
  /** Money into the bank ledger (debit) and out of it (credit). */
  debit_minor: bigint;
  credit_minor: bigint;
  reference_no: string | null;
}

export type MatchReason = "amount" | "date" | "reference" | "bounced_cheque";

export interface MatchVoucher {
  payment_doctype: "Payment Entry" | "Journal Entry" | "Bank Transaction";
  payment_name: string;
  amount_minor: bigint;
}

export interface MatchSuggestion {
  bank_transaction: string;
  kind: "single" | "group" | "bounced_cheque";
  vouchers: MatchVoucher[];
  /** 0-100: higher is surer. */
  score: number;
  reasons: MatchReason[];
}

const DAY_MS = 86_400_000;

function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

/** Days between a line and an entry: the nearer of its posting date and its reference date. */
export function dayDistance(lineDate: string, entry: MatchEntry): number {
  const line = dayNumber(lineDate);
  const distances = [entry.posting_date, entry.reference_date]
    .filter((date): date is string => Boolean(date))
    .map((date) => Math.abs(line - dayNumber(date)));
  return Math.min(...distances);
}

/** A reference as compared: letters and digits only, upper case, without leading zeros. */
export function normalizeReference(value: string | null | undefined): string {
  return (value ?? "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/gu, "")
    .replace(/^0+(?=\d)/u, "");
}

/**
 * Whether the line names the entry's reference: equal references, or the entry's reference (at
 * least four characters, so "1" never matches) found in the line's reference or description.
 */
export function referenceMatches(line: MatchLine, reference: string | null): boolean {
  const wanted = normalizeReference(reference);
  if (wanted.length === 0) return false;
  const lineReference = normalizeReference(line.reference);
  if (lineReference === wanted) return true;
  if (wanted.length < 4) return false;
  const haystack = `${lineReference} ${normalizeReference(line.description)}`;
  if (haystack.includes(wanted)) return true;
  // A cheque number printed without its prefix ("CHQ-001234" on the books, "1234" at the bank).
  const digits = wanted.replace(/^[A-Z]+/u, "").replace(/^0+(?=\d)/u, "");
  return digits.length >= 4 && (lineReference === digits || haystack.includes(digits));
}

function entryAmount(entry: MatchEntry, deposit: boolean): bigint {
  return deposit ? entry.debit_minor - entry.credit_minor : entry.credit_minor - entry.debit_minor;
}

function singleScore(line: MatchLine, entry: MatchEntry, days: number): MatchSuggestion {
  const reference = referenceMatches(line, entry.reference_no);
  const reasons: MatchReason[] = ["amount", "date"];
  if (reference) reasons.push("reference");
  return {
    bank_transaction: line.name,
    kind: "single",
    vouchers: [
      {
        payment_doctype: entry.doctype,
        payment_name: entry.name,
        amount_minor: line.unallocated_minor,
      },
    ],
    score: Math.min(100, 55 + (MATCH_WINDOW_DAYS - days) * 5 + (reference ? 30 : 0)),
    reasons,
  };
}

/** The smallest set of `candidates` whose amounts add up to `target`, or null. */
function findGroup(
  candidates: readonly { entry: MatchEntry; amount: bigint }[],
  target: bigint,
): { entry: MatchEntry; amount: bigint }[] | null {
  const sorted = [...candidates]
    .filter((candidate) => candidate.amount > 0n && candidate.amount < target)
    .sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1))
    .slice(0, MAX_GROUP_CANDIDATES);
  let steps = 0;
  for (let size = 2; size <= Math.min(MAX_GROUP_SIZE, sorted.length); size += 1) {
    const chosen: number[] = [];
    const search = (start: number, remaining: bigint): boolean => {
      steps += 1;
      if (steps > MAX_GROUP_STEPS) return false;
      if (chosen.length === size) return remaining === 0n;
      for (let index = start; index < sorted.length; index += 1) {
        const amount = sorted[index]!.amount;
        if (amount > remaining) continue;
        chosen.push(index);
        if (search(index + 1, remaining - amount)) return true;
        chosen.pop();
      }
      return false;
    };
    if (search(0, target)) return chosen.map((index) => sorted[index]!);
    if (steps > MAX_GROUP_STEPS) break;
  }
  return null;
}

const BOUNCE_WORDS = /return|bounce|unpaid|dishono|rejected|rtn|chq ret|مرتجع|راجع|ارجاع|إرجاع/iu;

export function suggestMatches(
  lines: readonly MatchLine[],
  entries: readonly MatchEntry[],
): MatchSuggestion[] {
  const candidates: MatchSuggestion[] = [];

  for (const line of lines) {
    if (line.unallocated_minor <= 0n) continue;
    const deposit = line.deposit_minor > 0n;
    for (const entry of entries) {
      if (entryAmount(entry, deposit) !== line.unallocated_minor) continue;
      const days = dayDistance(line.date, entry);
      if (days > MATCH_WINDOW_DAYS) continue;
      candidates.push(singleScore(line, entry, days));
    }

    // A returned cheque: this withdrawal against an earlier deposit line of the same amount.
    if (!deposit) {
      for (const other of lines) {
        if (other.name === line.name || other.deposit_minor !== line.unallocated_minor) continue;
        if (other.unallocated_minor !== other.deposit_minor) continue;
        const days = dayNumber(line.date) - dayNumber(other.date);
        if (days < 0 || days > BOUNCE_WINDOW_DAYS) continue;
        const reference =
          normalizeReference(other.reference) !== "" && referenceMatches(line, other.reference);
        const worded = BOUNCE_WORDS.test(`${line.description} ${line.reference ?? ""}`);
        if (!reference && !worded) continue;
        const reasons: MatchReason[] = ["amount", "bounced_cheque"];
        if (reference) reasons.push("reference");
        candidates.push({
          bank_transaction: line.name,
          kind: "bounced_cheque",
          vouchers: [
            {
              payment_doctype: "Bank Transaction",
              payment_name: other.name,
              amount_minor: line.unallocated_minor,
            },
          ],
          score: 50 + (reference ? 25 : 0) + (worded ? 15 : 0),
          reasons,
        });
      }
    }
  }

  // Best first; ties by line then entry name, so the same data always suggests the same thing.
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.bank_transaction.localeCompare(b.bank_transaction) ||
      a.vouchers[0]!.payment_name.localeCompare(b.vouchers[0]!.payment_name),
  );

  const usedLines = new Set<string>();
  const usedVouchers = new Set<string>();
  const chosen: MatchSuggestion[] = [];
  const voucherKey = (voucher: MatchVoucher) =>
    `${voucher.payment_doctype}\u001f${voucher.payment_name}`;
  for (const suggestion of candidates) {
    if (usedLines.has(suggestion.bank_transaction)) continue;
    if (suggestion.vouchers.some((voucher) => usedVouchers.has(voucherKey(voucher)))) continue;
    // A bounced pair uses up the deposit line too.
    if (
      suggestion.kind === "bounced_cheque" &&
      usedLines.has(suggestion.vouchers[0]!.payment_name)
    ) {
      continue;
    }
    chosen.push(suggestion);
    usedLines.add(suggestion.bank_transaction);
    for (const voucher of suggestion.vouchers) {
      usedVouchers.add(voucherKey(voucher));
      if (voucher.payment_doctype === "Bank Transaction") usedLines.add(voucher.payment_name);
    }
  }

  // Deposits of several cheques: only for lines nothing single matched.
  for (const line of lines) {
    if (line.unallocated_minor <= 0n || usedLines.has(line.name)) continue;
    const deposit = line.deposit_minor > 0n;
    const pool = entries
      .filter((entry) => !usedVouchers.has(`${entry.doctype}\u001f${entry.name}`))
      .filter((entry) => dayDistance(line.date, entry) <= MATCH_WINDOW_DAYS)
      .map((entry) => ({ entry, amount: entryAmount(entry, deposit) }));
    const group = findGroup(pool, line.unallocated_minor);
    if (!group) continue;
    const referenced = group.filter(({ entry }) => referenceMatches(line, entry.reference_no));
    const reasons: MatchReason[] = ["amount", "date"];
    if (referenced.length > 0) reasons.push("reference");
    chosen.push({
      bank_transaction: line.name,
      kind: "group",
      vouchers: group.map(({ entry, amount }) => ({
        payment_doctype: entry.doctype,
        payment_name: entry.name,
        amount_minor: amount,
      })),
      score: Math.min(90, 40 + referenced.length * 10),
      reasons,
    });
    usedLines.add(line.name);
    for (const { entry } of group) usedVouchers.add(`${entry.doctype}\u001f${entry.name}`);
  }

  return chosen;
}
