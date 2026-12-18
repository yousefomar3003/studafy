import { PERMISSIONS } from "@studafy/constants";
import { Button, DataGrid, DateFilterInput, Input, Select, useCursorPagination } from "@studafy/ui";
import { useCallback, useEffect, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";

import { ActorFilterField } from "./ActorFilterField";
import { AuditDiffModal } from "./AuditDiffModal";
import { fetchAuditLogPage } from "./queries";
import { ACTION_LABEL_KEYS, ACTION_OPTION_KEYS } from "./schema";
import { AuditExportStatusCard, useAuditExport } from "./useAuditExport";

import "./audit.css";

import type { AuditLogEntry, AuditLogFilters, UserWithRoles } from "./queries";
import type { AuditAction } from "./schema";
import type { DataGridColumn, SelectOption } from "@studafy/ui";

const SEARCH_DEBOUNCE_MS = 300;

/** Same fields `Date#toLocaleString()` shows, but in the active app locale rather than the browser's. */
const TIMESTAMP_FORMAT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
};

/** `target_id`'s full UUID would blow past DataGrid's single-line cell clipping; the shortened form
 * carries the full value in `title` for anyone who needs to copy it. */
function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

function hasSnapshot(entry: AuditLogEntry): boolean {
  return entry.old_values !== null || entry.new_values !== null;
}

/**
 * Audit log explorer (ST-193): filter bar over actor/action/resource/date, a virtualized results
 * grid (`DataGrid` windows its rows internally — see `packages/ui/src/internal/virtual-range.ts`),
 * a before/after diff viewer per entry, and a CSV export flow that polls the queued job to a
 * terminal state.
 *
 * Route-gated on `auditLog:read` rather than `organization:manageSettings` — `FINANCE` and
 * `SUPPORT_AGENT` hold `auditLog:read` without holding org-settings management (see
 * `packages/constants/src/permissions.ts`), and only `auditLog:export` (which `SUPPORT_AGENT` lacks)
 * decides whether the export button renders. Reaching this page today still requires nav access to
 * `/portal/admin` itself, which is gated on `organization:manageSettings` — a pre-existing sidebar
 * limitation (`layouts/portal/nav-items.ts`) this page's own permission gate does not attempt to fix.
 */
