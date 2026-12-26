import { ApiError } from "@studafy/api-client";
import { Button, Chip, DataGrid, Modal, Select, useCursorPagination, useToast } from "@studafy/ui";
import { useCallback, useState } from "react";

import { useFormatters, useTranslation } from "../../../lib/i18n";

import { EditAnnouncementModal } from "./EditAnnouncementModal";
import { useCancelAnnouncement, useWithdrawAnnouncement } from "./mutations";
import { fetchAnnouncementsPage } from "./queries";
import { AUDIENCE_TYPE_LABEL_KEYS, roleLabelKey } from "./schema";

import type { Announcement, AnnouncementStatus } from "./queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";
import type { TFunction } from "i18next";

/** Same fields `Date#toLocaleString()` shows, but in the active app locale rather than the browser's. */
const DATE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
};

function audienceLabel(announcement: Announcement, t: TFunction): string {
  if (announcement.audience_type === "role" && announcement.audience_role) {
    return t("adminSchool.announcements.history.audienceRole", {
      role: t(roleLabelKey(announcement.audience_role)),
    });
  }
  if (announcement.audience_type === "class") {
    return t("adminSchool.announcements.history.audienceClass", {
      code: announcement.audience_class_code ?? "—",
    });
  }
  return t(AUDIENCE_TYPE_LABEL_KEYS.school);
}

export interface AnnouncementHistoryTableProps {
  /** Bump to force the list back to its first page and refetch — see `use-cursor-pagination.ts`'s
   * doc comment: changing `fetchPage`'s identity is what resets it. */
  refreshToken: number;
}

const STATUSES: AnnouncementStatus[] = ["scheduled", "published", "cancelled", "withdrawn"];

/** What a row's actions open: the edit dialog, or one of the two confirmations. */
interface PendingAction {
  kind: "edit" | "cancel" | "withdraw";
  announcement: Announcement;
}

/**
 * History of composed announcements, newest first, with each row's reach
 * (`recipient_count` / `notified_count`) already joined in by the API.
 *
 * Row actions follow the status: a scheduled announcement can be edited or cancelled, a published
 * one withdrawn; cancelled and withdrawn ones are history only. After a change the list goes back
 * to its first page and refetches (bumping `localRefresh`) rather than patching rows in place — the
 * bare `useCursorPagination` hook has no cache to patch, the same reasoning
 * `audit/AuditLogExplorerPage.tsx` documents for its own list.
 */
