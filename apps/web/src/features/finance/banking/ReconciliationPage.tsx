import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Checkbox, Input, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { todayIsoDate } from "../queries";
import { FinancePageHeader, FinanceToolbar, useMoney } from "../shared";

import { isZero, sumAmounts } from "./amounts";
import { matchCandidates } from "./candidates";
import { apiErrorMessage } from "./errors";
import {
  BANK_ACCOUNTS_QUERY_KEY,
  BANKING_QUERY_KEY,
  confirmMatches,
  createQuickEntry,
  fetchBankAccounts,
  fetchQuickEntryAccounts,
  fetchReconciliation,
  QUICK_ENTRY_ACCOUNTS_QUERY_KEY,
  reconciliationQueryKey,
  undoMatch,
} from "./queries";

import "./banking.css";

import type {
  BankAccount,
  ConfirmMatch,
  ConfirmMatchVoucher,
  MatchedLine,
  MatchSuggestion,
  QuickEntryBody,
  Reconciliation,
  StatementLine,
} from "./queries";
import type { MoneyFormatters } from "../shared";
import type { SelectOption } from "@studafy/ui";

const REASON_KEYS = {
  amount: "financeBanking.reconcile.reason.amount",
  date: "financeBanking.reconcile.reason.date",
  reference: "financeBanking.reconcile.reason.reference",
  bounced_cheque: "financeBanking.reconcile.reason.bouncedCheque",
} as const;

const DOCTYPE_KEYS: Record<string, string> = {
  "Payment Entry": "financeBanking.reconcile.doctype.payment",
  "Journal Entry": "financeBanking.reconcile.doctype.journal",
  "Bank Transaction": "financeBanking.reconcile.doctype.statementLine",
};

/** A line's amount with its direction: "+123.450 JOD" in, "−35.750 JOD" out. */
function lineAmount(
  line: { deposit: string; withdrawal: string },
  currency: string,
  money: MoneyFormatters,
): string {
  return isZero(line.withdrawal)
    ? money.signedMoney(line.deposit, "+", currency)
    : money.signedMoney(line.withdrawal, "−", currency);
}

/**
 * Bank reconciliation (`/portal/finance/banking/:bankAccountId/reconcile`), gated by `billing:read`;
 * confirming needs `billing:update`. Statement lines not yet reconciled sit against the payments
 * and journal entries on the account's ledger that have not cleared. Suggested matches (same
 * amount, within three days, a matching reference scores higher) are confirmed in one go; any
 * line can be matched by hand to one or several entries, or turned into a bank charges or
 * interest entry. ERPNext's own reconciliation sets each entry's clearance date; a confirmed match
 * can be undone from the matched lines, which clears it again.
 */
export default function ReconciliationPage() {
  const { bankAccountId = "" } = useParams();
  const { t } = useTranslation();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const accounts = useQuery({ queryKey: BANK_ACCOUNTS_QUERY_KEY, queryFn: fetchBankAccounts });
  const account = accounts.data?.find((row) => row.id === bankAccountId);

  return (
    <div className="banking-page">
      <FinancePageHeader
        helpTo={helpPath("bank-accounts")}
        title={
          account
            ? t("financeBanking.reconcile.titleFor", {
                bank: account.bank_name,
                account: account.account_name,
              })
            : t("financeBanking.reconcile.title")
        }
        backTo="/portal/finance/banking"
        links={
          account && canManage && !account.disabled
            ? [
                {
                  label: t("financeBanking.accounts.importStatement"),
                  to: `/portal/finance/banking/${account.id}/import`,
                },
              ]
            : []
        }
      />
      {accounts.isPending ? (
        <p>{t("financeBanking.common.loading")}</p>
      ) : !account ? (
        <p role="alert">
          {accounts.isError
            ? t("financeBanking.accounts.loadError")
            : t("financeBanking.common.accountNotFound")}
        </p>
      ) : (
        <ReconciliationView key={account.id} account={account} />
      )}
    </div>
  );
}

