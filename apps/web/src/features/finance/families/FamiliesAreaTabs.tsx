import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { useOverdueFamiliesPreview } from "../overdue/queries";
import { FinancePageHeader } from "../shared";
import { fetchUnlinkedSummary, UNLINKED_KEY } from "../unlinked/queries";

import { visibleFamiliesAreaTabs } from "./area";

import "./families-area.css";

import type { FamiliesAreaTabKey } from "./area";
import type { FinancePageHeaderProps } from "../shared";

/**
 * What the open tab adds to the area's header: one line saying what the tab is for (in place of
 * a heading of its own, so nothing is explained twice) and the tab's own page actions.
 */
export type FamiliesAreaHeaderProps = Omit<FinancePageHeaderProps, "title" | "backTo" | "children">;

/**
 * The top of every Families & students tab (see `area.ts`): the area's title (the page's one
 * `<h1>`), the open tab's description and actions in the finance kit's header, then the tabs, each
 * shown only to a caller its page lets in. Two tabs carry a count when there is something to act on,
 * both from queries the app already makes: families owing past due (the finance home's overdue
 * preview, so usually cached) and the people no family reaches (the summary the Families tab's
 * banner reads). Every tab goes Back to the finance home, not to a sibling tab.
 */
export function FamiliesAreaTabs(header: FamiliesAreaHeaderProps) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const permissions = usePermissions();

  const tabs = visibleFamiliesAreaTabs((permission) => permissions.has(permission));
  const shows = (key: FamiliesAreaTabKey) => tabs.some((tab) => tab.key === key);

  const overdue = useOverdueFamiliesPreview({ enabled: shows("overdue") });
  const unlinked = useQuery({
    queryKey: [...UNLINKED_KEY, "summary"],
    queryFn: fetchUnlinkedSummary,
    enabled: shows("unlinked"),
  });

  const counts: Partial<Record<FamiliesAreaTabKey, number>> = {
    overdue: overdue.data?.total ?? 0,
    unlinked: (unlinked.data?.students ?? 0) + (unlinked.data?.parents ?? 0),
  };

  return (
    <>
      <FinancePageHeader
        {...header}
        title={t("finance.familiesArea.title")}
        backTo="/portal/finance"
      />
      <nav className="families-area__nav" aria-label={t("finance.familiesArea.tabsLabel")}>
        <ul className="families-area__tabs">
          {tabs.map((tab) => {
            const count = counts[tab.key] ?? 0;
            return (
              <li key={tab.key}>
                <NavLink to={tab.to} end>
                  {t(`finance.familiesArea.tabs.${tab.key}`)}
                  {count > 0 ? (
                    <>
                      <span
                        className="families-area__count"
                        data-tone={tab.key === "overdue" ? "danger" : "warning"}
                        aria-hidden="true"
                      >
                        {formatNumber(count)}
                      </span>
                      <span className="sf-visually-hidden">
                        , {t(`finance.familiesArea.counts.${tab.key}`, { count })}
                      </span>
                    </>
                  ) : null}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