export function AnnouncementHistoryTable({ refreshToken }: AnnouncementHistoryTableProps) {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { show } = useToast();
  const [status, setStatus] = useState<AnnouncementStatus | "">("");
  const [localRefresh, setLocalRefresh] = useState(0);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const cancelAnnouncement = useCancelAnnouncement();
  const withdrawAnnouncement = useWithdrawAnnouncement();

  const statusLabel = (value: AnnouncementStatus) =>
    t(`adminSchool.announcements.history.status.${value}`);

  const statusOptions: SelectOption<AnnouncementStatus | "">[] = [
    { value: "", label: t("adminSchool.announcements.history.allStatuses") },
    ...STATUSES.map((value) => ({ value, label: statusLabel(value) })),
  ];

  function changed() {
    setPending(null);
    setLocalRefresh((n) => n + 1);
  }

  function confirm() {
    if (!pending || pending.kind === "edit") return;
    const dialog = pending.kind === "cancel" ? "cancelDialog" : "withdrawDialog";
    const mutation = pending.kind === "cancel" ? cancelAnnouncement : withdrawAnnouncement;
    mutation.mutate(pending.announcement.id, {
      onSuccess: () => {
        show({ variant: "success", title: t(`adminSchool.announcements.history.${dialog}.done`) });
        changed();
      },
      onError: (error) => {
        show({
          variant: "error",
          title: t(`adminSchool.announcements.history.${dialog}.failed`),
          description: error instanceof ApiError ? (error.detail ?? error.title) : undefined,
        });
        // A 409 means the row moved on (e.g. the sweep just published it): show where it is now.
        changed();
      },
    });
  }

  function rowActions(a: Announcement) {
    if (a.status === "scheduled") {
      return (
        <div className="announcements-history__row-actions">
          <Button
            type="button"
            variant="tertiary"
            aria-label={t("adminSchool.announcements.history.actions.editLabel", {
              title: a.title,
            })}
            onClick={() => setPending({ kind: "edit", announcement: a })}
          >
            {t("adminSchool.announcements.history.actions.edit")}
          </Button>
          <Button
            type="button"
            variant="tertiary"
            aria-label={t("adminSchool.announcements.history.actions.cancelLabel", {
              title: a.title,
            })}
            onClick={() => setPending({ kind: "cancel", announcement: a })}
          >
            {t("adminSchool.announcements.history.actions.cancel")}
          </Button>
        </div>
      );
    }
    if (a.status === "published") {
      return (
        <div className="announcements-history__row-actions">
          <Button
            type="button"
            variant="tertiary"
            aria-label={t("adminSchool.announcements.history.actions.withdrawLabel", {
              title: a.title,
            })}
            onClick={() => setPending({ kind: "withdraw", announcement: a })}
          >
            {t("adminSchool.announcements.history.actions.withdraw")}
          </Button>
        </div>
      );
    }
    return "—";
  }

  function formatDateTime(iso: string): string {
    return formatDate(new Date(iso), DATE_TIME_FORMAT);
  }

  const fetchPage = useCallback(
    (cursor: string | undefined) =>
      fetchAnnouncementsPage(cursor, status === "" ? undefined : status),
    [status, refreshToken, localRefresh],
  );
  const pagination = useCursorPagination(fetchPage);

  const columns: DataGridColumn<Announcement>[] = [
    {
      id: "title",
      header: t("adminSchool.announcements.history.columns.title"),
      renderCell: (a) => (
        <span>
          {a.title}
          {a.mandatory ? (
            <span className="announcements-history__mandatory-chip">
              <Chip variant="outlined">{t("adminSchool.announcements.history.mandatory")}</Chip>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "audience",
      header: t("adminSchool.announcements.history.columns.audience"),
      renderCell: (a) => audienceLabel(a, t),
      width: 200,
    },
    {
      id: "status",
      header: t("adminSchool.announcements.history.columns.status"),
      renderCell: (a) => statusLabel(a.status),
      width: 120,
    },
    {
      id: "when",
      header: t("adminSchool.announcements.history.columns.when"),
      renderCell: (a) =>
        a.status === "withdrawn" && a.withdrawn_at
          ? formatDateTime(a.withdrawn_at)
          : a.status === "cancelled" && a.cancelled_at
            ? formatDateTime(a.cancelled_at)
            : a.published_at
              ? formatDateTime(a.published_at)
              : formatDateTime(a.scheduled_at),
      width: 190,
    },
    {
      id: "reach",
      header: t("adminSchool.announcements.history.columns.reach"),
      renderCell: (a) =>
        a.status === "published" || a.status === "withdrawn"
          ? t("adminSchool.announcements.history.reach", {
              notified: a.notified_count,
              recipients: a.recipient_count,
            })
          : "—",
      width: 120,
    },
    {
      id: "created_by",
      header: t("adminSchool.announcements.history.columns.sentBy"),
      renderCell: (a) => a.created_by_name ?? "—",
      width: 160,
    },
    {
      id: "actions",
      header: t("adminSchool.announcements.history.columns.actions"),
      renderCell: rowActions,
      width: 180,
    },
  ];

  const confirming = pending && pending.kind !== "edit" ? pending : null;
  const confirmDialog = confirming?.kind === "withdraw" ? "withdrawDialog" : "cancelDialog";

  return (
    <>
      <div className="announcements-history__toolbar">
        <Select
          label={t("adminSchool.announcements.history.statusLabel")}
          options={statusOptions}
          value={status}
          onChange={(value) => setStatus(value)}
        />
      </div>

      <DataGrid
        caption={t("adminSchool.announcements.history.caption")}
        columns={columns}
        rows={pagination.items}
        getRowId={(a) => a.id}
        getRowLabel={(a) => a.title}
        loading={pagination.loading}
        empty={
          pagination.error
            ? t("adminSchool.announcements.history.loadError")
            : t("adminSchool.announcements.history.empty")
        }
      />

      <div className="announcements-history__pagination">
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasPreviousPage}
          onClick={pagination.goToPreviousPage}
        >
          {t("adminSchool.announcements.history.previous")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasNextPage}
          onClick={pagination.goToNextPage}
        >
          {t("adminSchool.announcements.history.next")}
        </Button>
      </div>

      <EditAnnouncementModal
        announcement={pending?.kind === "edit" ? pending.announcement : null}
        onClose={() => setPending(null)}
        onSaved={changed}
      />

      <Modal
        open={confirming !== null}
        onClose={() => setPending(null)}
        title={t(`adminSchool.announcements.history.${confirmDialog}.title`)}
      >
        <Modal.Body>
          <p>
            {t(`adminSchool.announcements.history.${confirmDialog}.body`, {
              title: confirming?.announcement.title ?? "",
            })}
          </p>
          {confirming?.kind === "withdraw" ? (
            <p>
              <strong>{t("adminSchool.announcements.history.withdrawDialog.pushWarning")}</strong>
            </p>
          ) : null}
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="tertiary" onClick={() => setPending(null)}>
            {t(`adminSchool.announcements.history.${confirmDialog}.keep`)}
          </Button>
          <Button
            type="button"
            loading={cancelAnnouncement.isPending || withdrawAnnouncement.isPending}
            onClick={confirm}
          >
            {t(`adminSchool.announcements.history.${confirmDialog}.confirm`)}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
