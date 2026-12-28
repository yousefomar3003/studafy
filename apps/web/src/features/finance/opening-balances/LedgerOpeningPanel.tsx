import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Input, Modal, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { FinanceDataGrid, useMoney } from "../shared";

import {
  fetchLedgerOpening,
  LEDGER_OPENING_KEY,
  usePostLedgerOpening,
  useReverseLedgerOpening,
} from "./queries";

import type { LedgerEntry, LedgerLine } from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { FormEvent } from "react";

interface DraftLine {
  key: number;
  account: string;
  debit: string;
  credit: string;
}

/** A typed amount in minor units, or null when it is not a non-negative number. */
function toMinor(text: string, unit: number): number | null {
  const value = text.trim().replace(/,/g, "");
  if (value === "") return 0;
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".") as [string, string?];
  if (fraction.replace(/0+$/, "").length > unit) return null;
  return Number(whole) * 10 ** unit + Number(fraction.padEnd(unit, "0").slice(0, unit) || "0");
}

function apiErrorDescription(error: unknown): string | undefined {
  return error instanceof ApiError ? (error.detail ?? error.title) : undefined;
}

/**
 * The ledger's opening balances: one ERPNext Journal Entry (an Opening Entry) of every balance-sheet
 * account's balance on the day the school moved to Studafy. Debits must equal credits; the
 * difference shows as you type. Posted once per school; reversing cancels it in ERPNext, after a
 * confirmation, so it can be posted again.
 */
