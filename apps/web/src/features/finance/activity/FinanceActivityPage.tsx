import { PERMISSIONS } from "@studafy/constants";
import { Button, DateFilterInput, Select, useCursorPagination } from "@studafy/ui";
import { useCallback, useMemo, useState } from "react";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useLocale, useTranslation } from "../../../lib/i18n";
import { ActorFilterField } from "../../admin/audit/ActorFilterField";
import { AuditDiffModal } from "../../admin/audit/AuditDiffModal";
import { fetchAuditLogPage } from "../../admin/audit/queries";
import { AuditExportStatusCard, useAuditExport } from "../../admin/audit/useAuditExport";
import { helpPath } from "../../help/content";
import { FinanceDataGrid, FinancePageHeader, FinanceToolbar } from "../shared";

import {
  describeFinanceActivity,
  FINANCE_ACTIVITY_AREA_LABEL_KEYS,
  FINANCE_ACTIVITY_AREAS,
} from "./events";
import { activityFieldKind, activityFieldLabel, createActivityValueFormatter } from "./values";

import "../../admin/audit/audit.css";

import type {
  AuditLogEntry,
  AuditLogFilters,
  AuditSchoolCurrency,
  FinanceAuditArea,
  UserWithRoles,
} from "../../admin/audit/queries";
import type { DataGridColumn, SelectOption } from "@studafy/ui";

const WHEN_FORMAT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

function hasChanges(entry: AuditLogEntry): boolean {
  return entry.old_values !== null || entry.new_values !== null;
}

/**
 * Finance activity (`/portal/finance/activity`): who did what in finance, newest first. It is the
 * school audit log narrowed to the finance tables (`scope=finance` on `GET /api/audit/logs`, the
 * tables in `FINANCE_AUDIT_AREAS`), described in words instead of table names, with filters a
 * finance officer thinks in: dates, who, and area (payments, payroll, bank, ...). Gated on
 * `auditLog:read`; the CSV export needs `auditLog:export`. Both FINANCE and the school admin hold
 * them.
 */
