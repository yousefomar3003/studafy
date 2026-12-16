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
  attendance_settings: "attendance-settings",
  grades_sections: "grades-and-sections",
  students_parents: "import-students",
  teachers_staff: "invite-staff",
  finance_access: "give-finance-role",
  einvoicing: "einvoicing-jofotara",
  late_fee_rule: "late-fees",
  financial_hold: "financial-hold",
  records: "student-and-parent-records",
  timetable: "build-timetable",
  login_slips: "login-slips",
  first_announcement: "send-announcement",
  // Principal
  grading_system: "grading-scale",
  subjects: "subjects-and-weights",
  weights: "subjects-and-weights",
  teacher_assignments: "assign-teachers",
  coordinators: "subject-coordinators",
  report_card: "report-card-settings",
  exam_weeks: "exam-weeks",
  lesson_plan_approvals: "lesson-plan-approvals",
  graduation_requirements: "graduation-requirements",
  // Finance
  fee_structure: "fee-structure",
  instalments: "payment-plans-and-vat",
  discounts: "discounts-and-scholarships",
  student_ai_billing: "student-ai-billing",
  opening_balances: "opening-balances",
  first_invoices: "create-invoice-batch",
  bank_accounts: "bank-accounts",
  payroll_setup: "payroll-setup",
  budgets: "budgets",
};
