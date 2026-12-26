import { Button, Card, Input, Select, useToast } from "@studafy/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useParams } from "react-router-dom";

import { LinkButton } from "../../../components/LinkButton";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { FinancePageHeader, useMoney } from "../shared";

import { isZero } from "./amounts";
import { apiErrorMessage } from "./errors";
import {
  BANK_ACCOUNTS_QUERY_KEY,
  BANKING_QUERY_KEY,
  fetchBankAccounts,
  importStatement,
  previewStatement,
} from "./queries";
import {
  headerNames,
  initialMapping,
  readStatementRows,
  StatementFileError,
} from "./statement-file";

import "./banking.css";

import type {
  BankAccount,
  StatementImportResult,
  StatementMapping,
  StatementPreview,
  StatementUpload,
} from "./queries";
import type { SelectOption } from "@studafy/ui";

/** Preview rows shown on the page; the import itself takes every line. */
const PREVIEW_ROWS = 100;
const SHOWN_ERRORS = 50;

type ColumnKey = "date" | "description" | "reference" | "debit" | "credit" | "amount" | "balance";

interface LoadedFile {
  name: string;
  rows: string[][];
}

/**
 * Statement import (`/portal/finance/banking/:bankAccountId/import`), gated by `billing:update`.
 * The file is read in the browser (Excel or CSV); the officer says which column is which (filled
 * from the mapping saved on the last import, else guessed from the headers), sees a preview with
 * every problem the API found, and imports. Each new line becomes a submitted ERPNext Bank
 * Transaction; a line imported before is recognised and skipped.
 */
export default function StatementImportPage() {
  const { bankAccountId = "" } = useParams();
  const { t } = useTranslation();
  const accounts = useQuery({ queryKey: BANK_ACCOUNTS_QUERY_KEY, queryFn: fetchBankAccounts });
  const account = accounts.data?.find((row) => row.id === bankAccountId);

  return (
    <div className="banking-page">
      <FinancePageHeader
        helpTo={helpPath("bank-accounts")}
        title={t("financeBanking.import.title")}
        description={
          account
            ? t("financeBanking.import.intro", {
                bank: account.bank_name,
                account: account.account_name,
              })
            : undefined
        }
        backTo="/portal/finance/banking"
      />
      {accounts.isPending ? (
        <p>{t("financeBanking.common.loading")}</p>
      ) : !account ? (
        <p role="alert">
          {accounts.isError
            ? t("financeBanking.accounts.loadError")
            : t("financeBanking.common.accountNotFound")}
        </p>
      ) : account.disabled ? (
        <p role="alert">{t("financeBanking.accounts.disabledImport")}</p>
      ) : (
        <StatementImport key={account.id} account={account} />
      )}
    </div>
  );
}

