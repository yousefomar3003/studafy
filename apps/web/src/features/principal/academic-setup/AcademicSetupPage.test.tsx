import { ApiError } from "@studafy/api-client";
import { ToastProvider } from "@studafy/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, mock, test } from "bun:test";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AuthProvider } from "../../../lib/auth";
import { expectNoA11yViolations } from "../../../lib/test/axe";
import { createTestSessionStore } from "../../../lib/test/session";

import type { ComponentType } from "react";

/**
 * Academic setup: a section's subjects show where each comes from (inherited vs override vs
 * excluded) with outdated-override actions; the subject editor checks weight totals live; a save
 * that would recalculate recorded marks shows its impact and is resent only once confirmed; and a
 * blocked student's certificate readiness lists why.
 */

const STAMP = { created_at: "2026-08-01T00:00:00.000Z", updated_at: "2026-08-01T00:00:00.000Z" };
const YEAR = {
  id: "year-1",
  school_id: "school-1",
  code: "2026",
  name: "2026-2027",
  status: "active",
  starts_on: "2026-09-01",
  ends_on: "2027-06-30",
  ...STAMP,
};
const TERMS = [
  {
    id: "term-1",
    name: "Term 1",
    sequence_number: 1,
    starts_on: "2026-09-01",
    ends_on: "2027-01-31",
  },
  {
    id: "term-2",
    name: "Term 2",
    sequence_number: 2,
    starts_on: "2027-02-01",
    ends_on: "2027-06-30",
  },
].map((term) => ({
  ...term,
  school_id: "school-1",
  academic_year_id: "year-1",
  code: term.id,
  status: "active",
  ...STAMP,
}));
const GRADE_10 = {
  id: "grade-10",
  school_id: "school-1",
  name: "Grade 10",
  sort_order: 10,
  ...STAMP,
};
const SECTION_10C = {
  id: "sec-10c",
  school_id: "school-1",
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  name: "C",
  student_count: 1,
  ...STAMP,
};
const OVERVIEW = {
  year: { id: "year-1", code: "2026", name: "2026-2027", grading_config_status: "active" },
  grades: [],
  counts: {
    grades: 1,
    subjects_invalid: 0,
    sections: 1,
    sections_with_overrides: 1,
    outdated_overrides: 1,
    missing_teacher_assignments: 0,
    students_with_incomplete_marks: 0,
    mark_sheets_awaiting_approval: 0,
    assessment_releases_awaiting_approval: 1,
    proposed_assessments: 0,
    certificates_ready: 0,
    certificates_blocked: 0,
    certificates_needing_reissue: 0,
  },
  issues: [],
};
const SECTION_SUBJECTS = {
  section: {
    id: "sec-10c",
    name: "C",
    academic_year_id: "year-1",
    grade_level_id: "grade-10",
    grade_level_name: "Grade 10",
  },
  subjects: [
    {
      subject_id: "sub-math",
      subject_code: "MATH",
      subject_name: "Mathematics",
      source: "inherited",
      config_id: "cfg-math",
      grade_config_id: "cfg-math",
      override_config_id: null,
      requirement: "mandatory",
      outdated: false,
      grade_revision: 1,
      based_on_revision: null,
      teachers: [{ teacher_id: "t-1", name: "Rana Saleh", assignment_id: "as-1" }],
    },
    {
      subject_id: "sub-sci",
      subject_code: "SCI",
      subject_name: "Science",
      source: "override",
      config_id: "cfg-sci-c",
      grade_config_id: "cfg-sci",
      override_config_id: "cfg-sci-c",
      requirement: "mandatory",
      outdated: true,
      grade_revision: 3,
      based_on_revision: 2,
      teachers: [{ teacher_id: "t-2", name: "Omar Aziz", assignment_id: null }],
    },
    {
      subject_id: "sub-art",
      subject_code: "ART",
      subject_name: "Art",
      source: "excluded",
      config_id: null,
      grade_config_id: "cfg-art",
      override_config_id: "cfg-art-c",
      requirement: "optional",
      outdated: false,
      grade_revision: 1,
      based_on_revision: 1,
      teachers: [],
    },
  ],
};
/** A valid weighted configuration: one term category at 100%, terms 50/50, one exam per term. */
const MATH_CONFIG = {
  id: "cfg-math",
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  section_id: null,
  subject: { id: "sub-math", code: "MATH", name: "Mathematics" },
  requirement: "mandatory",
  include_in_average: true,
  include_on_certificate: true,
  average_weight: 1,
  grading_method: "weighted",
  max_marks: 100,
  pass_percentage: 50,
  final_exam_pass_percentage: null,
  grade_scale_id: null,
  effective_scale_name: null,
  rounding_decimals: 2,
  rounding_mode: "half_up",
  missing_mark_policy: "incomplete",
  absent_policy: "incomplete",
  retake_policy: "none",
  retake_cap_percentage: null,
  teachers_can_add_assessments: false,
  teacher_assessments_require_approval: true,
  instructions: null,
  is_excluded: false,
  revision: 1,
  based_on_revision: null,
  term_weights: [
    { term_id: "term-1", term_name: "Term 1", sequence_number: 1, weight: 50 },
    { term_id: "term-2", term_name: "Term 2", sequence_number: 2, weight: 50 },
  ],
  categories: [
    {
      id: "cat-exams",
      name: "Exams",
      kind: "exam",
      scope: "term",
      weight: 100,
      aggregation: "weighted_average",
      drop_lowest: 0,
      sort_order: 0,
    },
  ],
  assessments: ["term-1", "term-2"].map((termId, index) => ({
    id: `asm-${termId}`,
    category_id: "cat-exams",
    term_id: termId,
    section_id: null,
    name: `Exam ${index + 1}`,
    max_marks: 100,
    weight: 1,
    is_mandatory: true,
    assessment_date: null,
    due_date: null,
    status: "active",
    sort_order: index,
    mark_count: 6,
  })),
  weight_summary: { termCategoryTotal: 100, annualTotal: 100, valid: true },
  issues: [],
  valid: true,
  mark_count: 12,
  updated_at: "2026-10-01T00:00:00.000Z",
};
const IMPACT = {
  config_id: "cfg-math",
  is_grade_default: true,
  revision: 1,
  mark_count: 12,
  inheriting_sections: [{ section_id: "sec-10c", name: "C", mark_count: 12 }],
  overriding_sections: [
    {
      section_id: "sec-10d",
      name: "D",
      config_id: "cfg-math-d",
      excluded: false,
      based_on_revision: 1,
      outdated: false,
    },
  ],
  finalized_sections: [{ section_id: "sec-10a", name: "A", term_id: "term-1" }],
};
const FINALIZATION = {
  id: "fin-1",
  academic_year_id: "year-1",
  section_id: "sec-10c",
  term_id: null,
  version: 1,
  status: "finalized",
  finalized_by_user_id: "user-1",
  finalized_at: "2027-06-30T10:00:00.000Z",
  supersedes_id: null,
  correction_reason: null,
  superseded_at: null,
};

function studentResult(id: string, first: string, status: "complete" | "incomplete") {
  return {
    student_id: id,
    first_name: first,
    last_name: "Haddad",
    admission_number: `ADM-${id}`,
    status,
    average_percentage: status === "complete" ? 81.5 : null,
    total_obtained: status === "complete" ? 81.5 : null,
    total_max: status === "complete" ? 100 : null,
    grade_label: status === "complete" ? "B" : null,
    result_display: status === "complete" ? { format: "out_of", value: 16.3, max: 20 } : null,
    subjects_failed: 0,
    academic_status: status === "complete" ? "promoted" : "incomplete",
    subjects: [],
    class_rank:
      status === "complete"
        ? {
            status: "ranked",
            basis: "average",
            scope: "grade_level",
            rank: 3,
            cohort_size: 120,
            percentile: 97,
          }
        : {
            status: "not_ranked",
            basis: "average",
            scope: "grade_level",
            rank: null,
            cohort_size: 120,
            percentile: null,
          },
  };
}

