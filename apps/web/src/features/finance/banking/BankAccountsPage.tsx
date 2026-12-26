import { PERMISSIONS } from "@studafy/constants";
import { Button, Card, Chip, Input, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinanceDataGrid, FinancePageHeader, useMoney } from "../shared";

import { apiErrorMessage } from "./errors";
import {
  BANK_ACCOUNTS_QUERY_KEY,
  BANKING_QUERY_KEY,
  createBankAccount,
  fetchBankAccounts,
  fetchBankLedgers,
  fetchPaymentModes,
  PAYMENT_MODES_QUERY_KEY,
  setPaymentModeAccount,
  updateBankAccount,
} from "./queries";

import "./banking.css";

import type {
  BankAccount,
  CreateBankAccountBody,
  PaymentModeAccount,
  UpdateBankAccountBody,
} from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { FormEvent, ReactNode } from "react";

/**
 * Bank accounts (`/portal/finance/banking`), gated by `billing:read`. Each account is an ERPNext
 * Bank Account on a bank ledger; from here the officer imports a statement into it or reconciles it,
 * and chooses which account fee payments by transfer, cheque and card are deposited into.
 *
 * With `billing:update` an account's details can be edited, and it can be disabled (archived) or
 * enabled again. It is never deleted: its statements and reconciliation stay. A disabled account
 * takes no new statement import and no mode of payment.
 */
