import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Checkbox, Input, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { amountMinor, minorToNumber, typedMinor } from "../banking/amounts";
import { apiErrorMessage } from "../banking/errors";
import { BANK_ACCOUNTS_QUERY_KEY, fetchBankAccounts } from "../banking/queries";
import { fromMinor } from "../families/allocation";
import { todayIsoDate } from "../queries";
import { ExportExcelButton, FinancePageHeader, FinanceToolbar, useMoney } from "../shared";

import {
  boxQueryKey,
  CUSTODIANS_QUERY_KEY,
  fetchBox,
  fetchBoxStatement,
  fetchCounts,
  fetchCustodians,
  PETTY_CASH_QUERY_KEY,
  recordCount,
  topUpBox,
  updateBox,
} from "./queries";
import { statementExcelRows } from "./statement-excel";

import "../banking/banking.css";

import type { PettyCashBox } from "./queries";
import type { FormEvent } from "react";

function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/**
 * One petty cash box (`/portal/finance/petty-cash/:boxId`), gated by `billing:read`; top-ups,
 * counts and edits need `billing:update`. Spending from the box is recorded on the expenses form
 * with the box as "paid from", so it lands in the same ledger and shows on the statement below.
 */
export default function PettyCashBoxPage() {
  const { boxId = "" } = useParams();
  const { t } = useTranslation();
  const box = useQuery({ queryKey: boxQueryKey(boxId), queryFn: () => fetchBox(boxId) });

  return (
    <div className="banking-page">
      {box.isPending ? (
        <p>{t("financeBanking.common.loading")}</p>
      ) : !box.data ? (
        <>
          <FinancePageHeader
            title={t("financeBanking.pettyCash.title")}
            backTo="/portal/finance/petty-cash"
          />
          <p role="alert">{t("financeBanking.pettyCash.notFound")}</p>
        </>
      ) : (
        <BoxView box={box.data} />
      )}
    </div>
  );
}

type Dialog = "topUp" | "count" | "edit" | null;

