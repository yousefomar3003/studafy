import {
  Button,
  Modal,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from "@studafy/ui";
import { Fragment, useMemo } from "react";

import { useTranslation } from "../../../lib/i18n";

import { buildAuditDiff, formatAuditValue } from "./diff";
import { ACTION_LABEL_KEYS } from "./schema";

import type { AuditDiffRow } from "./diff";
import type { AuditLogEntry } from "./queries";
import type { ReactNode } from "react";

/**
 * Where a changed field goes: in the main table, under a folded "Technical details" (reference
 * numbers and ids, there for whoever has to trace the record), or nowhere (bookkeeping columns).
 */
export type AuditFieldKind = "shown" | "technical" | "hidden";

export interface AuditDiffModalProps {
  /** `null` closes the modal — there is no separate `open` prop, so a closed modal can never point
   * at a stale entry. */
  entry: AuditLogEntry | null;
  onClose: () => void;
  /** Defaults to "Audit entry diff"; the finance activity log says "What changed". */
  title?: string;
  /** Defaults to "<action> · <table>"; the finance activity log describes the change in words. */
  description?: string;
  /** How a changed field's name reads; defaults to the stored column name. */
  formatField?: (key: string, entry: AuditLogEntry) => string;
  /** How a value reads; defaults to `formatAuditValue` (raw, objects as JSON). */
  formatValue?: (key: string, value: unknown, entry: AuditLogEntry) => string;
  /** Which fields to show, fold away or drop; defaults to showing every changed field. */
  fieldKind?: (key: string, entry: AuditLogEntry) => AuditFieldKind;
}

/**
 * A value one line at a time, each line taking its own direction: on an Arabic page "25.000 JOD",
 * a reference number or a JSON object would otherwise be laid out right to left and read
 * "JOD 25.000". An Arabic line (a status, a date) still reads right to left.
 */
function isolatedLines(text: string): ReactNode {
  return text.split("\n").map((line, index) => (
    // Lines never move, so their position is a stable key.
    <Fragment key={index}>
      {index > 0 ? "\n" : null}
      <bdi>{line}</bdi>
    </Fragment>
  ));
}

/**
 * Before/after viewer for one audit entry (ST-193's diff requirement). Renders only the fields that
 * actually changed — see `buildAuditDiff` — since most columns on a typical row (id, unrelated
 * fields) are unchanged noise in a diff. Redacted fields print their literal `"[REDACTED]"` marker
 * like any other string; the server already decided what this viewer is allowed to show.
 *
 * The admin audit explorer shows the stored names and raw values; a caller writing for a non-
 * technical reader (the finance activity log) passes `formatField`, `formatValue` and `fieldKind`.
 */
export function AuditDiffModal({
  entry,
  onClose,
  title,
  description,
  formatField,
  formatValue,
  fieldKind,
}: AuditDiffModalProps) {
  const { t } = useTranslation();
  const { shown, technical, total } = useMemo(() => {
    const rows = entry ? buildAuditDiff(entry.old_values, entry.new_values) : [];
    const kindOf = (row: AuditDiffRow) =>
      entry && fieldKind ? fieldKind(row.key, entry) : "shown";
    const shownRows = rows.filter((row) => kindOf(row) === "shown");
    const technicalRows = rows.filter((row) => kindOf(row) === "technical");
    // A change made only of dropped fields reads as "nothing to show", like an empty diff.
    return {
      shown: shownRows,
      technical: technicalRows,
      total: shownRows.length + technicalRows.length,
    };
  }, [entry, fieldKind]);

  const label = (key: string) => (entry && formatField ? formatField(key, entry) : key);
  const value = (key: string, raw: unknown) =>
    entry && formatValue ? formatValue(key, raw, entry) : formatAuditValue(raw);

  const table = (rows: AuditDiffRow[], caption: string) => (
    <Table caption={caption}>
      <TableHeader>
        <TableRow>
          <TableHeaderCell>{t("adminSchool.audit.diff.field")}</TableHeaderCell>
          <TableHeaderCell>{t("adminSchool.audit.diff.before")}</TableHeaderCell>
          <TableHeaderCell>{t("adminSchool.audit.diff.after")}</TableHeaderCell>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={3}>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableCell>{label(row.key)}</TableCell>
            <TableCell>
              <pre
                className="audit-explorer__diff-value"
                data-status={row.status === "added" ? "empty" : row.status}
              >
                {isolatedLines(value(row.key, row.before))}
              </pre>
            </TableCell>
            <TableCell>
              <pre
                className="audit-explorer__diff-value"
                data-status={row.status === "removed" ? "empty" : row.status}
              >
                {isolatedLines(value(row.key, row.after))}
              </pre>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <Modal
      open={entry !== null}
      onClose={onClose}
      title={title ?? t("adminSchool.audit.diff.title")}
      description={
        description ??
        (entry
          ? t("adminSchool.audit.diff.description", {
              action: t(ACTION_LABEL_KEYS[entry.action]),
              table: entry.target_table,
            })
          : undefined)
      }
    >
      <Modal.Body>
        {total === 0 ? (
          <p>{t("adminSchool.audit.diff.empty")}</p>
        ) : (
          <>
            {shown.length > 0 ? (
              table(shown, t("adminSchool.audit.diff.caption"))
            ) : (
              <p>{t("adminSchool.audit.diff.onlyTechnical")}</p>
            )}
            {technical.length > 0 ? (
              <details className="audit-explorer__technical">
                <summary>{t("adminSchool.audit.diff.technical")}</summary>
                {table(technical, t("adminSchool.audit.diff.technical"))}
              </details>
            ) : null}
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button type="button" variant="tertiary" onClick={onClose}>
          {t("adminSchool.audit.diff.close")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
