import { PERMISSIONS } from "@studafy/constants";
import { Button, DataGrid, Input, Modal, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";

import { apiErrorMessage } from "./errors";
import {
  BANK_ACCOUNTS_QUERY_KEY,
  BANKING_QUERY_KEY,
  createBankAccount,
  fetchBankAccounts,
  fetchBankLedgers,
} from "./queries";

import "./banking.css";

import type { BankAccount, CreateBankAccountBody } from "./queries";
import type { DataGridColumn } from "@studafy/ui";
import type { FormEvent } from "react";

/**
 * Bank accounts (`/portal/finance/banking`), gated by `billing:read`. Each account is an ERPNext
 * Bank Account on its own ledger under the bank group; from here the officer imports a statement
 * into it or reconciles it.
 */
export default function BankAccountsPage() {
  const { t } = useTranslation();
  const canManage = usePermissions().has(PERMISSIONS.BILLING_UPDATE);
  const [adding, setAdding] = useState(false);
  const accounts = useQuery({ queryKey: BANK_ACCOUNTS_QUERY_KEY, queryFn: fetchBankAccounts });

  const columns: DataGridColumn<BankAccount>[] = [
    {
      id: "account",
      header: t("financeBanking.accounts.account"),
      renderCell: (row) => (
        <span className="banking-stack">
          <strong>{row.bank_name}</strong>
          <span>{row.account_name}</span>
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
      id: "ledger",
      header: t("financeBanking.accounts.ledger"),
      renderCell: (row) => <bdi>{row.gl_account}</bdi>,
    },
    {
      id: "statement",
      header: t("financeBanking.accounts.lastStatement"),
      renderCell: (row) =>
        row.last_import?.last_date
          ? t("financeBanking.accounts.lastStatementValue", {
              date: row.last_import.last_date,
              balance: row.last_import.closing_balance ?? "—",
              currency: row.currency,
            })
          : t("financeBanking.accounts.noStatement"),
    },
    {
      id: "actions",
      header: t("financeBanking.common.actions"),
      renderCell: (row) => (
        <span className="banking-row-actions">
          {canManage ? (
            <Link to={`/portal/finance/banking/${row.id}/import`}>
              {t("financeBanking.accounts.importStatement")}
            </Link>
          ) : null}
          <Link to={`/portal/finance/banking/${row.id}/reconcile`}>
            {t("financeBanking.accounts.reconcile")}
          </Link>
        </span>
      ),
    },
  ];

  return (
    <div className="banking-page">
      <div className="banking-header">
        <div>
          <h1>{t("financeBanking.accounts.title")}</h1>
          <p>{t("financeBanking.accounts.intro")}</p>
        </div>
        <div className="banking-header__actions">
          <Link to="/portal/finance/petty-cash">{t("financeBanking.accounts.pettyCashLink")}</Link>
          {canManage ? (
            <Button onClick={() => setAdding(true)}>{t("financeBanking.accounts.add")}</Button>
          ) : null}
        </div>
      </div>

      <DataGrid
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

      {adding ? <AddBankAccountModal onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** The ledger select's value for "book it to a new ledger of its own". */
const NEW_LEDGER = "";

function AddBankAccountModal({ onClose }: { onClose: () => void }) {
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
  const [ledger, setLedger] = useState(NEW_LEDGER);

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
                ...freeLedgers.map((option) => ({ value: option.name, label: option.name })),
              ]}
              value={ledger}
              onChange={setLedger}
              helperText={
                ledgers.isError
                  ? t("financeBanking.accounts.ledgersError")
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