export default function AuditLogExplorerPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const permissions = usePermissions();
  const canExport = permissions.has(PERMISSIONS.AUDIT_LOG_EXPORT);

  const actionOptions: SelectOption<AuditAction | "">[] = ACTION_OPTION_KEYS.map(
    ({ value, labelKey }) => ({ value, label: t(labelKey) }),
  );

  function formatTimestamp(iso: string): string {
    return formatDate(new Date(iso), TIMESTAMP_FORMAT);
  }

  const [selectedActor, setSelectedActor] = useState<UserWithRoles | null>(null);
  const [action, setAction] = useState<AuditAction | "">("");
  const [targetTableInput, setTargetTableInput] = useState("");
  const [debouncedTargetTable, setDebouncedTargetTable] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedTargetTable(targetTableInput), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [targetTableInput]);

  const filters: AuditLogFilters = {
    actorId: selectedActor?.id ?? "",
    action,
    targetTable: debouncedTargetTable,
    dateRange: { from: dateFrom || undefined, to: dateTo || undefined },
  };

  const hasActiveFilters =
    filters.actorId !== "" ||
    filters.action !== "" ||
    filters.targetTable !== "" ||
    dateFrom ||
    dateTo;

  function clearFilters() {
    setSelectedActor(null);
    setAction("");
    setTargetTableInput("");
    setDebouncedTargetTable("");
    setDateFrom("");
    setDateTo("");
  }

  // `fetchPage`'s identity is `useCursorPagination`'s reset signal — it must change if and only if
  // a filter value actually changed, so every field the query depends on is listed explicitly.
  const fetchPage = useCallback(
    (cursor: string | undefined) => fetchAuditLogPage(filters, cursor),
    [
      filters.actorId,
      filters.action,
      filters.targetTable,
      filters.dateRange.from,
      filters.dateRange.to,
    ],
  );
  const pagination = useCursorPagination(fetchPage);

  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);

  // ---------------------------------------------------------------------------
  // CSV export
  // ---------------------------------------------------------------------------

  const auditExport = useAuditExport();

  // ---------------------------------------------------------------------------
  // Grid
  // ---------------------------------------------------------------------------

  const columns: DataGridColumn<AuditLogEntry>[] = [
    {
      id: "created_at",
      header: t("adminSchool.audit.columns.timestamp"),
      renderCell: (entry) => formatTimestamp(entry.created_at),
      width: 190,
    },
    {
      id: "actor",
      header: t("adminSchool.audit.columns.actor"),
      renderCell: (entry) => entry.actor_name ?? entry.actor_email ?? t("adminSchool.audit.system"),
    },
    {
      id: "action",
      header: t("adminSchool.audit.columns.action"),
      renderCell: (entry) => (
        <span className="audit-explorer__action-pill" data-action={entry.action}>
          {t(ACTION_LABEL_KEYS[entry.action])}
        </span>
      ),
      width: 160,
    },
    {
      id: "resource",
      header: t("adminSchool.audit.columns.resource"),
      renderCell: (entry) => (
        <span title={entry.target_id}>
          {entry.target_table} · {shortId(entry.target_id)}
        </span>
      ),
    },
    {
      id: "client_ip",
      header: t("adminSchool.audit.columns.ipAddress"),
      renderCell: (entry) => entry.client_ip ?? "—",
      width: 140,
    },
    {
      id: "diff",
      header: t("adminSchool.audit.columns.diff"),
      renderCell: (entry) =>
        hasSnapshot(entry) ? (
          <Button type="button" variant="tertiary" onClick={() => setSelectedEntry(entry)}>
            {t("adminSchool.audit.viewDiff")}
          </Button>
        ) : (
          "—"
        ),
      width: 120,
    },
  ];

  return (
    <>
      <div className="audit-explorer__header">
        <div>
          <h1>{t("adminSchool.audit.title")}</h1>
          <p>{t("adminSchool.audit.intro")}</p>
        </div>
        {canExport ? (
          <Button
            type="button"
            onClick={() => auditExport.start(filters)}
            loading={auditExport.pending}
          >
            {t("adminSchool.audit.exportCsv")}
          </Button>
        ) : null}
      </div>

      <div className="audit-explorer__toolbar">
        <ActorFilterField value={selectedActor} onChange={setSelectedActor} />
        <Select
          label={t("adminSchool.audit.filters.action")}
          options={actionOptions}
          value={action}
          onChange={(value) => setAction(value)}
        />
        <Input
          label={t("adminSchool.audit.filters.resourceTable")}
          placeholder={t("adminSchool.audit.filters.resourceTablePlaceholder")}
          type="search"
          value={targetTableInput}
          onChange={(event) => setTargetTableInput(event.target.value)}
        />
        <div className="audit-explorer__date-range">
          <DateFilterInput
            label={t("adminSchool.audit.filters.from")}
            value={dateFrom}
            max={dateTo || undefined}
            onCommit={setDateFrom}
          />
          <DateFilterInput
            label={t("adminSchool.audit.filters.to")}
            value={dateTo}
            min={dateFrom || undefined}
            onCommit={setDateTo}
          />
        </div>
        {hasActiveFilters ? (
          <Button type="button" variant="tertiary" onClick={clearFilters}>
            {t("adminSchool.audit.filters.clear")}
          </Button>
        ) : null}
      </div>

      <AuditExportStatusCard job={auditExport.job} />

      <DataGrid
        caption={t("adminSchool.audit.caption")}
        columns={columns}
        rows={pagination.items}
        getRowId={(entry) => entry.id}
        getRowLabel={(entry) =>
          t("adminSchool.audit.rowLabel", {
            action: t(ACTION_LABEL_KEYS[entry.action]),
            table: entry.target_table,
          })
        }
        loading={pagination.loading}
        empty={pagination.error ? t("adminSchool.audit.loadError") : t("adminSchool.audit.empty")}
      />

      <div className="audit-explorer__pagination">
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasPreviousPage}
          onClick={pagination.goToPreviousPage}
        >
          {t("adminSchool.audit.previous")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasNextPage}
          onClick={pagination.goToNextPage}
        >
          {t("adminSchool.audit.next")}
        </Button>
      </div>

      <AuditDiffModal entry={selectedEntry} onClose={() => setSelectedEntry(null)} />
    </>
  );
}
