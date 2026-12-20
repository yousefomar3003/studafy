import { PERMISSIONS } from "@studafy/constants";
import { Button, Modal, Select, useToast } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { apiErrorDescription } from "../../../lib/api-error";
import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { useSearchParamFlag } from "../../../lib/use-search-param-flag";
import { helpPath } from "../../help/content";
import {
  FinanceDataGrid,
  FinancePageHeader,
  FinancePager,
  FinanceToolbar,
  useMoney,
} from "../shared";

import { AwardScholarshipModal } from "./AwardScholarshipModal";
import { DecideAwardModal } from "./DecideAwardModal";
import { ScholarshipEditModal } from "./ScholarshipEditModal";
import { ScholarshipFormModal } from "./ScholarshipFormModal";
import {
  AWARDS_PAGE_SIZE,
  discountSummary,
  fetchAwardsPage,
  fetchScholarships,
  SCHOLARSHIPS_KEY,
  useDeleteScholarship,
  useSetScholarshipActive,
} from "./scholarships-api";
import { SiblingDiscountPanel } from "./SiblingDiscountPanel";

import "./adjustments.css";

import type { AwardDecision, AwardStatus, Scholarship, ScholarshipAward } from "./scholarships-api";
import type { DataGridColumn, SelectOption } from "@studafy/ui";

const STATUS_TONE: Record<AwardStatus, "warning" | "success" | "danger" | undefined> = {
  pending_approval: "warning",
  approved: "success",
  rejected: "danger",
  revoked: undefined,
};

/**
 * Scholarships (`/portal/finance/scholarships`), gated by `billing:read`.
 *
 * Finance (`billing:update`) defines scholarships and requests awards for students; the school admin
 * (`billing:approveScholarship`, ORG_ADMIN only) approves, rejects or revokes them — the same split
 * as refunds, enforced by the API. The controls follow those permissions rather than offering
 * buttons that would always 403. Approved awards discount invoices generated from then on.
 */
