import { Button } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import "./finance-kit.css";

import type { ReactNode } from "react";

/**
 * The bar above a list: its filters at the start, what can be done with the list (Export to Excel,
 * Print) at the end, always in that order. Filters wrap onto more lines as they need; the list
 * actions stay together at the end of the last line.
 */
export function FinanceToolbar({
  children,
  actions,
}: {
  /** The list's filters (search, selects, dates). */
  children?: ReactNode;
  /** List actions: `ExportExcelButton` first, then `PrintButton`. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="finance-toolbar">
      {children ? <div className="finance-toolbar__filters">{children}</div> : null}
      {actions ? (
        <div
          className="finance-toolbar__actions"
          role="group"
          aria-label={t("finance.actions.listActions")}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Previous / Next under a list, at the end of the line, with "1–20 of 64" at the start when the
 * list knows its total.
 */
export function FinancePager({
  range,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: {
  /** "1–20 of 64", already translated; announced politely as it changes. */
  range?: string | null;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="finance-pager">
      {range !== undefined ? (
        <p className="finance-pager__range" aria-live="polite">
          {range}
        </p>
      ) : null}
      <Button variant="secondary" disabled={!hasPrevious} onClick={onPrevious}>
        {t("finance.common.previous")}
      </Button>
      <Button variant="secondary" disabled={!hasNext} onClick={onNext}>
        {t("finance.common.next")}
      </Button>
    </div>
  );
}
