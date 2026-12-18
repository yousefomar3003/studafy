import { PERMISSIONS } from "@studafy/constants";
import { Button, DateFilterInput, Input, Select } from "@studafy/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { TileLink, ViewOnlyNote, useViewOnly } from "../../../components/ViewOnly";
import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import { CorrectionRequestModal } from "../adjustments/CorrectionRequestModal";
import { PAYMENT_MODE_LABEL_KEYS, PAYMENT_STATUS_LABEL_KEYS, paymentStatusTone } from "../labels";
import { ReceiptButton } from "../ReceiptButton";
import {
  FinanceDataGrid,
  FinancePageHeader,
  FinancePager,
  FinanceToolbar,
  useMoney,
} from "../shared";

import { PAYMENTS_PAGE_SIZE, fetchPaymentsPage } from "./queries";

import "./payments.css";

import type { PaymentFilters, PaymentMode, PaymentStatus } from "./queries";
import type { PaymentListItem } from "../queries";
import type { MoneyFormatters } from "../shared";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";

const STATUS_OPTION_KEYS: { value: PaymentStatus | ""; labelKey: string }[] = [
  { value: "", labelKey: "finance.common.allStatuses" },
  { value: "pending", labelKey: PAYMENT_STATUS_LABEL_KEYS.pending },
  { value: "confirmed", labelKey: PAYMENT_STATUS_LABEL_KEYS.confirmed },
  { value: "failed", labelKey: PAYMENT_STATUS_LABEL_KEYS.failed },
  { value: "reversed", labelKey: PAYMENT_STATUS_LABEL_KEYS.reversed },
];

const MODE_OPTION_KEYS: { value: PaymentMode | ""; labelKey: string }[] = [
  { value: "", labelKey: "finance.payments.list.allMethods" },
  { value: "cash", labelKey: PAYMENT_MODE_LABEL_KEYS.cash },
  { value: "bank_transfer", labelKey: PAYMENT_MODE_LABEL_KEYS.bank_transfer },
  { value: "card_external", labelKey: PAYMENT_MODE_LABEL_KEYS.card_external },
  { value: "cheque", labelKey: PAYMENT_MODE_LABEL_KEYS.cheque },
];

const SEARCH_DEBOUNCE_MS = 300;

/** Whose payment is being reversed, in words finance recognises: the student, not a docname. */
function reversalSummary(
  row: PaymentListItem,
  t: TFunction,
  money: MoneyFormatters["money"],
): string {
  const method = row.payment_mode
    ? t(PAYMENT_MODE_LABEL_KEYS[row.payment_mode]) +
      (row.payment_mode === "cheque" && row.reference_no
        ? ` ${t("finance.payments.list.chequeNumber", { number: row.reference_no })}`
        : "")
    : "—";
  const values = {
    student: row.student_name || "—",
    family: row.family_name ?? "",
    amount: money(row.amount, row.currency),
    method,
    date: row.payment_date,
  };
  return row.family_name
    ? t("finance.payments.list.reverseSummary", values)
    : t("finance.payments.list.reverseSummaryNoFamily", values);
}

/**
 * Payment history (`/portal/finance/payments`), gated by `billing:read`. Filter by status, method,
 * payment date and a search (payment, invoice or cheque number, student name or admission number);
 * the confirmed total of everything matching sits above the list, which is the cash-up and
 * bank-match figure. Each row names the cashier who recorded it. A confirmed row can be asked to be
 * reversed (`billing:update`, approved by a school admin in the refunds queue), and a cheque payment
 * as a bounced cheque. Every recorded payment's receipt opens straight from here (provisional until
 * ERPNext confirms it), which is what makes a reprint just a click rather than a new lookup.
 *
 * Each row names the student and links to their family's page, where finance sees the whole
 * household and can take one payment across all its children's invoices.
 * Offset-paginated to match the endpoint's own `limit`/`offset` contract — see `fetchPaymentsPage`'s
 * doc comment for why this isn't `@studafy/ui`'s cursor-shaped `useCursorPagination`.
 */
