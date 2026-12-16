import { ApiError } from "@studafy/api-client";
import { PERMISSIONS } from "@studafy/constants";
import { Button, Input, Select, useToast } from "@studafy/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useAuth, usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { helpPath } from "../../help/content";
import {
  FinanceDataGrid,
  FinancePageHeader,
  FinancePager,
  FinanceToolbar,
  useMoney,
} from "../shared";

import { AdjustmentConfirmDialog } from "./AdjustmentConfirmDialog";
import { AuditTrailModal } from "./AuditTrailModal";
import {
  REASON_CODE_LABEL_KEYS,
  REFUND_KIND_EFFECT_KEYS,
  REFUND_KIND_LABEL_KEYS,
  refundKindIsDestructive,
  REFUND_STATUS_LABEL_KEYS,
  refundStatusTone,
} from "./labels";
import { useApproveRefund } from "./mutations";
import { fetchRefundsPage, REFUNDS_PAGE_SIZE } from "./queries";
import { RejectRefundModal } from "./RejectRefundModal";

import "./adjustments.css";

import type { AuditTrailTarget } from "./AuditTrailModal";
import type { RefundFilters, RefundKind, RefundListItem, RefundStatus } from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";

function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  return error.detail ?? error.title;
}

/**
 * Refunds and corrections (`/portal/finance/adjustments/refunds`), gated by `billing:read`: credit
 * notes (refunds, fee corrections, write-offs), invoice cancellations and payment reversals, all
 * through one maker-checker queue. Approving or
 * rejecting a pending refund (the checker step) requires `billing:refund` — deliberately stricter
 * than `billing:update`, which only the maker step needs (see `refunds/routes.ts`) — so FINANCE-role
 * users can see this list without being able to act on it; the row actions reflect that instead of
 * offering a control that would always 403. Each row names the student, family, who asked for it
 * and who approved or rejected it; search finds a refund by invoice or credit note number, student,
 * family or guardian phone.
 */
