import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router-dom";

import { usePortalBack } from "../../../layouts/portal/PortalBackLink";
import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { useOverdueFamiliesPreview } from "../overdue/queries";
import { fetchUnlinkedSummary, UNLINKED_KEY } from "../unlinked/queries";

import { visibleFamiliesAreaTabs } from "./area";

import "./families-area.css";

import type { FamiliesAreaTabKey } from "./area";

/**
 * The top of every Families & students tab (see `area.ts`): the area's title and its tabs, each
 * shown only to a caller its page lets in. Two tabs carry a count when there is something to act on,
 * both from queries the app already makes: families owing past due (the finance home's overdue
 * preview, so usually cached) and the people no family reaches (the summary the Families tab's
 * banner reads). Every tab goes Back to the finance home, not to a sibling tab.
 */
export function FamiliesAreaTabs() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const permissions = usePermissions();
  usePortalBack("/portal/finance");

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
      <div className="families-area__header">
        <h1>{t("finance.familiesArea.title")}</h1>
        <p>{t("finance.familiesArea.intro")}</p>
      </div>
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
