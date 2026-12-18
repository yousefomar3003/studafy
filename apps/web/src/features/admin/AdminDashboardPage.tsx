import { PERMISSIONS } from "@studafy/constants";

import { useApprovalQueueQuery } from "../../components/ApprovalQueueBadge";
import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups } from "../../components/home/SummaryStrip";
import { usePermissions } from "../../lib/auth";
import { useTranslation } from "../../lib/i18n";
import { LicenseTile } from "../license/LicenseTile";
import { StudentAiProgrammeTile } from "../license/StudentAiProgrammeTile";
import { PRINCIPAL_LINK_GROUPS } from "../principal/link-groups";
import { SchoolStatsSection } from "../school-stats/SchoolStatsSection";
import { SetupProgressBanner } from "../setup-guide/SetupProgressBanner";

import { useUserStatusCountsQuery } from "./queries";
import { StorageUsageTile } from "./tiles/StorageUsageTile";

import type { Permission } from "@studafy/constants";

import "../../components/dashboard-tile.css";
import "./admin-dashboard.css";

interface AdminLink {
  readonly key: string;
  readonly to: string;
  /**
   * Shown only to a session holding it: the page's own `RequirePermission`, when that is not the
   * admin console's `organization:manageSettings`.
   */
  readonly permission?: Permission;
  /** A translation key outside `adminSchool.dashboard.links`, for links owned by another area. */
  readonly labelKey?: string;
}

// The admin home's shortcuts, sorted into three groups so they fit on one line.
const ADMIN_LINK_GROUPS: readonly { key: string; links: readonly AdminLink[] }[] = [
  {
    key: "people",
    links: [
      { key: "users", to: "/portal/admin/users" },
      { key: "students", to: "/portal/admin/students" },
      // Students with no guardian and parents with no children (features/admin/family-links).
      {
        key: "familyLinks",
        to: "/portal/admin/family-links",
        permission: PERMISSIONS.PARENT_LINK,
      },
      // School-defined records still missing information (features/records).
      {
        key: "missingRecords",
        to: "/portal/admin/records/missing",
        permission: PERMISSIONS.STUDENT_RECORD_READ,
        labelKey: "recordTemplates.links.missing",
      },
      { key: "teachers", to: "/portal/admin/teachers" },
      { key: "importData", to: "/portal/admin/import" },
      // Printing everyone's sign-in slips (features/admin/import/LoginSlipsPage).
      { key: "loginSlips", to: "/portal/admin/login-slips", permission: PERMISSIONS.USER_UPDATE },
    ],
  },
  {
    key: "academics",
    links: [
      { key: "timetable", to: "/portal/admin/timetable" },
      // The school's classes and each one's record. The admin console has no class list of its
      // own: ORG_ADMIN holds principalDashboard:view, so the shared Classes page serves both.
      { key: "classes", to: "/portal/principal/classes" },
      { key: "calendar", to: "/portal/admin/calendar" },
      { key: "announcements", to: "/portal/admin/announcements" },
    ],
  },
  {
    key: "administration",
    links: [
      { key: "settings", to: "/portal/admin/settings" },
      { key: "audit", to: "/portal/admin/audit" },
      { key: "privacy", to: "/portal/admin/privacy" },
      { key: "aiReports", to: "/portal/admin/ai-reports" },
    ],
  },
];

/**
 * Admin home (`/portal/admin`), gated by `organization:manageSettings` (see `RequirePermission`
 * in `app/routes.tsx`) — the same permission `SetupWizardPage` uses, since both are org-admin-only
 * surfaces. Opens with who is signed in, a one-line summary of what needs attention, and the
 * school's statistics (people counts and charts, features/school-stats); the school's storage use
 * follows. Every figure owns its own query and loading/error state, so one failing endpoint never
 * blocks the others from rendering.
 *
 * The admin has no Principal item in the sidebar, so the principal's three shortcut groups
 * (`PRINCIPAL_LINK_GROUPS`) sit beside the admin's own. The principal's "Academics" is named
 * "School year & grades" here, so the row never shows two groups with the same name.
 */
export default function AdminDashboardPage() {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const userCounts = useUserStatusCountsQuery();
  const approvals = useApprovalQueueQuery();

  const invited = userCounts.data?.invited ?? 0;
  const pendingApprovals = approvals.data?.total ?? 0;

  const summary = useSummarySentence(
    [
      pendingApprovals > 0
        ? t("adminSchool.home.summary.approvals", { count: pendingApprovals })
        : null,
      invited > 0 ? t("adminSchool.home.summary.invited", { count: invited }) : null,
    ],
    {
      loading: userCounts.isPending || approvals.isPending,
      failed: userCounts.isError || approvals.isError,
    },
  );

  return (
    <>
      <HomeHeader title={t("adminSchool.dashboard.title")} summary={summary} />

      <SetupProgressBanner />

      <HomeShortcutGroups
        groups={[
          ...ADMIN_LINK_GROUPS.map((group) => ({
            key: group.key,
            label: t(`adminSchool.dashboard.groups.${group.key}`),
            links: group.links
              .filter((link) => !link.permission || permissions.has(link.permission))
              .map(({ key, to, labelKey }) => ({
                key,
                to,
                label: t(labelKey ?? `adminSchool.dashboard.links.${key}`),
              })),
          })),
          ...PRINCIPAL_LINK_GROUPS.map((group) => ({
            key: `principal-${group.key}`,
            label: t(
              group.key === "academics"
                ? "principal.dashboard.groups.schoolYear"
                : `principal.dashboard.groups.${group.key}`,
            ),
            links: group.links
              .filter((link) => !link.permission || permissions.has(link.permission))
              .map(({ key, to, labelKey }) => ({
                key,
                to,
                label: t(labelKey ?? `principal.dashboard.links.${key}`),
              })),
          })),
        ]}
      />

      <SchoolStatsSection
        links={{
          users: "/portal/admin/users",
          students: "/portal/admin/students",
          teachers: "/portal/admin/teachers",
          parents: permissions.has(PERMISSIONS.USER_READ) ? "/portal/principal/parents" : undefined,
        }}
      />

      <section className="home-section" aria-labelledby="admin-account-heading">
        <h2 id="admin-account-heading" className="home-section-heading">
          {t("adminSchool.home.accountHeading")}
        </h2>
        <div className="admin-dashboard-grid">
          <StorageUsageTile />
          {permissions.has(PERMISSIONS.LICENSE_READ) ? <LicenseTile /> : null}
          {permissions.has(PERMISSIONS.AI_REVENUE_SHARE_READ) ? <StudentAiProgrammeTile /> : null}
        </div>
      </section>
    </>
  );
}
