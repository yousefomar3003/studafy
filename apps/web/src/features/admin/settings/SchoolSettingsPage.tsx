import { PERMISSIONS } from "@studafy/constants";
import { Card } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useTranslation } from "../../../lib/i18n";

import { AttendanceAlertsSection } from "./AttendanceAlertsSection";
import { AttendanceModeSection } from "./AttendanceModeSection";
import { ExamStructureSection } from "./ExamStructureSection";
import { InvitationsSection } from "./InvitationsSection";
import { LocaleTimezoneSection } from "./LocaleTimezoneSection";
import { ParentAppSection } from "./ParentAppSection";
import { ProfileSection } from "./ProfileSection";
import { fetchSchoolSettings, SCHOOL_SETTINGS_KEY } from "./queries";
import { SchoolIdentitySection } from "./SchoolIdentitySection";

import "./settings.css";

/**
 * Settings hub (`/portal/admin/settings`), gated by `organization:manageSettings` like the rest of
 * `/portal/admin`. Each section owns its own form and save action against
 * `GET/PATCH /api/schools/current/settings` — one query shared here, since every school-settings
 * section reads and writes the same row — except Profile, which is the signed-in admin's own
 * `PATCH /api/users/{userId}`, School identity, which is `GET/PATCH /api/schools/current/identity`,
 * and Attendance, which is `GET/PUT /api/attendance/settings`.
 */
export default function SchoolSettingsPage() {
  const { t } = useTranslation();
  const permissions = usePermissions();
  const settingsQuery = useQuery({
    queryKey: SCHOOL_SETTINGS_KEY,
    queryFn: fetchSchoolSettings,
  });
  const { hash } = useLocation();
  const settingsLoaded = settingsQuery.isSuccess;

  // A link to one card (the setup guide's `#exam-system`) lands on it. The shell scrolls to the
  // hash when the page mounts, but the cards above grow once the settings load, so land again then.
  useEffect(() => {
    if (!hash) return;
    document
      .getElementById(decodeURIComponent(hash.slice(1)))
      ?.scrollIntoView?.({ block: "start" });
  }, [hash, settingsLoaded]);

  return (
    <>
      <h1>{t("adminSchool.settings.title")}</h1>
      <p>{t("adminSchool.settings.intro")}</p>

      {settingsQuery.isError ? (
        <p className="settings-page__error" role="alert">
          {t("adminSchool.settings.loadError")}
        </p>
      ) : null}

      <div className="settings-page__grid">
        <ProfileSection />
        <SchoolIdentitySection />
        <LocaleTimezoneSection settings={settingsQuery.data} loading={settingsQuery.isPending} />
        {/* Grades, letters and pass marks follow each grade's academic setup. The old school-wide
            grading scheme setting no longer changes anything, so it is not offered here. */}
        <Card as="section" aria-labelledby="settings-grades-note-heading">
          <Card.Header>
            <h2 id="settings-grades-note-heading">{t("adminSchool.settings.gradesNote.title")}</h2>
          </Card.Header>
          <Card.Body>
            <p>{t("adminSchool.settings.gradesNote.body")}</p>
            {permissions.has(PERMISSIONS.ACADEMIC_CONFIG_READ) ? (
              <Link to="/portal/principal/academic-setup">
                {t("adminSchool.settings.gradesNote.link")}
              </Link>
            ) : null}
          </Card.Body>
        </Card>
        <ExamStructureSection settings={settingsQuery.data} loading={settingsQuery.isPending} />
        <AttendanceModeSection />
        <AttendanceAlertsSection settings={settingsQuery.data} loading={settingsQuery.isPending} />
        <ParentAppSection settings={settingsQuery.data} loading={settingsQuery.isPending} />
        <InvitationsSection settings={settingsQuery.data} loading={settingsQuery.isPending} />
        {permissions.has(PERMISSIONS.RECORD_TEMPLATE_MANAGE) ? (
          <Card as="section" aria-label={t("recordTemplates.links.templates")}>
            <Card.Header>
              <h2>{t("recordTemplates.links.templates")}</h2>
              <p className="settings-card__description">
                {t("recordTemplates.links.templatesDescription")}
              </p>
            </Card.Header>
            <Card.Body>
              <Link to="/portal/admin/settings/records">
                {t("recordTemplates.links.openEditor")}
              </Link>
            </Card.Body>
          </Card>
        ) : null}
      </div>
    </>
  );
}
