import { Button } from "@studafy/ui";

import { LinkButton } from "../../../components/LinkButton";

import type { ButtonVariant } from "@studafy/ui";
import type { ReactNode } from "react";

/**
 * One action a finance page offers: a link (`to`) or a click (`onClick`). Pages describe actions
 * with this and let the kit draw them, so the same action looks the same on every page.
 */
export interface FinanceAction {
  /** Stable key when the action sits in a list; defaults to the label. */
  key?: string;
  /** Visible text, already translated. Use the shared wording (`finance.actions.*`) when it exists. */
  label: string;
  /** Where the action goes. Rendered as a real link (open in a new tab works). */
  to?: string;
  onClick?: () => void;
  /**
   * Cancels, deletes, reverses, waives or undoes something: drawn in the danger style. The action
   * itself must open a confirm dialog (or a form) before anything changes.
   */
  danger?: boolean;
  disabled?: boolean;
  loading?: boolean;
  /** Accessible name when the label alone is ambiguous (a row's "Waive" names the student). */
  ariaLabel?: string;
  icon?: ReactNode;
}

/** How loud an action is: the page's one main action, an ordinary one, or a way to go elsewhere. */
export type FinanceActionEmphasis = "primary" | "secondary" | "tertiary";

export function actionKey(action: FinanceAction): string {
  return action.key ?? action.label;
}

/**
 * Draws a `FinanceAction` as a button, or as a link styled as one. A danger action is always drawn
 * in the danger style, whatever emphasis it is placed at.
 */
export function FinanceActionButton({
  action,
  emphasis = "secondary",
}: {
  action: FinanceAction;
  emphasis?: FinanceActionEmphasis;
}) {
  const variant: ButtonVariant = action.danger ? "danger" : emphasis;
  if (action.to && !action.disabled && !action.loading) {
    return (
      <LinkButton href={action.to} variant={variant} aria-label={action.ariaLabel}>
        {action.label}
      </LinkButton>
    );
  }
  return (
    <Button
      type="button"
      variant={variant}
      disabled={action.disabled}
      loading={action.loading}
      leadingIcon={action.icon}
      aria-label={action.ariaLabel}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}
