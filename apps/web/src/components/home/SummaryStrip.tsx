import { Link, NavLink, matchPath, useLocation } from "react-router-dom";

import { useDisclosure } from "../../layouts/portal/use-disclosure";
import { useTranslation } from "../../lib/i18n";

import type { DashboardTileStatus } from "../DashboardTile";
import type { ReactNode } from "react";

import "./home.css";

export interface SummaryItem {
  key: string;
  label: string;
  /** Already formatted for display. Ignored unless `status` is `"ready"`. */
  value: string;
  hint?: string;
  /** Where the number drills into. */
  to?: string;
  /** Marks a non-zero count that someone should act on. */
  attention?: boolean;
  status: DashboardTileStatus;
  /** Shown in place of `hint` when `status` is `"error"`. */
  errorMessage?: string;
}

/**
 * The row of headline numbers under a home page's title. Each figure loads on its own, like the
 * dashboard tiles: one failed endpoint shows a dash in its own cell and leaves the rest alone.
 */
export function SummaryStrip({ items }: { items: readonly SummaryItem[] }) {
  const { t } = useTranslation();

  return (
    <section className="home-summary" aria-label={t("home.summaryLabel")}>
      <ul className="home-summary__list">
        {items.map((item) => {
          const ready = item.status === "ready";
          const hint =
            item.status === "error"
              ? (item.errorMessage ?? t("home.unavailable"))
              : item.status === "pending"
                ? t("site.common.loading")
                : item.hint;
          const body = (
            <>
              <span className="home-summary__label">{item.label}</span>
              <span className="home-summary__value" data-muted={ready ? undefined : true}>
                {ready ? item.value : "—"}
              </span>
              {hint ? (
                <span
                  className="home-summary__hint"
                  data-error={item.status === "error" || undefined}
                >
                  {hint}
                </span>
              ) : null}
            </>
          );
          return (
            <li
              key={item.key}
              className="home-summary__item"
              data-attention={ready && item.attention ? true : undefined}
            >
              {item.to ? (
                <Link to={item.to} className="home-summary__cell home-summary__cell--link">
                  {body}
                </Link>
              ) : (
                <div className="home-summary__cell">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * A trailing arrow some shortcut labels carry in their translation ("Grades →", "الدرجات ←"). A
 * group's list is already a list of destinations, so it is dropped there.
 */
const TRAILING_ARROW = /\s*[→←]\s*$/u;

/** A count of things waiting on a link's page, shown as a badge; `label` says what it counts. */
export interface ShortcutBadge {
  count: number;
  label: string;
}

export interface ShortcutGroup {
  key: string;
  label: string;
  /** `end` matches the link's route exactly (NavLink's `end`), for a section with sibling sub-routes. */
  links: readonly {
    key: string;
    to: string;
    label: string;
    end?: boolean;
    /** Shown when its count is above zero. */
    badge?: ShortcutBadge;
  }[];
  /** What the group's own badge (the sum of its links' badges) says, given that sum. */
  badgeLabel?: (count: number) => string;
}

/**
 * A count badge: the number on screen, and what it counts for a screen reader (the number alone is
 * hidden from it, so the link or button reads "Applications, 3 waiting for review").
 */
function CountBadge({ badge }: { badge: ShortcutBadge }) {
  return (
    <>
      <span className="home-shortcut-group__badge" aria-hidden="true">
        {badge.count}
      </span>
      <span className="sf-visually-hidden">, {badge.label}</span>
    </>
  );
}

/**
 * A home's shortcuts, sorted into a few named groups on one line, each opening a short list of its
 * links. Every role home with shortcuts uses it (admin, principal, finance). Each group is a
 * non-modal disclosure (useDisclosure): Escape closes it and returns focus to its button, a click
 * outside closes it, and the list holds ordinary links, so it is not an ARIA menu. A group left
 * with no links (every one filtered out by permission) is not shown.
 */
export function HomeShortcutGroups({ groups }: { groups: readonly ShortcutGroup[] }) {
  const { t } = useTranslation();
  const shown = groups.filter((group) => group.links.length > 0);
  if (shown.length === 0) return null;
  return (
    <nav className="home-shortcuts" aria-labelledby="home-shortcuts-heading">
      {/* Named for screen readers only: on screen the groups sit right under the page title. */}
      <h2 id="home-shortcuts-heading" className="sf-visually-hidden">
        {t("home.shortcuts")}
      </h2>
      <ShortcutGroupList groups={shown} />
    </nav>
  );
}

/**
 * The row of group buttons on its own, for a caller that supplies its own `<nav>` landmark (the
 * platform console's section nav). `leading` renders as the row's first item, for a standalone link
 * that belongs to no group. A group holding the current page marks its button, and the current
 * link inside it carries `aria-current="page"`, so the row doubles as a "you are here" indicator.
 */
export function ShortcutGroupList({
  groups,
  leading,
}: {
  groups: readonly ShortcutGroup[];
  leading?: ReactNode;
}) {
  const shown = groups.filter((group) => group.links.length > 0);
  return (
    <ul className="home-shortcut-groups">
      {leading ? <li>{leading}</li> : null}
      {shown.map((group) => (
        <li key={group.key}>
          <ShortcutGroupMenu group={group} />
        </li>
      ))}
    </ul>
  );
}

function ShortcutGroupMenu({ group }: { group: ShortcutGroup }) {
  const { open, toggle, close, triggerRef, panelRef } = useDisclosure();
  const { pathname } = useLocation();
  const panelId = `home-shortcut-group-${group.key}`;
  // Matched on the path alone: a link may carry a query (`?year=`) that the route ignores.
  const current = group.links.some((link) =>
    matchPath({ path: link.to.split("?")[0] ?? link.to, end: link.end ?? false }, pathname),
  );
  // The group shows what its links are waiting on, so the count is seen without opening it.
  const waiting = group.links.reduce((sum, link) => sum + Math.max(0, link.badge?.count ?? 0), 0);
  return (
    <div className="home-shortcut-group">
      <button
        ref={triggerRef}
        type="button"
        className="home-shortcut-group__trigger"
        data-current={current || undefined}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {group.label}
        <span className="home-shortcut-group__count">{group.links.length}</span>
        {waiting > 0 && group.badgeLabel ? (
          <CountBadge badge={{ count: waiting, label: group.badgeLabel(waiting) }} />
        ) : null}
        <svg
          className="home-shortcut-group__chevron"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M2.5 4.5 6 8l3.5-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open ? (
        <div id={panelId} ref={panelRef} className="home-shortcut-group__panel">
          <ul className="home-shortcut-group__list">
            {group.links.map((link) => (
              <li key={link.key}>
                <NavLink
                  to={link.to}
                  end={link.end ?? false}
                  className="home-shortcut-group__link"
                  onClick={close}
                >
                  {link.label.replace(TRAILING_ARROW, "")}
                  {link.badge && link.badge.count > 0 ? <CountBadge badge={link.badge} /> : null}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
