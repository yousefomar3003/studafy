import { PERMISSIONS } from "@studafy/constants";
import { lazy } from "react";
import { Navigate } from "react-router-dom";

import { RouteError } from "../components/RouteError";
import { DeletionPendingGate } from "../features/account/privacy/DeletionPendingGate";
import { familiesAreaRedirects } from "../features/finance/families/area";
import { FinanceViewOnly } from "../features/finance/FinanceViewOnly";
import { AccountLayout } from "../layouts/AccountLayout";
import { HelpLayout } from "../layouts/HelpLayout";
import { MarketingLayout } from "../layouts/MarketingLayout";
import { OnboardingLayout } from "../layouts/OnboardingLayout";
import { PortalLayout } from "../layouts/PortalLayout";
import { RootLayout } from "../layouts/RootLayout";
import { SetupWizardLayout } from "../layouts/SetupWizardLayout";
import { RequireAuth, RequirePermission } from "../lib/auth";
import { loadCatalogAreas } from "../lib/i18n";
import HomePage from "../routes/marketing/HomePage";

import type { CatalogArea } from "../lib/i18n";
import type { ComponentType } from "react";
import type { RouteObject } from "react-router-dom";

// Secondary route groups are code-split so the initial (marketing) route stays small.
// Translation catalogs each route group needs beyond the bundled shell (see lib/i18n/catalog-loader).
const ADMIN_CATALOGS: readonly CatalogArea[] = ["adminPeople", "adminSchool"];
const PRINCIPAL_CATALOGS: readonly CatalogArea[] = ["principal"];
// The attendance office reuses the principal's term picker, correction modal and reports view, so it
// loads their strings alongside its own.
const ATTENDANCE_OFFICE_CATALOGS: readonly CatalogArea[] = ["attendanceOffice", "principal"];
// The license console (platformLicensing) is part of every console page: the nav and the school page
// use its strings.
const PLATFORM_CATALOGS: readonly CatalogArea[] = ["platform", "platformLicensing"];
const FINANCE_CATALOGS: readonly CatalogArea[] = ["finance", "financeReports"];
// Payroll keeps its strings in its own area; its pages also use finance's shared ones (Excel export).
const PAYROLL_CATALOGS: readonly CatalogArea[] = [...FINANCE_CATALOGS, "payroll"];
// Bank accounts, reconciliation and petty cash add their own strings to the finance ones.
const BANKING_CATALOGS: readonly CatalogArea[] = [...FINANCE_CATALOGS, "financeBanking"];
// The school's license pages; the admin and principal dashboards also load it for their license tile.
const LICENSE_CATALOGS: readonly CatalogArea[] = ["schoolLicense"];
const ONBOARDING_CATALOGS: readonly CatalogArea[] = ["onboarding"];
const SETUP_GUIDE_CATALOGS: readonly CatalogArea[] = ["setupGuide"];

/**
 * `React.lazy` that also fetches the page's translation catalogs for the active language, in
 * parallel with its code chunk, so the page never renders before its strings exist.
 */
function lazyWithCatalogs<T extends ComponentType>(
  areas: readonly CatalogArea[],
  importPage: () => Promise<{ default: T }>,
) {
  return lazy(() => Promise.all([importPage(), loadCatalogAreas(areas)]).then(([page]) => page));
}