export default function ScholarshipsPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { money } = useMoney();
  const { show } = useToast();
  const permissions = usePermissions();
  const canManage = permissions.has(PERMISSIONS.BILLING_UPDATE);
  const canDecide = permissions.has(PERMISSIONS.BILLING_APPROVE_SCHOLARSHIP);
  const setActive = useSetScholarshipActive();
  const deleteScholarship = useDeleteScholarship();
  const [editing, setEditing] = useState<Scholarship | null>(null);
  const [deleting, setDeleting] = useState<Scholarship | null>(null);
  // Students hold it: the API would refuse, so the dialog explains instead of offering Delete. A
  // pending or revoked award also blocks it; the API says so for those.
  const deleteBlocked = (deleting?.approved_award_count ?? 0) > 0;

  // The admin lands on what needs them: the approval queue. `?status=` (the invoice batch's
  // "awards waiting for approval" warning) opens one status for anyone.
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<AwardStatus | "">(() => {
    const asked = searchParams.get("status");
    if (asked && asked in STATUS_TONE) return asked as AwardStatus;
    return canDecide ? "pending_approval" : "";
  });
  const [offset, setOffset] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [awardClicked, setAwardOpen] = useState(false);
  // `?award=1` (the global search's "Request a scholarship") opens "Award a student" on arrival,
  // once the catalog shows an active scholarship to award — the same condition as the button.
  const [awardParam, clearAwardParam] = useSearchParamFlag("award");
  const [decision, setDecision] = useState<{ award: ScholarshipAward; kind: AwardDecision } | null>(
    null,
  );

  const scholarships = useQuery({
    queryKey: [...SCHOLARSHIPS_KEY, "list"],
    queryFn: fetchScholarships,
  });
  const canAward = canManage && (scholarships.data?.some((s) => s.is_active) ?? false);
  const awardOpen = canAward && (awardClicked || awardParam === "1");
  const awards = useQuery({
    queryKey: [...SCHOLARSHIPS_KEY, "awards", status, offset],
    queryFn: () => fetchAwardsPage(status, offset),
  });

  const awardItems = awards.data?.items ?? [];
  const awardTotal = awards.data?.total ?? 0;
  const statusLabel = (value: AwardStatus) =>
    t(`financeReports.adjustments.scholarships.status.${value}`);
  const statusOptions: SelectOption<AwardStatus | "">[] = [
    { value: "", label: t("financeReports.adjustments.common.allStatuses") },
    ...(Object.keys(STATUS_TONE) as AwardStatus[]).map((value) => ({
      value,
      label: statusLabel(value),
    })),
  ];

  function confirmDelete() {
    if (!deleting) return;
    deleteScholarship.mutate(deleting.id, {
      onSuccess: () => {
        show({
          variant: "success",
          title: t("financeReports.adjustments.scholarships.deletedToast"),
        });
        setDeleting(null);
      },
      onError: (error) => {
        show({
          variant: "error",
          title: t("financeReports.adjustments.scholarships.deleteError"),
          description: apiErrorDescription(error, t),
        });
        setDeleting(null);
      },
    });
  }

  function toggleActive(row: Scholarship) {
    setActive.mutate(
      { id: row.id, isActive: !row.is_active },
      {
        onSuccess: () =>
          show({
            variant: "success",
            title: t(
              row.is_active
                ? "financeReports.adjustments.scholarships.deactivatedToast"
                : "financeReports.adjustments.scholarships.activatedToast",
            ),
          }),
      },
    );
  }

  const awardColumns: DataGridColumn<ScholarshipAward>[] = [
    {
      id: "student",
      header: t("financeReports.adjustments.scholarships.columns.student"),
      renderCell: (row) => row.student_name,
    },
    {
      id: "scholarship",
      header: t("financeReports.adjustments.scholarships.columns.scholarship"),
      renderCell: (row) => row.scholarship_name,
    },
    {
      id: "discount",
      header: t("financeReports.adjustments.scholarships.columns.discount"),
      renderCell: (row) => discountSummary(t, row, money),
    },
    {
      id: "requested",
      header: t("financeReports.adjustments.scholarships.columns.requested"),
      renderCell: (row) =>
        `${formatDate(new Date(row.created_at))}${row.requested_by_name ? ` · ${row.requested_by_name}` : ""}`,
    },
    {
      id: "status",
      header: t("financeReports.adjustments.common.status"),
      renderCell: (row) => (
        <span
          className="adjustments-status-pill"
          data-tone={STATUS_TONE[row.status]}
          title={row.decision_notes ?? undefined}
        >
          {statusLabel(row.status)}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("financeReports.adjustments.common.actions"),
      renderCell: (row) =>
        canDecide ? (
          <div className="adjustments-list__row-actions">
            {row.status === "pending_approval" ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setDecision({ award: row, kind: "approve" })}
                >
                  {t("financeReports.adjustments.scholarships.approve")}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => setDecision({ award: row, kind: "reject" })}
                >
                  {t("financeReports.adjustments.scholarships.reject")}
                </Button>
              </>
            ) : null}
            {row.status === "approved" ? (
              <Button
                type="button"
                variant="danger"
                onClick={() => setDecision({ award: row, kind: "revoke" })}
              >
                {t("financeReports.adjustments.scholarships.revoke")}
              </Button>
            ) : null}
          </div>
        ) : null,
    },
  ];

  const scholarshipColumns: DataGridColumn<Scholarship>[] = [
    {
      id: "name",
      header: t("financeReports.adjustments.scholarships.columns.name"),
      renderCell: (row) => row.name,
    },
    {
      id: "discount",
      header: t("financeReports.adjustments.scholarships.columns.discount"),
      renderCell: (row) => discountSummary(t, row, money),
    },
    {
      id: "students",
      header: t("financeReports.adjustments.scholarships.columns.students"),
      align: "end",
      renderCell: (row) => row.approved_award_count,
    },
    {
      id: "active",
      header: t("financeReports.adjustments.common.status"),
      renderCell: (row) => (
        <span className="adjustments-status-pill" data-tone={row.is_active ? "success" : undefined}>
          {t(
            row.is_active
              ? "financeReports.adjustments.scholarships.active"
              : "financeReports.adjustments.scholarships.inactive",
          )}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("financeReports.adjustments.common.actions"),
      renderCell: (row) =>
        canManage ? (
          <div className="adjustments-list__row-actions">
            <Button
              type="button"
              variant="tertiary"
              aria-label={t("financeReports.adjustments.scholarships.editLabel", {
                name: row.name,
              })}
              onClick={() => setEditing(row)}
            >
              {t("financeReports.adjustments.scholarships.edit")}
            </Button>
            <Button
              type="button"
              variant="tertiary"
              disabled={setActive.isPending}
              onClick={() => toggleActive(row)}
            >
              {t(
                row.is_active
                  ? "financeReports.adjustments.scholarships.deactivate"
                  : "financeReports.adjustments.scholarships.activate",
              )}
            </Button>
            <Button
              type="button"
              variant="danger"
              aria-label={t("financeReports.adjustments.scholarships.deleteLabel", {
                name: row.name,
              })}
              onClick={() => setDeleting(row)}
            >
              {t("financeReports.adjustments.scholarships.delete")}
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <>
      <FinancePageHeader
        title={t("financeReports.adjustments.scholarships.title")}
        description={t("financeReports.adjustments.scholarships.description")}
        helpTo={helpPath("discounts-and-scholarships")}
        secondaryActions={
          canManage
            ? [
                {
                  label: t("financeReports.adjustments.scholarships.newScholarship"),
                  onClick: () => setFormOpen(true),
                },
              ]
            : []
        }
        primaryAction={
          canManage
            ? {
                label: t("financeReports.adjustments.scholarships.awardStudent"),
                onClick: () => setAwardOpen(true),
                disabled: !canAward,
              }
            : undefined
        }
      />

      <SiblingDiscountPanel />

      <h2>{t("financeReports.adjustments.scholarships.awardsHeading")}</h2>
      <FinanceToolbar>
        <Select
          label={t("financeReports.adjustments.common.status")}
          options={statusOptions}
          value={status}
          onChange={(next) => {
            setStatus(next);
            setOffset(0);
          }}
        />
      </FinanceToolbar>
      <FinanceDataGrid
        caption={t("financeReports.adjustments.scholarships.awardsCaption")}
        columns={awardColumns}
        rows={awardItems}
        getRowId={(row) => row.id}
        getRowLabel={(row) => `${row.student_name} — ${row.scholarship_name}`}
        loading={awards.isPending}
        empty={
          awards.isError
            ? t("financeReports.adjustments.scholarships.loadError")
            : t("financeReports.adjustments.scholarships.awardsEmpty")
        }
      />
      <FinancePager
        hasPrevious={offset > 0}
        hasNext={offset + awardItems.length < awardTotal}
        onPrevious={() => setOffset(Math.max(0, offset - AWARDS_PAGE_SIZE))}
        onNext={() => setOffset(offset + AWARDS_PAGE_SIZE)}
      />

      <h2>{t("financeReports.adjustments.scholarships.catalogHeading")}</h2>
      <FinanceDataGrid
        caption={t("financeReports.adjustments.scholarships.catalogCaption")}
        columns={scholarshipColumns}
        rows={scholarships.data ?? []}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.name}
        loading={scholarships.isPending}
        empty={
          scholarships.isError
            ? t("financeReports.adjustments.scholarships.loadError")
            : t("financeReports.adjustments.scholarships.catalogEmpty")
        }
      />

      {formOpen ? <ScholarshipFormModal open onClose={() => setFormOpen(false)} /> : null}
      {editing ? (
        <ScholarshipEditModal
          key={editing.id}
          scholarship={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("financeReports.adjustments.scholarships.deleteTitle", { name: deleting?.name })}
      >
        <Modal.Body>
          <p>
            {deleteBlocked
              ? t("financeReports.adjustments.scholarships.deleteBlocked", { name: deleting?.name })
              : t("financeReports.adjustments.scholarships.deleteBody")}
          </p>
        </Modal.Body>
        <Modal.Footer>
          {deleteBlocked ? (
            <Button type="button" onClick={() => setDeleting(null)}>
              {t("financeReports.adjustments.scholarships.close")}
            </Button>
          ) : (
            <>
              <Button type="button" variant="tertiary" onClick={() => setDeleting(null)}>
                {t("financeReports.adjustments.common.cancel")}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleteScholarship.isPending}
                onClick={confirmDelete}
              >
                {t("financeReports.adjustments.scholarships.delete")}
              </Button>
            </>
          )}
        </Modal.Footer>
      </Modal>
      {awardOpen ? (
        <AwardScholarshipModal
          open
          scholarships={scholarships.data ?? []}
          onClose={() => {
            setAwardOpen(false);
            clearAwardParam();
          }}
        />
      ) : null}
      <DecideAwardModal
        key={decision ? `${decision.award.id}-${decision.kind}` : "closed"}
        award={decision?.award ?? null}
        decision={decision?.kind ?? "approve"}
        onClose={() => setDecision(null)}
      />
    </>
  );
}