function ReconciliationView({ account }: { account: BankAccount }) {
  const { t } = useTranslation();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState(todayIsoDate);
  const [matching, setMatching] = useState<StatementLine | null>(null);
  const [quickEntry, setQuickEntry] = useState<StatementLine | null>(null);
  const [undoing, setUndoing] = useState<MatchedLine | null>(null);

  const reconciliation = useQuery({
    queryKey: reconciliationQueryKey(account.id, fromDate, toDate),
    queryFn: () => fetchReconciliation(account.id, fromDate, toDate),
  });
  const data = reconciliation.data;

  return (
    <>
      <FinanceToolbar>
        <Input
          label={t("financeBanking.common.fromDate")}
          type="date"
          value={fromDate}
          max={toDate}
          onChange={(event) => setFromDate(event.target.value)}
          helperText={t("financeBanking.reconcile.fromDateHelper")}
        />
        <Input
          label={t("financeBanking.reconcile.asOf")}
          type="date"
          value={toDate}
          onChange={(event) => setToDate(event.target.value || todayIsoDate())}
        />
      </FinanceToolbar>

      {reconciliation.isPending ? (
        <p>{t("financeBanking.common.loading")}</p>
      ) : !data ? (
        <p role="alert">{t("financeBanking.reconcile.loadError")}</p>
      ) : (
        <>
          <SummaryCard data={data} />
          <SuggestionsCard data={data} canManage={canManage} />
          <StatementLinesCard
            data={data}
            canManage={canManage}
            onMatch={setMatching}
            onQuickEntry={setQuickEntry}
          />
          <BookEntriesCard data={data} />
          <MatchedLinesCard data={data} canManage={canManage} onUndo={setUndoing} />
          {matching ? (
            <ManualMatchModal data={data} line={matching} onClose={() => setMatching(null)} />
          ) : null}
          {quickEntry ? (
            <QuickEntryModal
              bankAccountId={account.id}
              currency={data.currency}
              line={quickEntry}
              onClose={() => setQuickEntry(null)}
            />
          ) : null}
          {undoing ? (
            <UndoMatchModal
              bankAccountId={account.id}
              currency={data.currency}
              line={undoing}
              onClose={() => setUndoing(null)}
            />
          ) : null}
        </>
      )}
    </>
  );
}