// The marketing pages' copy (and the home page demos') is its own catalog area, so it stays out of
// the English shell every public page downloads, sign-in included (lighthouserc.json's budgets).
const MARKETING_CATALOGS: readonly CatalogArea[] = ["marketingPages"];
const FeaturesPage = lazyWithCatalogs(
  MARKETING_CATALOGS,
  () => import("../routes/marketing/FeaturesPage"),
);
const PricingPage = lazyWithCatalogs(
  MARKETING_CATALOGS,
  () => import("../routes/marketing/PricingPage"),
);
const AboutPage = lazyWithCatalogs(
  MARKETING_CATALOGS,
  () => import("../routes/marketing/AboutPage"),
);
const AuthLoginPage = lazy(() => import("../routes/auth/LoginPage"));
const AuthCallbackPage = lazy(() => import("../routes/auth/CallbackPage"));
const AuthErrorPage = lazy(() => import("../routes/auth/ErrorPage"));
const InvitePage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/invite/InvitePage"),
);
const InviteCompletePage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/invite/InviteCompletePage"),
);
const OnboardingPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/onboarding/OnboardingPage"),
);
const SignupPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/signup/SignupPage"),
);
const ApplyPage = lazyWithCatalogs(ONBOARDING_CATALOGS, () => import("../routes/signup/ApplyPage"));
const SetupWizardPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/onboarding-setup/SetupWizardPage"),
);
// Its strings live in the shell catalog (`globalSearch`), like the palette's.
const SearchResultsPage = lazy(() => import("../features/search/SearchResultsPage"));
const PortalPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/portal/PortalPage"),
);
const AdminDashboardPage = lazyWithCatalogs(
  // The principal's shortcut groups sit on the admin home too (features/principal/link-groups).
  [...ADMIN_CATALOGS, ...PRINCIPAL_CATALOGS, ...LICENSE_CATALOGS, "recordTemplates", "schoolStats"],
  () => import("../features/admin/AdminDashboardPage"),
);
const UsersListPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "records"],
  () => import("../features/admin/users/UsersListPage"),
);
const StaffAccountsPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/staff/StaffAccountsPage"),
);
const SchoolMembersPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/members/SchoolMembersPage"),
);
// Custom lists (docs/modules/custom-lists.md): one top-level area for every staff role that may use
// lists, each list narrowed to its audience by the API. "records" carries the shared field inputs.
const LISTS_CATALOGS: readonly CatalogArea[] = ["customLists", "records"];
const CustomListsPage = lazyWithCatalogs(
  LISTS_CATALOGS,
  () => import("../features/custom-lists/CustomListsPage"),
);
const CustomListPage = lazyWithCatalogs(
  LISTS_CATALOGS,
  () => import("../features/custom-lists/CustomListPage"),
);
const CustomListImportPage = lazyWithCatalogs(
  LISTS_CATALOGS,
  () => import("../features/custom-lists/CustomListImportPage"),
);
const StudentsListPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "records"],
  () => import("../features/admin/students/StudentsListPage"),
);
const StudentProfilePage = lazyWithCatalogs(
  // "finance": the financial hold badge (000289) for readers of the student's billing.
  [...ADMIN_CATALOGS, "records", "finance"],
  () => import("../features/admin/students/StudentProfilePage"),
);
const AdminParentRecordsPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "records"],
  () => import("../features/records/AdminParentRecordsPage"),
);
// Staff and class records: one page each, mounted by both the admin and the principal portal.
const StaffRecordPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "records"],
  () => import("../features/records/StaffRecordPage"),
);
const ClassRecordPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "records"],
  () => import("../features/records/ClassRecordPage"),
);
const ImportStudentsPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/students/ImportStudentsPage"),
);
const ImportDataPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/import/ImportDataPage"),
);
const StructureImportPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/import/structure/StructureImportPage"),
);
const StructureImportHistoryPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/import/structure/StructureImportHistoryPage"),
);
const StructureImportDetailPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/import/structure/StructureImportDetailPage"),
);
const LoginSlipsPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/import/LoginSlipsPage"),
);
const ImportHistoryPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/students/imports/ImportHistoryPage"),
);
const ImportDetailPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "recordTemplates"],
  () => import("../features/admin/students/imports/ImportDetailPage"),
);
const TimetableBuilderPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/timetable/TimetableBuilderPage"),
);
const SchoolSettingsPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "recordTemplates"],
  () => import("../features/admin/settings/SchoolSettingsPage"),
);
const TeachersPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/teachers/TeachersPage"),
);
const TeachersImportPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/teachers/TeachersImportPage"),
);
// Shows finance's unlinked lists (features/finance/unlinked), with their finance strings.
const FamilyLinksPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, "finance"],
  () => import("../features/admin/family-links/FamilyLinksPage"),
);
const AiReportsListPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/ai-reports/AiReportsListPage"),
);
const AiReportDetailPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/ai-reports/AiReportDetailPage"),
);
const PrivacyRequestsPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/privacy/PrivacyRequestsPage"),
);
const AuditLogExplorerPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/audit/AuditLogExplorerPage"),
);
const AnnouncementsPage = lazyWithCatalogs(
  ADMIN_CATALOGS,
  () => import("../features/admin/announcements/AnnouncementsPage"),
);
// The principal's `SchoolCalendarPage`, reused for the school admin; its strings live in the
// principal catalog.
const AdminSchoolCalendarPage = lazyWithCatalogs(
  [...ADMIN_CATALOGS, ...PRINCIPAL_CATALOGS],
  () => import("../features/principal/calendar/SchoolCalendarPage"),
);
const PlatformOverviewPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/PlatformOverviewPage"),
);
const PlatformApplicationsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ApplicationsPage"),
);
const PlatformApplicationDetailPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ApplicationDetailPage"),
);
const PlatformSchoolsListPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/SchoolsListPage"),
);
// SchoolStorageCard formats sizes with the school licence's storage units (schoolLicense catalog).
const PlatformSchoolDetailPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/SchoolDetailPage"),
);
const PlatformAnnouncementsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ops/AnnouncementsPage"),
);
const PlatformActivityPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ops/ActivityPage"),
);
const PlatformHealthPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ops/HealthPage"),
);
const PlatformFlagsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ops/FlagsPage"),
);
const PlatformPlansPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/PlansPage"),
);
const PlatformSettingsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/PlatformSettingsPage"),
);
const PlatformFinancePage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/PlatformFinancePage"),
);
const PlatformAiUsagePage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/AiUsagePage"),
);
const PlatformImportSignalsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/ImportSignalsPage"),
);
const PlatformInquiriesPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/InquiriesPage"),
);
const PlatformUserLookupPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/UserLookupPage"),
);
const PlatformUserSupportPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/UserSupportPage"),
);
const PlatformRefundsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/RefundsPage"),
);
const PlatformFeaturesPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/FeaturesPage"),
);
const PlatformTiersPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/TiersPage"),
);
const PlatformPricingPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/PricingSettingsPage"),
);
const PlatformAiProgrammePage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/AiProgrammePage"),
);
// The programme's dashboards share the school licence catalog's `programme` strings.
const PlatformAiProgrammeSchoolsPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/AiProgrammeSchoolsPage"),
);
const PlatformAiProgrammeStatementsPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/AiProgrammeStatementsPage"),
);
const PlatformAiProgrammeStatementPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/AiProgrammeStatementPage"),
);
const PlatformAiProgrammeSchoolPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/AiProgrammeSchoolPage"),
);
// The quote calculator and the invoice page render the school licence's payment schedule and year
// totals (features/license), whose strings are in the schoolLicense catalog.
const PlatformQuotesPage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/CalculatorPage"),
);
const PlatformLicensesPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/LicensesPage"),
);
const PlatformPaymentsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/licensing/PaymentsPage"),
);
const PlatformManualGrantsPage = lazyWithCatalogs(
  PLATFORM_CATALOGS,
  () => import("../features/platform/grants/ManualGrantsPage"),
);
const PlatformInvoicePage = lazyWithCatalogs(
  [...PLATFORM_CATALOGS, "schoolLicense"],
  () => import("../features/platform/licensing/InvoicePage"),
);
const PrincipalDashboardPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, ...LICENSE_CATALOGS, "recordTemplates", "schoolStats"],
  () => import("../features/principal/PrincipalDashboardPage"),
);
const LicensePage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/LicensePage"),
);
const LicenseSeatsPage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/SeatsPage"),
);
const LicenseStudentAiPage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/StudentAiPage"),
);
const LicenseStudentAiResultsPage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/StudentAiResultsPage"),
);
const LicenseQuotesPage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/QuotesPage"),
);
const LicenseQuotePage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/QuoteDetailPage"),
);
const LicenseInvoicesPage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/InvoicesPage"),
);
const LicenseInvoicePage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/InvoiceDetailPage"),
);
const LicenseStoragePage = lazyWithCatalogs(
  LICENSE_CATALOGS,
  () => import("../features/license/StoragePage"),
);
const PrincipalGradesPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/grades/PrincipalGradesPage"),
);
const SchoolCalendarPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/calendar/SchoolCalendarPage"),
);
// Also loads the admin catalog: the page renders the shared admin `TimetableWorkspace`.
const PrincipalTimetablePage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, ...ADMIN_CATALOGS],
  () => import("../features/principal/timetable/PrincipalTimetablePage"),
);
const PrincipalClassesPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/classes/PrincipalClassesPage"),
);
const GradesSectionsPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/sections/GradesSectionsPage"),
);
const SubjectsCoursesPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/catalog/SubjectsCoursesPage"),
);
const PromotionPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/promotion/PromotionPage"),
);
const SchoolYearsPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/years/SchoolYearsPage"),
);
// Exam weeks reuses academic setup's blocks and their strings (academicGrading).
const ExamWeeksPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "academicGrading", "examWeeks"],
  () => import("../features/principal/exam-weeks/ExamWeeksPage"),
);
// Loads the principal catalog too: it names sections the way the grades & sections page does.
const AcademicSetupPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "academicGrading"],
  () => import("../features/principal/academic-setup/AcademicSetupPage"),
);
// School-defined student and parent records: the template editor and the missing-information
// list, one component each, mounted by both the admin and the principal portal.
const RecordTemplatesPage = lazyWithCatalogs(
  ["recordTemplates"],
  () => import("../features/records/templates/RecordTemplatesPage"),
);
const MissingInformationPage = lazyWithCatalogs(
  ["recordTemplates"],
  () => import("../features/records/missing/MissingInformationPage"),
);
const PrincipalStudentsPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/students/PrincipalStudentsPage"),
);
// The principal's student and parent pages mount the shared records panel, so they load its strings.
// Loads academicGrading too: the overview names a result's outcome the way the results tab does.
const PrincipalStudentPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "records", "academicGrading"],
  () => import("../features/principal/students/PrincipalStudentPage"),
);
// A student's transcript, printable. Uses the certificate strings and layout from academicGrading.
const PrincipalTranscriptPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "academicGrading"],
  () => import("../features/principal/students/transcripts/TranscriptPage"),
);
const ParentDirectoryPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "records"],
  () => import("../features/records/parents/ParentDirectoryPage"),
);
const PrincipalParentPage = lazyWithCatalogs(
  [...PRINCIPAL_CATALOGS, "records"],
  () => import("../features/principal/students/PrincipalParentPage"),
);
const IncidentListPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/discipline/IncidentListPage"),
);
const IncidentDetailPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/discipline/IncidentDetailPage"),
);
const MessageReportListPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/message-reports/MessageReportListPage"),
);
const MessageReportDetailPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/message-reports/MessageReportDetailPage"),
);
const AttendanceDashboardView = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/attendance/views/AttendanceDashboardView"),
);
const EvaluationListPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/evaluations/EvaluationListPage"),
);
const EvaluationDetailPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/evaluations/EvaluationDetailPage"),
);
const CriteriaTemplatesPage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/evaluations/CriteriaTemplatesPage"),
);
const AttendanceOfficePage = lazyWithCatalogs(
  ATTENDANCE_OFFICE_CATALOGS,
  () => import("../features/attendance-office/AttendanceOfficePage"),
);
const AttendanceRegisterPage = lazyWithCatalogs(
  ATTENDANCE_OFFICE_CATALOGS,
  () => import("../features/attendance-office/RegisterPage"),
);
const AttendanceSectionRegisterPage = lazyWithCatalogs(
  ATTENDANCE_OFFICE_CATALOGS,
  () => import("../features/attendance-office/SectionRegisterPage"),
);
const StudentAttendancePage = lazyWithCatalogs(
  ATTENDANCE_OFFICE_CATALOGS,
  () => import("../features/attendance-office/StudentAttendancePage"),
);
const AttendanceOfficeReportsPage = lazyWithCatalogs(
  ATTENDANCE_OFFICE_CATALOGS,
  () => import("../features/principal/attendance/views/AttendanceDashboardView"),
);
const ApprovalQueuePage = lazyWithCatalogs(
  PRINCIPAL_CATALOGS,
  () => import("../features/principal/approvals/ApprovalQueuePage"),
);
const NotificationInboxPage = lazy(() => import("../features/notifications/NotificationInboxPage"));
// Its strings live in the shell catalog (`settings`), loaded with the portal itself.
const SettingsPage = lazy(() => import("../features/settings/SettingsPage"));
const NotificationPreferencesPage = lazy(
  () => import("../features/notifications/NotificationPreferencesPage"),
);
// The finance statistics reuse the home statistics' filter and chart strings.
const FinanceDashboardPage = lazyWithCatalogs(
  [...FINANCE_CATALOGS, "schoolStats"],
  () => import("../features/finance/FinanceDashboardPage"),
);
const OverdueFamiliesPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/overdue/OverdueFamiliesPage"),
);
const FeeStructureBuilderPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/fees/FeeStructureBuilderPage"),
);
const InvoiceListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/invoices/InvoiceListPage"),
);
const InvoiceDetailPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/invoices/InvoiceDetailPage"),
);
const InvoiceBatchPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/invoices/InvoiceBatchPage"),
);
const InvoiceBatchHistoryPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/invoices/InvoiceBatchHistoryPage"),
);
const InvoiceBatchDetailPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/invoices/InvoiceBatchDetailPage"),
);
const StudentFinancePage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/students/StudentFinancePage"),
);
const FinanceStudentsListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/students/StudentsListPage"),
);
const TaxSettingsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/settings/TaxSettingsPage"),
);
const FinancialHoldSettingsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/settings/FinancialHoldSettingsPage"),
);
const OpeningBalancesPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/opening-balances/OpeningBalancesPage"),
);
const LateFeeSettingsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/late-fees/LateFeeSettingsPage"),
);
const LateFeesPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/late-fees/LateFeesPage"),
);
const EInvoicingSettingsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/einvoicing/EInvoicingSettingsPage"),
);
const EInvoicesPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/einvoicing/EInvoicesPage"),
);
const StudentAiEarningsPage = lazyWithCatalogs(
  [...FINANCE_CATALOGS, "schoolLicense"],
  () => import("../features/finance/student-ai/StudentAiEarningsPage"),
);
const StudentAiBillingPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/settings/StudentAiBillingPage"),
);
const FamiliesListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/families/FamiliesListPage"),
);
const FamilyDetailPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/families/FamilyDetailPage"),
);
// The link-children picker on this page is the admin one, with its adminPeople strings.
const UnlinkedPage = lazyWithCatalogs(
  [...FINANCE_CATALOGS, "adminPeople"],
  () => import("../features/finance/unlinked/UnlinkedPage"),
);
const RecordFamilyPaymentPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/families/RecordFamilyPaymentPage"),
);
const PaymentsListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/payments/PaymentsListPage"),
);
const RecordPaymentPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/payments/RecordPaymentPage"),
);
const RefundsListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/adjustments/RefundsListPage"),
);
const RefundDetailPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/adjustments/RefundDetailPage"),
);
const NewRefundPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/adjustments/NewRefundPage"),
);
const ScholarshipsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/adjustments/ScholarshipsPage"),
);
const ReportsCenterPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/reports/ReportsCenterPage"),
);
const BudgetsPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/budgets/BudgetsPage"),
);
const ExpenseListPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/expenses/ExpenseListPage"),
);
const NewExpensePage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/expenses/NewExpensePage"),
);
const ExpenseDetailPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/expenses/ExpenseDetailPage"),
);
const SuppliersPage = lazyWithCatalogs(
  FINANCE_CATALOGS,
  () => import("../features/finance/suppliers/SuppliersPage"),
);
const BankAccountsPage = lazyWithCatalogs(
  BANKING_CATALOGS,
  () => import("../features/finance/banking/BankAccountsPage"),
);
const StatementImportPage = lazyWithCatalogs(
  BANKING_CATALOGS,
  () => import("../features/finance/banking/StatementImportPage"),
);
const ReconciliationPage = lazyWithCatalogs(
  BANKING_CATALOGS,
  () => import("../features/finance/banking/ReconciliationPage"),
);
const PettyCashPage = lazyWithCatalogs(
  BANKING_CATALOGS,
  () => import("../features/finance/petty-cash/PettyCashPage"),
);
const PettyCashBoxPage = lazyWithCatalogs(
  BANKING_CATALOGS,
  () => import("../features/finance/petty-cash/PettyCashBoxPage"),
);
const PayrollRunsPage = lazyWithCatalogs(
  PAYROLL_CATALOGS,
  () => import("../features/finance/payroll/PayrollRunsPage"),
);
const PayrollRunPage = lazyWithCatalogs(
  PAYROLL_CATALOGS,
  () => import("../features/finance/payroll/PayrollRunPage"),
);
const PayrollStaffPage = lazyWithCatalogs(
  PAYROLL_CATALOGS,
  () => import("../features/finance/payroll/PayrollStaffPage"),
);
const PayrollStaffDetailPage = lazyWithCatalogs(
  PAYROLL_CATALOGS,
  () => import("../features/finance/payroll/PayrollStaffDetailPage"),
);
const PayrollSettingsPage = lazyWithCatalogs(
  PAYROLL_CATALOGS,
  () => import("../features/finance/payroll/PayrollSettingsPage"),
);
// Finance activity: the school audit log narrowed to finance. It reuses the audit log's actor picker,
// change viewer and export, whose strings are the school admin's, and names payroll statuses in
// payroll's own words.
const FinanceActivityPage = lazyWithCatalogs(
  [...FINANCE_CATALOGS, "adminSchool", "payroll"],
  () => import("../features/finance/activity/FinanceActivityPage"),
);
// A member of staff's own payslips, under /account.
const MyPayslipsPage = lazyWithCatalogs(
  [...ONBOARDING_CATALOGS, "payroll"],
  () => import("../features/finance/payroll/MyPayslipsPage"),
);
const AccountPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/account/AccountPage"),
);
const SessionsPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../features/account/sessions/SessionsPage"),
);
// A member of staff's own record, read-only; mounts the shared records panel, so it loads its strings.
const MyStaffRecordPage = lazyWithCatalogs(
  [...ONBOARDING_CATALOGS, "records"],
  () => import("../features/records/MyStaffRecordPage"),
);
const DeleteAccountPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../features/account/privacy/DeleteAccountPage"),
);
const LegalDocumentPage = lazy(() => import("../routes/legal/LegalDocumentPage"));
const DeleteAccountInfoPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/legal/DeleteAccountInfoPage"),
);
const ConfirmAccountDeletionPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/legal/ConfirmAccountDeletionPage"),
);
// Where the emailed school verification link lands; public, like the registration form.
const VerifyEmailPage = lazyWithCatalogs(
  ONBOARDING_CATALOGS,
  () => import("../routes/onboarding/VerifyEmailPage"),
);
// The guided setup checklist (school admin, principal, finance), and the public page its reminder
// emails' unsubscribe link opens.
const SetupGuidePage = lazyWithCatalogs(
  SETUP_GUIDE_CATALOGS,
  () => import("../features/setup-guide/SetupGuidePage"),
);
const UnsubscribeSetupRemindersPage = lazyWithCatalogs(
  SETUP_GUIDE_CATALOGS,
  () => import("../features/setup-guide/UnsubscribeSetupRemindersPage"),
);
const HelpHomePage = lazy(() => import("../features/help/HelpHomePage"));
const HelpArticlePage = lazy(() => import("../features/help/HelpArticlePage"));