function BoxView({ box }: { box: PettyCashBox }) {
  const { t } = useTranslation();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [dialog, setDialog] = useState<Dialog>(null);
  const { money: formatMoney } = useMoney();
  const money = (value: string | null) => formatMoney(value, box.currency);
  const open = canManage && box.is_active;

  return (
    <>
      {/* The box's ledger ("Petty Cash - <name> - ABC") is not shown: it only repeats the name. */}
      <FinancePageHeader
        helpTo={helpPath("petty-cash")}
        title={box.name}
        backTo="/portal/finance/petty-cash"
        links={
          open
            ? [
                {
                  label: t("financeBanking.box.recordExpense"),
                  to: `/portal/finance/expenses/new?paid_from=${encodeURIComponent(box.gl_account)}`,
                },
              ]
            : []
        }
        secondaryActions={[
          ...(open
            ? [{ label: t("financeBanking.box.count"), onClick: () => setDialog("count") }]
            : []),
          ...(canManage
            ? [{ label: t("financeBanking.box.edit"), onClick: () => setDialog("edit") }]
            : []),
        ]}
        primaryAction={
          open
            ? { label: t("financeBanking.box.topUp"), onClick: () => setDialog("topUp") }
            : undefined
        }
      />

      <Card as="section" aria-label={t("financeBanking.box.detailsLabel")}>
        <Card.Body>
          <dl className="banking-summary">
            <div>
              <dt>{t("financeBanking.pettyCash.balance")}</dt>
              <dd>{money(box.balance)}</dd>
            </div>
            <div>
              <dt>{t("financeBanking.pettyCash.floatLimit")}</dt>
              <dd>{money(box.float_limit)}</dd>
            </div>
            <div>
              <dt>{t("financeBanking.pettyCash.custodian")}</dt>
              <dd>{box.custodian?.display_name ?? "—"}</dd>
            </div>
            <div>
              <dt>{t("financeBanking.pettyCash.lastCount")}</dt>
              <dd>
                {box.last_count
                  ? t("financeBanking.pettyCash.lastCountValue", {
                      date: box.last_count.count_date,
                      difference: money(box.last_count.difference),
                    })
                  : t("financeBanking.pettyCash.neverCounted")}
              </dd>
            </div>
            <div>
              <dt>{t("financeBanking.common.status")}</dt>
              <dd>
                {box.is_active
                  ? t("financeBanking.pettyCash.active")
                  : t("financeBanking.pettyCash.closed")}
              </dd>
            </div>
          </dl>
        </Card.Body>
      </Card>

      <StatementCard box={box} />
      <CountsCard box={box} />

      {dialog === "topUp" ? <TopUpModal box={box} onClose={() => setDialog(null)} /> : null}
      {dialog === "count" ? <CountModal box={box} onClose={() => setDialog(null)} /> : null}
      {dialog === "edit" ? <EditBoxModal box={box} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function StatementCard({ box }: { box: PettyCashBox }) {
  const { t } = useTranslation();
  const [toDate, setToDate] = useState(todayIsoDate);
  const [fromDate, setFromDate] = useState(() => firstOfMonth(todayIsoDate()));
  const statement = useQuery({
    queryKey: [...boxQueryKey(box.id), "statement", fromDate, toDate],
    queryFn: () => fetchBoxStatement(box.id, fromDate, toDate),
  });
  const data = statement.data;
  const { amount } = useMoney();
  const figure = (value: string) => amount(value, box.currency);
  const money = (value: string) => (Number(value) === 0 ? "" : figure(value));

  return (
    <Card as="section" aria-label={t("financeBanking.box.statementLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.box.statementTitle")}</h2>
        <FinanceToolbar
          actions={
            data ? (
              <ExportExcelButton
                filenameBase={`petty-cash-${data.from_date}-${data.to_date}`}
                undated
                sheetName={t("financeBanking.box.statementSheet")}
                build={() => ({ rows: statementExcelRows(data, t), truncated: false })}
              />
            ) : null
          }
        >
          <Input
            label={t("financeBanking.common.fromDate")}
            type="date"
            value={fromDate}
            max={toDate}
            onChange={(event) => setFromDate(event.target.value || firstOfMonth(toDate))}
          />
          <Input
            label={t("financeBanking.common.toDate")}
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value || todayIsoDate())}
          />
        </FinanceToolbar>
        {statement.isPending ? (
          <p>{t("financeBanking.common.loading")}</p>
        ) : !data ? (
          <p role="alert">{t("financeBanking.box.statementError")}</p>
        ) : (
          <div className="banking-table-wrap">
            <table className="banking-table">
              <caption className="sf-visually-hidden">
                {t("financeBanking.box.statementCaption", {
                  from: data.from_date,
                  to: data.to_date,
                })}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("financeBanking.common.date")}</th>
                  <th scope="col">{t("financeBanking.box.voucher")}</th>
                  <th scope="col">{t("financeBanking.common.description")}</th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.moneyIn")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.moneyOut")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.pettyCash.balance")}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="banking-nowrap">{data.from_date}</td>
                  <td />
                  <td>{t("financeBanking.box.opening")}</td>
                  <td />
                  <td />
                  <td className="banking-num">{figure(data.opening_balance)}</td>
                </tr>
                {data.rows.map((row, index) => (
                  <tr key={`${row.voucher_no}-${index}`}>
                    <td className="banking-nowrap">{row.posting_date}</td>
                    <td className="banking-nowrap">
                      <bdi>{row.voucher_no}</bdi>
                    </td>
                    <td>{row.description}</td>
                    <td className="banking-num">{money(row.money_in)}</td>
                    <td className="banking-num">{money(row.money_out)}</td>
                    <td className="banking-num">{figure(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    {t("financeBanking.box.closing", { currency: data.currency })}
                  </th>
                  <td className="banking-num">{figure(data.total_in)}</td>
                  <td className="banking-num">{figure(data.total_out)}</td>
                  <td className="banking-num">{figure(data.closing_balance)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {data && data.rows.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.box.noMovements")}</p>
        ) : null}
      </Card.Body>
    </Card>
  );
}

function CountsCard({ box }: { box: PettyCashBox }) {
  const { t } = useTranslation();
  const { amount } = useMoney();
  const counts = useQuery({
    queryKey: [...boxQueryKey(box.id), "counts"],
    queryFn: () => fetchCounts(box.id),
  });
  const rows = counts.data ?? [];

  return (
    <Card as="section" aria-label={t("financeBanking.box.countsLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.box.countsTitle")}</h2>
        {counts.isPending ? (
          <p>{t("financeBanking.common.loading")}</p>
        ) : counts.isError ? (
          <p role="alert">{t("financeBanking.box.countsError")}</p>
        ) : rows.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.pettyCash.neverCounted")}</p>
        ) : (
          <div className="banking-table-wrap">
            <table className="banking-table">
              <caption className="sf-visually-hidden">
                {t("financeBanking.box.countsTitle")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("financeBanking.common.date")}</th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.box.counted")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.box.book")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.box.difference")}
                  </th>
                  <th scope="col">{t("financeBanking.box.reason")}</th>
                  <th scope="col">{t("financeBanking.box.voucher")}</th>
                  <th scope="col">{t("financeBanking.box.countedBy")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.count_date}</td>
                    <td className="banking-num">{amount(row.counted, box.currency)}</td>
                    <td className="banking-num">{amount(row.book, box.currency)}</td>
                    <td className="banking-num">{amount(row.difference, box.currency)}</td>
                    <td>{row.reason ?? ""}</td>
                    <td>
                      <bdi>{row.journal_entry ?? ""}</bdi>
                    </td>
                    <td>{row.counted_by?.display_name ?? ""}</td>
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

function useBoxMutation<T>(
  box: PettyCashBox,
  mutationFn: (body: T) => Promise<unknown>,
  messages: { done: string; failed: string },
  onClose: () => void,
) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PETTY_CASH_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: boxQueryKey(box.id) });
      show({ variant: "success", title: messages.done });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: messages.failed,
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });
}

function TopUpModal({ box, onClose }: { box: PettyCashBox; onClose: () => void }) {
  const { t } = useTranslation();
  const { money } = useMoney();
  const unit = box.currency_minor_unit;
  const banks = useQuery({ queryKey: BANK_ACCOUNTS_QUERY_KEY, queryFn: fetchBankAccounts });
  const sameCurrency = (banks.data ?? []).filter((bank) => bank.currency === box.currency);
  const [bankId, setBankId] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [date, setDate] = useState("");
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const amount = typedMinor(amountInput, unit);
  const room =
    box.float_limit !== null && box.balance !== null
      ? fromMinor(
          Math.max(0, amountMinor(box.float_limit, unit) - amountMinor(box.balance, unit)),
          unit,
        )
      : null;
  const chosenBank = bankId || sameCurrency[0]?.id || "";
  const canSubmit = amount !== null && chosenBank !== "";

  const topUp = useBoxMutation(
    box,
    (body: Parameters<typeof topUpBox>[1]) => topUpBox(box.id, body),
    { done: t("financeBanking.box.topUpDone"), failed: t("financeBanking.box.topUpError") },
    onClose,
  );

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || amount === null || topUp.isPending) return;
    topUp.mutate({
      bank_account_id: chosenBank,
      amount: minorToNumber(amount, unit),
      posting_date: date || undefined,
      reference: reference.trim() || undefined,
      remarks: remarks.trim() || undefined,
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("financeBanking.box.topUpTitle", { box: box.name })}
      description={t("financeBanking.box.topUpDescription")}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Select
              label={t("financeBanking.box.fromBank")}
              options={sameCurrency.map((bank) => ({
                value: bank.id,
                label: `${bank.bank_name} · ${bank.account_name}`,
              }))}
              value={chosenBank}
              onChange={setBankId}
              placeholder={t("financeBanking.box.noBank")}
              helperText={
                banks.data && sameCurrency.length === 0
                  ? t("financeBanking.box.noBankHelper", { currency: box.currency })
                  : undefined
              }
            />
            <Input
              label={t("financeBanking.common.amount")}
              inputMode="decimal"
              value={amountInput}
              onChange={(event) => setAmountInput(event.target.value)}
              suffix={box.currency}
              helperText={
                room === null
                  ? undefined
                  : t("financeBanking.box.room", { room: money(room, box.currency) })
              }
              error={
                amountInput.trim() !== "" && amount === null
                  ? t("financeBanking.common.amountInvalid")
                  : undefined
              }
              required
            />
            <Input
              label={t("financeBanking.common.date")}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              helperText={t("financeBanking.common.defaultsToToday")}
            />
            <Input
              label={t("financeBanking.box.chequeOrTransfer")}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              maxLength={140}
            />
            <Input
              label={t("financeBanking.box.remarks")}
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              maxLength={500}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={topUp.isPending} disabled={!canSubmit}>
            {t("financeBanking.box.topUp")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

function CountModal({ box, onClose }: { box: PettyCashBox; onClose: () => void }) {
  const { t } = useTranslation();
  const { money, minorMoney } = useMoney();
  const unit = box.currency_minor_unit;
  const [countedInput, setCountedInput] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const counted = typedMinor(countedInput, unit, true);
  // The books are known here for today only; for another day the API reads them when saving.
  const isToday = date === "" || date === todayIsoDate();
  const difference =
    counted !== null && isToday && box.balance !== null
      ? counted - amountMinor(box.balance, unit)
      : null;
  const needsReason = difference !== null && difference !== 0;
  const canSubmit = counted !== null && (!needsReason || reason.trim() !== "");

  const count = useBoxMutation(
    box,
    (body: Parameters<typeof recordCount>[1]) => recordCount(box.id, body),
    { done: t("financeBanking.box.countDone"), failed: t("financeBanking.box.countError") },
    onClose,
  );

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || counted === null || count.isPending) return;
    count.mutate({
      counted_amount: minorToNumber(counted, unit),
      count_date: date || undefined,
      reason: reason.trim() || undefined,
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("financeBanking.box.countTitle", { box: box.name })}
      description={t("financeBanking.box.countDescription")}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Input
              label={t("financeBanking.box.counted")}
              inputMode="decimal"
              value={countedInput}
              onChange={(event) => setCountedInput(event.target.value)}
              suffix={box.currency}
              error={
                countedInput.trim() !== "" && counted === null
                  ? t("financeBanking.common.amountInvalid")
                  : undefined
              }
              required
            />
            <Input
              label={t("financeBanking.common.date")}
              type="date"
              value={date}
              max={todayIsoDate()}
              onChange={(event) => setDate(event.target.value)}
              helperText={t("financeBanking.common.defaultsToToday")}
            />
            <p className="banking-hint" role="status">
              {difference === null
                ? isToday
                  ? t("financeBanking.box.bookToday", { book: money(box.balance, box.currency) })
                  : t("financeBanking.box.bookOnSave")
                : difference === 0
                  ? t("financeBanking.box.countMatches")
                  : t(difference < 0 ? "financeBanking.box.short" : "financeBanking.box.over", {
                      amount: minorMoney(Math.abs(difference), unit, box.currency),
                    })}
            </p>
            <Input
              label={t("financeBanking.box.reason")}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              helperText={t("financeBanking.box.reasonHelper")}
              maxLength={500}
              required={needsReason}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={count.isPending} disabled={!canSubmit}>
            {t("financeBanking.box.saveCount")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

function EditBoxModal({ box, onClose }: { box: PettyCashBox; onClose: () => void }) {
  const { t } = useTranslation();
  const unit = box.currency_minor_unit;
  const custodians = useQuery({ queryKey: CUSTODIANS_QUERY_KEY, queryFn: fetchCustodians });
  const [custodian, setCustodian] = useState(box.custodian?.id ?? "");
  const [floatInput, setFloatInput] = useState(box.float_limit ?? "");
  const [active, setActive] = useState(box.is_active);
  const floatMinor = floatInput.trim() === "" ? null : typedMinor(floatInput, unit);
  const floatValid = floatInput.trim() === "" || floatMinor !== null;

  const update = useBoxMutation(
    box,
    (body: Parameters<typeof updateBox>[1]) => updateBox(box.id, body),
    { done: t("financeBanking.box.saved"), failed: t("financeBanking.box.saveError") },
    onClose,
  );

  // The current custodian stays choosable even if they no longer appear among active staff.
  const people = custodians.data ?? [];
  const options = [
    { value: "", label: t("financeBanking.pettyCash.noCustodian") },
    ...(box.custodian && !people.some((person) => person.id === box.custodian?.id)
      ? [{ value: box.custodian.id, label: box.custodian.display_name ?? box.custodian.id }]
      : []),
    ...people.map((person) => ({ value: person.id, label: person.display_name })),
  ];

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!floatValid || update.isPending) return;
    update.mutate({
      custodian_user_id: custodian || null,
      float_limit: floatMinor === null ? null : minorToNumber(floatMinor, unit),
      is_active: active,
    });
  }

  return (
    <Modal open onClose={onClose} title={t("financeBanking.box.editTitle", { box: box.name })}>
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Select
              label={t("financeBanking.pettyCash.custodian")}
              options={options}
              value={custodian}
              onChange={setCustodian}
            />
            <Input
              label={t("financeBanking.pettyCash.floatLimit")}
              inputMode="decimal"
              value={floatInput}
              onChange={(event) => setFloatInput(event.target.value)}
              suffix={box.currency}
              helperText={t("financeBanking.pettyCash.floatHelper")}
              error={floatValid ? undefined : t("financeBanking.common.amountInvalid")}
            />
            <Checkbox
              label={t("financeBanking.box.activeLabel")}
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={update.isPending} disabled={!floatValid}>
            {t("financeBanking.box.save")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
