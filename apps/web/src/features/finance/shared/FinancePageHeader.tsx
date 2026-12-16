import { usePortalBack } from "../../../layouts/portal/PortalBackLink";
import { useTranslation } from "../../../lib/i18n";
import { HelpLink } from "../../help/HelpLink";

import { actionKey, FinanceActionButton } from "./FinanceActionButton";
import { MoreActionsMenu } from "./MoreActionsMenu";

import "./finance-kit.css";

import type { FinanceAction } from "./FinanceActionButton";
import type { ReactNode } from "react";

export interface FinancePageHeaderProps {
  /** The page's one `<h1>`. */
  title: ReactNode;
  /** One line under the title saying what the page is for. */
  description?: ReactNode;
  /** A status beside the title (an invoice's "Submitted" pill). */
  badge?: ReactNode;
  /**
   * Where the shell's Back link goes, when the route tree's parent is not the right place. Pages
   * never draw a back link of their own (see `usePortalBack`), so this only points the shell's.
   */
  backTo?: string;
  /** A help center article for this page (`helpPath(slug)`). */
  helpTo?: string;
  /** The page's main create/record action. At most one per page: this is the only primary slot. */
  primaryAction?: FinanceAction;
  /** Other actions on the page (start a test, print this document). */
  secondaryActions?: readonly FinanceAction[];
  /** Ways to related pages (history, settings): drawn as quiet text buttons. */
  links?: readonly FinanceAction[];
  /** Ready-made action components (`ExportExcelButton`, `PrintButton`, a receipt button). */
  actions?: ReactNode;
  /** Rare actions, behind one "More" button. */
  moreActions?: readonly FinanceAction[];
  /** Anything else that belongs to the heading (who an invoice is for, the guardians' phones). */
  children?: ReactNode;
}

/**
 * How every finance page opens: title (and a status) at the start, the page's actions at the end,
 * in the same order everywhere: links, other actions, More, then the one primary action last. In
 * Arabic the whole row mirrors; on a narrow screen the actions wrap under the title.
 */
export function FinancePageHeader({
  title,
  description,
  badge,
  backTo,
  helpTo,
  primaryAction,
  secondaryActions = [],
  links = [],
  actions,
  moreActions = [],
  children,
}: FinancePageHeaderProps) {
  const { t } = useTranslation();
  usePortalBack(backTo);

  const hasActions =
    Boolean(primaryAction) ||
    secondaryActions.length > 0 ||
    links.length > 0 ||
    Boolean(actions) ||
    moreActions.length > 0;

  return (
    <div className="finance-page-header">
      <div className="finance-page-header__text">
        <div className="finance-page-header__title-row">
          <h1 className="finance-page-header__title">{title}</h1>
          {badge}
        </div>
        {description ? <p className="finance-page-header__description">{description}</p> : null}
        {children}
        {helpTo ? (
          <p className="finance-page-header__help">
            <HelpLink to={helpTo}>{t("finance.actions.help")}</HelpLink>
          </p>
        ) : null}
      </div>
      {hasActions ? (
        <div
          className="finance-page-header__actions"
          role="group"
          aria-label={t("finance.actions.pageActions")}
        >
          {links.map((action) => (
            <FinanceActionButton key={actionKey(action)} action={action} emphasis="tertiary" />
          ))}
          {secondaryActions.map((action) => (
            <FinanceActionButton key={actionKey(action)} action={action} emphasis="secondary" />
          ))}
          {actions}
          <MoreActionsMenu actions={moreActions} />
          {primaryAction ? <FinanceActionButton action={primaryAction} emphasis="primary" /> : null}
        </div>
      ) : null}
    </div>
  );
}