export default function RefundsListPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { money } = useMoney();
  const { show } = useToast();
  const { userId } = useAuth();
  const permissions = usePermissions();
  const canDecide = permissions.has(PERMISSIONS.BILLING_REFUND);
  const canViewAudit = permissions.has(PERMISSIONS.AUDIT_LOG_READ);
  const queryClient = useQueryClient();
  const approveRefund = useApproveRefund();

  const [status, setStatus] = useState<RefundStatus | "">("");
  const [kind, setKind] = useState<RefundKind | "">("");
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [offset, setOffset] = useState(0);
  const [approveTarget, setApproveTarget] = useState<RefundListItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<RefundListItem | null>(null);
  const [auditTarget, setAuditTarget] = useState<AuditTrailTarget | null>(null);

  const statusOptions: SelectOption<RefundStatus | "">[] = [
    { value: "", label: t("financeReports.adjustments.common.allStatuses") },
    ...(Object.entries(REFUND_STATUS_LABEL_KEYS) as [RefundStatus, string][]).map(
      ([value, labelKey]) => ({ value, label: t(labelKey) }),
    ),
  ];

  const kindOptions: SelectOption<RefundKind | "">[] = [
    { value: "", label: t("financeReports.adjustments.common.allKinds") },
    ...(Object.entries(REFUND_KIND_LABEL_KEYS) as [RefundKind, string][]).map(
      ([value, labelKey]) => ({ value, label: t(labelKey) }),
    ),
  ];

  const filters: RefundFilters = { status, kind, search };
  const listQuery = useQuery({
    queryKey: ["finance", "adjustments", "refunds", "list", status, kind, search, offset],
    queryFn: () => fetchRefundsPage(filters, offset),
  });

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const hasPreviousPage = offset > 0;
  const hasNextPage = offset + items.length < total;

  function changeStatus(next: RefundStatus | "") {
    setStatus(next);
    setOffset(0);
  }

  function changeKind(next: RefundKind | "") {
    setKind(next);
    setOffset(0);
  }

  function changeSearch(next: string) {
    if (next === search) return;
    setSearch(next);
    setOffset(0);
  }

  function invalidateList() {
    void queryClient.invalidateQueries({ queryKey: ["finance", "adjustments", "refunds"] });
  }

  function handleApprove() {
    if (!approveTarget) return;
    approveRefund.mutate(approveTarget.id, {
      onSuccess: () => {
        show({ variant: "success", title: t("financeReports.adjustments.refunds.approvedToast") });
        setApproveTarget(null);
        invalidateList();
      },
    });
  }

  const columns: DataGridColumn<RefundListItem>[] = [
    {
      id: "created_at",
      header: t("financeReports.adjustments.common.created"),
      renderCell: (row) => (
        <Link to={`/portal/finance/adjustments/refunds/${row.id}`}>
          {formatDate(new Date(row.created_at))}
        </Link>
      ),
    },
    {
      id: "kind",
      header: t("financeReports.adjustments.common.kind"),
      renderCell: (row) => t(REFUND_KIND_LABEL_KEYS[row.kind]),
    },
    {
      id: "student",
      header: t("financeReports.adjustments.common.student"),
      renderCell: (row) => (
        <Link to={`/portal/finance/students/${row.student_id}`}>
          {row.student_name ?? row.admission_number ?? "—"}
        </Link>
      ),
    },
    {
      id: "family",
      header: t("financeReports.adjustments.common.family"),
      renderCell: (row) =>
        row.family_id ? (
          <Link to={`/portal/finance/families/${row.family_id}`}>{row.family_name}</Link>
        ) : (
          "—"
        ),
    },
    {
      id: "invoice",
      header: t("financeReports.adjustments.common.invoice"),
      renderCell: (row) =>
        row.invoice_id ? (
          <Link to={`/portal/finance/invoices/${row.invoice_id}`}>{row.erpnext_invoice_id}</Link>
        ) : (
          row.erpnext_invoice_id
        ),
    },
    {
      id: "amount",
      header: t("financeReports.adjustments.common.amount"),
      align: "end",
      renderCell: (row) => money(row.amount, row.currency),
    },
    {
      id: "reason",
      header: t("financeReports.adjustments.common.reason"),
      renderCell: (row) => t(REASON_CODE_LABEL_KEYS[row.reason_code]),
    },
    {
      id: "status",
      header: t("financeReports.adjustments.common.status"),
      renderCell: (row) => (
        <span className="adjustments-status-pill" data-tone={refundStatusTone(row.status)}>
          {t(REFUND_STATUS_LABEL_KEYS[row.status])}
        </span>
      ),
    },
    {
      id: "requested_by",
      header: t("financeReports.adjustments.refunds.requestedBy"),
      renderCell: (row) => row.maker_name ?? "—",
    },
    {
      id: "decided_by",
      header: t("financeReports.adjustments.refunds.decidedBy"),
      renderCell: (row) =>
        row.checker_name
          ? t(
              row.status === "rejected"
                ? "financeReports.adjustments.refunds.rejectedBy"
                : "financeReports.adjustments.refunds.approvedBy",
              { name: row.checker_name },
            )
          : "—",
    },
    {
      id: "actions",
      header: t("financeReports.adjustments.common.actions"),
      renderCell: (row) => {
        const isOwnRequest = row.maker_id === userId;
        const canDecideThisRow = row.status === "pending_approval" && canDecide;
        return (
          <div className="adjustments-list__row-actions">
            {canDecideThisRow ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isOwnRequest}
                  title={
                    isOwnRequest
                      ? t("financeReports.adjustments.refunds.ownApproveHint")
                      : undefined
                  }
                  onClick={() => setApproveTarget(row)}
                >
                  {t("financeReports.adjustments.refunds.approve")}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={isOwnRequest}
                  title={
                    isOwnRequest ? t("financeReports.adjustments.refunds.ownRejectHint") : undefined
                  }
                  onClick={() => setRejectTarget(row)}
                >
                  {t("financeReports.adjustments.refunds.reject")}
                </Button>
              </>
            ) : null}
            {canViewAudit ? (
              <Button
                type="button"
                variant="tertiary"
                onClick={() =>
                  setAuditTarget({
                    targetTable: "refund_requests",
                    targetId: row.id,
                    createdAt: row.created_at,
                  })
                }
              >
                {t("financeReports.adjustments.common.auditTrail")}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <FinancePageHeader
        title={t("financeReports.adjustments.refunds.title")}
        description={t("financeReports.adjustments.refunds.description")}
        helpTo={helpPath("issue-refund")}
        primaryAction={{
          label: t("financeReports.adjustments.refunds.requestRefund"),
          to: "/portal/finance/adjustments/refunds/new",
        }}
      />

      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          changeSearch(searchInput);
        }}
      >
        <FinanceToolbar>
          <Input
            label={t("financeReports.adjustments.refunds.search")}
            type="search"
            value={searchInput}
            placeholder={t("financeReports.adjustments.refunds.searchPlaceholder")}
            onChange={(event) => setSearchInput(event.target.value)}
            onBlur={() => changeSearch(searchInput)}
          />
          <Select
            label={t("financeReports.adjustments.common.status")}
            options={statusOptions}
            value={status}
            onChange={changeStatus}
          />
          <Select
            label={t("financeReports.adjustments.common.kind")}
            options={kindOptions}
            value={kind}
            onChange={changeKind}
          />
        </FinanceToolbar>
      </form>

      <FinanceDataGrid
        caption={t("financeReports.adjustments.refunds.caption")}
        columns={columns}
        rows={items}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.erpnext_invoice_id}
        loading={listQuery.isPending}
        empty={
          listQuery.isError
            ? t("financeReports.adjustments.refunds.loadError")
            : search
              ? t("financeReports.adjustments.refunds.noMatches")
              : t("financeReports.adjustments.refunds.empty")
        }
      />

      <FinancePager
        range={
          total > 0
            ? t("finance.common.range", { from: offset + 1, to: offset + items.length, total })
            : null
        }
        hasPrevious={hasPreviousPage}
        hasNext={hasNextPage}
        onPrevious={() => setOffset(Math.max(0, offset - REFUNDS_PAGE_SIZE))}
        onNext={() => setOffset(offset + REFUNDS_PAGE_SIZE)}
      />

      <AdjustmentConfirmDialog
        open={approveTarget !== null}
        title={t("financeReports.adjustments.refunds.approveTitle")}
        description={t(REFUND_KIND_EFFECT_KEYS[approveTarget?.kind ?? "credit_note"])}
        confirmLabel={t("financeReports.adjustments.refunds.approveLabel")}
        danger={approveTarget ? refundKindIsDestructive(approveTarget.kind) : false}
        loading={approveRefund.isPending}
        error={
          approveRefund.isError
            ? apiErrorMessage(
                approveRefund.error,
                t("financeReports.adjustments.refunds.approveError"),
              )
            : undefined
        }
        onConfirm={handleApprove}
        onClose={() => setApproveTarget(null)}
      >
        {approveTarget ? (
          <dl className="adjustments-effect">
            <div>
              <dt>{t("financeReports.adjustments.common.student")}</dt>
              <dd>{approveTarget.student_name ?? approveTarget.admission_number ?? "—"}</dd>
            </div>
            <div>
              <dt>{t("financeReports.adjustments.common.invoice")}</dt>
              <dd>{approveTarget.erpnext_invoice_id}</dd>
            </div>
            <div>
              <dt>{t("financeReports.adjustments.common.kind")}</dt>
              <dd>{t(REFUND_KIND_LABEL_KEYS[approveTarget.kind])}</dd>
            </div>
            <div>
              <dt>{t("financeReports.adjustments.common.refundAmount")}</dt>
              <dd>{money(approveTarget.amount, approveTarget.currency)}</dd>
            </div>
            <div>
              <dt>{t("financeReports.adjustments.common.reason")}</dt>
              <dd>{t(REASON_CODE_LABEL_KEYS[approveTarget.reason_code])}</dd>
            </div>
          </dl>
        ) : null}
      </AdjustmentConfirmDialog>

      <RejectRefundModal
        key={rejectTarget?.id ?? "closed"}
        refund={rejectTarget}
        onClose={() => setRejectTarget(null)}
        onRejected={() => {
          setRejectTarget(null);
          invalidateList();
        }}
      />

      <AuditTrailModal target={auditTarget} onClose={() => setAuditTarget(null)} />
    </>
  );
}
