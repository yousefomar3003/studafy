/**
 * The published article catalogue — the only module that pulls in the raw Markdown.
 *
 * The files live in `/docs/help` at the repository root, outside Vite's project root, so they are
 * imported through the `@docs` alias with Vite's `?raw` suffix and wired up here next to the alias
 * (see `vite.config.ts`). Keeping those imports in this one module means `content.ts` — the pure
 * parser and search — never depends on Vite and stays unit-testable under `bun test` (see
 * `content.test.ts`). Adding an article is exactly one new line here plus the file itself.
 */
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import academicSetupAr from "@docs/help/academics/academic-setup.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import academicSetup from "@docs/help/academics/academic-setup.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addClassesAr from "@docs/help/academics/add-classes.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addClasses from "@docs/help/academics/add-classes.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addSubjectsAr from "@docs/help/academics/add-subjects.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addSubjects from "@docs/help/academics/add-subjects.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import assignTeachersAr from "@docs/help/academics/assign-teachers.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import assignTeachers from "@docs/help/academics/assign-teachers.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import buildTimetableAr from "@docs/help/academics/build-timetable.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import buildTimetable from "@docs/help/academics/build-timetable.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import electivesAndExemptionsAr from "@docs/help/academics/electives-and-exemptions.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import electivesAndExemptions from "@docs/help/academics/electives-and-exemptions.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import examWeeksAr from "@docs/help/academics/exam-weeks.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import examWeeks from "@docs/help/academics/exam-weeks.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import externalExamsAr from "@docs/help/academics/external-exams.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import externalExams from "@docs/help/academics/external-exams.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import gradingScaleAr from "@docs/help/academics/grading-scale.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import gradingScale from "@docs/help/academics/grading-scale.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import graduationRequirementsAr from "@docs/help/academics/graduation-requirements.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import graduationRequirements from "@docs/help/academics/graduation-requirements.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import lessonPlanApprovalsAr from "@docs/help/academics/lesson-plan-approvals.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import lessonPlanApprovals from "@docs/help/academics/lesson-plan-approvals.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import ministryExportAr from "@docs/help/academics/ministry-export.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import ministryExport from "@docs/help/academics/ministry-export.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import multiYearResultsAr from "@docs/help/academics/multi-year-results.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import multiYearResults from "@docs/help/academics/multi-year-results.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import publishGradingAr from "@docs/help/academics/publish-grading.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import publishGrading from "@docs/help/academics/publish-grading.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import remedialPlansAr from "@docs/help/academics/remedial-plans.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import remedialPlans from "@docs/help/academics/remedial-plans.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import reportCardSettingsAr from "@docs/help/academics/report-card-settings.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import reportCardSettings from "@docs/help/academics/report-card-settings.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolCalendarAr from "@docs/help/academics/school-calendar.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolCalendar from "@docs/help/academics/school-calendar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import staffEvaluationCriteriaAr from "@docs/help/academics/staff-evaluation-criteria.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import staffEvaluationCriteria from "@docs/help/academics/staff-evaluation-criteria.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subjectCoordinatorsAr from "@docs/help/academics/subject-coordinators.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subjectCoordinators from "@docs/help/academics/subject-coordinators.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subjectsAndWeightsAr from "@docs/help/academics/subjects-and-weights.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subjectsAndWeights from "@docs/help/academics/subjects-and-weights.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import takeAttendanceAr from "@docs/help/academics/take-attendance.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import takeAttendance from "@docs/help/academics/take-attendance.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import tawjihiEquivalencyAr from "@docs/help/academics/tawjihi-equivalency.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import tawjihiEquivalency from "@docs/help/academics/tawjihi-equivalency.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import timetableAr from "@docs/help/academics/timetable.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import timetable from "@docs/help/academics/timetable.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import offerStudentAiAr from "@docs/help/billing/offer-student-ai.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import offerStudentAi from "@docs/help/billing/offer-student-ai.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAiSignUpAr from "@docs/help/billing/student-ai-sign-up.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAiSignUp from "@docs/help/billing/student-ai-sign-up.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subscriptionsAr from "@docs/help/billing/subscriptions.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import subscriptions from "@docs/help/billing/subscriptions.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import bankAccountsAr from "@docs/help/finance/bank-accounts.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import bankAccounts from "@docs/help/finance/bank-accounts.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import budgetsAr from "@docs/help/finance/budgets.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import budgets from "@docs/help/finance/budgets.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import correctInvoiceOrPaymentAr from "@docs/help/finance/correct-invoice-or-payment.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import correctInvoiceOrPayment from "@docs/help/finance/correct-invoice-or-payment.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import createInvoiceBatchAr from "@docs/help/finance/create-invoice-batch.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import createInvoiceBatch from "@docs/help/finance/create-invoice-batch.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import discountsAndScholarshipsAr from "@docs/help/finance/discounts-and-scholarships.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import discountsAndScholarships from "@docs/help/finance/discounts-and-scholarships.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import einvoicingJofotaraAr from "@docs/help/finance/einvoicing-jofotara.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import einvoicingJofotara from "@docs/help/finance/einvoicing-jofotara.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import feeStructureAr from "@docs/help/finance/fee-structure.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import feeStructure from "@docs/help/finance/fee-structure.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financeActivityLogAr from "@docs/help/finance/finance-activity-log.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financeActivityLog from "@docs/help/finance/finance-activity-log.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financeReportsAr from "@docs/help/finance/finance-reports.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financeReports from "@docs/help/finance/finance-reports.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financialHoldAr from "@docs/help/finance/financial-hold.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import financialHold from "@docs/help/finance/financial-hold.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import issueRefundAr from "@docs/help/finance/issue-refund.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import issueRefund from "@docs/help/finance/issue-refund.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import lateFeesAr from "@docs/help/finance/late-fees.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import lateFees from "@docs/help/finance/late-fees.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import myPayslipsAr from "@docs/help/finance/my-payslips.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import myPayslips from "@docs/help/finance/my-payslips.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import openingBalancesAr from "@docs/help/finance/opening-balances.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import openingBalances from "@docs/help/finance/opening-balances.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import paymentPlansAndVatAr from "@docs/help/finance/payment-plans-and-vat.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import paymentPlansAndVat from "@docs/help/finance/payment-plans-and-vat.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import payrollSetupAr from "@docs/help/finance/payroll-setup.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import payrollSetup from "@docs/help/finance/payroll-setup.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import pettyCashAr from "@docs/help/finance/petty-cash.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import pettyCash from "@docs/help/finance/petty-cash.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import recordPaymentAr from "@docs/help/finance/record-payment.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import recordPayment from "@docs/help/finance/record-payment.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import runPayrollAr from "@docs/help/finance/run-payroll.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import runPayroll from "@docs/help/finance/run-payroll.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAiBillingAr from "@docs/help/finance/student-ai-billing.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAiBilling from "@docs/help/finance/student-ai-billing.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import vatSettingsAr from "@docs/help/finance/vat-settings.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import vatSettings from "@docs/help/finance/vat-settings.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import workflowsAr from "@docs/help/finance/workflows.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import workflows from "@docs/help/finance/workflows.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addStudentAr from "@docs/help/getting-started/add-student.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import addStudent from "@docs/help/getting-started/add-student.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import attendanceSettingsAr from "@docs/help/getting-started/attendance-settings.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import attendanceSettings from "@docs/help/getting-started/attendance-settings.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import examSystemAr from "@docs/help/getting-started/exam-system.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import examSystem from "@docs/help/getting-started/exam-system.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import giveFinanceRoleAr from "@docs/help/getting-started/give-finance-role.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import giveFinanceRole from "@docs/help/getting-started/give-finance-role.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import gradesAndSectionsAr from "@docs/help/getting-started/grades-and-sections.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import gradesAndSections from "@docs/help/getting-started/grades-and-sections.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import importStudentsAr from "@docs/help/getting-started/import-students.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import importStudents from "@docs/help/getting-started/import-students.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import invitePrincipalAr from "@docs/help/getting-started/invite-principal.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import invitePrincipal from "@docs/help/getting-started/invite-principal.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import inviteStaffAr from "@docs/help/getting-started/invite-staff.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import inviteStaff from "@docs/help/getting-started/invite-staff.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import keepYourOwnListsAr from "@docs/help/getting-started/keep-your-own-lists.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import keepYourOwnLists from "@docs/help/getting-started/keep-your-own-lists.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import linkParentAr from "@docs/help/getting-started/link-parent.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import linkParent from "@docs/help/getting-started/link-parent.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import loginSlipsAr from "@docs/help/getting-started/login-slips.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import loginSlips from "@docs/help/getting-started/login-slips.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import onboardingGuideAr from "@docs/help/getting-started/onboarding-guide.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import onboardingGuide from "@docs/help/getting-started/onboarding-guide.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolProfileAr from "@docs/help/getting-started/school-profile.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolProfile from "@docs/help/getting-started/school-profile.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolYearAndTermsAr from "@docs/help/getting-started/school-year-and-terms.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import schoolYearAndTerms from "@docs/help/getting-started/school-year-and-terms.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import sendAnnouncementAr from "@docs/help/getting-started/send-announcement.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import sendAnnouncement from "@docs/help/getting-started/send-announcement.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAndParentRecordsAr from "@docs/help/getting-started/student-and-parent-records.ar.md?raw";
// eslint-disable-next-line import-x/no-unresolved -- resolved at build time by Vite's `@docs` alias (see `vite.config.ts`)
import studentAndParentRecords from "@docs/help/getting-started/student-and-parent-records.md?raw";

