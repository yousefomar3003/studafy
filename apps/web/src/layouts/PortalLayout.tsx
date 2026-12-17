import { Suspense, useRef, useState } from "react";
import { Outlet } from "react-router-dom";

import { Loading } from "../components/Loading";
import { PlatformBanners } from "../features/platform/ops/PlatformBanners";
import { useHeadingTitle } from "../lib/use-heading-title";

import { PortalBackLink, PortalBackProvider } from "./portal/PortalBackLink";
import { PortalHeader } from "./portal/PortalHeader";
import { PortalSidebar } from "./portal/PortalSidebar";

import type { RouteObject } from "react-router-dom";

const NAV_ID = "portal-nav";

/**
 * Authenticated portal shell: header (brand, notification bell, user menu) and permission-gated
 * sidebar nav around the routed page. The sidebar has two independent states because its resting
 * state differs by breakpoint (both layouts live in `portal-shell.css`):
 *   - narrow: an off-canvas drawer, closed by default, opened from the header's toggle and closed
 *     again when a link is followed (`drawerOpen`);
 *   - desktop: an in-grid column, expanded by default, that its own toggle at the top shrinks to an
 *     icon rail (`collapsed`).
 * The state lives here, above the routed page, so it survives navigation between portal pages.
 * A page whose code is still loading shows the page outline (`Loading`) in the content area only.
 *
 * `routes` (the app's route table, read lazily because it is the table this layout sits in) lets
 * the shared back link find each page's parent page; without it there is no back link.
 */
export function PortalLayout({ routes }: { routes?: () => readonly RouteObject[] } = {}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // The browser tab is named after the open page's heading ("Approvals | Studafy").
  const contentRef = useRef<HTMLDivElement>(null);
  useHeadingTitle(contentRef);

  return (
    <div className="portal-shell" data-nav-collapsed={collapsed || undefined}>
      <PortalHeader
        navId={NAV_ID}
        navOpen={drawerOpen}
        onToggleNav={() => setDrawerOpen((current) => !current)}
      />
      <PortalSidebar
        navId={NAV_ID}
        open={drawerOpen}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        onNavigate={() => setDrawerOpen(false)}
      />
      <div className="portal-content" data-scroll-root="" ref={contentRef}>
        <PlatformBanners />
        <PortalBackProvider>
          {routes ? <PortalBackLink routes={routes} /> : null}
          {/* Its own boundary, so the header and sidebar stay while a page's code loads. */}
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </PortalBackProvider>
      </div>
    </div>
  );
}
