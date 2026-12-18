import { createContext, useContext } from "react";
import { Link } from "react-router-dom";

import type { ReactNode } from "react";

import "./view-only.css";

const ViewOnlyContext = createContext(false);

/**
 * Marks a dashboard as view only: someone who oversees an area without running it (the school
 * admin on the principal and finance dashboards) sees its figures, charts and lists, but none of
 * the ways into the pages that change things. Tiles read it through `TileLink` and `TileFooterLink`
 * below, so a tile renders the same data in both modes.
 *
 * A display choice, not an authorization boundary: the routes behind these links keep their own
 * permission checks.
 */
export const ViewOnlyProvider = ViewOnlyContext.Provider;

export function useViewOnly(): boolean {
  return useContext(ViewOnlyContext);
}

interface TileLinkProps {
  to: string;
  className?: string;
  children: ReactNode;
  "data-tone"?: string;
}

/** A link inside a tile's content (a family, a class): plain text on a view-only dashboard. */
export function TileLink({ to, className, children, ...rest }: TileLinkProps) {
  if (useViewOnly()) {
    return (
      <span className={className} {...rest}>
        {children}
      </span>
    );
  }
  return (
    <Link to={to} className={className} {...rest}>
      {children}
    </Link>
  );
}

/**
 * A tile's "View all …" link. On a view-only dashboard it shows only when the tile holds `more`
 * than it can show (a longer list, a summary of a fuller page), so the reader can still reach the
 * details without the dashboard turning into a menu of every page.
 */
export function TileFooterLink({
  to,
  more = false,
  children,
}: {
  to: string;
  /** The tile shows part of what the page behind the link has. */
  more?: boolean;
  children: ReactNode;
}) {
  if (useViewOnly() && !more) return null;
  return (
    <Link className="dashboard-tile__link" to={to}>
      {children}
    </Link>
  );
}

/** The "View only. … runs this area" line under a view-only page's title; nothing otherwise. */
export function ViewOnlyNote({ children }: { children: ReactNode }) {
  if (!useViewOnly()) return null;
  return <p className="view-only-note">{children}</p>;
}