import { buildArticles, searchArticles, searchHelpArticles } from "./content";

import type { HelpSearchOptions } from "./content";
import type { HelpArticle, HelpSearchHit } from "./content.types";

const ARTICLE_SOURCES = [
  { path: "@docs/help/academics/academic-setup.md", raw: academicSetup, rawAr: academicSetupAr },
  { path: "@docs/help/academics/add-classes.md", raw: addClasses, rawAr: addClassesAr },
  { path: "@docs/help/academics/add-subjects.md", raw: addSubjects, rawAr: addSubjectsAr },
  { path: "@docs/help/academics/assign-teachers.md", raw: assignTeachers, rawAr: assignTeachersAr },
  { path: "@docs/help/academics/build-timetable.md", raw: buildTimetable, rawAr: buildTimetableAr },
  {
    path: "@docs/help/academics/electives-and-exemptions.md",
    raw: electivesAndExemptions,
    rawAr: electivesAndExemptionsAr,
  },
  { path: "@docs/help/academics/exam-weeks.md", raw: examWeeks, rawAr: examWeeksAr },
  { path: "@docs/help/academics/external-exams.md", raw: externalExams, rawAr: externalExamsAr },
  { path: "@docs/help/academics/grading-scale.md", raw: gradingScale, rawAr: gradingScaleAr },
  {
    path: "@docs/help/academics/graduation-requirements.md",
    raw: graduationRequirements,
    rawAr: graduationRequirementsAr,
  },
  {
    path: "@docs/help/academics/lesson-plan-approvals.md",
    raw: lessonPlanApprovals,
    rawAr: lessonPlanApprovalsAr,
  },
  { path: "@docs/help/academics/ministry-export.md", raw: ministryExport, rawAr: ministryExportAr },
  {
    path: "@docs/help/academics/multi-year-results.md",
    raw: multiYearResults,
    rawAr: multiYearResultsAr,
  },
  { path: "@docs/help/academics/publish-grading.md", raw: publishGrading, rawAr: publishGradingAr },
  { path: "@docs/help/academics/remedial-plans.md", raw: remedialPlans, rawAr: remedialPlansAr },
  {
    path: "@docs/help/academics/report-card-settings.md",
    raw: reportCardSettings,
    rawAr: reportCardSettingsAr,
  },
  { path: "@docs/help/academics/school-calendar.md", raw: schoolCalendar, rawAr: schoolCalendarAr },
  {
    path: "@docs/help/academics/staff-evaluation-criteria.md",
    raw: staffEvaluationCriteria,
    rawAr: staffEvaluationCriteriaAr,
  },
  {
    path: "@docs/help/academics/subject-coordinators.md",
    raw: subjectCoordinators,
    rawAr: subjectCoordinatorsAr,
  },
  {
    path: "@docs/help/academics/subjects-and-weights.md",
    raw: subjectsAndWeights,
    rawAr: subjectsAndWeightsAr,
  },
  { path: "@docs/help/academics/take-attendance.md", raw: takeAttendance, rawAr: takeAttendanceAr },
  {
    path: "@docs/help/academics/tawjihi-equivalency.md",
    raw: tawjihiEquivalency,
    rawAr: tawjihiEquivalencyAr,
  },
  { path: "@docs/help/academics/timetable.md", raw: timetable, rawAr: timetableAr },
  { path: "@docs/help/billing/offer-student-ai.md", raw: offerStudentAi, rawAr: offerStudentAiAr },
  {
    path: "@docs/help/billing/student-ai-sign-up.md",
    raw: studentAiSignUp,
    rawAr: studentAiSignUpAr,
  },
  { path: "@docs/help/billing/subscriptions.md", raw: subscriptions, rawAr: subscriptionsAr },
  { path: "@docs/help/finance/bank-accounts.md", raw: bankAccounts, rawAr: bankAccountsAr },
  { path: "@docs/help/finance/budgets.md", raw: budgets, rawAr: budgetsAr },
  {
    path: "@docs/help/finance/correct-invoice-or-payment.md",
    raw: correctInvoiceOrPayment,
    rawAr: correctInvoiceOrPaymentAr,
  },
  {
    path: "@docs/help/finance/create-invoice-batch.md",
    raw: createInvoiceBatch,
    rawAr: createInvoiceBatchAr,
  },
  {
    path: "@docs/help/finance/discounts-and-scholarships.md",
    raw: discountsAndScholarships,
    rawAr: discountsAndScholarshipsAr,
  },
  {
    path: "@docs/help/finance/einvoicing-jofotara.md",
    raw: einvoicingJofotara,
    rawAr: einvoicingJofotaraAr,
  },
  { path: "@docs/help/finance/fee-structure.md", raw: feeStructure, rawAr: feeStructureAr },
  {
    path: "@docs/help/finance/finance-activity-log.md",
    raw: financeActivityLog,
    rawAr: financeActivityLogAr,
  },
  { path: "@docs/help/finance/finance-reports.md", raw: financeReports, rawAr: financeReportsAr },
  { path: "@docs/help/finance/financial-hold.md", raw: financialHold, rawAr: financialHoldAr },
  { path: "@docs/help/finance/issue-refund.md", raw: issueRefund, rawAr: issueRefundAr },
  { path: "@docs/help/finance/late-fees.md", raw: lateFees, rawAr: lateFeesAr },
  { path: "@docs/help/finance/my-payslips.md", raw: myPayslips, rawAr: myPayslipsAr },
  {
    path: "@docs/help/finance/opening-balances.md",
    raw: openingBalances,
    rawAr: openingBalancesAr,
  },
  {
    path: "@docs/help/finance/payment-plans-and-vat.md",
    raw: paymentPlansAndVat,
    rawAr: paymentPlansAndVatAr,
  },
  { path: "@docs/help/finance/payroll-setup.md", raw: payrollSetup, rawAr: payrollSetupAr },
  { path: "@docs/help/finance/petty-cash.md", raw: pettyCash, rawAr: pettyCashAr },
  { path: "@docs/help/finance/record-payment.md", raw: recordPayment, rawAr: recordPaymentAr },
  { path: "@docs/help/finance/run-payroll.md", raw: runPayroll, rawAr: runPayrollAr },
  {
    path: "@docs/help/finance/student-ai-billing.md",
    raw: studentAiBilling,
    rawAr: studentAiBillingAr,
  },
  { path: "@docs/help/finance/vat-settings.md", raw: vatSettings, rawAr: vatSettingsAr },
  { path: "@docs/help/finance/workflows.md", raw: workflows, rawAr: workflowsAr },
  { path: "@docs/help/getting-started/add-student.md", raw: addStudent, rawAr: addStudentAr },
  {
    path: "@docs/help/getting-started/attendance-settings.md",
    raw: attendanceSettings,
    rawAr: attendanceSettingsAr,
  },
  { path: "@docs/help/getting-started/exam-system.md", raw: examSystem, rawAr: examSystemAr },
  {
    path: "@docs/help/getting-started/give-finance-role.md",
    raw: giveFinanceRole,
    rawAr: giveFinanceRoleAr,
  },
  {
    path: "@docs/help/getting-started/grades-and-sections.md",
    raw: gradesAndSections,
    rawAr: gradesAndSectionsAr,
  },
  {
    path: "@docs/help/getting-started/import-students.md",
    raw: importStudents,
    rawAr: importStudentsAr,
  },
  {
    path: "@docs/help/getting-started/invite-principal.md",
    raw: invitePrincipal,
    rawAr: invitePrincipalAr,
  },
  { path: "@docs/help/getting-started/invite-staff.md", raw: inviteStaff, rawAr: inviteStaffAr },
  {
    path: "@docs/help/getting-started/keep-your-own-lists.md",
    raw: keepYourOwnLists,
    rawAr: keepYourOwnListsAr,
  },
  { path: "@docs/help/getting-started/link-parent.md", raw: linkParent, rawAr: linkParentAr },
  { path: "@docs/help/getting-started/login-slips.md", raw: loginSlips, rawAr: loginSlipsAr },
  {
    path: "@docs/help/getting-started/onboarding-guide.md",
    raw: onboardingGuide,
    rawAr: onboardingGuideAr,
  },
  {
    path: "@docs/help/getting-started/school-profile.md",
    raw: schoolProfile,
    rawAr: schoolProfileAr,
  },
  {
    path: "@docs/help/getting-started/school-year-and-terms.md",
    raw: schoolYearAndTerms,
    rawAr: schoolYearAndTermsAr,
  },
  {
    path: "@docs/help/getting-started/send-announcement.md",
    raw: sendAnnouncement,
    rawAr: sendAnnouncementAr,
  },
  {
    path: "@docs/help/getting-started/student-and-parent-records.md",
    raw: studentAndParentRecords,
    rawAr: studentAndParentRecordsAr,
  },
] as const;

/** Published articles, sorted by category then `order` (see `buildArticles`). */
export const articles: readonly HelpArticle[] = buildArticles(ARTICLE_SOURCES);

export function articleBySlug(slug: string): HelpArticle | undefined {
  return articles.find((article) => article.slug === slug);
}

/**
 * Ranked help search for the global search palette, bound to the published catalogue: English and
 * Arabic, prefix match on the last word, best heading for deep links, role boost (never a filter).
 * See `searchHelpArticles`.
 */
export function searchHelp(query: string, options: HelpSearchOptions = {}): HelpSearchHit[] {
  return searchHelpArticles(query, articles, options);
}

/** The `/help` home page filter: every article for an empty query, else matches best first. */
export function filterHelpCatalog(query: string): HelpArticle[] {
  return searchArticles(query, articles);
}

// Home and article pages only need these from `content.ts`; re-exporting keeps their imports to a
// single module, so replacements stay simple under `bun test` (see `help.test.tsx`).
export {
  articleBodyForPage,
  CATEGORY_ORDER,
  categoryLabel,
  helpPath,
  localizeArticle,
} from "./content";
export type { HelpSearchOptions } from "./content";
export type { HelpArticle, HelpSearchHit } from "./content.types";