const TOP_STUDENTS = {
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  term_id: null,
  enabled: true,
  basis: "average",
  scope: "grade_level",
  visibility: "students_and_parents",
  groups: [
    {
      section_id: null,
      section_name: null,
      status: "ranked",
      pending_sections: [],
      cohort_size: 120,
      students: [
        ["s-1", "Lina", 1, 98.5, 99],
        ["s-3", "Yara", 2, 97, 98],
        ["s-4", "Adam", 2, 97, 98],
      ].map(([id, first, rank, value, percentile]) => ({
        student_id: id,
        first_name: first,
        last_name: "Haddad",
        admission_number: `ADM-${id}`,
        section_id: "sec-10c",
        section_name: "C",
        rank,
        percentile,
        value,
      })),
    },
  ],
};

const RATINGS = [
  { code: "excellent", label: "Excellent", label_ar: "ممتاز" },
  { code: "good", label: "Good", label_ar: "جيد" },
];
const REPORT_SETTINGS = {
  show_subject_comments: true,
  show_teacher_comment: true,
  show_principal_comment: true,
  show_attendance: true,
  show_conduct: true,
  conduct_ratings: RATINGS,
  conduct_ratings_default: false,
};
const REPORT_NOTES = {
  section_id: "sec-10c",
  term_id: null,
  finalized: false,
  editable: true,
  can_edit_class_notes: true,
  can_edit_principal_comment: true,
  settings: REPORT_SETTINGS,
  subjects: [{ subject_id: "sub-math", subject_name: "Mathematics", can_comment: true }],
  students: [
    {
      student_id: "s-1",
      first_name: "Lina",
      last_name: "Haddad",
      admission_number: "A-1",
      teacher_comment: null,
      principal_comment: "Keep it up.",
      conduct_code: null,
      subject_comments: [],
    },
  ],
};
const CERTIFICATE = {
  id: "cert-1",
  kind: "annual_certificate",
  serial_number: "2026-C-ABC",
  status: "issued",
  academic_year_id: "year-1",
  student_id: "s-1",
  finalization_id: "fin-1",
  issued_at: "2027-06-30T09:00:00.000Z",
  supersedes_id: null,
  reissue_reason: null,
  revoked_at: null,
  revoke_reason: null,
  content_sha256: "a".repeat(64),
  needs_reissue: false,
  content: {
    version: 1,
    kind: "annual_certificate",
    serial_number: "2026-C-ABC",
    issued_at: "2027-06-30T09:00:00.000Z",
    school: { id: "school-1", name: "Studafy School" },
    academic_year: { id: "year-1", code: "2026", name: "2026-2027" },
    term: null,
    student: { id: "s-1", first_name: "Lina", last_name: "Haddad", admission_number: "A-1" },
    grade_level_name: "Grade 10",
    section_name: "C",
    subjects: [
      {
        code: "MATH",
        name: "Mathematics",
        requirement: "mandatory",
        marks_obtained: 81.5,
        max_marks: 100,
        percentage: 81.5,
        grade_label: "B",
        passed: true,
        exempt: false,
        terms: [],
        comment: "Strong problem solver.",
      },
    ],
    overall: {
      average_percentage: 81.5,
      total_obtained: 81.5,
      total_max: 100,
      grade_label: "B",
      subjects_failed: 0,
      academic_status: "promoted",
    },
    report: {
      teacher_comment: "A kind and focused classmate.",
      principal_comment: "Well done this year.",
      conduct: { code: "excellent", label: "Excellent", label_ar: "ممتاز" },
      attendance: {
        from: "2026-09-01",
        to: "2027-06-30",
        days_recorded: 170,
        days_present: 164,
        days_absent: 4,
        days_late: 3,
        days_excused: 2,
      },
    },
    finalization: { id: "fin-1", version: 1, finalized_at: "2027-06-29T09:00:00.000Z" },
    issued_by: { user_id: "user-1", name: "Huda Karim" },
    reissue: null,
  },
};

const IELTS_EXAM = {
  id: "exam-ielts",
  code: "IELTS",
  name: "IELTS Academic",
  preset_key: "ielts",
  total_mode: "average",
  total_rounding_step: 0.5,
  total_min: 0,
  total_max: 9,
  per_subject: false,
  show_on_transcript: true,
  archived_at: null,
  result_count: 3,
  components: ["Listening", "Reading"].map((name, index) => ({
    id: `c-${index}`,
    name,
    score_type: "numeric",
    min_score: 0,
    max_score: 9,
    step: 0.5,
    allowed_labels: null,
    sort_order: index,
    has_scores: true,
  })),
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
};

const IGCSE_SESSION = {
  id: "session-igcse",
  exam: {
    id: "exam-igcse",
    code: "IGCSE",
    name: "IGCSE (A*-G)",
    per_subject: true,
    archived: false,
  },
  series: "May/June 2027",
  entry_deadline: "2027-02-21",
  starts_on: "2027-04-27",
  ends_on: "2027-06-10",
  results_date: "2027-08-12",
  note: null,
  draft_count: 1,
  entered_count: 1,
  withdrawn_count: 0,
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
};

const examEntry = (id: string, first: string, status: string, candidate: string | null) => ({
  id,
  session_id: "session-igcse",
  student: {
    id: `stu-${first.toLowerCase()}`,
    admission_number: `A-${first}`,
    first_name: first,
    last_name: "Haddad",
    grade_level_name: "Grade 10",
    section_name: "C",
  },
  candidate_number: candidate,
  status,
  note: null,
  subjects: [
    {
      subject_id: "sub-math",
      code: "IG-MATH",
      name: "IGCSE Mathematics",
      tier: "Extended",
      option_code: "0580",
    },
  ],
  result_count: 0,
  entered_at: status === "draft" ? null : "2026-10-01T00:00:00.000Z",
  withdrawn_at: null,
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
});

const SESSION_ENTRIES = {
  session: IGCSE_SESSION,
  entries: [
    examEntry("entry-lina", "Lina", "entered", "JO-0001"),
    examEntry("entry-sami", "Sami", "draft", null),
  ],
  subject_counts: [
    {
      subject_id: "sub-math",
      code: "IG-MATH",
      name: "IGCSE Mathematics",
      draft: 1,
      entered: 1,
      withdrawn: 0,
    },
  ],
};

const EXTERNAL_EXAM_PRESETS = [
  {
    key: "tawjihi",
    code: "HS_EXAM",
    name: "High school exam (General Secondary Education Certificate)",
    total_mode: "average",
    total_rounding_step: null,
    total_min: 0,
    total_max: 100,
    per_subject: false,
    show_on_transcript: true,
    note: "Default subjects.",
    components: [],
  },
];

const DIPLOMA = {
  id: "set-diploma",
  name: "High school diploma",
  grade_levels: [{ id: "grade-10", name: "Grade 10" }],
  applies_from_academic_year: null,
  is_active: true,
  visible_to_students_and_parents: true,
  rules: [
    {
      id: "rule-credits",
      type: "total_credits",
      min_value: 24,
      group_name: null,
      subjects: [],
      external_exam: null,
    },
    {
      id: "rule-english",
      type: "group_credits",
      min_value: 4,
      group_name: "English",
      subjects: [{ id: "eng", code: "ENG", name: "English" }],
      external_exam: null,
    },
  ],
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
};

const GRADUATION_REPORT = {
  academic_year_id: "year-1",
  grade_level_id: "grade-10",
  students_checked: 2,
  students: [
    {
      student_id: "stu-badr",
      first_name: "Badr",
      last_name: "Nasser",
      admission_number: "A-2",
      section_name: "C",
      status: "not_met",
      sets: [
        {
          set: {
            id: "set-diploma",
            name: "High school diploma",
            visible_to_students_and_parents: true,
          },
          status: "not_met",
          rules_met: 1,
          rules_total: 2,
          rules: [
            {
              ...DIPLOMA.rules[1],
              status: "not_met",
              current: 2,
              required: 4,
              missing_subjects: [],
            },
          ],
        },
      ],
    },
    {
      student_id: "stu-lina",
      first_name: "Lina",
      last_name: "Haddad",
      admission_number: "A-1",
      section_name: "C",
      status: "pending",
      sets: [],
    },
  ],
};

