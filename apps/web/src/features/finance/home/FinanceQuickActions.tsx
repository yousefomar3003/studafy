import { useNavigate } from "react-router-dom";

import { LinkButton } from "../../../components/LinkButton";
import { useTranslation } from "../../../lib/i18n";
import { FinanceStudentPicker } from "../students/FinanceStudentPicker";

import type { FinanceQuickAction } from "./links";

/**
 * The row of everyday tasks at the top of the finance home: the first is the main action, the
 * rest secondary, all real links (open in a new tab works). Beside them, a student finder that
 * opens the picked student's account. `actions` is already filtered for the caller
 * (`visibleQuickActions`); the finder shows for anyone who can read billing.
 */
export function FinanceQuickActions({
  actions,
  showFinder,
}: {
  actions: readonly FinanceQuickAction[];
  showFinder: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (actions.length === 0 && !showFinder) return null;

  return (
    <section className="finance-quick-actions" aria-label={t("finance.home.quickActions.label")}>
      {actions.length > 0 ? (
        <ul className="finance-quick-actions__list">
          {actions.map((action, index) => (
            <li key={action.key}>
              <LinkButton href={action.to} variant={index === 0 ? "primary" : "secondary"}>
                {t(`finance.home.quickActions.${action.key}`)}
              </LinkButton>
            </li>
          ))}
        </ul>
      ) : null}
      {showFinder ? (
        <div className="finance-quick-actions__finder">
          <FinanceStudentPicker
            label={t("finance.home.quickActions.findStudent")}
            helperText={t("finance.home.quickActions.findStudentHelp")}
            selected={[]}
            onChange={(picked) => {
              const student = picked[0];
              if (student) void navigate(`/portal/finance/students/${student.id}`);
            }}
          />
        </div>
      ) : null}
    </section>
  );
}
