import { PERMISSIONS, ROLES } from "@studafy/constants";

import { useApprovalQueueQuery } from "../../components/ApprovalQueueBadge";
import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups } from "../../components/home/SummaryStrip";
import { ViewOnlyProvider } from "../../components/ViewOnly";
import { useAuth, usePermissions } from "../../lib/auth";
import { useTranslation } from "../../lib/i18n";
import { LicenseTile } from "../license/LicenseTile";
import { StudentAiProgrammeTile } from "../license/StudentAiProgrammeTile";
import { MissingRecordsTile } from "../records/missing/MissingRecordsTile";
import { SchoolStatsSection } from "../school-stats/SchoolStatsSection";
import { SetupProgressBanner } from "../setup-guide/SetupProgressBanner";

import { PRINCIPAL_LINK_GROUPS } from "./link-groups";
import { useOpenIncidentsPreviewQuery, useOpenMessageReportsPreviewQuery } from "./queries";
import { AttendanceHeatMapTile } from "./tiles/AttendanceHeatMapTile";
import { DraftEvaluationsTile } from "./tiles/DraftEvaluationsTile";
import { OpenDisciplineIncidentsTile } from "./tiles/OpenDisciplineIncidentsTile";
import { OpenMessageReportsTile } from "./tiles/OpenMessageReportsTile";
import { RecentAnnouncementsTile } from "./tiles/RecentAnnouncementsTile";

import "../../components/dashboard-tile.css";
import "./principal-dashboard.css";

/**
 * Principal home (`/portal/principal`), gated by `principalDashboard:view` (PRINCIPAL and
 * ORG_ADMIN). Opens with who is signed in, a one-line summary of what is waiting, and the
 * school's statistics (features/school-stats); the tiles below list what needs acting on, plus
 * attendance by class and recent announcements. Every figure and tile owns its own query and
 * loading/error state, so one failing endpoint never blocks the others from rendering.
 *
 * The school admin reaches this page too, but the principal runs it: for a session without the
 * PRINCIPAL role it is a view-only dashboard (`ViewOnlyProvider`) — the figures, charts and tiles,
 * without the setup banner, the shortcut menus or the links into the pages that change things.
 */
export default function PrincipalDashboardPage() {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const { roles } = useAuth();
  const viewOnly = !roles.includes(ROLES.PRINCIPAL);
  const approvals = useApprovalQueueQuery();
  const incidents = useOpenIncidentsPreviewQuery();
  const reports = useOpenMessageReportsPreviewQuery();
  const canManageSchool = permissions.has(PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS);

  const counts = {
    approvals: approvals.data?.total ?? 0,
    incidents: incidents.data?.total ?? 0,
    reports: reports.data?.total ?? 0,
  };

  const summary = useSummarySentence(
    [
      counts.approvals > 0
        ? t("principal.home.summary.approvals", { count: counts.approvals })
        : null,
      counts.incidents > 0
        ? t("principal.home.summary.incidents", { count: counts.incidents })
        : null,
      counts.reports > 0 ? t("principal.home.summary.reports", { count: counts.reports }) : null,
    ],
    {
      loading: approvals.isPending || incidents.isPending || reports.isPending,
      failed: approvals.isError || incidents.isError || reports.isError,
    },
  );

  return (
    <ViewOnlyProvider value={viewOnly}>
      <HomeHeader title={t("principal.dashboard.title")} summary={summary}>
        {viewOnly ? <p className="view-only-note">{t("principal.dashboard.viewOnly")}</p> : null}
      </HomeHeader>

      {viewOnly ? null : (
        <>
          <SetupProgressBanner />

          <HomeShortcutGroups
            groups={PRINCIPAL_LINK_GROUPS.map((group) => ({
              key: group.key,
              label: t(`principal.dashboard.groups.${group.key}`),
              links: group.links
                .filter((link) => link.permission === undefined || permissions.has(link.permission))
                .map((link) => ({
                  key: link.key,
                  to: link.to,
                  label: t(link.labelKey ?? `principal.dashboard.links.${link.key}`),
                })),
            }))}
          />
        </>
      )}

      <SchoolStatsSection
        links={
          viewOnly
            ? {}
            : {
                // The user and teacher lists are the admin console's; a principal sees the counts only.
                users: canManageSchool ? "/portal/admin/users" : undefined,
                teachers: canManageSchool ? "/portal/admin/teachers" : undefined,
                students: "/portal/principal/students",
                parents: permissions.has(PERMISSIONS.USER_READ)
                  ? "/portal/principal/parents"
                  : undefined,
              }
        }
      />

      <section className="home-section" aria-labelledby="principal-attention-heading">
        <h2 id="principal-attention-heading" className="home-section-heading">
          {t("principal.home.attentionHeading")}
        </h2>
        <div className="principal-dashboard-grid">
          <OpenDisciplineIncidentsTile />
          <OpenMessageReportsTile />
          <DraftEvaluationsTile />
          {permissions.has(PERMISSIONS.STUDENT_RECORD_READ) ? <MissingRecordsTile /> : null}
        </div>
      </section>

      <section className="home-section" aria-labelledby="principal-activity-heading">
        <h2 id="principal-activity-heading" className="home-section-heading">
          {t("principal.home.activityHeading")}
        </h2>
        <div className="principal-dashboard-grid">
          <AttendanceHeatMapTile />
          <RecentAnnouncementsTile />
          {permissions.has(PERMISSIONS.LICENSE_READ) ? <LicenseTile /> : null}
          {permissions.has(PERMISSIONS.AI_REVENUE_SHARE_READ) ? <StudentAiProgrammeTile /> : null}
        </div>
      </section>
    </ViewOnlyProvider>
  );
}