const MATH_COORDINATOR = {
  id: "coord-1",
  academic_year_id: "year-1",
  subject_id: "sub-math",
  subject_code: "MTH",
  subject_name: "Mathematics",
  user_id: "user-omar",
  user_name: "Omar Aziz",
  grade_levels: [{ id: "grade-10", name: "Grade 10" }],
  ...STAMP,
};

const PLANNING_SETTINGS = {
  show_outcomes_on_report_cards: false,
  lesson_plan_lead_days: 1,
  term_plan_due_days: 7,
  achievement_levels: [
    { level: 1, label: "Beginning", label_ar: null },
    { level: 2, label: "Developing", label_ar: null },
    { level: 3, label: "Meeting", label_ar: null },
    { level: 4, label: "Exceeding", label_ar: null },
  ],
  achievement_levels_default: true,
};

const FRACTIONS_OUTCOME = {
  id: "outcome-1",
  subject_id: "sub-math",
  subject_code: "MTH",
  subject_name: "Mathematics",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  code: "M10.1",
  text: "Adds fractions",
  text_ar: "يجمع الكسور",
  strand: "Number",
  sort_order: 1,
  archived: false,
  in_use: true,
  ...STAMP,
};

const PLAN_HEADER = {
  academic_year_id: "year-1",
  term_id: "term-1",
  term_name: "Term 1",
  section_id: "sec-10c",
  section_name: "C",
  grade_level_id: "grade-10",
  grade_level_name: "Grade 10",
  subject_id: "sub-math",
  subject_name: "Mathematics",
  author_user_id: "user-2",
  author_name: "Omar Aziz",
  status: "submitted",
  first_submitted_at: "2026-09-12T08:00:00.000Z",
  submitted_at: "2026-09-12T08:00:00.000Z",
  reviewed_at: null,
  reviewed_by_user_id: null,
  reviewed_by_name: null,
  review_comment: null,
  due_on: "2026-09-08",
  on_time: false,
  ...STAMP,
};

const TERM_PLAN = {
  ...PLAN_HEADER,
  id: "plan-1",
  can_edit: false,
  can_submit: false,
  can_delete: false,
  can_review: true,
  notes: "Number first",
  weeks: [
    {
      week_number: 1,
      starts_on: null,
      unit: "Fractions",
      notes: null,
      outcomes: [
        { id: "outcome-1", code: "M10.1", text: "Adds fractions", text_ar: null, strand: null },
      ],
    },
  ],
};

const PLAN_COVERAGE = {
  academic_year_id: "year-1",
  term_id: "term-1",
  term_name: "Term 1",
  rows: [
    {
      section_id: "sec-10c",
      section_name: "C",
      grade_level_name: "Grade 10",
      subject_id: "sub-math",
      subject_name: "Mathematics",
      teacher_names: ["Omar Aziz"],
      term_plan: {
        id: "plan-1",
        status: "submitted",
        submitted_at: "2026-09-12T08:00:00.000Z",
        on_time: false,
      },
      term_plan_due_on: "2026-09-08",
      lesson_plans: {
        total: 4,
        draft: 1,
        submitted: 1,
        approved: 2,
        returned: 0,
        on_time: 2,
        late: 1,
        overdue: 1,
      },
      outcomes: { total: 6, covered: 3 },
    },
  ],
};

const GET_RESPONSES: Record<string, unknown> = {
  "/api/grading/planning-settings": PLANNING_SETTINGS,
  "/api/grading/learning-outcomes": { outcomes: [FRACTIONS_OUTCOME] },
  "/api/grading/plan-coverage": PLAN_COVERAGE,
  "/api/grading/plan-reviews": {
    academic_year_id: "year-1",
    status: "submitted",
    term_plans: [
      { ...PLAN_HEADER, id: "plan-1", week_count: 1, outcome_count: 1, can_review: true },
    ],
    lesson_plans: [],
  },
  "/api/grading/term-plans/{planId}": TERM_PLAN,
  "/api/grading/years/{yearId}/subject-coordinators": { coordinators: [MATH_COORDINATOR] },
  "/api/grading/graduation-requirement-sets": { sets: [DIPLOMA] },
  "/api/grading/graduation-requirements/report": GRADUATION_REPORT,
  "/api/grading/external-exams": { exams: [IELTS_EXAM] },
  "/api/grading/external-exam-presets": { presets: EXTERNAL_EXAM_PRESETS },
  "/api/grading/external-exam-sessions": { sessions: [IGCSE_SESSION] },
  "/api/grading/external-exam-sessions/{sessionId}/entries": SESSION_ENTRIES,
  "/api/grading/report-card-settings": REPORT_SETTINGS,
  "/api/grading/document-language-settings": {
    report_card_language: "viewer",
    certificate_language: "viewer",
    transcript_language: "viewer",
    school_name_ar: null,
  },
  "/api/grading/sections/{sectionId}/report-notes": REPORT_NOTES,
  "/api/grading/certificates/{certificateId}": CERTIFICATE,
  "/api/academics/years": { academic_years: [YEAR], total: 1 },
  "/api/academics/years/{yearId}/terms": { terms: TERMS, total: TERMS.length },
  "/api/academics/grade-levels": { grade_levels: [GRADE_10], total: 1 },
  "/api/academics/sections": { sections: [SECTION_10C], total: 1 },
  "/api/academics/subjects": { subjects: [], total: 0 },
  "/api/academics/sections/{sectionId}/students": { students: [], total: 0 },
  "/api/grading/years/{yearId}/overview": OVERVIEW,
  "/api/grading/years/{yearId}/scales": { scales: [] },
  "/api/grading/years/{yearId}/programs": {
    programs: [
      {
        id: "prog-10",
        academic_year_id: "year-1",
        grade_level_id: "grade-10",
        grade_level_name: "Grade 10",
        grade_scale_id: null,
        max_failed_subjects_for_supplementary: 2,
        mark_approval_required: false,
        average_rounding_decimals: 2,
        average_rounding_mode: "half_up",
        result_format: "percentage",
        result_scale_max: null,
        rank_enabled: false,
        rank_basis: "average",
        rank_scope: "section",
        rank_visibility: "staff",
        descriptors: [],
        updated_at: "2026-10-01T00:00:00.000Z",
      },
    ],
  },
  "/api/grading/years/{yearId}/programs/{gradeLevelId}/subjects": { configs: [MATH_CONFIG] },
  "/api/grading/years/{yearId}/programs/{gradeLevelId}/top-students": TOP_STUDENTS,
  "/api/grading/subject-configs/{configId}": MATH_CONFIG,
  "/api/grading/subject-configs/{configId}/impact": IMPACT,
  "/api/grading/sections/{sectionId}/subjects": SECTION_SUBJECTS,
  "/api/grading/sections/{sectionId}/subject-enrollments": { enrollments: [] },
  "/api/grading/finalizations": {
    finalizations: [
      { ...FINALIZATION, section_name: "C", grade_level_name: "Grade 10", term_name: null },
    ],
  },
  "/api/grading/finalizations/{finalizationId}": {
    finalization: FINALIZATION,
    results: [studentResult("s-1", "Lina", "complete"), studentResult("s-2", "Sami", "incomplete")],
  },
  "/api/grading/finalizations/{finalizationId}/certificates/readiness": {
    students: [
      {
        student_id: "s-1",
        first_name: "Lina",
        last_name: "Haddad",
        state: "ready",
        reasons: [],
        certificate_id: null,
      },
      {
        student_id: "s-2",
        first_name: "Sami",
        last_name: "Haddad",
        state: "blocked",
        reasons: ["Mathematics is incomplete: Exam 2 has no mark."],
        certificate_id: null,
      },
    ],
  },
  "/api/grading/certificates": { certificates: [] },
  "/api/grading/sections/{sectionId}/diploma-core": {
    section_id: "sec-10c",
    section_name: "C",
    grade_level_name: "Grade 10",
    academic_year_id: "year-1",
    enabled: true,
    predicted_enabled: false,
    editable: true,
    students: [
      {
        student_id: "s-1",
        first_name: "Lina",
        last_name: "Haddad",
        admission_number: "ADM-s-1",
        final: { tok_grade: "B", ee_grade: null, cas_complete: true, updated_at: STAMP.updated_at },
        predicted: null,
      },
    ],
  },
  "/api/grading/years/{yearId}/proposed-assessments": { assessments: [] },
  "/api/grading/years/{yearId}/assessment-releases": {
    releases: [
      {
        id: "release-1",
        section_id: "sec-10c",
        subject_id: "sub-math",
        term_id: "term-1",
        assessment_id: "asm-first",
        status: "submitted",
        submitted_by_user_id: "user-2",
        submitted_at: "2026-10-20T09:00:00.000Z",
        decided_by_user_id: null,
        decided_at: null,
        return_reason: null,
        updated_at: "2026-10-20T09:00:00.000Z",
        section_name: "C",
        grade_level_name: "Grade 10",
        subject_name: "Mathematics",
        term_name: "Term 1",
        assessment_name: "First exam",
        max_marks: 50,
        submitted_by_name: "Omar Aziz",
      },
    ],
  },
  "/api/grading/years/{yearId}/mark-sheets": {
    sheets: [
      {
        id: "sheet-1",
        section_id: "sec-10c",
        subject_id: "sub-sci",
        term_id: "term-1",
        status: "submitted",
        submitted_by_user_id: "user-2",
        submitted_at: "2026-12-01T09:00:00.000Z",
        decided_by_user_id: null,
        decided_at: null,
        return_reason: null,
        updated_at: "2026-12-01T09:00:00.000Z",
        section_name: "C",
        grade_level_name: "Grade 10",
        subject_name: "Science",
        term_name: "Term 1",
        submitted_by_name: "Omar Aziz",
      },
    ],
  },
};

