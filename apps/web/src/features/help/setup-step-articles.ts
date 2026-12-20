/**
 * The help article that walks through each setup-guide step (`@studafy/setup-guide` step id →
 * article slug, rendered at `/help/<slug>`), in English and Arabic; `content.test.ts` checks both.
 * Every step has one; a new step joins that test's STEPS_AWAITING_ARTICLE list until its article is
 * written and mapped here, and shows no "How to" link meanwhile.
 */
export const SETUP_STEP_ARTICLES: Readonly<Record<string, string>> = {
  // School admin
  school_profile: "school-profile",
  academic_year: "school-year-and-terms",
  finance_access: "give-finance-role",
  teachers_staff: "invite-staff",
  attendance_officers: "invite-staff",
  grades_sections: "grades-and-sections",
  attendance_settings: "attendance-settings",
  records: "student-and-parent-records",
  students_parents: "import-students",
  einvoicing: "einvoicing-jofotara",
  sibling_discount: "discounts-and-scholarships",
  late_fee_rule: "late-fees",
  financial_hold: "financial-hold",
  login_slips: "login-slips",
  first_announcement: "send-announcement",
  alerts_parent_app: "school-profile",
  extra_admin: "invite-staff",
  custom_lists: "keep-your-own-lists",
  // Principal
  lesson_plan_approvals: "lesson-plan-approvals",
  grading_system: "grading-scale",
  weights: "subjects-and-weights",
  report_card: "report-card-settings",
  teacher_assignments: "assign-teachers",
  homeroom_teachers: "attendance-settings",
  coordinators: "subject-coordinators",
  graduation_requirements: "graduation-requirements",
  timetable: "build-timetable",
  exam_weeks: "exam-weeks",
  learning_outcomes: "lesson-plan-approvals",
  // Finance
  bank_accounts: "bank-accounts",
  petty_cash: "petty-cash",
  fee_structure: "fee-structure",
  discounts: "discounts-and-scholarships",
  opening_balances: "opening-balances",
  student_ai_billing: "student-ai-billing",
  first_invoices: "create-invoice-batch",
  payroll_setup: "payroll-setup",
  budgets: "budgets",
  payslip_settings: "payroll-setup",
};