export default function PaymentsListPage() {
  const { t } = useTranslation();
  const { money } = useMoney();
  // On the admin's view-only finance pages payments are followed, not recorded or reversed.
  const viewOnly = useViewOnly();
  const canRequestReversal = usePermissions().has(PERMISSIONS.BILLING_UPDATE) && !viewOnly;
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PaymentStatus | "">("");
  const [mode, setMode] = useState<PaymentMode | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [reverseTarget, setReverseTarget] = useState<PaymentListItem | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim());
      setOffset(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const filters: PaymentFilters = { status, mode, dateFrom, dateTo, search };

  const query = useQuery({
    queryKey: ["finance", "payments", "list", status, mode, dateFrom, dateTo, search, offset],
    queryFn: () => fetchPaymentsPage(filters, offset),
  });

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const totals = query.data?.totals ?? [];
  const hasPreviousPage = offset > 0;
  const hasNextPage = offset + items.length < total;

  function changeStatus(next: PaymentStatus | "") {
    setStatus(next);
    setOffset(0);
  }

  function changeFilter<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setOffset(0);
    };
  }

  const modeOptions: SelectOption<PaymentMode | "">[] = MODE_OPTION_KEYS.map(
    ({ value, labelKey }) => ({ value, label: t(labelKey) }),
  );

  const statusOptions: SelectOption<PaymentStatus | "">[] = STATUS_OPTION_KEYS.map(
    ({ value, labelKey }) => ({ value, label: t(labelKey) }),
  );

  const columns: DataGridColumn<PaymentListItem>[] = [
    {
      id: "payment_date",
      header: t("finance.common.date"),
      // Who recorded it sits under the date: one column instead of two, so the list fits a laptop.
      renderCell: (row) => (
        <>
          {row.payment_date}
          {row.recorded_by_name ? (
            <span className="finance-table__sub">
              {t("finance.payments.list.recordedByName", { name: row.recorded_by_name })}
            </span>
          ) : null}
        </>
      ),
    },
    {
      id: "payer",
      header: t("finance.payments.list.payer"),
      // The student, with the family under it (or the family alone for a family payment): one
      // column instead of two, so the list fits a laptop.
      renderCell: (row) => {
        const student = row.student_name ? (
          <TileLink to={`/portal/finance/students/${row.student_id}`}>{row.student_name}</TileLink>
        ) : null;
        const family = row.family_id ? (
          <TileLink to={`/portal/finance/families/${row.family_id}`}>{row.family_name}</TileLink>
        ) : null;
        if (!student) return family ?? "—";
        return (
          <>
            {student}
            {family ? <span className="finance-table__sub">{family}</span> : null}
          </>
        );
      },
    },
    {
      id: "invoice",
      header: t("finance.common.invoice"),
      renderCell: (row) => row.erpnext_invoice_id ?? "—",
    },
    {
      id: "amount",
      header: t("finance.common.amount"),
      align: "end",
      renderCell: (row) => money(row.amount, row.currency),
    },
    {
      id: "mode",
      header: t("finance.common.method"),
      renderCell: (row) =>
        row.payment_mode ? (
          <>
            {t(PAYMENT_MODE_LABEL_KEYS[row.payment_mode])}
            {row.payment_mode === "cheque" && row.reference_no ? (
              <span className="payments-list__reference">
                {t("finance.payments.list.chequeNumber", { number: row.reference_no })}
              </span>
            ) : null}
          </>
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: t("finance.common.status"),
      renderCell: (row) => (
        <span className="payments-status-pill" data-tone={paymentStatusTone(row.status)}>
          {t(PAYMENT_STATUS_LABEL_KEYS[row.status])}
        </span>
      ),
    },
    {
      // The receipt and, for those who may ask for one, the reversal share a column.
      id: "actions",
      header: canRequestReversal
        ? t("finance.payments.list.actions")
        : t("finance.payments.list.receipt"),
      renderCell: (row) => {
        const receipt = row.receipt_url ? <ReceiptButton paymentId={row.id} /> : null;
        const reverse =
          canRequestReversal && row.status === "confirmed" && row.erpnext_invoice_id ? (
            // Opens the reversal request form first: nothing changes until it is sent.
            <Button type="button" variant="danger" onClick={() => setReverseTarget(row)}>
              {t("finance.payments.list.reverse")}
            </Button>
          ) : null;
        if (!receipt && !reverse) return "—";
        return (
          <span className="finance-table__actions">
            {receipt}
            {reverse}
          </span>
        );
      },
    },
  ];

  return (
    <>
      <FinancePageHeader
        title={t("finance.payments.list.title")}
        description={t("finance.payments.list.intro")}
        helpTo={helpPath("record-payment")}
        primaryAction={
          viewOnly
            ? undefined
            : { label: t("finance.actions.recordPayment"), to: "/portal/finance/payments/new" }
        }
      />
      <ViewOnlyNote>{t("finance.dashboard.viewOnly")}</ViewOnlyNote>

      <FinanceToolbar>
        <Input
          type="search"
          label={t("finance.payments.list.search")}
          placeholder={t("finance.payments.list.searchPlaceholder")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <Select
          label={t("finance.common.status")}
          options={statusOptions}
          value={status}
          onChange={changeStatus}
        />
        <Select
          label={t("finance.common.method")}
          options={modeOptions}
          value={mode}
          onChange={changeFilter(setMode)}
        />
        <DateFilterInput
          label={t("finance.payments.list.dateFrom")}
          value={dateFrom}
          max={dateTo || undefined}
          onCommit={changeFilter(setDateFrom)}
        />
        <DateFilterInput
          label={t("finance.payments.list.dateTo")}
          value={dateTo}
          min={dateFrom || undefined}
          onCommit={changeFilter(setDateTo)}
        />
      </FinanceToolbar>

      <p className="payments-list__totals" role="status">
        {totals.length === 0
          ? // Only worth saying when the list is empty too; with (pending) rows below it misleads.
            items.length === 0 && !query.isPending
            ? t("finance.payments.list.noConfirmedTotal")
            : null
          : totals
              .map((sum) =>
                t("finance.payments.list.confirmedTotal", {
                  amount: money(sum.amount, sum.currency),
                  count: sum.count,
                }),
              )
              .join(" · ")}
      </p>

      <FinanceDataGrid
        caption={t("finance.payments.list.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.erpnext_invoice_id ?? row.id}
        loading={query.isPending}
        empty={
          query.isError ? t("finance.payments.list.loadError") : t("finance.payments.list.empty")
        }
      />

      <FinancePager
        range={
          total > 0
            ? t("finance.payments.list.range", {
                from: offset + 1,
                to: offset + items.length,
                total,
              })
            : null
        }
        hasPrevious={hasPreviousPage}
        hasNext={hasNextPage}
        onPrevious={() => setOffset(Math.max(0, offset - PAYMENTS_PAGE_SIZE))}
        onNext={() => setOffset(offset + PAYMENTS_PAGE_SIZE)}
      />

      <CorrectionRequestModal
        key={reverseTarget?.id ?? "closed"}
        kind="payment_reversal"
        targetId={reverseTarget?.id ?? null}
        allowBouncedCheque={reverseTarget?.payment_mode === "cheque"}
        summary={reverseTarget ? reversalSummary(reverseTarget, t, money) : ""}
        onClose={() => setReverseTarget(null)}
        onRequested={() => {
          setReverseTarget(null);
          void queryClient.invalidateQueries({ queryKey: ["finance", "adjustments", "refunds"] });
        }}
      />
    </>
  );
}
