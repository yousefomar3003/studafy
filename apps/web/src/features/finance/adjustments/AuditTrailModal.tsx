import { Modal } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { api } from "../../../lib/api";
import { Trans, useFormatters, useLocale, useTranslation } from "../../../lib/i18n";
import { buildAuditDiff } from "../../admin/audit/diff";
import { describeFinanceActivity } from "../activity/events";
import {
  activityFieldKind,
  activityFieldLabel,
  createActivityValueFormatter,
} from "../activity/values";

import type { AuditLogEntry, AuditSchoolCurrency } from "../../admin/audit/queries";
import type { TFunction } from "i18next";

export interface AuditTrailTarget {
  /** Present for a closed dialog too, so `AuditTrailModal` can be mounted unconditionally and just
   * toggle `open` — same idiom `AuditDiffModal`'s `entry: AuditLogEntry | null` uses. */
  targetTable: string;
  targetId: string;
  /** No audit entry for this record can predate its own creation — passed as the query's `from` so
   * the endpoint's own 30-day-ago default (see `auditLogQuerySchema`) never hides older history. */
  createdAt: string;
}

export interface AuditTrailModalProps {
  target: AuditTrailTarget | null;
  onClose: () => void;
}

// The same date and time the finance activity log shows for an entry.
const ENTRY_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

function actorLabel(entry: AuditLogEntry, t: TFunction): string {
  return entry.actor_name ?? entry.actor_email ?? t("finance.activity.automatic");
}

/** One changed field, in words: "Payout method: Cash → Bank transfer", or "Amount: 25.000 JOD". */
export interface AuditTrailLine {
  key: string;
  label: string;
  before: string | null;
  after: string;
}

/**
 * What one entry changed, as the finance activity log reads it (`activity/values.ts`): field names
 * in the reader's language, amounts stored in minor units as money, statuses and methods in the
 * finance screens' own words, dates in the reader's language. Bookkeeping and technical fields
 * (ids, the accounting system's document references, timestamps of the row) are left out: the
 * trail is for the office, not for tracing a record. A field that was only added reads as its new
 * value alone.
 */
export function auditTrailLines(
  entry: AuditLogEntry,
  formatValue: (key: string, value: unknown, entry: AuditLogEntry) => string,
  t: TFunction,
): AuditTrailLine[] {
  return buildAuditDiff(entry.old_values, entry.new_values)
    .filter((row) => activityFieldKind(row.key) === "shown")
    .map((row) => ({
      key: row.key,
      label: activityFieldLabel(row.key, entry.target_table, t),
      before: row.status === "added" ? null : formatValue(row.key, row.before, entry),
      after: formatValue(row.key, row.after, entry),
    }));
}

/**
 * Read-only history for one refund record — the "audit trail visible on records" acceptance
 * criterion. Worded exactly like the finance activity log (same sentences for what happened, same
 * field names and values), so a change reads the same in both places; the modal markup itself stays
 * local to `adjustments.css`, matching this codebase's per-feature stylesheet convention (see
 * `payments.css`'s doc comment).
 */
export function AuditTrailModal({ target, onClose }: AuditTrailModalProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { formatDate } = useFormatters();
  const query = useQuery({
    queryKey: ["finance", "adjustments", "audit-trail", target?.targetTable, target?.targetId],
    queryFn: async () => {
      const { data } = await api.GET("/api/audit/logs", {
        params: {
          query: {
            target_table: target!.targetTable,
            target_id: target!.targetId,
            from: target!.createdAt,
            limit: 100,
          },
        },
      });
      return {
        entries: (data?.items ?? []) as AuditLogEntry[],
        // Amounts that don't name their currency are in the school's own.
        schoolCurrency: (data?.school_currency ?? null) as AuditSchoolCurrency | null,
      };
    },
    enabled: target !== null,
  });

  const entries = query.data?.entries ?? [];
  const schoolCurrency = query.data?.schoolCurrency ?? null;
  const formatValue = useMemo(
    () => createActivityValueFormatter({ t, locale, schoolCurrency }),
    [t, locale, schoolCurrency],
  );

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title={t("financeReports.adjustments.auditTrailModal.title")}
      description={t("financeReports.adjustments.auditTrailModal.description")}
    >
      <Modal.Body>
        {query.isPending ? (
          <p role="status">{t("financeReports.adjustments.auditTrailModal.loading")}</p>
        ) : query.isError ? (
          <p role="alert">{t("financeReports.adjustments.auditTrailModal.loadError")}</p>
        ) : entries.length === 0 ? (
          <p>{t("financeReports.adjustments.auditTrailModal.empty")}</p>
        ) : (
          <ul className="adjustments-audit-trail">
            {[...entries].reverse().map((entry) => {
              const lines = auditTrailLines(entry, formatValue, t);
              return (
                <li key={entry.id} className="adjustments-audit-trail__entry">
                  <p className="adjustments-audit-trail__meta">
                    <Trans
                      t={t}
                      i18nKey="financeReports.adjustments.auditTrailModal.entryMeta"
                      values={{
                        action: describeFinanceActivity(entry, t),
                        actor: actorLabel(entry, t),
                        date: formatDate(new Date(entry.created_at), ENTRY_DATE_OPTIONS),
                      }}
                      components={{ strong: <strong /> }}
                    />
                  </p>
                  {lines.length > 0 ? (
                    <dl className="adjustments-audit-trail__fields">
                      {lines.map((line) => (
                        <div key={line.key}>
                          <dt>{line.label}</dt>
                          <dd>
                            {/* Each value takes its own direction, so "25.000 JOD" never reads
                                "JOD 25.000" on an Arabic page. */}
                            {line.before === null ? (
                              <bdi>{line.after}</bdi>
                            ) : (
                              <Trans
                                t={t}
                                i18nKey="financeReports.adjustments.auditTrailModal.change"
                                values={{ before: line.before, after: line.after }}
                                components={{ before: <bdi />, after: <bdi /> }}
                              />
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Modal.Body>
    </Modal>
  );
}