/**
 * Application route tree, shared by the browser router (`main.tsx`) and the memory router used in
 * tests. Each top-level child is a route group with its own layout. To add a route, add a child to
 * the relevant group — or a new group object with its own layout.
 */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      {
        element: <MarketingLayout />,
        children: [
          { index: true, element: <HomePage /> },
          { path: "features", element: <FeaturesPage /> },
          { path: "pricing", element: <PricingPage /> },
          { path: "about", element: <AboutPage /> },
          // Public: both app stores' listing forms require these to be reachable without an
          // account. The documents' text is in /docs/legal/{en,ar}. See apps/mobile/store/review-checklist.md and privacy-labels.md.
          { path: "privacy", element: <LegalDocumentPage document="privacy" /> },
          { path: "terms", element: <LegalDocumentPage document="terms" /> },
          // The agreement a school accepts when it applies, including the data-processing terms.
          { path: "school-agreement", element: <LegalDocumentPage document="school-agreement" /> },
          { path: "legal/delete-account", element: <DeleteAccountInfoPage /> },
          // Where the emailed deletion link lands (ST-302).
          { path: "legal/delete-account/confirm", element: <ConfirmAccountDeletionPage /> },
          // Where the emailed school verification link lands (`/verify-email#token=...`).
          { path: "verify-email", element: <VerifyEmailPage /> },
          // Where a setup reminder email's unsubscribe link lands
          // (`/setup-reminders/unsubscribe#token=...`); the token is the credential.
          { path: "setup-reminders/unsubscribe", element: <UnsubscribeSetupRemindersPage /> },
          // School sign-up: Google/Microsoft sign-in, then the application form and its status.
          // Public; /signup/apply is authorized by the API's applicant cookie, not RequireAuth.
          { path: "signup", element: <SignupPage /> },
          { path: "signup/apply", element: <ApplyPage /> },
        ],
      },
      {
        path: "auth",
        children: [
          { path: "login", element: <AuthLoginPage /> },
          // The OAuth callbacks 302 here after a failed exchange, with the failure in `?code=`
          // (see oauth/error-redirect.ts and routes/auth/ErrorPage.tsx).
          { path: "error", element: <AuthErrorPage /> },
          { path: "callback", element: <AuthCallbackPage /> },
        ],
      },
      {
        // Public: the invitation token in the path is the credential (see
        // apps/api/src/modules/auth/routes/activation-oauth-routes.ts). No RequireAuth wrapper.
        path: "invite/:token",
        children: [
          { index: true, element: <InvitePage /> },
          { path: "complete", element: <InviteCompletePage /> },
        ],
      },
      {
        path: "onboarding",
        element: <OnboardingLayout />,
        children: [{ index: true, element: <OnboardingPage /> }],
      },
      {
        path: "onboarding/setup",
        element: (
          <RequireAuth>
            <DeletionPendingGate>
              <SetupWizardLayout />
            </DeletionPendingGate>
          </RequireAuth>
        ),
        children: [
          {
            index: true,
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <SetupWizardPage />
              </RequirePermission>
            ),
          },
        ],
      },
      {
        // Public help center, separate from the marketing shell — no `RequireAuth`.
        path: "help",
        element: <HelpLayout />,
        children: [
          { index: true, element: <HelpHomePage /> },
          { path: ":slug", element: <HelpArticlePage /> },
        ],
      },
      {
        path: "portal",
        element: (
          <RequireAuth>
            <DeletionPendingGate>
              <PortalLayout routes={() => routes} />
            </DeletionPendingGate>
          </RequireAuth>
        ),
        children: [
          { index: true, element: <PortalPage /> },
          {
            // The guided setup: each setup role's checklist (school admin, principal, finance).
            path: "setup",
            element: (
              <RequirePermission permission={PERMISSIONS.SETUP_GUIDE_USE}>
                <SetupGuidePage />
              </RequirePermission>
            ),
          },
          // Studafy platform console. Reads gate on platform:read (SUPER_ADMIN only); each write
          // is additionally refused server-side without platform:manage.
          ...(
            [
              ["platform", <PlatformOverviewPage key="overview" />],
              ["platform/schools", <PlatformSchoolsListPage key="schools" />],
              ["platform/schools/:schoolId", <PlatformSchoolDetailPage key="school" />],
              ["platform/applications", <PlatformApplicationsPage key="applications" />],
              [
                "platform/applications/:applicationId",
                <PlatformApplicationDetailPage key="application" />,
              ],
              ["platform/inquiries", <PlatformInquiriesPage key="inquiries" />],
              ["platform/refunds", <PlatformRefundsPage key="refunds" />],
              ["platform/finance", <PlatformFinancePage key="finance" />],
              ["platform/ai", <PlatformAiUsagePage key="ai" />],
              ["platform/import-signals", <PlatformImportSignalsPage key="import-signals" />],
              ["platform/plans", <PlatformPlansPage key="plans" />],
              ["platform/settings", <PlatformSettingsPage key="settings" />],
              ["platform/users", <PlatformUserLookupPage key="users" />],
              [
                "platform/schools/:schoolId/users/:userId",
                <PlatformUserSupportPage key="user-support" />,
              ],
              ["platform/announcements", <PlatformAnnouncementsPage key="announcements" />],
              ["platform/activity", <PlatformActivityPage key="activity" />],
              ["platform/health", <PlatformHealthPage key="health" />],
              ["platform/flags", <PlatformFlagsPage key="flags" />],
              // The license console (docs/billing/feature-licensing.md, session 4).
              ["platform/features", <PlatformFeaturesPage key="features" />],
              ["platform/tiers", <PlatformTiersPage key="tiers" />],
              ["platform/pricing", <PlatformPricingPage key="pricing" />],
              ["platform/ai-programme", <PlatformAiProgrammePage key="ai-programme" />],
              // The programme's dashboards (phase 6): every school's row, and one school's ledger.
              [
                "platform/ai-programme/schools",
                <PlatformAiProgrammeSchoolsPage key="ai-programme-schools" />,
              ],
              [
                "platform/ai-programme/schools/:schoolId",
                <PlatformAiProgrammeSchoolPage key="ai-programme-school" />,
              ],
              // The monthly statements (000251, 000272): the approval queue and one statement.
              [
                "platform/ai-programme/statements",
                <PlatformAiProgrammeStatementsPage key="ai-programme-statements" />,
              ],
              [
                "platform/ai-programme/statements/:schoolId/:statementId",
                <PlatformAiProgrammeStatementPage key="ai-programme-statement" />,
              ],
              ["platform/quotes", <PlatformQuotesPage key="quotes" />],
              ["platform/licenses", <PlatformLicensesPage key="licenses" />],
              ["platform/payments", <PlatformPaymentsPage key="payments" />],
              ["platform/grants", <PlatformManualGrantsPage key="grants" />],
              ["platform/payments/:schoolId/:invoiceId", <PlatformInvoicePage key="invoice" />],
            ] as const
          ).map(([path, page]) => ({
            path,
            element: (
              <RequirePermission permission={PERMISSIONS.PLATFORM_READ}>{page}</RequirePermission>
            ),
          })),
          {
            path: "admin",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <AdminDashboardPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/users",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <UsersListPage />
              </RequirePermission>
            ),
          },
          {
            path: "accounts",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <StaffAccountsPage />
              </RequirePermission>
            ),
          },
          {
            path: "members",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <SchoolMembersPage />
              </RequirePermission>
            ),
          },
          {
            path: "lists",
            element: (
              <RequirePermission permission={PERMISSIONS.CUSTOM_LIST_USE}>
                <CustomListsPage />
              </RequirePermission>
            ),
          },
          {
            path: "lists/import",
            element: (
              <RequirePermission permission={PERMISSIONS.CUSTOM_LIST_MANAGE}>
                <CustomListImportPage />
              </RequirePermission>
            ),
          },
          {
            path: "lists/:listId",
            element: (
              <RequirePermission permission={PERMISSIONS.CUSTOM_LIST_USE}>
                <CustomListPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/students",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <StudentsListPage />
              </RequirePermission>
            ),
          },
          {
            // Students with no guardian and parents with no children. `parent:link`, one of the two
            // permissions the API reads these lists with (finance/unlinked/routes.ts): fixing a row
            // is linking it.
            path: "admin/family-links",
            element: (
              <RequirePermission permission={PERMISSIONS.PARENT_LINK}>
                <FamilyLinksPage />
              </RequirePermission>
            ),
          },
          {
            // Where a school starts bringing its people in: grades, students and parents, then
            // teachers (features/admin/import). Login slips have their own page below.
            path: "admin/import",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <ImportDataPage />
              </RequirePermission>
            ),
          },
          {
            // School structure from Excel: the API gates it on student:import (structure-import-routes.ts).
            path: "admin/import/structure",
            element: (
              <RequirePermission permission={PERMISSIONS.STUDENT_IMPORT}>
                <StructureImportPage />
              </RequirePermission>
            ),
          },
          {
            // Past structure imports and one import's rows: the same permission as the import itself.
            path: "admin/import/structure/history",
            element: (
              <RequirePermission permission={PERMISSIONS.STUDENT_IMPORT}>
                <StructureImportHistoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/import/structure/history/:importId",
            element: (
              <RequirePermission permission={PERMISSIONS.STUDENT_IMPORT}>
                <StructureImportDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Login slips, a section of their own. Issuing codes needs user:update
            // (POST /api/users/member-setup-codes).
            path: "admin/login-slips",
            element: (
              <RequirePermission permission={PERMISSIONS.USER_UPDATE}>
                <LoginSlipsPage />
              </RequirePermission>
            ),
          },
          {
            // Login slips used to sit under Import data; old links and bookmarks still land.
            path: "admin/import/slips",
            element: <Navigate to="/portal/admin/login-slips" replace />,
          },
          {
            path: "admin/students/import",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <ImportStudentsPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/students/imports",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <ImportHistoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/students/imports/:importId",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <ImportDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/students/:studentId",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <StudentProfilePage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/parents/:parentUserId/records",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <AdminParentRecordsPage />
              </RequirePermission>
            ),
          },
          {
            // A member of staff's record. `staffRecord:read` rather than the admin console's own
            // permission: the principal mounts the same page at `principal/staff/:staffUserId/records`.
            path: "admin/staff/:staffUserId/records",
            element: (
              <RequirePermission permission={PERMISSIONS.STAFF_RECORD_READ}>
                <StaffRecordPage portal="admin" />
              </RequirePermission>
            ),
          },
          {
            path: "admin/classes/:classId/records",
            element: (
              <RequirePermission permission={PERMISSIONS.CLASS_RECORD_READ}>
                <ClassRecordPage portal="admin" />
              </RequirePermission>
            ),
          },
          {
            path: "admin/timetable",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <TimetableBuilderPage />
              </RequirePermission>
            ),
          },
          {
            // Same permission and page as `principal/calendar`; ORG_ADMIN holds `calendarEvent:*`.
            path: "admin/calendar",
            element: (
              <RequirePermission permission={PERMISSIONS.CALENDAR_EVENT_READ}>
                <AdminSchoolCalendarPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/settings",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <SchoolSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `recordTemplate:manage`, not the admin console's own permission: the same
            // editor is mounted for a PRINCIPAL at `principal/school/records`.
            path: "admin/settings/records",
            element: (
              <RequirePermission permission={PERMISSIONS.RECORD_TEMPLATE_MANAGE}>
                <RecordTemplatesPage portal="admin" />
              </RequirePermission>
            ),
          },
          {
            path: "admin/records/missing",
            element: (
              <RequirePermission permission={PERMISSIONS.STUDENT_RECORD_READ}>
                <MissingInformationPage portal="admin" />
              </RequirePermission>
            ),
          },
          {
            // Who changed what in the school, with a before/after view of each change and a CSV
            // export. Gated on `auditLog:read` (the export inside on `auditLog:export`), not
            // `organization:manageSettings`: FINANCE and SUPPORT_AGENT hold the former only.
            path: "admin/audit",
            element: (
              <RequirePermission permission={PERMISSIONS.AUDIT_LOG_READ}>
                <AuditLogExplorerPage />
              </RequirePermission>
            ),
          },
          {
            // A file of teachers on the shared import page; each row is POST /api/teachers.
            path: "admin/teachers/import",
            element: (
              <RequirePermission permission={PERMISSIONS.TEACHER_CREATE}>
                <TeachersImportPage />
              </RequirePermission>
            ),
          },
          {
            // Teachers' employment records (employee number, status, dates); every change also
            // needs `teacher:update` at the API.
            path: "admin/teachers",
            element: (
              <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE_SETTINGS}>
                <TeachersPage />
              </RequirePermission>
            ),
          },
          {
            // Data export and erasure requests about the school's people (GDPR Art. 15 / 17).
            path: "admin/privacy",
            element: (
              <RequirePermission permission={PERMISSIONS.PRIVACY_DSR_MANAGE}>
                <PrivacyRequestsPage />
              </RequirePermission>
            ),
          },
          {
            // The AI content moderation queue: students' reports of AI output and the safety
            // filter's escalations. A safeguarding duty, so `aiContent:moderate` (ORG_ADMIN).
            path: "admin/ai-reports",
            element: (
              <RequirePermission permission={PERMISSIONS.AI_CONTENT_MODERATE}>
                <AiReportsListPage />
              </RequirePermission>
            ),
          },
          {
            path: "admin/ai-reports/:reportId",
            element: (
              <RequirePermission permission={PERMISSIONS.AI_CONTENT_MODERATE}>
                <AiReportDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `notification:manage`, matching the API's own route
            // (apps/api/src/modules/announcements/routes.ts) rather than `organization:manageSettings`.
            path: "admin/announcements",
            element: (
              <RequirePermission permission={PERMISSIONS.NOTIFICATION_MANAGE}>
                <AnnouncementsPage />
              </RequirePermission>
            ),
          },
          {
            // School leadership view (approvals, attendance, discipline, evaluations,
            // announcements), held by PRINCIPAL and by ORG_ADMIN alongside its ops console. Gated on
            // its own permission so a PRINCIPAL gets these pages without the admin console.
            path: "principal",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalDashboardPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/discipline",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <IncidentListPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/discipline/:incidentId",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <IncidentDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Parent <-> teacher message report review queue. Its own permission, held by
            // PRINCIPAL, ORG_ADMIN and SUPER_ADMIN.
            path: "principal/message-reports",
            element: (
              <RequirePermission permission={PERMISSIONS.MESSAGE_REPORT_REVIEW}>
                <MessageReportListPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/message-reports/:reportId",
            element: (
              <RequirePermission permission={PERMISSIONS.MESSAGE_REPORT_REVIEW}>
                <MessageReportDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/attendance",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <AttendanceDashboardView />
              </RequirePermission>
            ),
          },
          {
            path: "principal/evaluations",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <EvaluationListPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/evaluations/templates",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <CriteriaTemplatesPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/evaluations/:evaluationId",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <EvaluationDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/grades",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalGradesPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/calendar",
            element: (
              <RequirePermission permission={PERMISSIONS.CALENDAR_EVENT_READ}>
                <SchoolCalendarPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/timetable",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalTimetablePage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/classes",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalClassesPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/classes/:classId/records",
            element: (
              <RequirePermission permission={PERMISSIONS.CLASS_RECORD_READ}>
                <ClassRecordPage portal="principal" />
              </RequirePermission>
            ),
          },
          {
            // Non-sensitive fields only: the API leaves a principal's sensitive staff fields out.
            path: "principal/staff/:staffUserId/records",
            element: (
              <RequirePermission permission={PERMISSIONS.STAFF_RECORD_READ}>
                <StaffRecordPage portal="principal" />
              </RequirePermission>
            ),
          },
          {
            // Grades, their per-year sections, and who is placed in each — the "Grade 10 – C" a
            // timetable is built for. Every write behind it requires `timetable:manage`.
            path: "principal/sections",
            element: (
              <RequirePermission permission={PERMISSIONS.TIMETABLE_MANAGE}>
                <GradesSectionsPage />
              </RequirePermission>
            ),
          },
          {
            // Moving every student to next year's sections after results are finalized (or marking
            // them graduated). Needs `timetable:manage`; the API also needs `academicConfig:manage`.
            path: "principal/promotion",
            element: (
              <RequirePermission permission={PERMISSIONS.TIMETABLE_MANAGE}>
                <PromotionPage />
              </RequirePermission>
            ),
          },
          {
            // Academic years and their terms, and starting a new year (rollover). Every write behind
            // it requires `timetable:manage`, the same as the API's.
            path: "principal/years",
            element: (
              <RequirePermission permission={PERMISSIONS.TIMETABLE_MANAGE}>
                <SchoolYearsPage />
              </RequirePermission>
            ),
          },
          {
            // The course catalog: subjects and the courses under them, renamed, re-statused or
            // removed (archived when still used). Writes require `timetable:manage`.
            path: "principal/catalog",
            element: (
              <RequirePermission permission={PERMISSIONS.TIMETABLE_MANAGE}>
                <SubjectsCoursesPage />
              </RequirePermission>
            ),
          },
          {
            // Exam weeks (000266): exam periods, their timetable, rooms, seating, invigilators and
            // the printed sheets. Every read and write behind it requires `timetable:manage`.
            path: "principal/exam-weeks",
            element: (
              <RequirePermission permission={PERMISSIONS.TIMETABLE_MANAGE}>
                <ExamWeeksPage />
              </RequirePermission>
            ),
          },
          {
            // Academic grading setup for a year: readiness, grade subjects and rules, section
            // overrides, scales, approvals, results and certificates (sub-routes inside the page).
            // Reading needs `academicConfig:read`; each write is gated on its own permission.
            path: "principal/academic-setup/*",
            element: (
              <RequirePermission permission={PERMISSIONS.ACADEMIC_CONFIG_READ}>
                <AcademicSetupPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `recordTemplate:manage` rather than `principalDashboard:view`, matching the
            // admin mount at `admin/settings/records`.
            path: "principal/school/records",
            element: (
              <RequirePermission permission={PERMISSIONS.RECORD_TEMPLATE_MANAGE}>
                <RecordTemplatesPage portal="principal" />
              </RequirePermission>
            ),
          },
          {
            path: "principal/records/missing",
            element: (
              <RequirePermission permission={PERMISSIONS.STUDENT_RECORD_READ}>
                <MissingInformationPage portal="principal" />
              </RequirePermission>
            ),
          },
          {
            path: "principal/students",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalStudentsPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/students/:studentId",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalStudentPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/students/:studentId/transcripts/:transcriptId",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalTranscriptPage />
              </RequirePermission>
            ),
          },
          {
            // Every parent with their phone, email, ID and children. Gated on `user:read` (admins,
            // principals, finance), as GET /api/parents is: teachers read records but not this.
            path: "principal/parents",
            element: (
              <RequirePermission permission={PERMISSIONS.USER_READ}>
                <ParentDirectoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "principal/parents/:parentUserId",
            element: (
              <RequirePermission permission={PERMISSIONS.PRINCIPAL_DASHBOARD_VIEW}>
                <PrincipalParentPage />
              </RequirePermission>
            ),
          },
          {
            // The attendance office: daily registers for every class, corrections inside the
            // window, and attendance reports. Held by ATTENDANCE_OFFICER and ORG_ADMIN; its own
            // permission so an attendance officer gets these pages and nothing of the principal's.
            path: "attendance",
            element: (
              <RequirePermission permission={PERMISSIONS.ATTENDANCE_DASHBOARD_VIEW}>
                <AttendanceOfficePage />
              </RequirePermission>
            ),
          },
          {
            path: "attendance/register/:classId",
            element: (
              <RequirePermission permission={PERMISSIONS.ATTENDANCE_DASHBOARD_VIEW}>
                <AttendanceRegisterPage />
              </RequirePermission>
            ),
          },
          {
            path: "attendance/sections/:sectionId/register",
            element: (
              <RequirePermission permission={PERMISSIONS.ATTENDANCE_DASHBOARD_VIEW}>
                <AttendanceSectionRegisterPage />
              </RequirePermission>
            ),
          },
          {
            path: "attendance/students/:studentId",
            element: (
              <RequirePermission permission={PERMISSIONS.ATTENDANCE_DASHBOARD_VIEW}>
                <StudentAttendancePage />
              </RequirePermission>
            ),
          },
          {
            // The full reports view (exports, grids) stays with the roles that export attendance:
            // the attendance officer, principal and school admin. Teachers use the dashboard.
            path: "attendance/reports",
            element: (
              <RequirePermission permission={PERMISSIONS.ATTENDANCE_REPORT_EXPORT}>
                <AttendanceOfficeReportsPage />
              </RequirePermission>
            ),
          },
          {
            path: "approvals",
            element: (
              <RequirePermission permission={PERMISSIONS.APPROVAL_REVIEW}>
                <ApprovalQueuePage />
              </RequirePermission>
            ),
          },
          // The school's feature license (docs/billing/feature-licensing.md, session 5): ORG_ADMIN
          // and PRINCIPAL hold `license:read`; each page gates its changes on `license:manage`.
          ...(
            [
              ["license", <LicensePage key="license" />],
              ["license/seats", <LicenseSeatsPage key="seats" />],
              // Student AI opt-in (000235): opening a window, recording choices and moving or
              // releasing a left student's seat need `license:manage` too.
              ["license/student-ai", <LicenseStudentAiPage key="student-ai" />],
              // Its results (phase 6): conversion, tier, earnings and upload consistency. The
              // figures come from aiRevenueShare:read, which both roles holding license:read hold.
              [
                "license/student-ai/results",
                <LicenseStudentAiResultsPage key="student-ai-results" />,
              ],
              ["license/quotes", <LicenseQuotesPage key="quotes" />],
              ["license/quotes/:quoteId", <LicenseQuotePage key="quote" />],
              ["license/invoices", <LicenseInvoicesPage key="invoices" />],
              ["license/invoices/:invoiceId", <LicenseInvoicePage key="invoice" />],
              // The paid storage add-on: buying and changing it need `license:manage` too.
              ["license/storage", <LicenseStoragePage key="storage" />],
            ] as const
          ).map(([path, page]) => ({
            path,
            element: (
              <RequirePermission permission={PERMISSIONS.LICENSE_READ}>{page}</RequirePermission>
            ),
          })),
          {
            // The palette's "See all" results. No `RequirePermission`, the same posture as
            // `GET /api/search` itself: every session may search, and the API scopes each record
            // type to the caller's permissions and row-level security.
            path: "search",
            element: <SearchResultsPage />,
          },
          {
            // No `RequirePermission` — self-service on the caller's own rows, matching the API's
            // own no-gate posture (see `notificationRoutes`'s doc comment). Every authenticated
            // session sees its own inbox regardless of role.
            path: "notifications",
            element: <NotificationInboxPage />,
          },
          {
            // Same no-gate posture as above (see `notificationPreferencesRoutes`'s doc comment).
            path: "notifications/preferences",
            element: <NotificationPreferencesPage />,
          },
          {
            // Every person's own preferences; nothing on it reaches past the caller's own account,
            // so every authenticated session sees it regardless of role.
            path: "settings",
            element: <SettingsPage />,
          },
          {
            // Gated on the same permission the finance report endpoints themselves require
            // (`REPORT_VIEW_FINANCIAL` — see apps/api/src/modules/finance/reports/routes.ts), which
            // the FINANCE role and ORG_ADMIN both hold.
            path: "finance",
            element: (
              <RequirePermission permission={PERMISSIONS.REPORT_VIEW_FINANCIAL}>
                <FinanceDashboardPage />
              </RequirePermission>
            ),
          },
          {
            // The Overdue tab of Families & students (features/finance/families/area.ts), gated
            // like the finance home whose overdue tile and aging chart drill through to it.
            path: "finance/families/overdue",
            element: (
              <RequirePermission permission={PERMISSIONS.REPORT_VIEW_FINANCIAL}>
                <FinanceViewOnly>
                  <OverdueFamiliesPage />
                </FinanceViewOnly>
              </RequirePermission>
            ),
          },
          // The area's tabs' old addresses (/finance/students, /finance/overdue, /finance/unlinked)
          // forward to the tab, query string kept, for bookmarks, emails and older links.
          ...familiesAreaRedirects(),
          {
            // Gated on `billing:update`, matching the fee-structure gateway routes themselves
            // (apps/api/src/modules/finance/fee-structures/routes.ts) rather than the dashboard's
            // read-only `report:viewFinancial` — building/editing a structure is a write.
            path: "finance/fees",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <FeeStructureBuilderPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, matching the invoice gateway's own read routes
            // (apps/api/src/modules/finance/invoices/routes.ts).
            path: "finance/invoices",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <InvoiceListPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:update` — starting a batch calls ERPNext on the caller's behalf,
            // the same write gate `POST /api/finance/invoices/batches` itself requires. React
            // Router ranks this static path ahead of the `:invoiceId` route below regardless of
            // registration order, so "batches" never matches as an invoice id.
            path: "finance/invoices/batches/new",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <InvoiceBatchPage />
              </RequirePermission>
            ),
          },
          {
            // Past batch runs and one run's per-student results, gated on `billing:read` like
            // `GET /api/finance/invoices/batches` and its items.
            path: "finance/invoices/batches",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <InvoiceBatchHistoryPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/invoices/batches/:batchId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <InvoiceBatchDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/invoices/:invoiceId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <InvoiceDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Families & students (features/finance/families/area.ts): its first tab, Families.
            // Gated on `billing:read`, matching the family finance API's read routes
            // (apps/api/src/modules/finance/family-accounts/routes.ts). The other tabs are static
            // paths under it, which React Router ranks ahead of `finance/families/:familyId`.
            path: "finance/families",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FamiliesListPage />
              </RequirePermission>
            ),
          },
          {
            // The Needs linking tab. Gated on `billing:read`, like the families list it complements
            // and the read routes behind it (apps/api/src/modules/finance/unlinked/routes.ts).
            path: "finance/families/unlinked",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <UnlinkedPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/families/:familyId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FamilyDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:update` — one family payment posts a Payment Entry per invoice to
            // ERPNext, the same write gate `POST /api/finance/families/{familyId}/payments` requires.
            path: "finance/families/:familyId/payments/new",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <RecordFamilyPaymentPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, matching the payment gateway's own read routes
            // (apps/api/src/modules/finance/payments/routes.ts).
            path: "finance/payments",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FinanceViewOnly>
                  <PaymentsListPage />
                </FinanceViewOnly>
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:update` — recording a payment posts a Payment Entry to ERPNext on
            // the caller's behalf, the same write gate `POST /api/finance/payments` itself
            // requires. Static path, so React Router matches it ahead of any future dynamic
            // `finance/payments/:paymentId` regardless of registration order, same as
            // `finance/invoices/batches/new` above.
            path: "finance/payments/new",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <RecordPaymentPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, matching the refund gateway's own read routes
            // (apps/api/src/modules/finance/refunds/routes.ts). Approving or rejecting a pending
            // refund (the checker step) requires the stricter `billing:refund` — enforced both by
            // the API route itself and, client-side, by `RefundsListPage`'s own row actions.
            path: "finance/adjustments/refunds",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <RefundsListPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:update` — initiating a refund is the maker step, the same write gate
            // `POST /api/finance/refunds/initiate` itself requires.
            path: "finance/adjustments/refunds/new",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <NewRefundPage />
              </RequirePermission>
            ),
          },
          {
            // One refund or correction request; deciding it needs `billing:refund`, which the page
            // checks before offering approve/reject (the API is the real gate).
            path: "finance/adjustments/refunds/:refundId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <RefundDetailPage />
              </RequirePermission>
            ),
          },
          {
            // The Students tab: every student with class, family, guardian phones and balance.
            // Gated on `billing:read`, as `GET /api/finance/student-accounts` behind it.
            path: "finance/families/students",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FinanceStudentsListPage />
              </RequirePermission>
            ),
          },
          {
            // One student's account: invoices, installments, payments and corrections. Identity
            // comes from `GET /api/finance/students/{studentId}`, so FINANCE can open it.
            path: "finance/students/:studentId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <StudentFinancePage />
              </RequirePermission>
            ),
          },
          {
            // Readable with `billing:read`; saving needs `organization:manageSettings`, which the
            // page checks and `PUT /api/finance/tax-settings` enforces.
            path: "finance/settings/tax",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <TaxSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // The financial hold (000289): readable with `billing:read`; saving needs
            // `organization:manageSettings`, which the page checks and the API enforces.
            path: "finance/settings/financial-hold",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FinancialHoldSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // Late fees (000300): readable with `billing:read`; the rule needs
            // `organization:manageSettings` and the exclusions `billing:update`, which the page
            // checks and the API enforces.
            path: "finance/settings/late-fees",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <LateFeeSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // Opening balances (000288): students' balances from before Studafy and the ledger's
            // opening entry. `billing:read` to see; importing and posting need `billing:update`.
            path: "finance/opening-balances",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <OpeningBalancesPage />
              </RequirePermission>
            ),
          },
          {
            // Tonight's late fees and the late fees report; waiving needs `billing:update`.
            path: "finance/late-fees",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <LateFeesPage />
              </RequirePermission>
            ),
          },
          {
            // Government e-invoicing (000301): readable with `billing:read`; saving and the
            // connection test need `organization:manageSettings`, as the API.
            path: "finance/settings/einvoicing",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <EInvoicingSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // E-invoices sent and failed; sending one again needs `billing:update`.
            path: "finance/einvoices",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <EInvoicesPage />
              </RequirePermission>
            ),
          },
          {
            // The school's Student AI earnings (phase 6): owed and paid to Studafy, the revenue
            // share per period and the year's earnings. `aiRevenueShare:read`: finance, the school
            // admin and the principal, as the API.
            path: "finance/student-ai",
            element: (
              <RequirePermission permission={PERMISSIONS.AI_REVENUE_SHARE_READ}>
                <StudentAiEarningsPage />
              </RequirePermission>
            ),
          },
          {
            // The Student AI line on tuition (000238): readable with `billing:read`; the
            // auto-billing switch and the recalculation need `billing:update`, which the page checks
            // and the API enforces.
            path: "finance/settings/student-ai",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <StudentAiBillingPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, matching the scholarship API's read routes. Requesting an award
            // needs `billing:update` and deciding one `billing:approveScholarship` (ORG_ADMIN) — both
            // enforced by the API and reflected by `ScholarshipsPage`'s own controls.
            path: "finance/scholarships",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <ScholarshipsPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on the same `report:viewFinancial` the report endpoints themselves require —
            // matching `finance`'s own gate above. Export additionally requires `report:export`,
            // enforced both by the API route and, client-side, by `ExportPanel` hiding the download
            // controls from a viewer who only has read access.
            path: "finance/reports",
            element: (
              <RequirePermission permission={PERMISSIONS.REPORT_VIEW_FINANCIAL}>
                <ReportsCenterPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, the budget API's read gate; adding and changing a budget
            // needs `billing:update`, enforced by the API and reflected by the page's controls.
            path: "finance/budgets",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <FinanceViewOnly>
                  <BudgetsPage />
                </FinanceViewOnly>
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:read`, matching the expense gateway's own read routes
            // (apps/api/src/modules/finance/expenses/routes.ts).
            path: "finance/expenses",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <ExpenseListPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `billing:update` — recording an expense posts to ERPNext on the caller's
            // behalf, the same write gate `POST /api/finance/expenses` itself requires. Static path,
            // so React Router matches it ahead of `finance/expenses/:expenseId` regardless of
            // registration order, same as `finance/payments/new`'s own note above.
            path: "finance/expenses/new",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <NewExpensePage />
              </RequirePermission>
            ),
          },
          {
            // The suppliers a supplier bill can be from (000309), gated on `billing:read` like
            // `GET /api/finance/suppliers`; adding and editing need `billing:update` on the page.
            // Static, so it matches ahead of `finance/expenses/:expenseId`.
            path: "finance/expenses/suppliers",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <SuppliersPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/expenses/:expenseId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <ExpenseDetailPage />
              </RequirePermission>
            ),
          },
          {
            // Bank accounts, statement import and reconciliation, gated like their API
            // (apps/api/src/modules/finance/banking/routes.ts): reading needs `billing:read`;
            // importing writes Bank Transactions to ERPNext, so its page needs `billing:update`.
            path: "finance/banking",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <BankAccountsPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/banking/:bankAccountId/import",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_UPDATE}>
                <StatementImportPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/banking/:bankAccountId/reconcile",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <ReconciliationPage />
              </RequirePermission>
            ),
          },
          {
            // Petty cash boxes (apps/api/src/modules/finance/petty-cash/routes.ts).
            path: "finance/petty-cash",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <PettyCashPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/petty-cash/:boxId",
            element: (
              <RequirePermission permission={PERMISSIONS.BILLING_READ}>
                <PettyCashBoxPage />
              </RequirePermission>
            ),
          },
          // Payroll (000296): `payroll:manage` only (finance and the school admin), the same gate as
          // every `/api/finance/payroll` route. Salaries are not for other billing readers.
          {
            path: "finance/payroll",
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_MANAGE}>
                <PayrollRunsPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/payroll/runs/:runId",
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_MANAGE}>
                <PayrollRunPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/payroll/staff",
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_MANAGE}>
                <PayrollStaffPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/payroll/staff/:profileId",
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_MANAGE}>
                <PayrollStaffDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: "finance/payroll/settings",
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_MANAGE}>
                <PayrollSettingsPage />
              </RequirePermission>
            ),
          },
          {
            // Gated on `auditLog:read`, as `GET /api/audit/logs` is (FINANCE and the school admin).
            path: "finance/activity",
            element: (
              <RequirePermission permission={PERMISSIONS.AUDIT_LOG_READ}>
                <FinanceActivityPage />
              </RequirePermission>
            ),
          },
        ],
      },
      {
        path: "account",
        element: (
          <RequireAuth>
            <DeletionPendingGate>
              <AccountLayout />
            </DeletionPendingGate>
          </RequireAuth>
        ),
        children: [
          { index: true, element: <AccountPage /> },
          {
            // Account security: every live session and registered device for the caller, with a
            // current-device indicator and revoke actions. No `RequirePermission`, same as the rest
            // of `/account` (STUDENT and PARENT hold no distinct permission set of their own, and
            // the API's own tenant scoping is what actually restricts a session to its own school).
            path: "sessions",
            element: <SessionsPage />,
          },
          {
            // The caller's own staff record (non-sensitive fields). No `RequirePermission`, same as
            // the rest of `/account`: the API serves `GET /api/me/staff-record` to any staff role.
            path: "staff-record",
            element: <MyStaffRecordPage />,
          },
          {
            // The caller's own payslips. No `RequirePermission`, same as `staff-record`: the API
            // serves `GET /api/me/payslips` to any staff role, and only their own lines.
            path: "payslips",
            element: <MyPayslipsPage />,
          },
          {
            // Self-service account deletion — no `RequirePermission`, same posture as the rest of
            // `/account`: the caller can only ever act on their own account, enforced by the API
            // (`POST /api/privacy/me/dsr` is bearer-authenticated only, the subject is always the
            // caller, never a body parameter).
            path: "delete",
            element: <DeleteAccountPage />,
          },
          // No `/account/ai`: buying the AI add-on on the website is switched off for now — it is
          // sold only in the mobile app. `features/billing/AiSubscriptionPurchasePage` is kept for
          // when it comes back (route it here and restore the tile in `AccountPage`).
        ],
      },
    ],
  },
];