export default function FinanceActivityPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const { locale } = useLocale();
  const permissions = usePermissions();
  const canExport = permissions.has(PERMISSIONS.AUDIT_LOG_EXPORT);

  const [actor, setActor] = useState<UserWithRoles | null>(null);
  const [area, setArea] = useState<FinanceAuditArea | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);
  // Amounts that don't name their currency are in the school's; every page of the log says which.
  const [schoolCurrency, setSchoolCurrency] = useState<AuditSchoolCurrency | null>(null);

  const filters: AuditLogFilters = {
    actorId: actor?.id ?? "",
    action: "",
    targetTable: "",
    dateRange: { from: dateFrom || undefined, to: dateTo || undefined },
    scope: "finance",
    area,
  };
  const hasActiveFilters = actor !== null || area !== "" || dateFrom !== "" || dateTo !== "";

  // `fetchPage`'s identity is `useCursorPagination`'s reset signal: it changes exactly when a filter
  // does.
  const fetchPage = useCallback(
    async (cursor: string | undefined) => {
      const page = await fetchAuditLogPage(filters, cursor);
      if (page.schoolCurrency) setSchoolCurrency(page.schoolCurrency);
      return page;
    },
    [filters.actorId, filters.area, filters.dateRange.from, filters.dateRange.to],
  );
  const pagination = useCursorPagination(fetchPage);
  const auditExport = useAuditExport();
  const formatValue = useMemo(
    () => createActivityValueFormatter({ t, locale, schoolCurrency }),
    [t, locale, schoolCurrency],
  );
  const formatField = useCallback(
    (key: string, entry: AuditLogEntry) => activityFieldLabel(key, entry.target_table, t),
    [t],
  );

  function clearFilters() {
    setActor(null);
    setArea("");
    setDateFrom("");
    setDateTo("");
  }

  const areaOptions: SelectOption<FinanceAuditArea | "">[] = [
    { value: "", label: t("finance.activity.filters.allAreas") },
    ...FINANCE_ACTIVITY_AREAS.map((value) => ({
      value,
      // eslint-disable-next-line security/detect-object-injection -- value is a FinanceAuditArea
      label: t(FINANCE_ACTIVITY_AREA_LABEL_KEYS[value]),
    })),
  ];

  const who = (entry: AuditLogEntry) =>
    entry.actor_name ?? entry.actor_email ?? t("finance.activity.automatic");

  const columns: DataGridColumn<AuditLogEntry>[] = [
    {
      id: "when",
      header: t("finance.activity.columns.when"),
      renderCell: (entry) => formatDate(new Date(entry.created_at), WHEN_FORMAT),
      width: 190,
    },
    { id: "who", header: t("finance.activity.columns.who"), renderCell: who, width: 220 },
    {
      id: "what",
      header: t("finance.activity.columns.what"),
      renderCell: (entry) => describeFinanceActivity(entry, t),
    },
    {
      id: "details",
      header: t("finance.activity.columns.details"),
      renderCell: (entry) =>
        hasChanges(entry) ? (
          <Button type="button" variant="tertiary" onClick={() => setSelected(entry)}>
            {t("finance.activity.viewChanges")}
          </Button>
        ) : (
          "—"
        ),
      width: 150,
    },
  ];

  return (
    <>
      <FinancePageHeader
        helpTo={helpPath("finance-activity-log")}
        title={t("finance.activity.title")}
        description={t("finance.activity.intro")}
      />

      <FinanceToolbar
        actions={
          canExport ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => auditExport.start(filters)}
              loading={auditExport.pending}
            >
              {t("finance.activity.export")}
            </Button>
          ) : null
        }
      >
        <div className="audit-explorer__date-range">
          <DateFilterInput
            label={t("finance.activity.filters.from")}
            value={dateFrom}
            max={dateTo || undefined}
            onCommit={setDateFrom}
          />
          <DateFilterInput
            label={t("finance.activity.filters.to")}
            value={dateTo}
            min={dateFrom || undefined}
            onCommit={setDateTo}
          />
        </div>
        <ActorFilterField
          value={actor}
          onChange={setActor}
          label={t("finance.activity.filters.who")}
        />
        <Select
          label={t("finance.activity.filters.area")}
          options={areaOptions}
          value={area}
          onChange={(value) => setArea(value)}
        />
        {hasActiveFilters ? (
          <Button type="button" variant="tertiary" onClick={clearFilters}>
            {t("finance.activity.filters.clear")}
          </Button>
        ) : null}
      </FinanceToolbar>

      <AuditExportStatusCard job={auditExport.job} />

      <FinanceDataGrid
        caption={t("finance.activity.caption")}
        hideCaption
        columns={columns}
        rows={pagination.items}
        getRowId={(entry) => entry.id}
        getRowLabel={(entry) =>
          t("finance.activity.rowLabel", {
            what: describeFinanceActivity(entry, t),
            who: who(entry),
          })
        }
        loading={pagination.loading}
        empty={
          pagination.error ? (
            t("finance.activity.loadError")
          ) : (
            <>
              <strong>{t("finance.activity.empty")}</strong>
              <br />
              {hasActiveFilters
                ? t("finance.activity.emptyFiltered")
                : t("finance.activity.emptyHint")}
            </>
          )
        }
      />

      <div className="audit-explorer__pagination">
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasPreviousPage}
          onClick={pagination.goToPreviousPage}
        >
          {t("finance.activity.newer")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!pagination.hasNextPage}
          onClick={pagination.goToNextPage}
        >
          {t("finance.activity.older")}
        </Button>
      </div>

      <AuditDiffModal
        entry={selected}
        onClose={() => setSelected(null)}
        title={t("finance.activity.changes.title")}
        description={
          selected
            ? t("finance.activity.changes.description", {
                what: describeFinanceActivity(selected, t),
                who: who(selected),
                when: formatDate(new Date(selected.created_at), WHEN_FORMAT),
              })
            : undefined
        }
        formatField={formatField}
        formatValue={formatValue}
        fieldKind={activityFieldKind}
      />
    </>
  );
}