const RESPONSES_BY_PATH = new Map(Object.entries(GET_RESPONSES));
const getMock = mock((path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: RESPONSES_BY_PATH.get(path) }),
);
const postMock = mock((path: string, _init?: unknown) => {
  if (path === "/api/grading/finalizations/{finalizationId}/certificates") {
    return Promise.resolve<unknown>({ data: { issued: ["cert-1"], skipped: [] } });
  }
  return Promise.resolve<unknown>({ data: MATH_CONFIG });
});
const putMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { config: MATH_CONFIG, affected_section_ids: [] } }),
);
const deleteMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: undefined }),
);
const patchMock = mock((_path: string, _init?: unknown) =>
  Promise.resolve<unknown>({ data: { ...MATH_COORDINATOR, grade_levels: [] } }),
);
mock.module("../../../lib/api", () => ({
  api: { GET: getMock, POST: postMock, PUT: putMock, PATCH: patchMock, DELETE: deleteMock },
}));

async function renderAt(tab: string, query = "") {
  const Page: ComponentType = (await import("./AcademicSetupPage")).default;
  const store = await createTestSessionStore(["PRINCIPAL"]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter
            initialEntries={[`/portal/principal/academic-setup${tab}?year=year-1${query}`]}
          >
            <main>
              <Routes>
                <Route path="/portal/principal/academic-setup/*" element={<Page />} />
              </Routes>
            </main>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`No table row contains "${text}"`);
  return row;
}

afterEach(() => {
  cleanup();
  getMock.mockClear();
  postMock.mockClear();
  putMock.mockReset();
  putMock.mockImplementation(() =>
    Promise.resolve<unknown>({ data: { config: MATH_CONFIG, affected_section_ids: [] } }),
  );
  deleteMock.mockClear();
  patchMock.mockClear();
});