export function LedgerOpeningPanel() {
  const { t } = useTranslation();
  const { show } = useToast();
  const { money, minorMoney, amount } = useMoney();
  const canEdit = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const state = useQuery({ queryKey: LEDGER_OPENING_KEY, queryFn: fetchLedgerOpening });
  const post = usePostLedgerOpening();
  const reverse = useReverseLedgerOpening();
  const [lines, setLines] = useState<DraftLine[]>([
    { key: 1, account: "", debit: "", credit: "" },
    { key: 2, account: "", debit: "", credit: "" },
  ]);
  const [postingDate, setPostingDate] = useState("");
  const [remark, setRemark] = useState("");
  const [reversing, setReversing] = useState<LedgerEntry | null>(null);
  const [reason, setReason] = useState("");
  const reasonId = useId();

  if (state.isPending) return <p role="status">{t("finance.common.loading")}</p>;
  if (state.isError) return <p role="alert">{t("finance.ledgerOpening.loadError")}</p>;
  const { accounts, entry, currency, currency_minor_unit: unit } = state.data;

  const lineColumns: DataGridColumn<LedgerLine>[] = [
    { id: "account", header: t("finance.ledgerOpening.account"), renderCell: (row) => row.account },
    {
      id: "debit",
      header: t("finance.ledgerOpening.debit"),
      align: "end",
      renderCell: (row) => (row.debit_minor > 0 ? amount(row.debit, currency, unit) : "—"),
    },
    {
      id: "credit",
      header: t("finance.ledgerOpening.credit"),
      align: "end",
      renderCell: (row) => (row.credit_minor > 0 ? amount(row.credit, currency, unit) : "—"),
    },
  ];

  if (entry && (entry.status === "posted" || entry.status === "posting")) {
    return (
      <Card as="section" aria-labelledby="ledger-opening-posted">
        <Card.Body>
          <h2 id="ledger-opening-posted">{t("finance.ledgerOpening.postedHeading")}</h2>
          <p>
            {entry.status === "posting"
              ? t("finance.ledgerOpening.posting")
              : t("finance.ledgerOpening.postedSummary", {
                  date: entry.posting_date,
                  total: money(entry.total, entry.currency),
                  document: entry.erpnext_docname ?? "—",
                })}
          </p>
          {entry.remark ? <p>{entry.remark}</p> : null}
          <FinanceDataGrid
            caption={t("finance.ledgerOpening.postedHeading")}
            columns={lineColumns}
            rows={entry.lines}
            getRowId={(row) => row.account}
            getRowLabel={(row) => row.account}
            empty="—"
          />
          {canEdit && entry.status === "posted" ? (
            <div className="opening-balances__actions">
              <Button type="button" variant="danger" onClick={() => setReversing(entry)}>
                {t("finance.ledgerOpening.reverse")}
              </Button>
            </div>
          ) : null}
          <Modal
            open={reversing !== null}
            onClose={() => setReversing(null)}
            title={t("finance.ledgerOpening.reverseTitle")}
            description={t("finance.ledgerOpening.reverseDescription")}
          >
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!reversing || reason.trim() === "") return;
                reverse.mutate(
                  { entryId: reversing.id, reason: reason.trim() },
                  {
                    onSuccess: () => {
                      setReversing(null);
                      setReason("");
                      show({ variant: "success", title: t("finance.ledgerOpening.reversedToast") });
                    },
                    onError: (error) =>
                      show({
                        variant: "error",
                        title: t("finance.ledgerOpening.reverseError"),
                        description: apiErrorDescription(error),
                      }),
                  },
                );
              }}
            >
              <Modal.Body>
                <div className="sf-field">
                  <label className="sf-field__label" htmlFor={reasonId}>
                    {t("finance.ledgerOpening.reason")}
                  </label>
                  <div className="sf-input">
                    <textarea
                      id={reasonId}
                      className="sf-input__control"
                      rows={3}
                      maxLength={500}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </div>
                </div>
              </Modal.Body>
              <Modal.Footer>
                <Button type="button" variant="tertiary" onClick={() => setReversing(null)}>
                  {t("finance.common.cancel")}
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  disabled={reason.trim() === ""}
                  loading={reverse.isPending}
                >
                  {t("finance.ledgerOpening.reverseConfirm")}
                </Button>
              </Modal.Footer>
            </form>
          </Modal>
        </Card.Body>
      </Card>
    );
  }

  const accountOptions: SelectOption<string>[] = accounts.map((account) => ({
    value: account.name,
    label: account.account_type ? `${account.name} · ${account.account_type}` : account.name,
  }));
  const parsed = lines.map((line) => ({
    ...line,
    debitMinor: toMinor(line.debit, unit),
    creditMinor: toMinor(line.credit, unit),
  }));
  const invalidLine = parsed.some(
    (line) =>
      line.debitMinor === null ||
      line.creditMinor === null ||
      (line.debitMinor > 0 && line.creditMinor > 0) ||
      ((line.debitMinor ?? 0) + (line.creditMinor ?? 0) > 0 && line.account === ""),
  );
  const debit = parsed.reduce((sum, line) => sum + (line.debitMinor ?? 0), 0);
  const credit = parsed.reduce((sum, line) => sum + (line.creditMinor ?? 0), 0);
  const difference = debit - credit;
  const balanced = debit > 0 && difference === 0 && !invalidLine;

  function update(key: number, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!balanced) return;
    post.mutate(
      {
        posting_date: postingDate || undefined,
        remark: remark.trim() || null,
        lines: parsed
          .filter(
            (line) => line.account !== "" && (line.debitMinor ?? 0) + (line.creditMinor ?? 0) > 0,
          )
          .map((line) => ({
            account: line.account,
            debit: (line.debitMinor ?? 0) / 10 ** unit,
            credit: (line.creditMinor ?? 0) / 10 ** unit,
          })),
      },
      {
        onSuccess: () =>
          show({ variant: "success", title: t("finance.ledgerOpening.postedToast") }),
        onError: (error) =>
          show({
            variant: "error",
            title: t("finance.ledgerOpening.postError"),
            description: apiErrorDescription(error),
          }),
      },
    );
  }

  return (
    <Card as="section" aria-labelledby="ledger-opening-form">
      <Card.Body>
        <h2 id="ledger-opening-form">{t("finance.ledgerOpening.formHeading")}</h2>
        <p>{t("finance.ledgerOpening.intro", { company: state.data.company, currency })}</p>
        {entry?.status === "failed" ? (
          <p className="opening-balances__issue" role="alert">
            {t("finance.ledgerOpening.lastFailed")}
          </p>
        ) : null}
        {!canEdit ? <p role="note">{t("finance.ledgerOpening.readOnly")}</p> : null}
        <form className="ledger-opening__form" onSubmit={submit} noValidate>
          <ul className="ledger-opening__lines" aria-label={t("finance.ledgerOpening.lines")}>
            {parsed.map((line, index) => (
              <li key={line.key} className="ledger-opening__line sf-field-row sf-field-row--grid">
                <Select
                  label={t("finance.ledgerOpening.accountN", { n: index + 1 })}
                  options={accountOptions}
                  value={line.account || undefined}
                  placeholder={t("finance.ledgerOpening.pickAccount")}
                  disabled={!canEdit}
                  onChange={(value) => update(line.key, { account: value })}
                />
                <Input
                  label={t("finance.ledgerOpening.debit")}
                  inputMode="decimal"
                  value={line.debit}
                  disabled={!canEdit}
                  error={
                    line.debitMinor === null ? t("finance.ledgerOpening.badAmount") : undefined
                  }
                  onChange={(event) => update(line.key, { debit: event.target.value })}
                />
                <Input
                  label={t("finance.ledgerOpening.credit")}
                  inputMode="decimal"
                  value={line.credit}
                  disabled={!canEdit}
                  error={
                    line.creditMinor === null ? t("finance.ledgerOpening.badAmount") : undefined
                  }
                  onChange={(event) => update(line.key, { credit: event.target.value })}
                />
                <div className="sf-field-row__action">
                  <Button
                    type="button"
                    variant="tertiary"
                    disabled={!canEdit || lines.length <= 2}
                    onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
                  >
                    {t("finance.ledgerOpening.removeLine")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="opening-balances__actions">
            <Button
              type="button"
              variant="secondary"
              disabled={!canEdit}
              onClick={() =>
                setLines((current) => [
                  ...current,
                  {
                    key: Math.max(...current.map((line) => line.key)) + 1,
                    account: "",
                    debit: "",
                    credit: "",
                  },
                ])
              }
            >
              {t("finance.ledgerOpening.addLine")}
            </Button>
          </div>
          <dl className="ledger-opening__totals" aria-live="polite">
            <div>
              <dt>{t("finance.ledgerOpening.totalDebit")}</dt>
              <dd>{minorMoney(debit, unit, currency)}</dd>
            </div>
            <div>
              <dt>{t("finance.ledgerOpening.totalCredit")}</dt>
              <dd>{minorMoney(credit, unit, currency)}</dd>
            </div>
            <div data-balanced={difference === 0 ? "yes" : "no"}>
              <dt>{t("finance.ledgerOpening.difference")}</dt>
              <dd>{minorMoney(Math.abs(difference), unit, currency)}</dd>
            </div>
          </dl>
          {difference !== 0 ? (
            <p className="opening-balances__issue">
              {difference > 0
                ? t("finance.ledgerOpening.moreDebit")
                : t("finance.ledgerOpening.moreCredit")}
            </p>
          ) : null}
          <Input
            type="date"
            label={t("finance.ledgerOpening.postingDate")}
            helperText={t("finance.ledgerOpening.postingDateHelp")}
            value={postingDate}
            disabled={!canEdit}
            onChange={(event) => setPostingDate(event.target.value)}
          />
          <Input
            label={t("finance.ledgerOpening.remark")}
            value={remark}
            maxLength={500}
            disabled={!canEdit}
            onChange={(event) => setRemark(event.target.value)}
          />
          {canEdit ? (
            <div>
              <Button type="submit" disabled={!balanced} loading={post.isPending}>
                {t("finance.ledgerOpening.post")}
              </Button>
            </div>
          ) : null}
        </form>
      </Card.Body>
    </Card>
  );
}
