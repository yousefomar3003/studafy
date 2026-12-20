import { PERMISSIONS } from "@studafy/constants";

import { useApprovalQueueQuery } from "../../components/ApprovalQueueBadge";
import { HomeHeader, useSummarySentence } from "../../components/home/HomeHeader";
import { HomeShortcutGroups } from "../../components/home/SummaryStrip";
import { usePermissions } from "../../lib/auth";
import { useTranslation } from "../../lib/i18n";
import { LicenseTile } from "../license/LicenseTile";
import { StudentAiProgrammeTile } from "../license/StudentAiProgrammeTile";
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
  /** The link's full translation key: the admin's own links and the principal's share this row. */
  readonly labelKey: string;
}

const admin = (key: string) => `adminSchool.dashboard.links.${key}`;
const principal = (key: string) => `principal.dashboard.links.${key}`;

/**
 * The admin home's shortcuts: the admin's own pages and the principal's (the admin has no Principal
 * item in the sidebar), sorted by task into five groups. Each page appears once. Where the admin
 * and principal each have a page of the same name (timetable, calendar, students, missing
 * information), the admin's is linked: it is the one that edits, the principal's only shows.
 */
const ADMIN_LINK_GROUPS: readonly { key: string; links: readonly AdminLink[] }[] = [
  {
    key: "people",
    links: [
      { key: "users", to: "/portal/admin/users", labelKey: admin("users") },
      { key: "teachers", to: "/portal/admin/teachers", labelKey: admin("teachers") },
      { key: "students", to: "/portal/admin/students", labelKey: admin("students") },
      {
        key: "parents",
        to: "/portal/principal/parents",
        permission: PERMISSIONS.USER_READ,
        labelKey: "recordTemplates.links.parents",
      },
      // Students with no guardian and parents with no children (features/admin/family-links).
      {
        key: "familyLinks",
        to: "/portal/admin/family-links",
        permission: PERMISSIONS.PARENT_LINK,
        labelKey: admin("familyLinks"),
      },
      { key: "importData", to: "/portal/admin/import", labelKey: admin("importData") },
      // Printing everyone's sign-in slips (features/admin/import/LoginSlipsPage).
      {
        key: "loginSlips",
        to: "/portal/admin/login-slips",
        permission: PERMISSIONS.USER_UPDATE,
        labelKey: admin("loginSlips"),
      },
    ],
  },
  {
    key: "schoolYear",
    links: [
      {
        key: "years",
        to: "/portal/principal/years",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
        labelKey: principal("years"),
      },
      {
        key: "sections",
        to: "/portal/principal/sections",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
        labelKey: principal("sections"),
      },
      {
        key: "catalog",
        to: "/portal/principal/catalog",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
        labelKey: principal("catalog"),
      },
      // The school's classes and each one's record: ORG_ADMIN holds principalDashboard:view.
      { key: "classes", to: "/portal/principal/classes", labelKey: principal("classes") },
      { key: "timetable", to: "/portal/admin/timetable", labelKey: admin("timetable") },
      {
        key: "examWeeks",
        to: "/portal/principal/exam-weeks",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
        labelKey: principal("examWeeks"),
      },
      {
        key: "academicSetup",
        to: "/portal/principal/academic-setup",
        permission: PERMISSIONS.ACADEMIC_CONFIG_READ,
        labelKey: principal("academicSetup"),
      },
    ],
  },
  {
    key: "progress",
    links: [
      { key: "grades", to: "/portal/principal/grades", labelKey: principal("grades") },
      { key: "attendance", to: "/portal/principal/attendance", labelKey: principal("attendance") },
      { key: "discipline", to: "/portal/principal/discipline", labelKey: principal("discipline") },
      // School-defined student and parent records (features/records).
      {
        key: "recordTemplates",
        to: "/portal/principal/school/records",
        permission: PERMISSIONS.RECORD_TEMPLATE_MANAGE,
        labelKey: "recordTemplates.links.templates",
      },
      {
        key: "missingRecords",
        to: "/portal/admin/records/missing",
        permission: PERMISSIONS.STUDENT_RECORD_READ,
        labelKey: "recordTemplates.links.missing",
      },
    ],
  },
  {
    key: "communication",
    links: [
      { key: "announcements", to: "/portal/admin/announcements", labelKey: admin("announcements") },
      { key: "calendar", to: "/portal/admin/calendar", labelKey: admin("calendar") },
      {
        key: "messageReports",
        to: "/portal/principal/message-reports",
        labelKey: principal("messageReports"),
      },
    ],
  },
  {
    key: "administration",
    links: [
      { key: "settings", to: "/portal/admin/settings", labelKey: admin("settings") },
      { key: "approvals", to: "/portal/approvals", labelKey: principal("approvals") },
      {
        key: "evaluations",
        to: "/portal/principal/evaluations",
        labelKey: principal("evaluations"),
      },
      { key: "audit", to: "/portal/admin/audit", labelKey: admin("audit") },
      { key: "privacy", to: "/portal/admin/privacy", labelKey: admin("privacy") },
      { key: "aiReports", to: "/portal/admin/ai-reports", labelKey: admin("aiReports") },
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
 * The shortcuts (`ADMIN_LINK_GROUPS`) cover the admin's pages and the principal's, each once.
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
        groups={ADMIN_LINK_GROUPS.map((group) => ({
          key: group.key,
          label: t(`adminSchool.dashboard.groups.${group.key}`),
          links: group.links
            .filter((link) => !link.permission || permissions.has(link.permission))
            .map(({ key, to, labelKey }) => ({ key, to, label: t(labelKey) })),
        }))}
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