describe("AcademicSetupPage", () => {
  test("tells inherited, overridden and excluded section subjects apart, and keeps an outdated override", async () => {
    await renderAt("/sections");

    expect(await screen.findByText("Mathematics")).toBeTruthy();
    expect(within(rowOf("Mathematics")).getByText("Inherited from grade")).toBeTruthy();
    const science = rowOf("Science");
    expect(within(science).getByText("Section override")).toBeTruthy();
    expect(within(science).queryByText("Inherited from grade")).toBeNull();
    expect(within(rowOf("Art")).getByText("Not offered")).toBeTruthy();

    // The grade default moved on after Science was overridden: offer both ways forward.
    expect(within(science).getByText("Outdated")).toBeTruthy();
    expect(
      within(science).getByRole("button", { name: "Accept the grade default for Science" }),
    ).toBeTruthy();
    fireEvent.click(within(science).getByRole("button", { name: "Keep the override for Science" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/grading/subject-configs/{configId}/keep", {
        params: { path: { configId: "cfg-sci-c" } },
      }),
    );

    // An inherited subject can be customized or excluded; it has no outdated actions.
    const math = rowOf("Mathematics");
    expect(
      within(math).getByRole("button", { name: "Customize Mathematics for this section" }),
    ).toBeTruthy();
    expect(within(math).queryByText("Outdated")).toBeNull();
  });

  test("checks the weight totals live as the rules are edited", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("button", { name: "Edit Mathematics" }));
    const category = await screen.findByRole("group", { name: "Category: Exams" });
    expect(screen.getByText("Weights add up.")).toBeTruthy();
    expect(screen.getByText("Term categories total 100% of 100%")).toBeTruthy();

    fireEvent.change(within(category).getByRole("spinbutton", { name: "Weight" }), {
      target: { value: "90" },
    });

    expect(await screen.findByText("Term categories total 90% of 100%")).toBeTruthy();
    expect(screen.getByText("Term category weights total 90%; they must total 100%.")).toBeTruthy();
    expect(screen.getByText("Weights don't add up yet.")).toBeTruthy();
    // The year is published, so a configuration with errors cannot be saved.
    expect(
      screen.getByText("The year is published, so these problems must be fixed before saving."),
    ).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("a new assessment starts with no maximum, and saving waits until one is entered", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("button", { name: "Edit Mathematics" }));
    const category = await screen.findByRole("group", { name: "Category: Exams" });
    // The existing assessments keep their saved maximum.
    const existing = within(category).getByRole("group", { name: "Assessment: Exam 1" });
    expect(
      (within(existing).getByRole("spinbutton", { name: "Max marks" }) as HTMLInputElement).value,
    ).toBe("100");

    fireEvent.click(within(category).getByRole("button", { name: "Add assessment" }));
    const added = await within(category).findByRole("group", { name: "Assessment: Assessment 3" });
    const max = within(added).getByRole("spinbutton", { name: "Max marks" }) as HTMLInputElement;
    expect(max.value).toBe("");
    expect(max.required).toBe(true);

    fireEvent.change(within(added).getByRole("textbox", { name: "Assessment name" }), {
      target: { value: "Quiz" },
    });
    // The live check names the missing maximum, and the published year cannot save around it.
    expect(await screen.findByText('"Quiz" needs maximum marks above 0.')).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(max, { target: { value: "20" } });
    await waitFor(() =>
      expect(screen.queryByText('"Quiz" needs maximum marks above 0.')).toBeNull(),
    );
    expect(putMock).not.toHaveBeenCalled();
  });

  test("drags a subject's weight on a slider, with an exact box beside it", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("button", { name: "Edit Mathematics" }));
    const slider = (await screen.findByRole("slider", {
      name: "Weight in the overall average",
    })) as HTMLInputElement;
    const exact = screen.getByRole("spinbutton", { name: "Exact weight" }) as HTMLInputElement;
    expect([slider.value, exact.value]).toEqual(["1", "1"]);

    fireEvent.change(slider, { target: { value: "3.5" } });
    expect(exact.value).toBe("3.5");
    expect(slider.getAttribute("aria-valuetext")).toBe("Counts as 3.5×");

    // A weight past the slider's end is kept; the slider rests at its end.
    fireEvent.change(exact, { target: { value: "15" } });
    expect([slider.value, exact.value]).toEqual(["10", "15"]);
  });

  test("a grade can show its final result as a GPA", async () => {
    await renderAt("/subjects");

    const format = await screen.findByRole("combobox", { name: "Final result shown as" });
    fireEvent.click(format);
    fireEvent.click(screen.getByRole("option", { name: "GPA (e.g. out of 4)" }));
    const max = screen.getByRole("spinbutton", { name: /GPA out of/ }) as HTMLInputElement;
    expect(max.value).toBe("4");
    putMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save policies" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [path, init] = putMock.mock.calls[0]! as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/api/grading/years/{yearId}/programs/{gradeLevelId}");
    expect(init.body).toMatchObject({ result_format: "gpa", result_scale_max: 4 });
  });

  test("a grade can switch on predicted grades and show them to families", async () => {
    await renderAt("/subjects");

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Teachers record predicted grades" }),
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Predicted grades are seen by" }));
    fireEvent.click(screen.getByRole("option", { name: "Staff, students and parents" }));
    putMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save policies" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [, init] = putMock.mock.calls[0]! as [string, { body: Record<string, unknown> }];
    expect(init.body).toMatchObject({
      predicted_grades_enabled: true,
      predicted_grades_visibility: "students_and_parents",
    });
  });

  test("a grade can rank its students across the grade, shown to students and parents", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("checkbox", { name: "Rank students in this grade" }));
    // A percentage grade ranks by its average only.
    fireEvent.click(screen.getByRole("combobox", { name: "Rank by" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Average"]);
    fireEvent.click(screen.getByRole("option", { name: "Average" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Rank among" }));
    fireEvent.click(screen.getByRole("option", { name: "The whole grade" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Who sees the rank" }));
    fireEvent.click(screen.getByRole("option", { name: "Staff, students and parents" }));
    putMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save policies" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [, init] = putMock.mock.calls[0]! as [string, { body: Record<string, unknown> }];
    expect(init.body).toMatchObject({
      rank_enabled: true,
      rank_basis: "average",
      rank_scope: "grade_level",
      rank_visibility: "students_and_parents",
    });
  });

  test("a grade can show its result as the IB Diploma total, with the IB rules as editable defaults", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("combobox", { name: "Final result shown as" }));
    fireEvent.click(
      screen.getByRole("option", { name: "IB Diploma points total (e.g. out of 45)" }),
    );
    const max = screen.getByRole("spinbutton", { name: /Total out of/ }) as HTMLInputElement;
    expect(max.value).toBe("45");
    // The defaults are labelled as editable IB values the school must check.
    expect(screen.getByText(/stored as editable defaults/)).toBeTruthy();
    const counted = screen.getByRole("spinbutton", {
      name: /Subjects counted/,
    }) as HTMLInputElement;
    expect(counted.value).toBe("6");
    fireEvent.change(screen.getByRole("spinbutton", { name: "D / D" }), {
      target: { value: "1" },
    });
    putMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save policies" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [, init] = putMock.mock.calls[0]! as [
      string,
      { body: { diploma_config: { core_matrix: { tok: string; ee: string; points: number }[] } } },
    ];
    expect(init.body).toMatchObject({ result_format: "points_total", result_scale_max: 45 });
    expect(init.body.diploma_config).toMatchObject({ counted_subjects: 6 });
    expect(init.body.diploma_config.core_matrix).toHaveLength(25);
    expect(init.body.diploma_config.core_matrix).toContainEqual({ tok: "D", ee: "D", points: 1 });
    expect(init.body.diploma_config.core_matrix).toContainEqual({ tok: "A", ee: "A", points: 3 });
  });

  test("leadership enters a section's IB Diploma core grades", async () => {
    await renderAt("/results");

    const heading = await screen.findByRole("heading", { name: "IB Diploma core grades" });
    const panel = heading.closest("section")!;
    const row = within(panel).getByText("ADM-s-1").closest("tr")!;
    fireEvent.click(within(row).getByRole("combobox", { name: "Extended Essay" }));
    fireEvent.click(screen.getByRole("option", { name: "A" }));
    putMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save core grades" }));

    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const [path, init] = putMock.mock.calls[0]! as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/api/grading/sections/{sectionId}/diploma-core");
    expect(init.body).toEqual({
      kind: "final",
      grades: [{ student_id: "s-1", tok_grade: "B", ee_grade: "A", cas_complete: true }],
    });
  });

  test("shows each result's class rank and percentile", async () => {
    await renderAt("/results");

    expect(await screen.findByText("3rd of 120")).toBeTruthy();
    expect(within(rowOf("3rd of 120")).getByText("97th percentile")).toBeTruthy();
    expect(within(rowOf("Not ranked")).getByText(/Sami/)).toBeTruthy();
  });

  test("lists a grade's top students, ties sharing a place", async () => {
    await renderAt("/top-students");

    expect(await screen.findByRole("heading", { name: "Top students" })).toBeTruthy();
    expect(await screen.findByText("Ranked by Average")).toBeTruthy();
    expect(screen.getByText("120 students ranked")).toBeTruthy();
    expect(within(rowOf("Lina Haddad")).getByText("1st")).toBeTruthy();
    expect(within(rowOf("Yara Haddad")).getByText("2nd")).toBeTruthy();
    expect(within(rowOf("Adam Haddad")).getByText("2nd")).toBeTruthy();
    expect(within(rowOf("Lina Haddad")).getByText("99th")).toBeTruthy();
    await waitFor(() =>
      expect(getMock).toHaveBeenCalledWith(
        "/api/grading/years/{yearId}/programs/{gradeLevelId}/top-students",
        { params: { path: { yearId: "year-1", gradeLevelId: "grade-10" }, query: { limit: 10 } } },
      ),
    );
  });

  test("has no accessibility violations on the top students screen", async () => {
    const { container } = await renderAt("/top-students");
    await screen.findByText("120 students ranked");
    await expectNoA11yViolations(container);
  });

  test("a descriptive subject drops marks and weights for skills and descriptors", async () => {
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("button", { name: "Edit Mathematics" }));
    const editor = await screen.findByRole("region", { name: "Mathematics grading rules" });
    expect(within(editor).getByRole("spinbutton", { name: "Maximum marks" })).toBeTruthy();
    expect(
      within(editor).getByRole("checkbox", { name: "Counts in the overall average" }),
    ).toBeTruthy();

    fireEvent.click(within(editor).getByRole("combobox", { name: "Grading method" }));
    fireEvent.click(await within(editor).findByRole("option", { name: "Descriptive (no marks)" }));

    expect(within(editor).queryByRole("spinbutton", { name: "Maximum marks" })).toBeNull();
    expect(
      within(editor).queryByRole("checkbox", { name: "Counts in the overall average" }),
    ).toBeNull();
    expect(
      within(editor).getByText(
        "Descriptive subjects never count in the average. They still appear on report cards and certificates.",
      ),
    ).toBeTruthy();
    expect(within(editor).getByRole("group", { name: "Skill groups" })).toBeTruthy();
    expect(within(editor).getAllByRole("button", { name: "Add skill" }).length).toBeGreaterThan(0);
    // The grade has no scale yet: saving gives it the default one.
    expect(within(editor).getByText(/Saving this subject gives it the default one/)).toBeTruthy();
    expect(
      within(editor).getByText("Descriptive subjects have no weights or marks to total."),
    ).toBeTruthy();
  });

  test("a grade's descriptor scale starts from the default and is saved with the grade", async () => {
    await renderAt("/subjects");

    const scale = await screen.findByRole("region", { name: "Descriptor scale" });
    fireEvent.click(within(scale).getByRole("button", { name: "Use the default scale" }));
    expect(within(scale).getAllByRole("group", { name: /^Descriptor: / })).toHaveLength(4);
    fireEvent.click(
      within(within(scale).getByRole("group", { name: "Descriptor: Needs improvement" })).getByRole(
        "checkbox",
        { name: "Not achieved" },
      ),
    );
    fireEvent.click(within(scale).getByRole("button", { name: "Save scale" }));

    await waitFor(() => expect(putMock).toHaveBeenCalled());
    const [path, init] = putMock.mock.calls.at(-1) as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/api/grading/years/{yearId}/programs/{gradeLevelId}");
    expect(init.body.descriptors).toEqual([
      { label: "Excellent", points: 4, not_achieved: false },
      { label: "Very good", points: 3, not_achieved: false },
      { label: "Good", points: 2, not_achieved: false },
      { label: "Needs improvement", points: 1, not_achieved: true },
    ]);
  });

  test("shows the impact of a change to recorded marks and resends the save only once confirmed", async () => {
    putMock.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          status: 409,
          title: "Conflict",
          code: "ACADEMIC_CONFIG_IMPACT_UNCONFIRMED",
          detail: "12 recorded marks in C will be recalculated under the new rules.",
          instance: null,
          type: null,
          request_id: null,
          problem: null,
        }),
      ),
    );
    await renderAt("/subjects");

    fireEvent.click(await screen.findByRole("button", { name: "Edit Mathematics" }));
    const editor = await screen.findByRole("region", { name: "Mathematics grading rules" });
    fireEvent.change(within(editor).getByRole("spinbutton", { name: "Pass percentage" }), {
      target: { value: "60" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "This change recalculates recorded marks",
    });
    expect(
      await within(dialog).findByText(
        "12 recorded marks will be recalculated under the new rules.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("Affected: sections using these rules")).toBeTruthy();
    expect(within(dialog).getByText("Not affected: sections with their own override")).toBeTruthy();
    expect(within(dialog).getByText("A — Term 1")).toBeTruthy();
    expect(putMock).toHaveBeenCalledTimes(1);
    const firstBody = (putMock.mock.calls[0]?.[1] as { body: Record<string, unknown> }).body;
    expect(firstBody.confirm_impact).toBe(false);
    expect(firstBody.pass_percentage).toBe(60);
    // Existing categories and assessments are sent by id, so their marks stay attached.
    expect((firstBody.categories as { ref: string }[])[0]?.ref).toBe("cat-exams");
    expect((firstBody.assessments as { id?: string }[]).map((a) => a.id)).toEqual([
      "asm-term-1",
      "asm-term-2",
    ]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Recalculate and save" }));
    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(2));
    const secondBody = (putMock.mock.calls[1]?.[1] as { body: Record<string, unknown> }).body;
    expect(secondBody.confirm_impact).toBe(true);
    expect(await screen.findByText("Grading rules saved")).toBeTruthy();
  });

  test("lists why a student's certificate is blocked and issues one to a ready student", async () => {
    await renderAt("/results");

    const blocked = await screen.findByText("Mathematics is incomplete: Exam 2 has no mark.");
    // The grade shows results out of 20, with the percentage beside it.
    expect(await screen.findByText("16.3 / 20")).toBeTruthy();
    const row = blocked.closest("tr")!;
    expect(within(row).getByText("Sami Haddad")).toBeTruthy();
    expect(within(row).getByText("Blocked")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /Issue/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Issue a certificate to Lina Haddad" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/grading/finalizations/{finalizationId}/certificates",
        { params: { path: { finalizationId: "fin-1" } }, body: { student_ids: ["s-1"] } },
      ),
    );
  });

  test("shows the year's status, readiness counts and the set-up checklist", async () => {
    await renderAt("");

    expect(await screen.findByRole("heading", { name: /Grading for 2026-2027/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Finalize year" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Outdated overrides/ }).getAttribute("href")).toBe(
      "/portal/principal/academic-setup/sections?year=year-1",
    );
    expect(screen.getByText("Set up grades and a grading scale")).toBeTruthy();
    expect(screen.getByText("No issues found.")).toBeTruthy();
  });

  test("the setup guide's link opens the quick setup when the year still needs it", async () => {
    await renderAt("", "&quickSetup=1");

    expect(
      await screen.findByRole("dialog", { name: "Quick school setup for 2026-2027" }),
    ).toBeTruthy();
  });

  test("without the setup guide's link the quick setup stays closed", async () => {
    await renderAt("");

    await screen.findByRole("heading", { name: /Grading for 2026-2027/ });
    expect(screen.queryByRole("dialog", { name: "Quick school setup for 2026-2027" })).toBeNull();
  });

  test("returns a submitted mark sheet to its teacher with a reason", async () => {
    await renderAt("/approvals");

    fireEvent.click(
      await screen.findByRole("button", { name: "Return Science, Grade 10 – C to the teacher" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Return Science, Grade 10 – C?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Return" }));
    expect(await within(dialog).findByText("Give a reason.")).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Exam 2 marks are missing." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Return" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/grading/mark-sheets/{sheetId}/decision", {
        params: { path: { sheetId: "sheet-1" } },
        body: { action: "return", reason: "Exam 2 marks are missing." },
      }),
    );
  });

  test("approves a single assessment so its marks reach families before the term", async () => {
    await renderAt("/approvals");

    expect(await screen.findByRole("heading", { name: "Single assessments" })).toBeTruthy();
    expect(screen.getByText("Out of 50")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Approve and release First exam · Mathematics, Grade 10 – C",
      }),
    );
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/grading/assessment-releases/{releaseId}/decision",
        {
          params: { path: { releaseId: "release-1" } },
          body: { action: "approve", reason: null },
        },
      ),
    );
  });

  test("returns a single assessment to its teacher with a reason", async () => {
    await renderAt("/approvals");

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Return First exam · Mathematics, Grade 10 – C to the teacher",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Return First exam · Mathematics, Grade 10 – C?",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
      target: { value: "Question 3 was marked out of 5, not 10." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Return" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/grading/assessment-releases/{releaseId}/decision",
        {
          params: { path: { releaseId: "release-1" } },
          body: { action: "return", reason: "Question 3 was marked out of 5, not 10." },
        },
      ),
    );
  });

  test("has no accessibility violations on the approvals screen", async () => {
    const { container } = await renderAt("/approvals");
    await screen.findByText("First exam · Mathematics, Grade 10 – C");
    await expectNoA11yViolations(container);
  });

  test("has no accessibility violations on the sections screen", async () => {
    const { container } = await renderAt("/sections");
    await screen.findByText("Mathematics");
    await expectNoA11yViolations(container);
  });

  test("writes report card comments and conduct, and sends only what changed", async () => {
    await renderAt("/report-cards");

    const comment = await screen.findByRole("textbox", {
      name: "Class teacher's comment for Lina Haddad",
    });
    fireEvent.change(comment, { target: { value: "A kind and focused classmate." } });
    fireEvent.change(screen.getByRole("combobox", { name: "Conduct for Lina Haddad" }), {
      target: { value: "excellent" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Mathematics comment for Lina Haddad" }), {
      target: { value: "Strong problem solver." },
    });
    putMock.mockImplementation(() => Promise.resolve<unknown>({ data: REPORT_NOTES }));
    fireEvent.click(screen.getByRole("button", { name: "Save comments" }));

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith("/api/grading/sections/{sectionId}/report-notes", {
        params: { path: { sectionId: "sec-10c" } },
        body: {
          term_id: null,
          students: [
            {
              student_id: "s-1",
              teacher_comment: "A kind and focused classmate.",
              conduct_code: "excellent",
            },
          ],
        },
      }),
    );
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(
        "/api/grading/sections/{sectionId}/subjects/{subjectId}/report-comments",
        {
          params: { path: { sectionId: "sec-10c", subjectId: "sub-math" } },
          body: {
            term_id: null,
            comments: [{ student_id: "s-1", comment: "Strong problem solver." }],
          },
        },
      ),
    );
    expect(await screen.findByText("Comments saved.")).toBeTruthy();
  });

  test("prints the frozen comments, conduct and attendance on the certificate", async () => {
    await renderAt("/certificates/cert-1");

    expect(await screen.findByText("A kind and focused classmate.")).toBeTruthy();
    expect(screen.getByText("Well done this year.")).toBeTruthy();
    expect(screen.getByText("Strong problem solver.")).toBeTruthy();
    expect(screen.getByText("Excellent")).toBeTruthy();
    const facts = screen.getByText("Days absent").closest("div")!;
    expect(within(facts).getByText("4")).toBeTruthy();
  });

  test("lists graduation requirement sets and adds one checked by the grading engine", async () => {
    const { container } = await renderAt("/graduation-requirements");
    const edit = await screen.findByRole("button", { name: "Edit High school diploma" });
    const row = edit.closest("tr")!;
    expect(within(row).getByText("Total credits · Credits in English")).toBeTruthy();
    expect(within(row).getByText("Shown to students and parents")).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("button", { name: "Add requirement set" }));
    const save = await screen.findByRole("button", { name: "Save requirements" });
    // Nothing named, no grade, no minimum: the engine's checks hold the save back.
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Requirement 1: Enter the minimum value.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Honors diploma" } });
    fireEvent.click(screen.getByLabelText("Grade 10"));
    fireEvent.change(screen.getByLabelText(/Credits earned, at least/), {
      target: { value: "26" },
    });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [path, init] = postMock.mock.calls[0] as [string, { body: unknown }];
    expect(path).toBe("/api/grading/graduation-requirement-sets");
    expect(init.body).toEqual({
      name: "Honors diploma",
      grade_level_ids: ["grade-10"],
      applies_from_academic_year_id: null,
      is_active: true,
      visible_to_students_and_parents: false,
      rules: [
        {
          type: "total_credits",
          min_value: 26,
          group_name: null,
          subject_ids: [],
          external_exam_id: null,
        },
      ],
    });
  });

  test("reports the students of a grade not on track, in progress ones on request", async () => {
    await renderAt("/graduation-requirements");
    await screen.findByRole("button", { name: "Edit High school diploma" });
    // The grade select stays disabled until the grade levels load; opening it earlier shows no
    // options (seen on slower CI runners).
    const gradeSelect = () => screen.getByRole("combobox", { name: "Grade level" });
    await waitFor(() => {
      const select = gradeSelect();
      expect(
        select.hasAttribute("disabled") || select.getAttribute("aria-disabled") === "true",
      ).toBe(false);
    });
    fireEvent.click(gradeSelect());
    fireEvent.click(await screen.findByRole("option", { name: "Grade 10" }));
    const badr = await screen.findByText("Badr Nasser");
    const row = badr.closest("tr")!;
    expect(within(row).getByText("Not met")).toBeTruthy();
    expect(within(row).getByText("High school diploma: Credits in English")).toBeTruthy();
    expect(screen.queryByText("Lina Haddad")).toBeNull();
    fireEvent.click(screen.getByLabelText("Also show students whose year is still in progress"));
    expect(await screen.findByText("Lina Haddad")).toBeTruthy();
  });

  test("lists external exams, adds a preset under its translated name, and locks scored parts", async () => {
    const { container } = await renderAt("/external-exams");
    expect(await screen.findByText("IELTS Academic")).toBeTruthy();
    expect(screen.getByText("Average, 0–9")).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("combobox", { name: "Built-in exam" }));
    fireEvent.click(
      await screen.findByRole("option", {
        name: "High school exam (General Secondary Education Certificate)",
      }),
    );
    // The preset's note says which defaults to check.
    expect(screen.getByRole("note").textContent).toContain("Default subjects, each marked 0-100");
    fireEvent.click(screen.getByRole("button", { name: "Add exam" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [path, init] = postMock.mock.calls[0] as [string, { body: unknown }];
    expect(path).toBe("/api/grading/external-exams/from-preset");
    expect(init.body).toEqual({
      preset_key: "tawjihi",
      name: "High school exam (General Secondary Education Certificate)",
    });

    // Results are recorded: how each part is scored is read-only.
    fireEvent.click(screen.getByRole("button", { name: "Edit IELTS Academic" }));
    const listening = await screen.findByRole("group", { name: "Part 1" });
    expect((within(listening).getByLabelText("Highest") as HTMLInputElement).disabled).toBe(true);
    expect((within(listening).getByLabelText(/Part name/) as HTMLInputElement).disabled).toBe(
      false,
    );
  });

  test("lists the year's subject coordinators, adds one and widens one to every grade", async () => {
    // A subject and a teacher to pick, for this test only.
    RESPONSES_BY_PATH.set("/api/academics/subjects", {
      subjects: [{ id: "sub-sci", code: "SCI", name: "Science", ...STAMP }],
      total: 1,
    });
    RESPONSES_BY_PATH.set("/api/teachers", {
      teachers: [{ id: "teacher-lina", user_id: "user-lina", employee_number: "T-9" }],
      next_cursor: null,
    });
    RESPONSES_BY_PATH.set("/api/users", {
      users: [{ id: "user-lina", display_name: "Lina Saleh" }],
      next_cursor: null,
    });
    try {
      const { container } = await renderAt("/coordinators");
      const edit = await screen.findByRole("button", {
        name: "Edit Omar Aziz as Mathematics coordinator",
      });
      expect(within(edit.closest("tr")!).getByText("Grade 10")).toBeTruthy();
      await expectNoA11yViolations(container);

      fireEvent.click(screen.getByRole("button", { name: "Add coordinator" }));
      const save = await screen.findByRole("button", { name: "Save" });
      expect((save as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("combobox", { name: /^Subject/ }));
      fireEvent.click(await screen.findByRole("option", { name: "Science" }));
      fireEvent.click(screen.getByRole("combobox", { name: /^Coordinator/ }));
      fireEvent.click(await screen.findByRole("option", { name: "Lina Saleh" }));
      fireEvent.click(await screen.findByLabelText("Grade 10"));
      await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(save);
      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
      const [path, init] = postMock.mock.calls[0] as [string, { params: unknown; body: unknown }];
      expect(path).toBe("/api/grading/years/{yearId}/subject-coordinators");
      expect(init.params).toEqual({ path: { yearId: "year-1" } });
      expect(init.body).toEqual({
        subject_id: "sub-sci",
        user_id: "user-lina",
        grade_level_ids: ["grade-10"],
      });

      // Unticking the only grade covers every grade that takes the subject.
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit Omar Aziz as Mathematics coordinator" }),
      );
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByLabelText("Grade 10"));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
      const [patchPath, patchInit] = patchMock.mock.calls[0] as [
        string,
        { params: unknown; body: unknown },
      ];
      expect(patchPath).toBe("/api/grading/subject-coordinators/{coordinatorId}");
      expect(patchInit).toEqual({
        params: { path: { coordinatorId: "coord-1" } },
        body: { grade_level_ids: [] },
      });
    } finally {
      RESPONSES_BY_PATH.set("/api/academics/subjects", { subjects: [], total: 0 });
      RESPONSES_BY_PATH.delete("/api/teachers");
      RESPONSES_BY_PATH.delete("/api/users");
    }
  });

  test("adds an exam session with its series and dates", async () => {
    await renderAt("/exam-entries");
    expect(await screen.findByText("May/June 2027")).toBeTruthy();
    expect(screen.getByText("1 entered · 1 draft · 0 withdrawn")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add a session" }));
    fireEvent.click(await screen.findByRole("combobox", { name: /^Exam/ }));
    fireEvent.click(await screen.findByRole("option", { name: "IELTS Academic" }));
    fireEvent.change(screen.getByLabelText(/^Series/), { target: { value: "April 2027" } });
    fireEvent.change(screen.getByLabelText("First exam"), { target: { value: "2027-04-03" } });
    fireEvent.change(screen.getByLabelText("Last exam"), { target: { value: "2027-04-01" } });
    // The last exam cannot come before the first.
    expect(
      await screen.findByText("Give the first exam date, on or before the last one."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save session" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText("Last exam"), { target: { value: "2027-04-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save session" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [path, init] = postMock.mock.calls[0] as [string, { body: unknown }];
    expect(path).toBe("/api/grading/external-exam-sessions");
    expect(init.body).toEqual({
      exam_id: "exam-ielts",
      series: "April 2027",
      entry_deadline: null,
      starts_on: "2027-04-03",
      ends_on: "2027-04-10",
      results_date: null,
      note: null,
    });
  });

  test("opens a session: subject counts, entering a section, and marking drafts entered", async () => {
    RESPONSES_BY_PATH.set("/api/academics/subjects", {
      subjects: [{ id: "sub-math", code: "IG-MATH", name: "IGCSE Mathematics", ...STAMP }],
      total: 1,
    });
    try {
      const { container } = await renderAt("/exam-entries");
      fireEvent.click(
        await screen.findByRole("button", { name: "Open IGCSE (A*-G) — May/June 2027" }),
      );
      expect(
        await screen.findByRole("heading", { name: "IGCSE (A*-G) — May/June 2027" }),
      ).toBeTruthy();
      const counts = screen.getByRole("table", { name: "Students per subject" });
      expect(within(counts).getByText("IGCSE Mathematics")).toBeTruthy();
      expect(rowOf("Lina Haddad").textContent).toContain("JO-0001");
      expect(rowOf("Lina Haddad").textContent).toContain("IGCSE Mathematics · Extended · 0580");
      await expectNoA11yViolations(container);

      // Enter section C for Mathematics, Core tier.
      fireEvent.click(screen.getByRole("combobox", { name: "Section" }));
      fireEvent.click(await screen.findByRole("option", { name: "Grade 10 – C" }));
      fireEvent.click(await screen.findByLabelText("IGCSE Mathematics"));
      fireEvent.change(screen.getByLabelText(/^Tier for IGCSE Mathematics/), {
        target: { value: "Core" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Enter students" }));
      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
      expect(postMock.mock.calls[0]).toEqual([
        "/api/grading/external-exam-sessions/{sessionId}/entries",
        {
          params: { path: { sessionId: "session-igcse" } },
          body: {
            section_id: "sec-10c",
            subjects: [{ subject_id: "sub-math", tier: "Core", option_code: null }],
            status: "draft",
          },
        },
      ]);

      // Only the selected draft is marked entered; withdrawing needs an entered one.
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Sami Haddad" }));
      expect(
        (screen.getByRole("button", { name: "Withdraw (0)" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Mark entered (1)" }));
      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(2));
      expect(postMock.mock.calls[1]).toEqual([
        "/api/grading/external-exam-sessions/{sessionId}/entries/status",
        {
          params: { path: { sessionId: "session-igcse" } },
          body: { entry_ids: ["entry-sami"], status: "entered" },
        },
      ]);
      // Only a draft can be deleted.
      expect(
        screen.queryByRole("button", { name: "Delete the draft entry of Lina Haddad" }),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Delete the draft entry of Sami Haddad" }),
      ).toBeTruthy();
    } finally {
      RESPONSES_BY_PATH.set("/api/academics/subjects", { subjects: [], total: 0 });
    }
  });

  test("sets the document language and the school's Arabic name, with a preview", async () => {
    await renderAt("/report-cards");

    fireEvent.click(await screen.findByRole("combobox", { name: "Certificates" }));
    fireEvent.click(await screen.findByRole("option", { name: "Arabic" }));
    fireEvent.change(screen.getByRole("textbox", { name: "School name in Arabic" }), {
      target: { value: "مدرسة النور" },
    });

    // The preview follows the unsaved choice: an Arabic certificate reads right to left.
    fireEvent.click(screen.getByRole("button", { name: "Show preview" }));
    const preview = await screen.findByTestId("document-language-preview");
    const article = within(preview).getByRole("article");
    expect(article.getAttribute("dir")).toBe("rtl");
    expect(within(article).getByText("مدرسة النور")).toBeTruthy();

    putMock.mockImplementation(() =>
      Promise.resolve<unknown>({
        data: {
          report_card_language: "viewer",
          certificate_language: "ar",
          transcript_language: "viewer",
          school_name_ar: "مدرسة النور",
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save document settings" }));
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith("/api/grading/document-language-settings", {
        body: {
          report_card_language: "viewer",
          certificate_language: "ar",
          transcript_language: "viewer",
          school_name_ar: "مدرسة النور",
        },
      }),
    );
  });

  test("learning outcomes: the scale, the catalogue, a new outcome and a checked CSV import", async () => {
    RESPONSES_BY_PATH.set("/api/academics/subjects", {
      subjects: [{ id: "sub-math", code: "MTH", name: "Mathematics", ...STAMP }],
      total: 1,
    });
    try {
      const { container } = await renderAt("/learning-outcomes");
      const row = (await screen.findByText("Adds fractions")).closest("tr")!;
      expect(within(row).getByText("M10.1")).toBeTruthy();
      // Used by achievement or plans: archive only, no delete.
      expect(within(row).queryByRole("button", { name: "Delete outcome M10.1" })).toBeNull();
      expect(screen.getByLabelText("Level 4")).toBeTruthy();
      await expectNoA11yViolations(container);

      fireEvent.click(screen.getByRole("button", { name: "Add outcome" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("combobox", { name: /^Subject/ }));
      fireEvent.click(await within(dialog).findByRole("option", { name: "Mathematics" }));
      fireEvent.click(within(dialog).getByRole("combobox", { name: /^Grade/ }));
      fireEvent.click(await within(dialog).findByRole("option", { name: "Grade 10" }));
      fireEvent.change(within(dialog).getByLabelText(/^Code/), { target: { value: "M10.2" } });
      fireEvent.change(within(dialog).getByLabelText(/^Outcome \(English\)/), {
        target: { value: "Ratios" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
      const [path, init] = postMock.mock.calls[0] as [string, { body: unknown }];
      expect(path).toBe("/api/grading/learning-outcomes");
      expect(init.body).toEqual({
        subject_id: "sub-math",
        grade_level_id: "grade-10",
        code: "M10.2",
        text: "Ratios",
        text_ar: null,
        strand: null,
        sort_order: 0,
      });
      postMock.mockClear();

      postMock.mockImplementation(() =>
        Promise.resolve<unknown>({
          data: { applied: false, created: 1, updated: 0, unchanged: 0, errors: [] },
        }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
      const importDialog = await screen.findByRole("dialog");
      const apply = within(importDialog).getByRole("button", { name: "Import" });
      expect((apply as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(within(importDialog).getByLabelText(/^Or paste the CSV/), {
        target: { value: "subject,grade,code,text\nMTH,Grade 10,M10.3,Percentages" },
      });
      fireEvent.click(within(importDialog).getByRole("button", { name: "Check" }));
      expect(await within(importDialog).findByText("1 new, 0 changed, 0 unchanged.")).toBeTruthy();
      expect(
        (postMock.mock.calls[0] as [string, { body: { dry_run: boolean } }])[1].body.dry_run,
      ).toBe(true);
      await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
    } finally {
      RESPONSES_BY_PATH.set("/api/academics/subjects", { subjects: [], total: 0 });
      postMock.mockReset();
      postMock.mockImplementation((path: string) => {
        if (path === "/api/grading/finalizations/{finalizationId}/certificates") {
          return Promise.resolve<unknown>({ data: { issued: ["cert-1"], skipped: [] } });
        }
        return Promise.resolve<unknown>({ data: MATH_CONFIG });
      });
    }
  });

  test("plans: term coverage, and a submitted plan returned only with a comment", async () => {
    const { container } = await renderAt("/plans");
    const coverageRow = (await screen.findByText("2 approved", { exact: false })).closest("tr")!;
    expect(within(coverageRow).getByText("3 of 6")).toBeTruthy();
    expect(within(coverageRow).getByText("Late")).toBeTruthy();
    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByRole("button", { name: "Open Term plan: Term 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Adds fractions")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Return" }));
    expect(
      await within(dialog).findByText("Say what to change before returning the plan."),
    ).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Comment for the teacher/), {
      target: { value: "Add week 2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Return" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0]).toEqual([
      "/api/grading/term-plans/{planId}/review",
      {
        params: { path: { planId: "plan-1" } },
        body: { decision: "return", comment: "Add week 2" },
      },
    ]);
  });

  test("has no accessibility violations on the report cards screen", async () => {
    const { container } = await renderAt("/report-cards");
    await screen.findByRole("textbox", { name: "Class teacher's comment for Lina Haddad" });
    await expectNoA11yViolations(container);
  });
});