function StatementImport({ account }: { account: BankAccount }) {
  const { t } = useTranslation();
  const { money } = useMoney();
  const { show } = useToast();
  const queryClient = useQueryClient();
  const fileId = useId();
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<StatementMapping | null>(null);
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [result, setResult] = useState<StatementImportResult | null>(null);

  const upload = (loaded: LoadedFile, current: StatementMapping): StatementUpload => ({
    file_name: loaded.name,
    rows: loaded.rows,
    mapping: current,
  });

  const previewMutation = useMutation({
    mutationFn: (body: StatementUpload) => previewStatement(account.id, body),
    onSuccess: (data, body) => {
      setPreview(data);
      // The API finds the header row itself when the one given holds no date column.
      if (data.header_row !== body.mapping.header_row) {
        setMapping({ ...body.mapping, header_row: data.header_row });
      }
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.import.previewError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  const importMutation = useMutation({
    mutationFn: (body: StatementUpload) => importStatement(account.id, body),
    onSuccess: (data) => {
      setResult(data);
      void queryClient.invalidateQueries({ queryKey: BANKING_QUERY_KEY });
    },
    onError: (error) =>
      show({
        variant: "error",
        title: t("financeBanking.import.importError"),
        description: apiErrorMessage(error, t("financeBanking.common.tryAgain")),
      }),
  });

  async function handleFile(chosen: File | undefined) {
    setFile(null);
    setMapping(null);
    setPreview(null);
    setResult(null);
    setFileError(null);
    if (!chosen) return;
    try {
      const rows = await readStatementRows(chosen);
      const loaded = { name: chosen.name, rows };
      const first = initialMapping(rows, account.statement_mapping);
      setFile(loaded);
      setMapping(first);
      // A saved mapping that still fits makes the upload one click: preview at once.
      if (account.statement_mapping && first.date !== "") {
        previewMutation.mutate(upload(loaded, first));
      }
    } catch (error) {
      setFileError(
        error instanceof StatementFileError && error.reason === "too_many_rows"
          ? t("financeBanking.import.fileTooLong")
          : error instanceof StatementFileError
            ? t("financeBanking.import.fileEmpty")
            : t("financeBanking.import.fileUnreadable"),
      );
    }
  }

  function changeMapping(next: StatementMapping) {
    setMapping(next);
    setPreview(null);
  }

  if (result) {
    return (
      <Card as="section" aria-label={t("financeBanking.import.doneLabel")}>
        <Card.Body>
          <p role="status" className="banking-headline">
            {t("financeBanking.import.done", {
              created: result.created_count,
              duplicates: result.duplicate_count,
            })}
          </p>
          {result.last_date ? (
            <p>
              {t("financeBanking.import.donePeriod", {
                from: result.first_date ?? result.last_date,
                to: result.last_date,
                balance: money(result.closing_balance, account.currency),
              })}
            </p>
          ) : null}
          <div className="banking-actions">
            <LinkButton href={`/portal/finance/banking/${account.id}/reconcile`}>
              {t("financeBanking.import.reconcileNow")}
            </LinkButton>
            <Button type="button" variant="secondary" onClick={() => void handleFile(undefined)}>
              {t("financeBanking.import.another")}
            </Button>
          </div>
        </Card.Body>
      </Card>
    );
  }

  return (
    <>
      <Card as="section" aria-label={t("financeBanking.import.fileLabel")}>
        <Card.Body>
          <div className="sf-field">
            <label className="sf-field__label" htmlFor={fileId}>
              {t("financeBanking.import.file")}
            </label>
            <input
              id={fileId}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => void handleFile(event.target.files?.[0])}
            />
            <p className="banking-hint">{t("financeBanking.import.fileHelper")}</p>
            {fileError ? (
              <p role="alert" className="banking-error">
                {fileError}
              </p>
            ) : null}
          </div>
        </Card.Body>
      </Card>

      {file && mapping ? (
        <MappingForm
          rows={file.rows}
          mapping={mapping}
          onChange={changeMapping}
          saved={Boolean(account.statement_mapping)}
          busy={previewMutation.isPending}
          onPreview={() => previewMutation.mutate(upload(file, mapping))}
        />
      ) : null}

      {file && mapping && preview ? (
        <PreviewPanel
          preview={preview}
          currency={account.currency}
          importing={importMutation.isPending}
          onImport={() => importMutation.mutate(upload(file, mapping))}
        />
      ) : null}
    </>
  );
}

interface MappingFormProps {
  rows: string[][];
  mapping: StatementMapping;
  saved: boolean;
  busy: boolean;
  onChange: (mapping: StatementMapping) => void;
  onPreview: () => void;
}

function MappingForm({ rows, mapping, saved, busy, onChange, onPreview }: MappingFormProps) {
  const { t } = useTranslation();
  const headers = headerNames(rows, mapping.header_row);
  const single = Boolean(mapping.amount) && !mapping.debit && !mapping.credit;
  const [layout, setLayout] = useState<"sides" | "single">(single ? "single" : "sides");

  const headerOptions = (optional: boolean): SelectOption[] => [
    {
      value: "",
      label: optional ? t("financeBanking.import.notInFile") : t("financeBanking.import.pick"),
    },
    ...headers.map((name) => ({ value: name, label: name })),
  ];
  const column = (key: ColumnKey) => mapping[key] ?? "";
  const setColumn = (key: ColumnKey, value: string) =>
    onChange(
      key === "date"
        ? { ...mapping, date: value }
        : ({ ...mapping, [key]: value || null } as StatementMapping),
    );

  function changeLayout(next: "sides" | "single") {
    setLayout(next);
    onChange(
      next === "single" ? { ...mapping, debit: null, credit: null } : { ...mapping, amount: null },
    );
  }

  const amountsMapped =
    layout === "single" ? Boolean(mapping.amount) : Boolean(mapping.debit || mapping.credit);
  const canPreview = mapping.date !== "" && amountsMapped;

  return (
    <Card as="section" aria-label={t("financeBanking.import.mappingLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.import.mappingTitle")}</h2>
        <p className="banking-hint">
          {saved ? t("financeBanking.import.mappingSaved") : t("financeBanking.import.mappingNew")}
        </p>
        <div className="banking-form banking-form--grid">
          <Input
            label={t("financeBanking.import.headerRow")}
            type="number"
            min={1}
            max={Math.min(100, rows.length)}
            value={String(mapping.header_row)}
            onChange={(event) => {
              const value = Math.trunc(Number(event.target.value));
              if (value >= 1 && value <= Math.min(100, rows.length)) {
                onChange({ ...mapping, header_row: value });
              }
            }}
            helperText={t("financeBanking.import.headerRowHelper")}
          />
          <Select
            label={t("financeBanking.import.date")}
            options={headerOptions(false)}
            value={column("date")}
            onChange={(value) => setColumn("date", value)}
          />
          <Select
            label={t("financeBanking.import.description")}
            options={headerOptions(true)}
            value={column("description")}
            onChange={(value) => setColumn("description", value)}
          />
          <Select
            label={t("financeBanking.import.reference")}
            options={headerOptions(true)}
            value={column("reference")}
            onChange={(value) => setColumn("reference", value)}
          />
          <Select
            label={t("financeBanking.import.layout")}
            options={[
              { value: "sides", label: t("financeBanking.import.layoutSides") },
              { value: "single", label: t("financeBanking.import.layoutSingle") },
            ]}
            value={layout}
            onChange={changeLayout}
          />
          {layout === "sides" ? (
            <>
              <Select
                label={t("financeBanking.import.credit")}
                options={headerOptions(true)}
                value={column("credit")}
                onChange={(value) => setColumn("credit", value)}
              />
              <Select
                label={t("financeBanking.import.debit")}
                options={headerOptions(true)}
                value={column("debit")}
                onChange={(value) => setColumn("debit", value)}
              />
            </>
          ) : (
            <Select
              label={t("financeBanking.import.amount")}
              options={headerOptions(false)}
              value={column("amount")}
              onChange={(value) => setColumn("amount", value)}
              helperText={t("financeBanking.import.amountHelper")}
            />
          )}
          <Select
            label={t("financeBanking.import.balance")}
            options={headerOptions(true)}
            value={column("balance")}
            onChange={(value) => setColumn("balance", value)}
          />
          <Select
            label={t("financeBanking.import.dateOrder")}
            options={[
              { value: "DMY", label: t("financeBanking.import.dateOrderDMY") },
              { value: "MDY", label: t("financeBanking.import.dateOrderMDY") },
              { value: "YMD", label: t("financeBanking.import.dateOrderYMD") },
            ]}
            value={mapping.date_order}
            onChange={(value) => onChange({ ...mapping, date_order: value })}
          />
          <Select
            label={t("financeBanking.import.decimalSeparator")}
            options={[
              { value: ".", label: t("financeBanking.import.decimalDot") },
              { value: ",", label: t("financeBanking.import.decimalComma") },
            ]}
            value={mapping.decimal_separator}
            onChange={(value) => onChange({ ...mapping, decimal_separator: value })}
          />
        </div>
        <div className="banking-actions">
          <Button type="button" onClick={onPreview} loading={busy} disabled={!canPreview}>
            {t("financeBanking.import.preview")}
          </Button>
        </div>
      </Card.Body>
    </Card>
  );
}

interface PreviewPanelProps {
  preview: StatementPreview;
  currency: string;
  importing: boolean;
  onImport: () => void;
}

function PreviewPanel({ preview, currency, importing, onImport }: PreviewPanelProps) {
  const { t } = useTranslation();
  const { money, amount } = useMoney();
  const hasErrors = preview.errors.length > 0;
  const shown = preview.lines.slice(0, PREVIEW_ROWS);

  return (
    <Card as="section" aria-label={t("financeBanking.import.previewLabel")}>
      <Card.Body>
        <h2>{t("financeBanking.import.previewTitle")}</h2>
        <dl className="banking-summary">
          <div>
            <dt>{t("financeBanking.import.lines")}</dt>
            <dd>{preview.line_count}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.newLines")}</dt>
            <dd>{preview.new_count}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.duplicates")}</dt>
            <dd>{preview.duplicate_count}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.period")}</dt>
            <dd>
              {preview.first_date && preview.last_date
                ? t("financeBanking.common.dateRange", {
                    from: preview.first_date,
                    to: preview.last_date,
                  })
                : "—"}
            </dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.totalIn")}</dt>
            <dd>{money(preview.total_deposits, currency)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.totalOut")}</dt>
            <dd>{money(preview.total_withdrawals, currency)}</dd>
          </div>
          <div>
            <dt>{t("financeBanking.import.closingBalance")}</dt>
            <dd>{money(preview.closing_balance, currency)}</dd>
          </div>
        </dl>
        {preview.skipped_rows > 0 ? (
          <p className="banking-hint">
            {t("financeBanking.import.skipped", { count: preview.skipped_rows })}
          </p>
        ) : null}

        {hasErrors ? (
          <div role="alert" className="banking-errors">
            <p>{t("financeBanking.import.hasErrors", { count: preview.errors.length })}</p>
            <ul>
              {preview.errors.slice(0, SHOWN_ERRORS).map((error, index) => (
                <li key={`${error.row ?? "file"}-${error.column ?? ""}-${index}`}>
                  {error.row
                    ? t("financeBanking.import.errorAt", {
                        row: error.row,
                        column: error.column ?? "—",
                        message: error.message,
                      })
                    : error.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {shown.length > 0 ? (
          <div className="banking-table-wrap">
            <table className="banking-table">
              <caption className="sf-visually-hidden">
                {t("financeBanking.import.previewTitle")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("financeBanking.import.row")}</th>
                  <th scope="col">{t("financeBanking.common.date")}</th>
                  <th scope="col">{t("financeBanking.common.description")}</th>
                  <th scope="col">{t("financeBanking.common.reference")}</th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.moneyIn")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.common.moneyOut")}
                  </th>
                  <th scope="col" className="banking-num">
                    {t("financeBanking.import.balance")}
                  </th>
                  <th scope="col">{t("financeBanking.common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((line) => (
                  <tr key={line.row}>
                    <td>{line.row}</td>
                    <td>{line.date}</td>
                    <td>{line.description}</td>
                    <td>
                      <bdi>{line.reference ?? ""}</bdi>
                    </td>
                    <td className="banking-num">
                      {isZero(line.deposit) ? "" : amount(line.deposit, currency)}
                    </td>
                    <td className="banking-num">
                      {isZero(line.withdrawal) ? "" : amount(line.withdrawal, currency)}
                    </td>
                    <td className="banking-num">
                      {line.balance ? amount(line.balance, currency) : ""}
                    </td>
                    <td>
                      {line.duplicate
                        ? t("financeBanking.import.alreadyImported")
                        : t("financeBanking.import.new")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {preview.lines.length > shown.length ? (
          <p className="banking-hint">
            {t("financeBanking.import.moreLines", { count: preview.lines.length - shown.length })}
          </p>
        ) : null}

        <div className="banking-actions">
          <Button
            type="button"
            onClick={onImport}
            loading={importing}
            disabled={hasErrors || preview.new_count === 0}
          >
            {t("financeBanking.import.import", { count: preview.new_count })}
          </Button>
          {!hasErrors && preview.new_count === 0 ? (
            <p className="banking-hint">{t("financeBanking.import.nothingNew")}</p>
          ) : null}
        </div>
      </Card.Body>
    </Card>
  );
}