function SummaryCard({ data }: { data: Reconciliation }) {
  const { t } = useTranslation();
  const { money: formatMoney } = useMoney();
  const { summary, currency } = data;
  const money = (value: string | null) => formatMoney(value, currency);
  const balanced = summary.difference !== null && isZero(summary.difference);

  return (
    <Card as="section" aria-label={t("financeBanking.reconcile.summaryLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.reconcile.summaryTitle")}</h2>
        <dl className="banking-summary">
          <div>
            <dt>{t("financeBanking.reconcile.bookBalance")}</dt>
            <dd>{money(summary.book_balance)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.reconcile.unclearedDeposits")}</dt>
            <dd>{money(summary.uncleared_deposits)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.reconcile.unclearedWithdrawals")}</dt>
            <dd>{money(summary.uncleared_withdrawals)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.reconcile.expectedStatement")}</dt>
            <dd>{money(summary.expected_statement_balance)}</dd>
          </div>
          <div>
            <dt>
              {summary.statement_balance_date
                ? t("financeBanking.reconcile.statementBalanceOn", {
                    date: summary.statement_balance_date,
                  })
                : t("financeBanking.reconcile.statementBalance")}
            </dt>
            <dd>{money(summary.statement_balance)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.reconcile.difference")}</dt>
            <dd className="banking-difference" data-balanced={balanced ? "true" : "false"}>
              {money(summary.difference)}
            </dd>
          </div>
        </dl>
        <p className="banking-hint" role="status">
          {summary.statement_balance === null
            ? t("financeBanking.reconcile.noStatementBalance")
            : balanced
              ? t("financeBanking.reconcile.balanced")
              : t("financeBanking.reconcile.notBalanced", {
                  count: summary.unmatched_line_count,
                })}
        </p>
      </Card.Body>
    </Card>
  );
}

function useMatchMutation(bankAccountId: string, onDone?: () => void) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (matches: ConfirmMatch[]) => confirmMatches(bankAccountId, matches),
    onSuccess: (results) => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({
        variant: "success",
        title: t("financeBanking.reconcile.matched", { count: results.length }),
      });
      onDone?.();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.reconcile.matchError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });
}

function VoucherList({
  vouchers,
}: {
  vouchers: readonly { payment_doctype: string; payment_name: string }[];
}) {
  const { t } = useTranslation();
  return (
    <ul className="banking-vouchers">
      {vouchers.map((voucher) => (
        <li key={`${voucher.payment_doctype}:${voucher.payment_name}`}>
          {t(DOCTYPE_KEYS[voucher.payment_doctype] ?? "financeBanking.reconcile.doctype.other")}{" "}
          <bdi>{voucher.payment_name}</bdi>
        </li>
      ))}
    </ul>
  );
}

function SuggestionsCard({ data, canManage }: { data: Reconciliation; canManage: boolean }) {
  const { t } = useTranslation();
  const money = useMoney();
  const lines = useMemo(
    () => new Map(data.statement_lines.map((line) => [line.bank_transaction, line])),
    [data.statement_lines],
  );
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const match = useMatchMutation(data.bank_account_id, () => setUnticked(new Set()));
  const chosen = data.suggestions.filter((row) => !unticked.has(row.bank_transaction));

  function toggle(suggestion: MatchSuggestion, checked: boolean) {
    const next = new Set(unticked);
    if (checked) next.delete(suggestion.bank_transaction);
    else next.add(suggestion.bank_transaction);
    setUnticked(next);
  }

  function confirm() {
    match.mutate(
      chosen.map((suggestion) => ({
        bank_transaction: suggestion.bank_transaction,
        vouchers: suggestion.vouchers.map((voucher) => ({
          payment_doctype: voucher.payment_doctype as ConfirmMatchVoucher["payment_doctype"],
          payment_name: voucher.payment_name,
        })),
      })),
    );
  }

  return (
    <Card as="section" aria-label={t("financeBanking.reconcile.suggestionsLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.reconcile.suggestionsTitle")}</h2>
        {data.suggestions.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.reconcile.noSuggestions")}</p>
        ) : (
          <>
            <p className="banking-hint">{t("financeBanking.reconcile.suggestionsIntro")}</p>
            <div className="banking-table-wrap">
              <table className="banking-table">
                <caption className="sf-visually-hidden">
                  {t("financeBanking.reconcile.suggestionsTitle")}
                </caption>
                <thead>
                  <tr>
                    {canManage ? (
                      <th scope="col">
                        <span className="sf-visually-hidden">
                          {t("financeBanking.reconcile.include")}
                        </span>
                      </th>
                    ) : null}
                    <th scope="col">{t("financeBanking.reconcile.statementLine")}</th>
                    <th scope="col" className="banking-num">
                      {t("financeBanking.common.amount")}
                    </th>
                    <th scope="col">{t("financeBanking.reconcile.matchesWith")}</th>
                    <th scope="col">{t("financeBanking.reconcile.why")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.suggestions.map((suggestion) => {
                    const line = lines.get(suggestion.bank_transaction);
                    const label = line
                      ? `${line.date} ${line.description}`
                      : suggestion.bank_transaction;
                    return (
                      <tr key={suggestion.bank_transaction}>
                        {canManage ? (
                          <td>
                            <input
                              type="checkbox"
                              className="banking-check"
                              aria-label={t("financeBanking.reconcile.includeLine", {
                                line: label,
                              })}
                              checked={!unticked.has(suggestion.bank_transaction)}
                              onChange={(event) => toggle(suggestion, event.target.checked)}
                            />
                          </td>
                        ) : null}
                        <td>
                          <span className="banking-stack">
                            <span>{line?.date}</span>
                            <span>{line?.description}</span>
                            {line?.reference ? <bdi>{line.reference}</bdi> : null}
                          </span>
                        </td>
                        <td className="banking-num">
                          {line ? lineAmount(line, data.currency, money) : ""}
                        </td>
                        <td>
                          <VoucherList vouchers={suggestion.vouchers} />
                        </td>
                        <td>
                          {suggestion.kind === "bounced_cheque"
                            ? t("financeBanking.reconcile.bouncedChequeNote")
                            : suggestion.reasons
                                .map((reason) => t(REASON_KEYS[reason]))
                                .join(" · ")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {canManage ? (
              <div className="banking-actions">
                <Button
                  type="button"
                  onClick={confirm}
                  loading={match.isPending}
                  disabled={chosen.length === 0}
                >
                  {t("financeBanking.reconcile.confirmSelected", { count: chosen.length })}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Card.Body>
    </Card>
  );
}

interface StatementLinesCardProps {
  data: Reconciliation;
  canManage: boolean;
  onMatch: (line: StatementLine) => void;
  onQuickEntry: (line: StatementLine) => void;
}

function StatementLinesCard({ data, canManage, onMatch, onQuickEntry }: StatementLinesCardProps) {
  const { t } = useTranslation();
  const money = useMoney();
  const suggested = new Set(data.suggestions.map((row) => row.bank_transaction));

  return (
    <Card as="section" aria-label={t("financeBanking.reconcile.linesLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.reconcile.linesTitle", { count: data.statement_lines.length })}</h2>
        {data.statement_lines.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.reconcile.noLines")}</p>
        ) : (
          <div className="banking-table-wrap">
            <table className="banking-table">
              <caption className="sf-visually-hidden">
                {t("financeBanking.reconcile.linesLabel")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("financeBanking.common.date")}</th>
                  <th scope="col">{t("financeBanking.common.description")}</th>
                  <th scope="col">{t("financeBanking.common.reference")}</th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.amount")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.reconcile.unallocated")}
                  </th>
                  {canManage ? <th scope="col">{t("financeBanking.common.actions")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {data.statement_lines.map((line) => (
                  <tr key={line.bank_transaction}>
                    <td className="banking-nowrap">{line.date}</td>
                    <td>
                      {line.description}
                      {suggested.has(line.bank_transaction) ? (
                        <span className="banking-tag">
                          {t("financeBanking.reconcile.suggestedTag")}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <bdi>{line.reference ?? ""}</bdi>
                    </td>
                    <td className="banking-num">{lineAmount(line, data.currency, money)}</td>
                    <td className="banking-num">{money.amount(line.unallocated, data.currency)}</td>
                    {canManage ? (
                      <td>
                        <span className="banking-row-actions">
                          <Button type="button" variant="secondary" onClick={() => onMatch(line)}>
                            {t("financeBanking.reconcile.match")}
                          </Button>
                          <Button
                            type="button"
                            variant="tertiary"
                            onClick={() => onQuickEntry(line)}
                          >
                            {t("financeBanking.reconcile.quickEntry")}
                          </Button>
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}

function BookEntriesCard({ data }: { data: Reconciliation }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <Card as="section" aria-label={t("financeBanking.reconcile.bookLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.reconcile.bookTitle", { count: data.book_entries.length })}</h2>
        {data.book_entries.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.reconcile.noBookEntries")}</p>
        ) : (
          <div className="banking-table-wrap">
            <table className="banking-table">
              <caption className="sf-visually-hidden">
                {t("financeBanking.reconcile.bookLabel")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("financeBanking.common.date")}</th>
                  <th scope="col">{t("financeBanking.reconcile.entry")}</th>
                  <th scope="col">{t("financeBanking.reconcile.party")}</th>
                  <th scope="col">{t("financeBanking.common.reference")}</th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.book_entries.map((entry) => (
                  <tr key={`${entry.doctype}:${entry.name}`}>
                    <td className="banking-nowrap">{entry.posting_date}</td>
                    <td>
                      <VoucherList
                        vouchers={[{ payment_doctype: entry.doctype, payment_name: entry.name }]}
                      />
                    </td>
                    <td>{entry.party ?? ""}</td>
                    <td>
                      <bdi>{entry.reference_no ?? ""}</bdi>
                    </td>
                    <td className="banking-num">{lineAmount(entry, data.currency, money)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}

function MatchedLinesCard({
  data,
  canManage,
  onUndo,
}: {
  data: Reconciliation;
  canManage: boolean;
  onUndo: (line: MatchedLine) => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <Card as="section" aria-label={t("financeBanking.reconcile.matchedLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.reconcile.matchedTitle", { count: data.matched_lines.length })}</h2>
        {data.matched_lines.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.reconcile.noMatched")}</p>
        ) : (
          <>
            <p className="banking-hint">{t("financeBanking.reconcile.matchedIntro")}</p>
            <div className="banking-table-wrap">
              <table className="banking-table">
                <caption className="sf-visually-hidden">
                  {t("financeBanking.reconcile.matchedLabel")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("financeBanking.common.date")}</th>
                    <th scope="col">{t("financeBanking.common.description")}</th>
                    <th scope="col" className="banking-num">
                      {t("financeBanking.common.amount")}
                    </th>
                    <th scope="col">{t("financeBanking.reconcile.matchedTo")}</th>
                    {canManage ? <th scope="col">{t("financeBanking.common.actions")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.matched_lines.map((line) => (
                    <tr key={line.bank_transaction}>
                      <td className="banking-nowrap">{line.date}</td>
                      <td>
                        <span className="banking-stack">
                          <span>{line.description}</span>
                          {line.reference ? <bdi>{line.reference}</bdi> : null}
                        </span>
                      </td>
                      <td className="banking-num">{lineAmount(line, data.currency, money)}</td>
                      <td>
                        <VoucherList vouchers={line.vouchers} />
                      </td>
                      {canManage ? (
                        <td>
                          <Button type="button" variant="danger" onClick={() => onUndo(line)}>
                            {t("financeBanking.reconcile.undo")}
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card.Body>
    </Card>
  );
}

/** Confirms undoing a match: the line goes back to the open ones and its entries are uncleared. */
function UndoMatchModal({
  bankAccountId,
  currency,
  line,
  onClose,
}: {
  bankAccountId: string;
  currency: string;
  line: MatchedLine;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const undo = useMutation({
    mutationFn: () => undoMatch(bankAccountId, line.bank_transaction),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({ variant: "success", title: t("financeBanking.reconcile.undone") });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.reconcile.undoError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  return (
    <Modal open onClose={onClose} title={t("financeBanking.reconcile.undoTitle")}>
      <Modal.Body>
        <p>
          {t("financeBanking.reconcile.undoBody", {
            date: line.date,
            description: line.description,
            amount: lineAmount(line, currency, money),
          })}
        </p>
        <VoucherList vouchers={line.vouchers} />
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("financeBanking.common.cancel")}
        </Button>
        <Button
          type="button"
          variant="danger"
          loading={undo.isPending}
          onClick={() => undo.mutate()}
        >
          {t("financeBanking.reconcile.undoConfirm")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

function ManualMatchModal({
  data,
  line,
  onClose,
}: {
  data: Reconciliation;
  line: StatementLine;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const match = useMatchMutation(data.bank_account_id, onClose);
  const candidates = matchCandidates(data, line, (entry) =>
    [entry.party, entry.reference_no, entry.name].filter(Boolean).join(" · "),
  );
  const picked = candidates.filter((candidate) => selected.has(candidate.key));
  const total = sumAmounts(
    picked.map((candidate) => candidate.amount),
    data.currency_minor_unit,
  );
  const differs = picked.length > 0 && total !== line.unallocated;

  function toggle(key: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(key);
    else next.delete(key);
    setSelected(next);
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={t("financeBanking.reconcile.matchTitle")}
      description={t("financeBanking.reconcile.matchDescription", {
        date: line.date,
        description: line.description,
        amount: lineAmount(line, data.currency, money),
      })}
    >
      <Modal.Body>
        {candidates.length === 0 ? (
          <p>{t("financeBanking.reconcile.noCandidates")}</p>
        ) : (
          <fieldset className="banking-candidates">
            <legend className="sf-visually-hidden">
              {t("financeBanking.reconcile.candidatesLegend")}
            </legend>
            {candidates.map((candidate) => (
              <Checkbox
                key={candidate.key}
                label={t("financeBanking.reconcile.candidate", {
                  date: candidate.date,
                  kind: t(
                    DOCTYPE_KEYS[candidate.voucher.payment_doctype] ??
                      "financeBanking.reconcile.doctype.other",
                  ),
                  label: candidate.label,
                  amount: money.money(candidate.amount, data.currency),
                })}
                checked={selected.has(candidate.key)}
                onChange={(event) => toggle(candidate.key, event.target.checked)}
              />
            ))}
          </fieldset>
        )}
        <p className="banking-hint" role="status">
          {t("financeBanking.reconcile.selectedTotal", {
            total: money.money(total, data.currency),
            unallocated: money.money(line.unallocated, data.currency),
          })}
        </p>
        {differs ? (
          <p className="banking-warning">{t("financeBanking.reconcile.totalDiffers")}</p>
        ) : null}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("financeBanking.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={match.isPending}
          disabled={picked.length === 0}
          onClick={() =>
            match.mutate([
              {
                bank_transaction: line.bank_transaction,
                vouchers: picked.map((candidate) => candidate.voucher),
              },
            ])
          }
        >
          {t("financeBanking.reconcile.confirmMatch")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

type QuickKind = QuickEntryBody["kind"];

function QuickEntryModal({
  bankAccountId,
  currency,
  line,
  onClose,
}: {
  bankAccountId: string;
  currency: string;
  line: StatementLine;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const moneyIn = isZero(line.withdrawal);
  const defaultKind: QuickKind = moneyIn ? "interest" : "bank_charges";
  const [kind, setKind] = useState<QuickKind>(defaultKind);
  const [account, setAccount] = useState("");
  const accounts = useQuery({
    queryKey: QUICK_ENTRY_ACCOUNTS_QUERY_KEY,
    queryFn: fetchQuickEntryAccounts,
    staleTime: 5 * 60_000,
  });

  const create = useMutation({
    mutationFn: (body: QuickEntryBody) => createQuickEntry(bankAccountId, body),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({
        variant: "success",
        title: t("financeBanking.reconcile.quickEntryDone", { entry: result.journal_entry ?? "" }),
      });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.reconcile.quickEntryError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const ledgers =
    (moneyIn ? accounts.data?.income_accounts : accounts.data?.expense_accounts) ?? [];
  const defaultLedger = moneyIn
    ? accounts.data?.default_interest
    : accounts.data?.default_bank_charges;
  const kindOptions: SelectOption<QuickKind>[] = [
    moneyIn
      ? { value: "interest", label: t("financeBanking.reconcile.kind.interest") }
      : { value: "bank_charges", label: t("financeBanking.reconcile.kind.bankCharges") },
    { value: "other", label: t("financeBanking.reconcile.kind.other") },
  ];
  const accountOptions: SelectOption[] = [
    {
      value: "",
      label:
        kind === "other"
          ? t("financeBanking.reconcile.pickAccount")
          : t("financeBanking.reconcile.defaultAccount", {
              account:
                defaultLedger ??
                (moneyIn
                  ? t("financeBanking.reconcile.interestLedger")
                  : t("financeBanking.reconcile.chargesLedger")),
            }),
    },
    ...ledgers.map((ledger) => ({ value: ledger.name, label: ledger.name })),
  ];
  const canSubmit = kind !== "other" || account !== "";

  return (
    <Modal
      open
      onClose={onClose}
      title={t("financeBanking.reconcile.quickEntryTitle")}
      description={t("financeBanking.reconcile.quickEntryDescription", {
        date: line.date,
        description: line.description,
        amount: lineAmount(line, currency, money),
      })}
    >
      <Modal.Body>
        <div className="banking-form">
          <Select
            label={t("financeBanking.reconcile.kindLabel")}
            options={kindOptions}
            value={kind}
            onChange={setKind}
          />
          <Select
            label={
              moneyIn
                ? t("financeBanking.reconcile.incomeAccount")
                : t("financeBanking.reconcile.expenseAccount")
            }
            options={accountOptions}
            value={account}
            onChange={setAccount}
            helperText={accounts.isError ? t("financeBanking.reconcile.accountsError") : undefined}
          />
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("financeBanking.common.cancel")}
        </Button>
        <Button
          type="button"
          loading={create.isPending}
          disabled={!canSubmit}
          onClick={() =>
            create.mutate({
              bank_transaction: line.bank_transaction,
              kind,
              account: account || undefined,
            })
          }
        >
          {t("financeBanking.reconcile.postEntry")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