export default function BankAccountsPage() {
  const { t } = useTranslation();
  const { money } = useMoney();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const { show } = useToast();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [disabling, setDisabling] = useState<BankAccount | null>(null);
  const accounts = useQuery({ queryKey: BANK_ACCOUNTS_QUERY_KEY, queryFn: fetchBankAccounts });

  const setStatus = useMutation({
    mutationFn: ({ account, disabled }: { account: BankAccount; disabled: boolean }) =>
      updateBankAccount(account.id, { disabled }),
    onSuccess: (account) => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({
        variant: "success",
        title: account.disabled
          ? t("financeBanking.accounts.disabledToast")
          : t("financeBanking.accounts.enabledToast"),
      });
      setDisabling(null);
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.accounts.statusError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const columns: DataGridColumn<BankAccount>[] = [
    {
      id: "account",
      header: t("financeBanking.accounts.account"),
      renderCell: (row) => (
        <span className="banking-stack">
          <strong>{row.bank_name}</strong>
          <span>{row.account_name}</span>
          {row.disabled ? (
            <span>
              <Chip variant="outlined">{t("financeBanking.accounts.disabledBadge")}</Chip>
            </span>
          ) : null}
          {/* The ledger is named only when it is not simply this account's own, so a shared or
              older ledger is still visible without a column repeating every account's name. */}
          {isOwnLedger(row) ? null : (
            <span className="banking-hint">
              {t("financeBanking.accounts.ledgerNote", { ledger: row.gl_account })}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "iban",
      header: t("financeBanking.accounts.iban"),
      renderCell: (row) => <bdi dir="ltr">{row.iban ?? row.account_number ?? "—"}</bdi>,
    },
    {
      id: "currency",
      header: t("financeBanking.common.currency"),
      renderCell: (row) => row.currency,
    },
    {
      id: "statement",
      header: t("financeBanking.accounts.lastStatement"),
      renderCell: (row) =>
        !row.last_import?.last_date
          ? t("financeBanking.accounts.noStatement")
          : row.last_import.closing_balance
            ? t("financeBanking.accounts.lastStatementValue", {
                date: row.last_import.last_date,
                balance: money(row.last_import.closing_balance, row.currency),
              })
            : t("financeBanking.accounts.lastStatementDate", { date: row.last_import.last_date }),
    },
    {
      id: "actions",
      header: t("financeBanking.common.actions"),
      renderCell: (row) => (
        <span className="banking-row-actions">
          {canManage && !row.disabled ? (
            <Link to={`/portal/finance/banking/${row.id}/import`}>
              {t("financeBanking.accounts.importStatement")}
            </Link>
          ) : null}
          <Link to={`/portal/finance/banking/${row.id}/reconcile`}>
            {t("financeBanking.accounts.reconcile")}
          </Link>
          {canManage ? (
            <>
              <Button
                type="button"
                variant="tertiary"
                aria-label={t("financeBanking.accounts.editFor", { account: accountLabel(row) })}
                onClick={() => setEditing(row)}
              >
                {t("financeBanking.accounts.edit")}
              </Button>
              {row.disabled ? (
                <Button
                  type="button"
                  variant="tertiary"
                  aria-label={t("financeBanking.accounts.enableFor", {
                    account: accountLabel(row),
                  })}
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ account: row, disabled: false })}
                >
                  {t("financeBanking.accounts.enable")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="tertiary"
                  aria-label={t("financeBanking.accounts.disableFor", {
                    account: accountLabel(row),
                  })}
                  onClick={() => setDisabling(row)}
                >
                  {t("financeBanking.accounts.disable")}
                </Button>
              )}
            </>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <div className="banking-page">
      <FinancePageHeader
        helpTo={helpPath("bank-accounts")}
        title={t("financeBanking.accounts.title")}
        description={t("financeBanking.accounts.intro")}
        links={[
          { label: t("financeBanking.accounts.pettyCashLink"), to: "/portal/finance/petty-cash" },
        ]}
        primaryAction={
          canManage
            ? { label: t("financeBanking.accounts.add"), onClick: () => setAdding(true) }
            : undefined
        }
      />

      <FinanceDataGrid
        caption={t("financeBanking.accounts.caption")}
        columns={columns}
        rows={accounts.data ?? []}
        getRowId={(row) => row.id}
        getRowLabel={(row) => `${row.bank_name} ${row.account_name}`}
        loading={accounts.isPending}
        empty={
          accounts.isError
            ? t("financeBanking.accounts.loadError")
            : t("financeBanking.accounts.empty")
        }
      />

      <PaymentModesCard accounts={accounts.data} canManage={canManage} />

      {adding ? (
        <AddBankAccountModal
          firstAccount={accounts.data?.length === 0}
          onClose={() => setAdding(false)}
        />
      ) : null}

      {editing ? <EditBankAccountModal account={editing} onClose={() => setEditing(null)} /> : null}

      {disabling ? (
        <Modal
          open
          onClose={() => setDisabling(null)}
          title={t("financeBanking.accounts.disableTitle")}
          description={t("financeBanking.accounts.disableDescription", {
            account: accountLabel(disabling),
          })}
        >
          <Modal.Footer>
            <Button type="button" variant="tertiary" onClick={() => setDisabling(null)}>
              {t("financeBanking.common.cancel")}
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={setStatus.isPending}
              onClick={() => setStatus.mutate({ account: disabling, disabled: true })}
            >
              {t("financeBanking.accounts.disableConfirm")}
            </Button>
          </Modal.Footer>
        </Modal>
      ) : null}
    </div>
  );
}

function accountLabel(account: BankAccount): string {
  return `${account.bank_name} · ${account.account_name}`;
}

/**
 * A bank account added with a new ledger gets one named after it ("Arab Bank - Current - ABC"):
 * naming that ledger again in the list would only repeat the account.
 */
function isOwnLedger(account: BankAccount): boolean {
  return account.gl_account.startsWith(`${account.bank_name} - ${account.account_name} - `);
}

/** The ledger select's value for "book it to a new ledger of its own". */
const NEW_LEDGER = "";

function AddBankAccountModal({
  firstAccount,
  onClose,
}: {
  /** The school has no bank account yet: its first one is offered the payment modes' ledger. */
  firstAccount: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const ledgers = useQuery({
    queryKey: [...BANKING_QUERY_KEY, "ledgers"],
    queryFn: fetchBankLedgers,
  });
  const [bankName, setBankName] = useState("");
  const [accountName, setAccountName] = useState("");
  const [iban, setIban] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [currency, setCurrency] = useState("");
  // Null until the officer picks one: the suggestion below stands until then.
  const [chosenLedger, setLedger] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: createBankAccount,
    onSuccess: (account) => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({
        variant: "success",
        title: t("financeBanking.accounts.added", { ledger: account.gl_account }),
      });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.accounts.addError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const companyCurrency = ledgers.data?.currency ?? "";
  const currencyValid = currency === "" || /^[A-Z]{3}$/u.test(currency);
  const canSubmit = bankName.trim() !== "" && accountName.trim() !== "" && currencyValid;
  const freeLedgers = (ledgers.data?.ledgers ?? []).filter((option) => !option.in_use);
  // Fee payments by transfer, cheque and card are deposited into this ledger; a school's first
  // account belongs on it, or those payments never show on any account's reconciliation.
  const paymentModeLedger = ledgers.data?.payment_mode_ledger ?? null;
  const paymentModeLedgerFree =
    paymentModeLedger !== null && freeLedgers.some((option) => option.name === paymentModeLedger);
  const ledger =
    chosenLedger ?? (firstAccount && paymentModeLedgerFree ? paymentModeLedger : NEW_LEDGER);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || create.isPending) return;
    const body: CreateBankAccountBody = {
      bank_name: bankName.trim(),
      account_name: accountName.trim(),
      iban: iban.trim() || undefined,
      account_number: accountNumber.trim() || undefined,
      currency: currency || undefined,
      gl_account: ledger || undefined,
    };
    create.mutate(body);
  }

  return (
    <Modal open onClose={onClose} title={t("financeBanking.accounts.addTitle")} size="wide">
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Input
              label={t("financeBanking.accounts.bankName")}
              value={bankName}
              onChange={(event) => setBankName(event.target.value)}
              maxLength={140}
              required
            />
            <Input
              label={t("financeBanking.accounts.accountName")}
              value={accountName}
              onChange={(event) => setAccountName(event.target.value)}
              helperText={t("financeBanking.accounts.accountNameHelper")}
              maxLength={140}
              required
            />
            <Input
              label={t("financeBanking.accounts.iban")}
              value={iban}
              dir="ltr"
              onChange={(event) => setIban(event.target.value.toUpperCase())}
              helperText={t("financeBanking.accounts.ibanHelper")}
              maxLength={42}
            />
            <Input
              label={t("financeBanking.accounts.accountNumber")}
              value={accountNumber}
              dir="ltr"
              onChange={(event) => setAccountNumber(event.target.value)}
              maxLength={64}
            />
            <Input
              label={t("financeBanking.common.currency")}
              value={currency}
              onChange={(event) => setCurrency(event.target.value.toUpperCase().slice(0, 3))}
              placeholder={companyCurrency}
              helperText={t("financeBanking.accounts.currencyHelper")}
              error={currencyValid ? undefined : t("financeBanking.common.currencyInvalid")}
              maxLength={3}
            />
            <Select
              label={t("financeBanking.accounts.ledger")}
              options={[
                { value: NEW_LEDGER, label: t("financeBanking.accounts.newLedger") },
                ...freeLedgers.map((option) => ({
                  value: option.name,
                  label:
                    option.name === paymentModeLedger
                      ? t("financeBanking.accounts.paymentModeLedgerOption", {
                          ledger: option.name,
                        })
                      : option.name,
                })),
              ]}
              value={ledger}
              onChange={setLedger}
              helperText={
                ledgers.isError
                  ? t("financeBanking.accounts.ledgersError")
                  : ledger !== NEW_LEDGER && ledger === paymentModeLedger
                    ? t("financeBanking.accounts.paymentModeLedgerHelper")
                    : t("financeBanking.accounts.ledgerHelper")
              }
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={create.isPending} disabled={!canSubmit}>
            {t("financeBanking.accounts.save")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

/**
 * Edit an account's descriptive details. The ledger and currency are fixed once the account exists:
 * its statements and reconciliation hang off them. Only the fields that changed are sent.
 */
function EditBankAccountModal({ account, onClose }: { account: BankAccount; onClose: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const [bankName, setBankName] = useState(account.bank_name);
  const [accountName, setAccountName] = useState(account.account_name);
  const [iban, setIban] = useState(account.iban ?? "");
  const [accountNumber, setAccountNumber] = useState(account.account_number ?? "");

  const save = useMutation({
    mutationFn: (body: UpdateBankAccountBody) => updateBankAccount(account.id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
      show({ variant: "success", title: t("financeBanking.accounts.saved") });
      onClose();
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.accounts.saveError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const body: UpdateBankAccountBody = {
    ...(bankName.trim() !== account.bank_name ? { bank_name: bankName.trim() } : {}),
    ...(accountName.trim() !== account.account_name ? { account_name: accountName.trim() } : {}),
    ...(iban.replace(/\s+/gu, "") !== (account.iban ?? "") ? { iban: iban.trim() } : {}),
    ...(accountNumber.trim() !== (account.account_number ?? "")
      ? { account_number: accountNumber.trim() }
      : {}),
  };
  const canSubmit =
    bankName.trim() !== "" && accountName.trim() !== "" && Object.keys(body).length > 0;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || save.isPending) return;
    save.mutate(body);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("financeBanking.accounts.editTitle")}
      description={t("financeBanking.accounts.editHint")}
      size="wide"
    >
      <form onSubmit={handleSubmit} noValidate>
        <Modal.Body>
          <div className="banking-form">
            <Input
              label={t("financeBanking.accounts.bankName")}
              value={bankName}
              onChange={(event) => setBankName(event.target.value)}
              maxLength={140}
              required
            />
            <Input
              label={t("financeBanking.accounts.accountName")}
              value={accountName}
              onChange={(event) => setAccountName(event.target.value)}
              maxLength={140}
              required
            />
            <Input
              label={t("financeBanking.accounts.iban")}
              value={iban}
              dir="ltr"
              onChange={(event) => setIban(event.target.value.toUpperCase())}
              helperText={t("financeBanking.accounts.ibanHelper")}
              maxLength={42}
            />
            <Input
              label={t("financeBanking.accounts.accountNumber")}
              value={accountNumber}
              dir="ltr"
              onChange={(event) => setAccountNumber(event.target.value)}
              maxLength={64}
            />
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={onClose}>
            {t("financeBanking.common.cancel")}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!canSubmit}>
            {t("financeBanking.accounts.saveChanges")}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

const MODE_KEYS: Record<PaymentModeAccount["mode_of_payment"], string> = {
  Cheque: "financeBanking.paymentModes.mode.cheque",
  "Wire Transfer": "financeBanking.paymentModes.mode.wireTransfer",
  "Credit Card": "financeBanking.paymentModes.mode.creditCard",
  "Bank Draft": "financeBanking.paymentModes.mode.bankDraft",
};

/**
 * Which bank account each bank mode of payment deposits fee payments into (its Mode of Payment
 * Account default in ERPNext). Changing it needs `billing:update` and applies to payments recorded
 * after the change.
 */
function PaymentModesCard({
  accounts,
  canManage,
}: {
  accounts: readonly BankAccount[] | undefined;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const modes = useQuery({ queryKey: PAYMENT_MODES_QUERY_KEY, queryFn: fetchPaymentModes });

  const change = useMutation({
    mutationFn: setPaymentModeAccount,
    onSuccess: (data, body) => {
      queryClient.setQueryData(PAYMENT_MODES_QUERY_KEY, data);
      // The add form names the ledger the bank modes deposit into.
      void queryClient.invalidateQueries({ queryKey: [...BANKING_QUERY_KEY, "ledgers"] });
      const account = accounts?.find((row) => row.id === body.bank_account_id);
      show({
        variant: "success",
        title: t("financeBanking.paymentModes.saved", {
          mode: t(MODE_KEYS[body.mode_of_payment]),
          account: account ? accountLabel(account) : "",
        }),
      });
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.paymentModes.saveError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const current = (mode: PaymentModeAccount) =>
    mode.bank_account_id ? accounts?.find((row) => row.id === mode.bank_account_id) : undefined;
  const unlisted = (mode: PaymentModeAccount) =>
    mode.default_account
      ? t("financeBanking.paymentModes.otherLedger", { ledger: mode.default_account })
      : t("financeBanking.paymentModes.notSet");

  let body: ReactNode;
  if (modes.isPending) {
    body = <p>{t("financeBanking.common.loading")}</p>;
  } else if (!modes.data) {
    body = <p role="alert">{t("financeBanking.paymentModes.loadError")}</p>;
  } else if (modes.data.modes.length === 0) {
    body = <p className="banking-hint">{t("financeBanking.paymentModes.noModes")}</p>;
  } else if (canManage && accounts && accounts.length > 0) {
    body = (
      <div className="banking-form">
        {modes.data.modes.map((mode) => {
          const options: SelectOption[] = [
            ...(mode.bank_account_id ? [] : [{ value: "", label: unlisted(mode) }]),
            // A disabled account takes no mode of payment; one already set stays visible.
            ...accounts
              .filter((account) => !account.disabled || account.id === mode.bank_account_id)
              .map((account) => ({ value: account.id, label: accountLabel(account) })),
          ];
          return (
            <Select
              key={mode.mode_of_payment}
              label={t(MODE_KEYS[mode.mode_of_payment])}
              options={options}
              value={mode.bank_account_id ?? ""}
              disabled={change.isPending}
              onChange={(value) => {
                if (value && value !== mode.bank_account_id) {
                  change.mutate({ mode_of_payment: mode.mode_of_payment, bank_account_id: value });
                }
              }}
            />
          );
        })}
      </div>
    );
  } else {
    body = (
      <>
        <dl className="banking-summary">
          {modes.data.modes.map((mode) => {
            const account = current(mode);
            return (
              <div key={mode.mode_of_payment}>
                <dt>{t(MODE_KEYS[mode.mode_of_payment])}</dt>
                <dd>
                  <bdi>{account ? accountLabel(account) : unlisted(mode)}</bdi>
                </dd>
              </div>
            );
          })}
        </dl>
        {canManage && accounts?.length === 0 ? (
          <p className="banking-hint">{t("financeBanking.paymentModes.noAccounts")}</p>
        ) : null}
      </>
    );
  }

  return (
    <Card as="section" aria-label={t("financeBanking.paymentModes.label")}>
      <Card.Body>
        <h2>{t("financeBanking.paymentModes.title")}</h2>
        <p className="banking-hint">{t("financeBanking.paymentModes.intro")}</p>
        {body}
      </Card.Body>
    </Card>
  );
}
