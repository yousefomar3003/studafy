import { Button } from "@studafy/ui";
import { useEffect, useId } from "react";
import { Link } from "react-router-dom";

import { useDisclosure } from "../../../layouts/portal/use-disclosure";
import { useTranslation } from "../../../lib/i18n";

import { actionKey } from "./FinanceActionButton";
import { ChevronDownIcon } from "./icons";

import type { FinanceAction } from "./FinanceActionButton";

/**
 * "More" for a page's rarely used actions (cancel an invoice, issue a credit note). A disclosure,
 * like the user menu: Escape or a click outside closes it and focus goes back to the button. Each
 * item is a plain link or button, so it reads and works as one without a menu role.
 */
export function MoreActionsMenu({ actions }: { actions: readonly FinanceAction[] }) {
  const { t } = useTranslation();
  const { open, toggle, close, triggerRef, panelRef } = useDisclosure();
  const panelId = useId();

  // Opening moves focus to the first item, so a keyboard user lands where the choices are.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("a, button:not(:disabled)")?.focus();
  }, [open, panelRef]);

  if (actions.length === 0) return null;

  return (
    <div className="finance-more">
      <Button
        ref={triggerRef}
        variant="secondary"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        trailingIcon={<ChevronDownIcon />}
        onClick={toggle}
      >
        {t("finance.actions.more")}
      </Button>
      {open ? (
        <div
          id={panelId}
          ref={panelRef}
          role="group"
          aria-label={t("finance.actions.more")}
          className="finance-more__panel"
        >
          {actions.map((action) =>
            action.to && !action.disabled ? (
              <Link
                key={actionKey(action)}
                to={action.to}
                className="finance-more__item"
                data-tone={action.danger ? "danger" : undefined}
                aria-label={action.ariaLabel}
                onClick={close}
              >
                {action.label}
              </Link>
            ) : (
              <button
                key={actionKey(action)}
                type="button"
                className="finance-more__item"
                data-tone={action.danger ? "danger" : undefined}
                disabled={action.disabled}
                aria-label={action.ariaLabel}
                onClick={() => {
                  close();
                  action.onClick?.();
                }}
              >
                {action.label}
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
