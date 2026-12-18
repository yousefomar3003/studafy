import { PERMISSIONS } from "@studafy/constants";

import type { Permission } from "@studafy/constants";

export interface PrincipalLink {
  key: string;
  to: string;
  /** Shown only to sessions holding it (its route is gated on the same one). */
  permission?: Permission;
  /** A translation key outside `principal.dashboard.links`, for links owned by another area. */
  labelKey?: string;
}

/**
 * Every area of the principal's work, sorted into three groups that fit on one line. Shown on the
 * principal's home, and beside the admin's own groups on the admin home (the school admin has no
 * Principal item in the sidebar). Labels are in the `principal` catalog.
 */
export const PRINCIPAL_LINK_GROUPS: readonly { key: string; links: readonly PrincipalLink[] }[] = [
  {
    key: "academics",
    links: [
      { key: "grades", to: "/portal/principal/grades" },
      { key: "timetable", to: "/portal/principal/timetable" },
      { key: "classes", to: "/portal/principal/classes" },
      { key: "calendar", to: "/portal/principal/calendar" },
      {
        key: "sections",
        to: "/portal/principal/sections",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
      },
      {
        key: "years",
        to: "/portal/principal/years",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
      },
      {
        key: "catalog",
        to: "/portal/principal/catalog",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
      },
      {
        key: "examWeeks",
        to: "/portal/principal/exam-weeks",
        permission: PERMISSIONS.TIMETABLE_MANAGE,
      },
      {
        key: "academicSetup",
        to: "/portal/principal/academic-setup",
        permission: PERMISSIONS.ACADEMIC_CONFIG_READ,
      },
    ],
  },
  {
    key: "studentsFamilies",
    links: [
      { key: "students", to: "/portal/principal/students" },
      { key: "attendance", to: "/portal/principal/attendance" },
      { key: "discipline", to: "/portal/principal/discipline" },
      {
        key: "parents",
        to: "/portal/principal/parents",
        permission: PERMISSIONS.USER_READ,
        labelKey: "recordTemplates.links.parents",
      },
      // School-defined student and parent records (features/records).
      {
        key: "recordTemplates",
        to: "/portal/principal/school/records",
        permission: PERMISSIONS.RECORD_TEMPLATE_MANAGE,
        labelKey: "recordTemplates.links.templates",
      },
      {
        key: "missingRecords",
        to: "/portal/principal/records/missing",
        permission: PERMISSIONS.STUDENT_RECORD_READ,
        labelKey: "recordTemplates.links.missing",
      },
    ],
  },
  {
    key: "oversight",
    links: [
      { key: "approvals", to: "/portal/approvals" },
      { key: "evaluations", to: "/portal/principal/evaluations" },
      { key: "messageReports", to: "/portal/principal/message-reports" },
      { key: "announcements", to: "/portal/admin/announcements" },
    ],
  },
];
