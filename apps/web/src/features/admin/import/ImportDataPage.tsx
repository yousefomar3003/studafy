import { PERMISSIONS } from "@studafy/constants";
import { Link } from "react-router-dom";

import { usePermissions } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";

import type { Permission } from "@studafy/constants";

import "./import-data.css";

interface Step {
  key: "structure" | "setup" | "students" | "teachers";
  to: string;
  /** Hidden when the admin lacks this permission (the page behind it would refuse them). */
  permission?: Permission;
}

const STEPS: readonly Step[] = [
  // Teachers first: the structure file's "teaching" sheet names teachers by employee number or
  // email, and a row naming a teacher Studafy does not have yet is refused (structure-plan.ts).
  {
    key: "teachers",
    to: "/portal/admin/teachers/import",
    permission: PERMISSIONS.TEACHER_CREATE,
  },
  {
    key: "structure",
    to: "/portal/admin/import/structure",
    permission: PERMISSIONS.STUDENT_IMPORT,
  },
  { key: "setup", to: "/portal/principal/sections", permission: PERMISSIONS.TIMETABLE_MANAGE },
  { key: "students", to: "/portal/admin/students/import" },
];

/**
 * "Import data" (`/portal/admin/import`): the one place a school starts from to bring its people
 * onto Studafy, in the order that works -- teachers first (the structure file's teaching sheet
 * names them), then the school structure from Excel (grades, sections, subjects, who teaches what)
 * or grades and sections by hand (so students land in their class), then students with their
 * parents from the Excel template. Login slips
 * are a section of their own (`/portal/admin/login-slips`). Each step is a card that links to the page that does it; past imports
 * sit in the header, out of the way of the steps. The same steps are on the school admin's setup
 * guide checklist (`/portal/setup`), which the intro links back to.
 */
export default function ImportDataPage() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const permissions = usePermissions();
  const steps = STEPS.filter((step) => !step.permission || permissions.has(step.permission));

  return (
    <div className="import-data">
      <header className="import-data__header">
        <div className="import-data__heading">
          <h1>{t("adminPeople.importData.title")}</h1>
          <p className="import-data__intro">{t("adminPeople.importData.intro")}</p>
          {permissions.has(PERMISSIONS.SETUP_GUIDE_USE) ? (
            <p className="import-data__intro import-data__guide">
              {t("adminPeople.importData.setupGuide.body")}{" "}
              <Link to="/portal/setup">{t("adminPeople.importData.setupGuide.link")}</Link>
            </p>
          ) : null}
        </div>
        <Link className="import-data__button" to="/portal/admin/students/imports">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path
              d="M8 4.5V8l2.5 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t("adminPeople.importData.history")}
        </Link>
      </header>

      <ol className="import-data__steps">
        {steps.map((step, index) => (
          <li key={step.key} className="import-data__step">
            <section className="import-data__card" aria-labelledby={`import-step-${step.key}`}>
              <span className="import-data__number" aria-hidden="true">
                {formatNumber(index + 1)}
              </span>
              <h2 id={`import-step-${step.key}`} className="import-data__step-title">
                {t(`adminPeople.importData.steps.${step.key}.title`)}
              </h2>
              <p className="import-data__step-body">
                {t(`adminPeople.importData.steps.${step.key}.body`)}
              </p>
              <Link className="import-data__step-link" to={step.to}>
                {t(`adminPeople.importData.steps.${step.key}.action`)}
                <span className="import-data__arrow" aria-hidden="true">
                  →
                </span>
              </Link>
            </section>
          </li>
        ))}
      </ol>
    </div>
  );
}
