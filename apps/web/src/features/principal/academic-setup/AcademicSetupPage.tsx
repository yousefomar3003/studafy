import { PERMISSIONS } from "@studafy/constants";
import { Select } from "@studafy/ui";
import { NavLink, Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";

import { ShortcutGroupList } from "../../../components/home/SummaryStrip";
import { usePermissions } from "../../../lib/auth";
import { useLocalizedName, useTranslation } from "../../../lib/i18n";
import { pickCurrentYear, useAcademicYears } from "../school/queries";

import { ApprovalsTab } from "./ApprovalsTab";
import { CertificateView } from "./CertificateView";
import { YearStatusBadge } from "./components";
import { SETUP_BASE } from "./context";
import { CoordinatorsTab } from "./CoordinatorsTab";
import { EquivalencyTab } from "./EquivalencyTab";
import { ExamEntriesTab } from "./ExamEntriesTab";
import { ExternalExamsTab } from "./ExternalExamsTab";
import { GraduationRequirementsTab } from "./GraduationRequirementsTab";
import { LearningOutcomesTab } from "./LearningOutcomesTab";
import { MarksImportTab } from "./MarksImportTab";
import { MinistryExportTab } from "./MinistryExportTab";
import { MultiYearTab } from "./MultiYearTab";
import { OverviewTab } from "./OverviewTab";
import { PlansTab } from "./PlansTab";
import { useGradingOverview } from "./queries";
import { RemedialPlansTab } from "./RemedialPlansTab";
import { ReportCardsTab } from "./ReportCardsTab";
import { ResultsTab } from "./ResultsTab";
import { ScalesTab } from "./ScalesTab";
import { SectionsTab } from "./SectionsTab";
import { SubjectsTab } from "./SubjectsTab";
import { TopStudentsTab } from "./TopStudentsTab";

import type { SetupContext } from "./context";

import "../school/principal-school.css";
import "./academic-setup.css";

interface TabDef {
  path: string;
  key: string;
  show: (ctx: SetupContext) => boolean;
}

/**
 * The sections after Overview, sorted into three menus so the row fits on one line (the same
 * grouped buttons as the principal home). A group whose sections are all hidden is not shown.
 */
const TAB_GROUPS: readonly { key: string; tabs: readonly TabDef[] }[] = [
  {
    key: "setup",
    tabs: [
      { path: "subjects", key: "subjects", show: () => true },
      { path: "sections", key: "sections", show: () => true },
      { path: "scales", key: "scales", show: () => true },
      { path: "coordinators", key: "coordinators", show: () => true },
      { path: "learning-outcomes", key: "outcomes", show: () => true },
      { path: "plans", key: "plans", show: () => true },
    ],
  },
  {
    key: "marks",
    tabs: [
      { path: "approvals", key: "approvals", show: (ctx) => ctx.can.review },
      { path: "import-marks", key: "importMarks", show: (ctx) => ctx.can.enterMarks },
      { path: "results", key: "results", show: (ctx) => ctx.can.finalize || ctx.can.certify },
      {
        path: "report-cards",
        key: "reportCards",
        show: (ctx) => ctx.can.manage || ctx.can.reportNotes,
      },
      { path: "top-students", key: "topStudents", show: (ctx) => ctx.can.finalize },
      {
        path: "remedial-plans",
        key: "remedialPlans",
        show: (ctx) => ctx.can.manage || ctx.can.finalize,
      },
      { path: "ministry-export", key: "ministryExport", show: (ctx) => ctx.can.finalize },
    ],
  },
  {
    key: "exams",
    tabs: [
      { path: "external-exams", key: "externalExams", show: () => true },
      { path: "exam-entries", key: "examEntries", show: (ctx) => ctx.can.manage },
      { path: "graduation-requirements", key: "graduation", show: () => true },
      { path: "multi-year-results", key: "multiYear", show: () => true },
      { path: "tawjihi-equivalency", key: "equivalency", show: () => true },
    ],
  },
];

/**
 * Academic setup (`/portal/principal/academic-setup/*`), gated on `academicConfig:read`: one
 * academic year's grading configuration from first set-up to certificates. The year is picked once
 * here (and kept in `?year=` across the tabs); each tab is its own screen, reached from Overview
 * or one of three menus (set-up, marks & results, exams & graduation):
 *
 * - overview — readiness counts, publish/finalize/archive, issues, the guided checklist, copy a year;
 * - subjects — per grade: grade policies and the default subjects every section inherits;
 * - sections — what each section inherits, overrides or excludes, its teachers and electives;
 * - scales — the year's grading scales;
 * - external exams — the school's SAT, IELTS, IGCSE finals... (not tied to the year);
 * - exam entries — sessions of those exams and the students entered for them: candidate numbers,
 *   withdrawals and the list for the exam board (leadership);
 * - graduation requirements — the credits, subjects, GPA and exams a diploma needs, a check
 *   against a student and the students of a grade not on track (not tied to the year);
 * - multi-year results — a result weighted across grade levels (grade 11 40% + grade 12 60%);
 * - tawjihi equivalency — the school's rules for ESTIMATING a Tawjihi-equivalent percentage from
 *   IGCSE / A Level, IB or American records, and a grade's estimates with a CSV export;
 * - coordinators — who coordinates which subject this year, and for which grades;
 * - remedial plans — the year's plans for struggling students (written by teachers in the app) by
 *   grade, subject, status and overdue review, with follow-up notes (leadership);
 * - learning outcomes — the outcomes catalogue, the achievement scale and plan due dates;
 * - plans — lesson and term plan coverage per term, and the plans awaiting review;
 * - approvals — submitted mark sheets and teacher-proposed assessments;
 * - import marks — a section subject's marks from the Excel template, previewed then saved as if
 *   typed (grade:update holders: the school admin, data-entry staff);
 * - results — preview, finalize, correct, and certificates; `certificates/:id` prints one.
 * - top students — a grade's best places by class rank for a term or the year (leadership).
 * - ministry export — templates in a ministry's columns and codes, and a preview and download of
 *   the year's finalized results in that format (leadership).
 * - report cards — which sections report cards show, and the comments, conduct ratings and
 *   principal's comments written before a term or year is finalized.
 *
 * Writes are gated per permission (manage, review, finalize, certify) as well as by the API.
 */
export default function AcademicSetupPage() {
  const { t } = useTranslation();
  const localName = useLocalizedName();
  const permissions = usePermissions();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const years = useAcademicYears();
  const yearList = years.data ?? [];
  const year = yearList.find((y) => y.id === params.get("year")) ?? pickCurrentYear(yearList);
  const overview = useGradingOverview(year?.id);
  const status = overview.data?.year.grading_config_status;
  const printing = location.pathname.includes("/certificates/");

  const ctx: SetupContext | null = year
    ? {
        year,
        years: yearList,
        overview: overview.data,
        status,
        configEditable: status === "draft" || status === "active",
        can: {
          manage: permissions.has(PERMISSIONS.ACADEMIC_CONFIG_MANAGE),
          finalize: permissions.has(PERMISSIONS.RESULT_FINALIZE),
          certify: permissions.has(PERMISSIONS.ACADEMIC_CERTIFICATE_ISSUE),
          review: permissions.has(PERMISSIONS.APPROVAL_REVIEW),
          reportNotes:
            permissions.has(PERMISSIONS.GRADE_UPDATE) ||
            permissions.has(PERMISSIONS.RESULT_FINALIZE),
          enterMarks: permissions.has(PERMISSIONS.GRADE_UPDATE),
        },
        search: `?year=${year.id}`,
      }
    : null;

  return (
    <>
      {printing ? null : (
        <>
          <div className="principal-school__header">
            <h1>{t("academicGrading.title")}</h1>
            {status ? <YearStatusBadge status={status} /> : null}
          </div>
          <p>{t("academicGrading.description")}</p>
          <div className="principal-school__filters">
            <Select
              label={t("academicGrading.yearLabel")}
              options={yearList.map((candidate) => ({
                value: candidate.id,
                label: localName(candidate.name, candidate.name_ar),
              }))}
              value={year?.id}
              onChange={(id) => setParams({ year: id })}
              placeholder={t("academicGrading.noYears")}
              disabled={yearList.length === 0}
            />
          </div>
          {ctx ? (
            <nav className="ag-nav" aria-label={t("academicGrading.tabs.label")}>
              <ShortcutGroupList
                groups={TAB_GROUPS.map((group) => ({
                  key: `academic-setup-${group.key}`,
                  label: t(`academicGrading.tabs.groups.${group.key}`),
                  links: group.tabs
                    .filter((tab) => tab.show(ctx))
                    .map((tab) => ({
                      key: tab.key,
                      to: `${SETUP_BASE}/${tab.path}${ctx.search}`,
                      label: t(`academicGrading.tabs.${tab.key}`),
                    })),
                }))}
                leading={
                  <NavLink
                    to={`${SETUP_BASE}${ctx.search}`}
                    end
                    className="home-shortcut-group__trigger"
                  >
                    {t("academicGrading.tabs.overview")}
                  </NavLink>
                }
              />
            </nav>
          ) : null}
        </>
      )}

      {years.isPending ? (
        <p className="ag-muted" role="status">
          {t("academicGrading.common.loading")}
        </p>
      ) : years.isError ? (
        <p className="ag-error" role="alert">
          {t("academicGrading.yearsError")}
        </p>
      ) : !ctx ? (
        <p className="ag-muted">{t("academicGrading.noYearsHint")}</p>
      ) : overview.isError && !printing ? (
        <p className="ag-error" role="alert">
          {t("academicGrading.overviewError")}
        </p>
      ) : (
        <Routes>
          <Route index element={<OverviewTab ctx={ctx} />} />
          <Route path="subjects" element={<SubjectsTab ctx={ctx} />} />
          <Route path="sections" element={<SectionsTab ctx={ctx} />} />
          <Route path="scales" element={<ScalesTab ctx={ctx} />} />
          <Route path="external-exams" element={<ExternalExamsTab ctx={ctx} />} />
          {ctx.can.manage ? (
            <Route path="exam-entries" element={<ExamEntriesTab ctx={ctx} />} />
          ) : null}
          <Route path="graduation-requirements" element={<GraduationRequirementsTab ctx={ctx} />} />
          <Route path="multi-year-results" element={<MultiYearTab ctx={ctx} />} />
          <Route path="tawjihi-equivalency" element={<EquivalencyTab ctx={ctx} />} />
          <Route path="coordinators" element={<CoordinatorsTab ctx={ctx} />} />
          {ctx.can.manage || ctx.can.finalize ? (
            <Route path="remedial-plans" element={<RemedialPlansTab ctx={ctx} />} />
          ) : null}
          <Route path="learning-outcomes" element={<LearningOutcomesTab ctx={ctx} />} />
          <Route path="plans" element={<PlansTab ctx={ctx} />} />
          {ctx.can.review ? <Route path="approvals" element={<ApprovalsTab ctx={ctx} />} /> : null}
          {ctx.can.enterMarks ? (
            <Route path="import-marks" element={<MarksImportTab ctx={ctx} />} />
          ) : null}
          {ctx.can.finalize || ctx.can.certify ? (
            <Route path="results" element={<ResultsTab ctx={ctx} />} />
          ) : null}
          {ctx.can.finalize ? (
            <Route path="top-students" element={<TopStudentsTab ctx={ctx} />} />
          ) : null}
          {ctx.can.finalize ? (
            <Route path="ministry-export" element={<MinistryExportTab ctx={ctx} />} />
          ) : null}
          {ctx.can.manage || ctx.can.reportNotes ? (
            <Route path="report-cards" element={<ReportCardsTab ctx={ctx} />} />
          ) : null}
          <Route path="certificates/:certificateId" element={<CertificateView ctx={ctx} />} />
          <Route path="*" element={<Navigate to={`${SETUP_BASE}${ctx.search}`} replace />} />
        </Routes>
      )}
    </>
  );
}
