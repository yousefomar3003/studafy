/**
 * The guided-setup checklist: what each school role sets up, in which group, in which phase.
 *
 * A step is never ticked by hand. Whether it is done is read from the school's real data by
 * `app.school_setup_done_steps()` (db/migrations/000274_school_setup_guide.sql, last replaced by
 * 000307_setup_guide_v2.sql), which returns the ids below; this file only describes the steps. The
 * two must agree on the ids -- the API's integration test checks that the database never returns an
 * id that is not listed here.
 *
 * The guide is laid out as five school-wide phases (SETUP_PHASES). Each role's steps sit in groups
 * (SETUP_GROUPS), and every group sits in exactly one phase, so the three roles' lists line up: a
 * step that waits on another role's step is always in a later phase than it (index.test.ts). A
 * role's order is derived, never numbered by hand: phase, then the group's place in SETUP_GROUPS,
 * then the step's place in STEP_DEFINITIONS. Phases are guidance only; only `requires` blocks a step.
 *
 * Adding a step: add it here with `addedOn` (so schools that already exist are not emailed about
 * it), then teach `app.school_setup_done_steps()` (a new migration with CREATE OR REPLACE) when it
 * is done. Removing one: drop it from both; a skip row left behind for a removed id is ignored by
 * `summarize`.
 */

import type { Permission } from "@studafy/constants";

/** The school roles that have a setup checklist (packages/constants ROLES values). */
export const SETUP_ROLES = ["ORG_ADMIN", "PRINCIPAL", "FINANCE"] as const;

export type SetupRole = (typeof SETUP_ROLES)[number];

/** Text in both of the app's languages. */
export interface LocalizedText {
  readonly en: string;
  readonly ar: string;
}

export type SetupPhaseId = 1 | 2 | 3 | 4 | 5;

/** A school-wide stage of setting up; every role's groups sit in exactly one. */
export interface SetupPhase {
  readonly id: SetupPhaseId;
  readonly title: LocalizedText;
  /** One line on what happens in the phase, across the roles. */
  readonly summary: LocalizedText;
}

/** A card of related steps on one role's checklist. */
export interface SetupGroup {
  /** Stable id (snake_case, prefixed with the role's short name). */
  readonly id: string;
  readonly role: SetupRole;
  readonly phase: SetupPhaseId;
  readonly title: LocalizedText;
  /**
   * Optional steps, shown folded away "for when you need them": never counted in progress, never
   * the next step, never emailed about.
   */
  readonly extra?: true;
  /** A page that does several of the group's steps in one go, offered after `afterStep`. */
  readonly shortcut?: {
    readonly path: string;
    readonly label: LocalizedText;
    readonly afterStep: string;
  };
  /**
   * The label of the group's one-click "none of this applies" action: it marks every skippable
   * step of the group not needed (`POST /api/setup/groups/{groupId}/skip`).
   */
  readonly groupSkip?: LocalizedText;
}

/** A step as written in this file; SETUP_STEPS adds what is derived from its group. */
export interface SetupStepDefinition {
  /** Stable id, stored in app.school_setup_skips.step_id and returned by the database check. */
  readonly id: string;
  /** Whose checklist the step is on (the group's role). */
  readonly role: SetupRole;
  /** The SETUP_GROUPS id the step sits in. */
  readonly group: string;
  /** The permission the step's page needs to save; the role always holds it (index.test.ts). */
  readonly permission: Permission;
  /** The web portal page that does the step (apps/web routes). */
  readonly path: string;
  /** Whether a school may mark the step as not needed. */
  readonly skippable: boolean;
  /**
   * What the skip button says when "not needed" is not the right words: skipping the invitation
   * of the principal means "I'll do the principal's part myself".
   */
  readonly skipLabel?: LocalizedText;
  readonly title: LocalizedText;
  /** One short line on why the step matters. */
  readonly why: LocalizedText;
  /**
   * The day the step joined the checklist (YYYY-MM-DD), for steps added after the guide first
   * shipped (and for the steps moved to another role's list in guide v2). A school created before
   * that day is not emailed about the step (`stepsAddedAfter`): it may have finished the checklist
   * it started with, and a new step must not restart its reminder emails. The step still shows in
   * the app.
   */
  readonly addedOn?: string;
  /**
   * Steps that have to be finished first (done, marked not needed, or not applying to the school),
   * by id; they may be on another role's checklist, e.g. the principal's subject weights wait for
   * the school admin's subjects. While one is still to do, the guide says "Do this first" on this
   * step and never offers it as the next step. A step on the same checklist always comes earlier
   * in it, a step on another checklist sits in an earlier phase, and the steps never wait on each
   * other in a circle (index.test.ts checks all three).
   */
  readonly requires?: readonly string[];
}

export interface SetupStep extends SetupStepDefinition {
  /** 1-based position in the role's checklist, derived (phase, group, then this file's order). */
  readonly order: number;
  /** The group's phase. */
  readonly phase: SetupPhaseId;
  /** The group is an extra one (SetupGroup.extra). */
  readonly extra: boolean;
}

const ACADEMIC_SETUP = "/portal/principal/academic-setup";

/**
 * When the money steps joined the checklist (000303): opening balances, bank accounts, payroll,
 * budgets, e-invoicing, late fees and the financial hold.
 */
const FINANCE_STEPS_ADDED_ON = "2026-12-16";

/**
 * When guide v2 shipped (000307): the phased, grouped guide, its new steps, and the two steps that
 * moved to another role's list (`subjects` to the school admin, `timetable` to the principal).
 */
export const GUIDE_V2_ADDED_ON = "2026-12-21";

export const SETUP_PHASES: readonly SetupPhase[] = [
  {
    id: 1,
    title: { en: "Foundations", ar: "الأساسيات" },
    summary: {
      en: "The school admin sets the school's clock and year, and invites the principal and the finance officer.",
      ar: "يضبط مسؤول المدرسة توقيت المدرسة وسنتها الدراسية، ويدعو المدير والمسؤول المالي.",
    },
  },
  {
    id: 2,
    title: { en: "Structure and people", ar: "الهيكل والأشخاص" },
    summary: {
      en: "Staff, grades, subjects, school days and students; the year's calendar; the bank and cash.",
      ar: "الموظفون والصفوف والمواد وأيام الدوام والطلبة، وتقويم السنة، والبنك والصندوق.",
    },
  },
  {
    id: 3,
    title: { en: "Academic and fee setup", ar: "الإعداد الأكاديمي والرسوم" },
    summary: {
      en: "Grading, teachers and secondary school; tuition and discounts; the fee rules.",
      ar: "التقييم والمعلمون والمرحلة الثانوية، والرسوم الدراسية والخصومات، وقواعد الرسوم.",
    },
  },
  {
    id: 4,
    title: { en: "Ready to open", ar: "جاهزون للبدء" },
    summary: {
      en: "Classes, the timetable and the gradebook; the first invoices.",
      ar: "صفوف المواد والجدول الدراسي ودفتر العلامات، والفواتير الأولى.",
    },
  },
  {
    id: 5,
    title: { en: "Go live", ar: "الانطلاق" },
    summary: {
      en: "Logins and the first announcement; the first exam week; salaries and the budget.",
      ar: "بطاقات الدخول وأول إعلان، وأول أسبوع امتحانات، والرواتب والميزانية.",
    },
  },
];

const OPTIONAL_TITLE: LocalizedText = {
  en: "Optional, when you need them",
  ar: "اختياري، عند الحاجة",
};

/** Every group, by role; within a role and phase, in the order they are shown. */
export const SETUP_GROUPS: readonly SetupGroup[] = [
  // School admin --------------------------------------------------------------------------------
  {
    id: "admin_basics",
    role: "ORG_ADMIN",
    phase: 1,
    title: { en: "School basics", ar: "أساسيات المدرسة" },
  },
  {
    id: "admin_team",
    role: "ORG_ADMIN",
    phase: 1,
    title: { en: "Your leadership team", ar: "فريق الإدارة" },
  },
  // Staff before the grades: the Excel structure import's teaching sheet names teachers.
  {
    id: "admin_staff",
    role: "ORG_ADMIN",
    phase: 2,
    title: { en: "Staff accounts", ar: "حسابات الموظفين" },
  },
  {
    id: "admin_academic",
    role: "ORG_ADMIN",
    phase: 2,
    title: { en: "Grades, subjects and school days", ar: "الصفوف والمواد وأيام الدوام" },
    shortcut: {
      path: `${ACADEMIC_SETUP}?quickSetup=1`,
      label: {
        en: "Quick school setup adds the grades, sections and subjects in one go",
        ar: "يضيف إعداد المدرسة السريع الصفوف والشُّعب والمواد دفعة واحدة",
      },
      afterStep: "exam_system",
    },
  },
  {
    id: "admin_students",
    role: "ORG_ADMIN",
    phase: 2,
    title: { en: "Students and families", ar: "الطلبة وأولياء الأمور" },
  },
  {
    id: "admin_money",
    role: "ORG_ADMIN",
    phase: 3,
    title: { en: "Fee rules and add-ons", ar: "قواعد الرسوم والإضافات" },
  },
  {
    id: "admin_go_live",
    role: "ORG_ADMIN",
    phase: 5,
    title: { en: "Go live", ar: "الانطلاق" },
  },
  { id: "admin_extras", role: "ORG_ADMIN", phase: 5, title: OPTIONAL_TITLE, extra: true },
  // Principal -----------------------------------------------------------------------------------
  {
    id: "principal_calendar",
    role: "PRINCIPAL",
    phase: 2,
    title: { en: "Year calendar and lesson plans", ar: "تقويم السنة وخطط الدروس" },
  },
  {
    id: "principal_grading",
    role: "PRINCIPAL",
    phase: 3,
    title: { en: "Grading and report cards", ar: "التقييم والشهادات" },
  },
  {
    id: "principal_teachers",
    role: "PRINCIPAL",
    phase: 3,
    title: { en: "Teachers for every subject", ar: "معلم لكل مادة" },
  },
  {
    id: "principal_secondary",
    role: "PRINCIPAL",
    phase: 3,
    title: { en: "Secondary school", ar: "المرحلة الثانوية" },
    groupSkip: { en: "We don't teach secondary", ar: "لا ندرّس المرحلة الثانوية" },
  },
  {
    id: "principal_timetable",
    role: "PRINCIPAL",
    phase: 4,
    title: { en: "Classes, timetable and gradebook", ar: "الحصص والجدول ودفتر العلامات" },
  },
  {
    id: "principal_first_term",
    role: "PRINCIPAL",
    phase: 5,
    title: { en: "First term", ar: "الفصل الأول" },
  },
  { id: "principal_extras", role: "PRINCIPAL", phase: 5, title: OPTIONAL_TITLE, extra: true },
  // Finance -------------------------------------------------------------------------------------
  {
    id: "finance_bank",
    role: "FINANCE",
    phase: 2,
    title: { en: "Bank and cash", ar: "البنك والصندوق" },
  },
  {
    id: "finance_fees",
    role: "FINANCE",
    phase: 3,
    title: { en: "Tuition and discounts", ar: "الرسوم الدراسية والخصومات" },
  },
  {
    id: "finance_billing",
    role: "FINANCE",
    phase: 4,
    title: { en: "Bill families", ar: "فوترة الأسر" },
  },
  {
    id: "finance_payroll",
    role: "FINANCE",
    phase: 5,
    title: { en: "Salaries and budget", ar: "الرواتب والميزانية" },
  },
  { id: "finance_extras", role: "FINANCE", phase: 5, title: OPTIONAL_TITLE, extra: true },
];

/** The steps as written, grouped by role and group; SETUP_STEPS is the derived, ordered list. */
const STEP_DEFINITIONS: readonly SetupStepDefinition[] = [
  // ===========================================================================================
  // School admin (ORG_ADMIN)
  // ===========================================================================================
  // admin_basics ------------------------------------------------------------------------------
  {
    id: "school_profile",
    role: "ORG_ADMIN",
    group: "admin_basics",
    permission: "organization:manageSettings",
    path: "/portal/admin/settings",
    skippable: false,
    // Done once the language or time zone was saved from the settings page (000307
    // profile_saved_at); another card's save no longer ticks it.
    title: {
      en: "Set the school's language and time zone",
      ar: "اضبط لغة المدرسة ومنطقتها الزمنية",
    },
    why: {
      en: "Dates, deadlines, report cards and messages follow the school's time zone and language.",
      ar: "تتبع التواريخ والمواعيد والشهادات والرسائل المنطقةَ الزمنية للمدرسة ولغتها.",
    },
  },
  {
    id: "academic_year",
    role: "ORG_ADMIN",
    group: "admin_basics",
    permission: "timetable:manage",
    path: "/portal/principal/years",
    skippable: false,
    // Done once the year is started (active) and has a term: a year that is only created stays
    // planned, and every later step works on the started one.
    title: { en: "Create and start the school year", ar: "أنشئ السنة الدراسية وابدأها" },
    why: {
      en: "Classes, marks and fees all belong to a school year. Add the year and its terms, then click Start this year: a year that is only created stays planned and doesn't count.",
      ar: "الصفوف والعلامات والرسوم كلها مرتبطة بالسنة الدراسية. أضف السنة وفصولها، ثم اضغط «بدء هذه السنة»: السنة التي أُنشئت فقط تبقى مخطَّطًا لها ولا تُحتسب.",
    },
  },
  // admin_team --------------------------------------------------------------------------------
  {
    id: "principal_access",
    role: "ORG_ADMIN",
    group: "admin_team",
    permission: "user:invite",
    path: "/portal/accounts",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    // Done once someone holds the principal role or has an open invitation for it. Skipping it
    // puts the principal's steps on the school admin's own guide (summarize `effectiveRoles`).
    skipLabel: {
      en: "I'll do the principal's part myself",
      ar: "سأتولى مهام المدير بنفسي",
    },
    title: { en: "Invite the principal", ar: "ادعُ مدير المدرسة" },
    why: {
      en: "The principal sets grading, teachers, classes and the timetable from their own guide. If you do that yourself, choose I'll do the principal's part myself and their steps join your guide.",
      ar: "يضبط المدير التقييم والمعلمين والحصص والجدول من قائمته الخاصة. إذا كنت ستتولى ذلك بنفسك، فاختر «سأتولى مهام المدير بنفسي» فتُضاف خطواته إلى قائمتك.",
    },
  },
  {
    id: "finance_access",
    role: "ORG_ADMIN",
    group: "admin_team",
    permission: "user:invite",
    path: "/portal/accounts",
    skippable: true,
    // Done once someone holds the finance role or has an open invitation for it (000307).
    skipLabel: { en: "I'll do the finance myself", ar: "سأتولى الشؤون المالية بنفسي" },
    title: { en: "Invite the finance officer", ar: "ادعُ المسؤول المالي" },
    why: {
      en: "They get the finance guide: bank, fees, invoices and payroll. If you do the finance yourself, choose I'll do the finance myself and the finance steps join your guide.",
      ar: "يحصل على قائمة المالية: البنك والرسوم والفواتير والرواتب. إذا كنت تتولى المالية بنفسك، فاختر «سأتولى الشؤون المالية بنفسي» فتُضاف خطوات المالية إلى قائمتك.",
    },
  },
  // admin_staff -------------------------------------------------------------------------------
  {
    id: "teachers_staff",
    role: "ORG_ADMIN",
    group: "admin_staff",
    permission: "teacher:create",
    path: "/portal/admin/teachers",
    skippable: false,
    title: { en: "Add teachers and staff", ar: "أضف المعلمين والموظفين" },
    why: {
      en: "Teachers need an account and the teacher role to take attendance and enter marks.",
      ar: "يحتاج المعلم إلى حساب ودور معلم ليسجّل الحضور ويُدخل العلامات.",
    },
  },
  {
    id: "attendance_officers",
    role: "ORG_ADMIN",
    group: "admin_staff",
    permission: "user:create",
    path: "/portal/members",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    title: { en: "Add attendance officers", ar: "أضف مشرفي الحضور" },
    why: {
      en: "An attendance officer takes the daily registers and follows up absences. Not needed if your teachers take attendance.",
      ar: "يسجّل مشرف الحضور الحضور اليومي ويتابع الغياب. غير مطلوبة إذا كان المعلمون يسجّلون الحضور.",
    },
  },
  // admin_academic ----------------------------------------------------------------------------
  {
    id: "exam_system",
    role: "ORG_ADMIN",
    group: "admin_academic",
    permission: "organization:manageSettings",
    path: "/portal/admin/settings#exam-system",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    // Done once the exam system was saved, or once the year has subjects (they were built from it).
    title: { en: "Choose the exam system", ar: "اختر نظام الامتحانات" },
    why: {
      en: "Every new subject starts from it: how many exams a term has and what each is worth.",
      ar: "تبدأ منه كل مادة جديدة: عدد امتحانات الفصل ووزن كل امتحان.",
    },
  },
  {
    id: "grades_sections",
    role: "ORG_ADMIN",
    group: "admin_academic",
    permission: "timetable:manage",
    path: "/portal/principal/sections",
    skippable: false,
    requires: ["academic_year"],
    title: { en: "Add grades and sections", ar: "أضف الصفوف والشُّعب" },
    why: {
      en: "Students, timetables and marks are organised by section. On that page, Import from Excel brings in the whole structure from one template.",
      ar: "يُنظَّم الطلبة والجداول والعلامات حسب الشُّعب. في تلك الصفحة، يجلب زر «استيراد من ملف Excel» الهيكل كاملًا من نموذج واحد.",
    },
  },
  {
    id: "subjects",
    role: "ORG_ADMIN",
    group: "admin_academic",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/subjects`,
    skippable: false,
    // Moved from the principal's list in guide v2.
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["grades_sections", "exam_system"],
    title: {
      en: "Add the subjects each grade studies",
      ar: "أضف المواد التي يدرسها كل صف",
    },
    why: {
      en: "Teachers can enter marks only for the subjects a grade has. Each subject starts with the exam system's weights; the principal checks them.",
      ar: "لا يستطيع المعلم إدخال العلامات إلا للمواد المقررة على الصف. تبدأ كل مادة بأوزان نظام الامتحانات، ويراجعها المدير.",
    },
  },
  {
    id: "attendance_settings",
    role: "ORG_ADMIN",
    group: "admin_academic",
    permission: "organization:manageSettings",
    path: "/portal/admin/settings",
    skippable: false,
    // Done once the school saved its attendance settings (school days and mode) at least once
    // (000280), even when it kept the defaults. After the grades: a grade can take its own mode.
    title: {
      en: "Choose school days and how attendance is taken",
      ar: "اختر أيام الدوام وطريقة تسجيل الحضور",
    },
    why: {
      en: "Registers can only be taken on school days, and reports count only those days. Choose one register per subject, or one register a day for each section.",
      ar: "لا يُسجَّل الحضور إلا في أيام الدوام، والتقارير تحتسب هذه الأيام فقط. اختر سجلًّا لكل مادة، أو سجلًّا واحدًا في اليوم لكل شعبة.",
    },
  },
  // admin_students ----------------------------------------------------------------------------
  {
    id: "records",
    role: "ORG_ADMIN",
    group: "admin_students",
    permission: "recordTemplate:manage",
    path: "/portal/admin/settings/records",
    skippable: false,
    title: {
      en: "Choose what you keep on students and parents",
      ar: "حدّد البيانات التي تحفظها عن الطلبة وأولياء الأمور",
    },
    why: {
      en: "Choose what you keep for each person, such as health notes and emergency contacts, then publish it.",
      ar: "حدّد البيانات التي تحتفظ بها لكل شخص، مثل الملاحظات الصحية وأرقام الطوارئ، ثم انشرها.",
    },
  },
  {
    id: "students_parents",
    role: "ORG_ADMIN",
    group: "admin_students",
    permission: "student:import",
    path: "/portal/admin/family-links?show=students",
    skippable: false,
    requires: ["grades_sections"],
    // Done once at least 80% of enrolled students have a parent linked and 95% are placed in a
    // section this year; the API sends both counts.
    title: {
      en: "Import students into their sections and link parents",
      ar: "استورد الطلبة إلى شُعبهم واربط أولياء أمورهم",
    },
    why: {
      en: "Parents see marks, attendance and fees only once they are linked to their children. Done when at least 8 in 10 students have a parent linked and nearly every student is in a section.",
      ar: "لا يرى أولياء الأمور العلامات والحضور والرسوم إلا بعد ربطهم بأبنائهم. تكتمل الخطوة عندما يكون لـ8 من كل 10 طلاب على الأقل وليّ أمر مرتبط، ويكون كل الطلبة تقريبًا في شُعبهم.",
    },
  },
  // admin_money -------------------------------------------------------------------------------
  {
    id: "tax_settings",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "organization:manageSettings",
    path: "/portal/finance/settings/tax",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    // Done once the VAT settings were saved, on or off.
    title: { en: "Decide on VAT", ar: "حدّد ضريبة المبيعات على الرسوم" },
    why: {
      en: "Choose whether invoices carry VAT and at what rate. Saving it switched off counts too.",
      ar: "اختر هل تحمل الفواتير ضريبة مبيعات وبأي نسبة. حفظها وهي متوقفة يُحتسب أيضًا.",
    },
  },
  {
    id: "einvoicing",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "organization:manageSettings",
    path: "/portal/finance/settings/einvoicing",
    skippable: true,
    addedOn: FINANCE_STEPS_ADDED_ON,
    // The taxpayer track comes from the VAT settings.
    requires: ["tax_settings"],
    // Jordan only (not applicable elsewhere, 000303). Done once e-invoicing is on and sending for
    // real (production), not as a dry run.
    title: { en: "Connect to JoFotara", ar: "اربط المدرسة بنظام جو فوترة" },
    why: {
      en: "Invoices issued from the day you turn it on are sent to the tax authority. Turn it on before the first invoices; a dry run does not count.",
      ar: "تُرسَل الفواتير الصادرة منذ يوم تفعيله إلى دائرة ضريبة الدخل والمبيعات. فعّله قبل إصدار الفواتير الأولى؛ ولا يُحتسب التشغيل التجريبي.",
    },
  },
  {
    id: "sibling_discount",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "billing:approveScholarship",
    path: "/portal/finance/scholarships",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    // Done once the sibling discount was saved, on or off.
    title: { en: "Decide on the sibling discount", ar: "حدّد خصم الإخوة" },
    why: {
      en: "Choose whether families with more than one child get a discount on tuition. Saving it switched off counts too.",
      ar: "اختر هل تحصل الأسر التي لديها أكثر من ابن على خصم من الرسوم. حفظه وهو متوقف يُحتسب أيضًا.",
    },
  },
  {
    id: "late_fee_rule",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "organization:manageSettings",
    path: "/portal/finance/settings/late-fees",
    skippable: true,
    addedOn: FINANCE_STEPS_ADDED_ON,
    // Done once the rule was saved, on or off: either way the school decided.
    title: { en: "Decide on late fees", ar: "حدّد غرامة التأخير" },
    why: {
      en: "Choose whether overdue fees are charged a late fee, how much and after how many days. Saving it switched off counts too.",
      ar: "اختر هل تُفرض غرامة على الرسوم المتأخرة، وكم قيمتها، وبعد كم يومًا. حفظها وهي متوقفة يُحتسب أيضًا.",
    },
  },
  {
    id: "financial_hold",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "organization:manageSettings",
    path: "/portal/finance/settings/financial-hold",
    skippable: true,
    addedOn: FINANCE_STEPS_ADDED_ON,
    // Done once the hold was saved, on or off.
    title: { en: "Decide on the financial hold", ar: "حدّد سياسة الحجز المالي" },
    why: {
      en: "Choose whether a family that owes too much has its child's report cards or move to next year held back. Saving it switched off counts too.",
      ar: "اختر هل تُحجب الشهادات أو الترفيع للسنة التالية عن الطالب الذي تتجاوز ذمّة أسرته الحد. حفظها وهي متوقفة يُحتسب أيضًا.",
    },
  },
  {
    id: "student_ai_offer",
    role: "ORG_ADMIN",
    group: "admin_money",
    permission: "license:manage",
    path: "/portal/license",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    // Done once the school's licence includes the Student AI programme.
    title: {
      en: "Decide whether to offer Student AI to families",
      ar: "قرّر هل تقدّم مساعد الطالب الذكي للأسر",
    },
    why: {
      en: "Families can add the AI study helper for their children, and the school earns a share. Not needed if you don't offer it.",
      ar: "تستطيع الأسر إضافة مساعد الدراسة الذكي لأبنائها، وتحصل المدرسة على حصة من الإيراد. غير مطلوبة إذا لم تقدّمه.",
    },
  },
  // admin_go_live -----------------------------------------------------------------------------
  {
    id: "login_slips",
    role: "ORG_ADMIN",
    group: "admin_go_live",
    permission: "user:update",
    path: "/portal/admin/login-slips",
    skippable: false,
    requires: ["teachers_staff", "students_parents"],
    // Done once slips were generated for students, parents and teachers (a group the school has
    // nobody in yet does not hold it back), or once most of them have signed in (000277).
    title: { en: "Hand out login slips", ar: "وزّع بطاقات الدخول" },
    why: {
      en: "Students, parents and teachers get nothing from the app until they sign in. Done once you have prepared slips for each of the three.",
      ar: "لا يستفيد الطلبة وأولياء الأمور والمعلمون من التطبيق قبل تسجيل الدخول. تكتمل الخطوة بعد تجهيز البطاقات لكل فئة من الثلاث.",
    },
  },
  {
    id: "student_ai_optin",
    role: "ORG_ADMIN",
    group: "admin_go_live",
    permission: "license:manage",
    path: "/portal/license/student-ai",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["student_ai_billing", "students_parents"],
    // Applies once the licence has a student plan and Studafy bills it (not applicable otherwise,
    // 000307). Done once this year's sign-up window was opened.
    title: {
      en: "Open Student AI sign-up for parents",
      ar: "افتح اشتراك أولياء الأمور في مساعد الطالب الذكي",
    },
    why: {
      en: "Parents can sign their children up only while the sign-up window is open.",
      ar: "لا يستطيع أولياء الأمور اشتراك أبنائهم إلا أثناء فترة الاشتراك.",
    },
  },
  {
    id: "first_announcement",
    role: "ORG_ADMIN",
    group: "admin_go_live",
    permission: "notification:manage",
    path: "/portal/admin/announcements",
    skippable: false,
    requires: ["login_slips"],
    title: { en: "Send your first announcement", ar: "أرسل أول إعلان" },
    why: {
      en: "It shows families and staff that the school talks to them here now.",
      ar: "يعرف الأهالي والموظفون أن المدرسة أصبحت تتواصل معهم من هنا.",
    },
  },
  // admin_extras ------------------------------------------------------------------------------
  {
    id: "alerts_parent_app",
    role: "ORG_ADMIN",
    group: "admin_extras",
    permission: "organization:manageSettings",
    path: "/portal/admin/settings",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Review attendance alerts and parent app options",
      ar: "راجع تنبيهات الحضور وخيارات تطبيق أولياء الأمور",
    },
    why: {
      en: "Choose when parents are alerted about absences and what the parent app allows.",
      ar: "اختر متى يُنبَّه أولياء الأمور إلى الغياب وما يتيحه تطبيقهم.",
    },
  },
  {
    id: "extra_admin",
    role: "ORG_ADMIN",
    group: "admin_extras",
    permission: "user:invite",
    path: "/portal/accounts",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: { en: "Add a second school admin", ar: "أضف مسؤولًا ثانيًا للمدرسة" },
    why: {
      en: "Someone else can manage the school when you are away.",
      ar: "يستطيع شخص آخر إدارة المدرسة في غيابك.",
    },
  },
  {
    id: "custom_lists",
    role: "ORG_ADMIN",
    group: "admin_extras",
    permission: "customList:manage",
    path: "/portal/lists",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Keep your own lists (buses, lockers…)",
      ar: "أنشئ قوائمك الخاصة (الحافلات، الخزائن…)",
    },
    why: {
      en: "Track anything the school needs, such as bus routes or locker numbers, next to its students.",
      ar: "تابع ما تحتاجه المدرسة، مثل خطوط الحافلات أو أرقام الخزائن، مرتبطًا بطلبتها.",
    },
  },

  // ===========================================================================================
  // Principal
  // ===========================================================================================
  // principal_calendar ------------------------------------------------------------------------
  {
    id: "calendar_holidays",
    role: "PRINCIPAL",
    group: "principal_calendar",
    permission: "calendarEvent:manage",
    path: "/portal/principal/calendar",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["academic_year"],
    title: {
      en: "Add this year's holidays to the school calendar",
      ar: "أضف عطل هذه السنة إلى تقويم المدرسة",
    },
    why: {
      en: "Families see the days off in good time, and no register is expected on a holiday.",
      ar: "يعرف الأهالي أيام العطل مبكرًا، ولا يُنتظر تسجيل حضور في يوم عطلة.",
    },
  },
  {
    id: "lesson_plan_approvals",
    role: "PRINCIPAL",
    group: "principal_calendar",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/learning-outcomes`,
    skippable: true,
    title: { en: "Set when lesson plans are due", ar: "حدّد مواعيد تسليم خطط الدروس" },
    why: {
      en: "Teachers know how early their plans are due for your review. The defaults work if you don't change them.",
      ar: "يعرف المعلمون قبل كم يومًا يسلّمون خططهم لاعتمادها. الإعدادات الافتراضية تعمل إن لم تغيّرها.",
    },
  },
  // principal_grading -------------------------------------------------------------------------
  {
    id: "grading_system",
    role: "PRINCIPAL",
    group: "principal_grading",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/scales`,
    skippable: false,
    requires: ["academic_year"],
    // Done once the year has a grading scale, however it was made.
    title: { en: "Choose the grading scale", ar: "اختر سلّم التقدير" },
    why: {
      en: "The scale turns marks into the grades on report cards (A–F, excellent to weak…).",
      ar: "يحوّل السلّم العلامات إلى التقديرات في الشهادات (ممتاز إلى ضعيف…).",
    },
  },
  {
    id: "weights",
    role: "PRINCIPAL",
    group: "principal_grading",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/subjects`,
    skippable: false,
    requires: ["subjects", "grading_system"],
    // Done once every grade with sections has its rules (a grade program) and every subject's
    // weights add up to 100%.
    title: {
      en: "Check each grade's rules and subject weights",
      ar: "راجع قواعد كل صف وأوزان المواد",
    },
    why: {
      en: "Pass marks, resits and weights decide every final mark. Each grade needs its rules, and each subject's weights must add up to 100%.",
      ar: "تحدد علامات النجاح والإكمال والأوزان كل علامة نهائية. يحتاج كل صف إلى قواعده، ويجب أن يكون مجموع أوزان كل مادة 100%.",
    },
  },
  {
    id: "report_card",
    role: "PRINCIPAL",
    group: "principal_grading",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/report-cards`,
    skippable: false,
    title: { en: "Choose what the report card shows", ar: "اختر ما يظهر في الشهادة" },
    why: {
      en: "Choose what parents see on the report card: comments, attendance and conduct.",
      ar: "اختر ما يظهر لأولياء الأمور في الشهادة: الملاحظات والحضور والسلوك.",
    },
  },
  // principal_teachers ------------------------------------------------------------------------
  {
    id: "teacher_assignments",
    role: "PRINCIPAL",
    group: "principal_teachers",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/sections`,
    skippable: false,
    requires: ["subjects", "teachers_staff"],
    title: {
      en: "Give every subject in every section a teacher",
      ar: "عيّن معلمًا لكل مادة في كل شعبة",
    },
    why: {
      en: "Only the assigned teacher can enter that section's marks.",
      ar: "لا يُدخل علامات الشعبة إلا المعلم المعيَّن لها.",
    },
  },
  {
    id: "homeroom_teachers",
    role: "PRINCIPAL",
    group: "principal_teachers",
    permission: "timetable:manage",
    path: "/portal/principal/sections",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["grades_sections", "teachers_staff", "attendance_settings"],
    // Applies when a grade or the school takes one register a day (not applicable otherwise).
    title: {
      en: "Choose a homeroom teacher for each section",
      ar: "عيّن مربّي صف لكل شعبة",
    },
    why: {
      en: "With one register a day, the homeroom teacher takes it. Not needed if the attendance office takes the daily registers.",
      ar: "عند تسجيل الحضور مرة واحدة يوميًا، يسجّله مربّي الصف. غير مطلوبة إذا كان مكتب الحضور يسجّل الحضور اليومي.",
    },
  },
  {
    id: "coordinators",
    role: "PRINCIPAL",
    group: "principal_teachers",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/coordinators`,
    skippable: true,
    requires: ["subjects", "teachers_staff"],
    title: { en: "Choose subject coordinators", ar: "حدّد منسقي المواد" },
    why: {
      en: "A coordinator follows the marks and plans of their subject across sections.",
      ar: "يتابع المنسق علامات مادته وخططها في جميع الشُّعب.",
    },
  },
  // principal_secondary: applies when a grade is secondary (grade_levels.stage) or the step's own
  // data exists (000307).
  {
    id: "external_exams",
    role: "PRINCIPAL",
    group: "principal_secondary",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/external-exams`,
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Add the external exams your students sit (IGCSE, SAT, IELTS…)",
      ar: "أضف الامتحانات الخارجية التي يتقدّم لها طلبتك",
    },
    why: {
      en: "Results from outside exams then sit on the student's record and transcript.",
      ar: "تظهر بعدها نتائج الامتحانات الخارجية في سجل الطالب وكشف علاماته.",
    },
  },
  {
    id: "graduation_requirements",
    role: "PRINCIPAL",
    group: "principal_secondary",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/graduation-requirements`,
    skippable: true,
    requires: ["subjects"],
    title: { en: "Set graduation requirements", ar: "حدّد متطلبات التخرج" },
    why: {
      en: "See early which students are on course to graduate.",
      ar: "اعرف مبكرًا من الطلبة الذين يسيرون نحو استيفاء متطلبات التخرج.",
    },
  },
  {
    id: "multi_year_results",
    role: "PRINCIPAL",
    group: "principal_secondary",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/multi-year-results`,
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["subjects"],
    title: {
      en: "Set how results over several years combine (e.g. grade 11 40% + grade 12 60%)",
      ar: "حدّد طريقة جمع نتائج أكثر من سنة",
    },
    why: {
      en: "The final secondary result is worked out the same way for every student.",
      ar: "تُحسب النتيجة النهائية للمرحلة الثانوية بالطريقة نفسها لكل الطلبة.",
    },
  },
  {
    id: "tawjihi_equivalency",
    role: "PRINCIPAL",
    group: "principal_secondary",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/tawjihi-equivalency`,
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["grades_sections"],
    // Jordan only (not applicable elsewhere unless rules were saved).
    title: {
      en: "Set Tawjihi equivalency rules (international programmes)",
      ar: "حدّد قواعد معادلة التوجيهي (للبرامج الدولية)",
    },
    why: {
      en: "Students on international programmes see their result as a Tawjihi equivalent.",
      ar: "يرى طلبة البرامج الدولية نتيجتهم بما يعادلها في التوجيهي.",
    },
  },
  // principal_timetable -----------------------------------------------------------------------
  {
    id: "classes",
    role: "PRINCIPAL",
    group: "principal_timetable",
    permission: "timetable:manage",
    // Opens the Classes page with "Create from teacher assignments" already open: one click makes
    // every class from the teachers assigned to each section's subjects.
    path: "/portal/principal/classes?create=assignments",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["subjects", "teachers_staff"],
    // Done once 9 in 10 of the subjects the sections take have a class this term; the API sends
    // the counts.
    title: {
      en: "Add this term's classes (subject, section, teacher)",
      ar: "أضف صفوف المواد لهذا الفصل (المادة والشعبة والمعلم)",
    },
    why: {
      en: "Attendance by subject and the timetable work on classes. It's one click: Create from teacher assignments makes a class for every subject that has a teacher. Done when 9 in 10 of the subjects the sections take have a class this term.",
      ar: "يعتمد الحضور حسب المادة والجدول الدراسي على صفوف المواد. يكفي نقرة واحدة: «إنشاء من إسناد المعلمين» يُنشئ صفًا لكل مادة لها معلم. تكتمل الخطوة عندما يكون لـ9 من كل 10 مواد تدرسها الشُّعب صفٌّ في هذا الفصل.",
    },
  },
  {
    id: "timetable",
    role: "PRINCIPAL",
    group: "principal_timetable",
    permission: "timetable:manage",
    path: "/portal/principal/timetable",
    skippable: false,
    // Moved from the school admin's list in guide v2.
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["classes", "attendance_settings"],
    // Done once this term has an approved timetable.
    title: { en: "Build and publish the timetable", ar: "ابنِ الجدول الدراسي واعتمده" },
    why: {
      en: "Teachers and students see their day, and attendance follows the periods.",
      ar: "يرى المعلمون والطلبة يومهم الدراسي، ويُسجَّل الحضور حسب الحصص.",
    },
  },
  {
    id: "grading_published",
    role: "PRINCIPAL",
    group: "principal_timetable",
    permission: "academicConfig:manage",
    path: ACADEMIC_SETUP,
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["weights"],
    title: {
      en: "Publish grading so teachers can enter marks",
      ar: "اعتمد إعدادات التقييم ليبدأ المعلمون بإدخال العلامات",
    },
    why: {
      en: "No mark can be entered until the year's grading is published. Publish it from the Overview.",
      ar: "لا يمكن إدخال أي علامة قبل اعتماد إعدادات التقييم للسنة. اعتمدها من صفحة النظرة العامة.",
    },
  },
  // principal_first_term ----------------------------------------------------------------------
  {
    id: "exam_weeks",
    role: "PRINCIPAL",
    group: "principal_first_term",
    permission: "timetable:manage",
    path: "/portal/principal/exam-weeks",
    skippable: true,
    // Exam slots need the subjects' assessments.
    requires: ["weights"],
    title: { en: "Plan the first exam week", ar: "خطّط لأسبوع الامتحانات الأول" },
    why: {
      en: "Students and parents see the exam schedule in good time.",
      ar: "يطّلع الطلبة وأولياء الأمور على برنامج الامتحانات في وقت مبكر.",
    },
  },
  {
    id: "evaluation_templates",
    role: "PRINCIPAL",
    group: "principal_first_term",
    permission: "evaluationTemplate:create",
    path: "/portal/principal/evaluations/templates",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Set the criteria for staff evaluations",
      ar: "حدّد معايير تقييم المعلمين",
    },
    why: {
      en: "Every teacher is evaluated against the same criteria.",
      ar: "يُقيَّم كل معلم وفق المعايير نفسها.",
    },
  },
  // principal_extras --------------------------------------------------------------------------
  {
    id: "electives",
    role: "PRINCIPAL",
    group: "principal_extras",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/sections`,
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Mark electives and exemptions (e.g. Islamic/Christian education)",
      ar: "حدّد المواد الاختيارية والإعفاءات",
    },
    why: {
      en: "Each student gets marks only in the subjects they actually take.",
      ar: "يحصل كل طالب على علامات المواد التي يدرسها فعلًا فقط.",
    },
  },
  {
    id: "learning_outcomes",
    role: "PRINCIPAL",
    group: "principal_extras",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/learning-outcomes`,
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: { en: "Add your learning outcomes", ar: "أضف نتاجات التعلّم" },
    why: {
      en: "Teachers link lesson plans and marks to the outcomes of the curriculum.",
      ar: "يربط المعلمون خطط الدروس والعلامات بنتاجات المنهاج.",
    },
  },
  {
    id: "remedial_sharing",
    role: "PRINCIPAL",
    group: "principal_extras",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/remedial-plans`,
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Decide whether families see remedial plans",
      ar: "قرّر هل ترى الأسر الخطط العلاجية",
    },
    why: {
      en: "Teachers can share a struggling student's plan with the student and parents.",
      ar: "يستطيع المعلمون مشاركة خطة الطالب المتعثر مع الطالب وولي أمره.",
    },
  },
  {
    id: "ministry_export",
    role: "PRINCIPAL",
    group: "principal_extras",
    permission: "academicConfig:manage",
    path: `${ACADEMIC_SETUP}/ministry-export`,
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: {
      en: "Set up the ministry results export",
      ar: "أعدّ تصدير النتائج للوزارة",
    },
    why: {
      en: "Results go to the ministry in the file layout it asks for.",
      ar: "تُرسَل النتائج إلى الوزارة بصيغة الملف التي تطلبها.",
    },
  },

  // ===========================================================================================
  // Finance
  // ===========================================================================================
  // finance_bank ------------------------------------------------------------------------------
  {
    id: "bank_accounts",
    role: "FINANCE",
    group: "finance_bank",
    permission: "billing:update",
    path: "/portal/finance/banking",
    skippable: false,
    addedOn: FINANCE_STEPS_ADDED_ON,
    // First: a payment recorded before the bank account exists keeps the default ledger.
    title: { en: "Add the school's bank accounts", ar: "أضف الحسابات البنكية للمدرسة" },
    why: {
      en: "Transfers and cheques are then matched against your bank statement, so you know what really arrived.",
      ar: "تُطابَق بعدها الحوالات والشيكات مع كشف حساب البنك، فتعرف ما وصل فعلًا.",
    },
  },
  {
    id: "petty_cash",
    role: "FINANCE",
    group: "finance_bank",
    permission: "billing:update",
    path: "/portal/finance/petty-cash",
    skippable: true,
    addedOn: GUIDE_V2_ADDED_ON,
    requires: ["bank_accounts"],
    title: { en: "Set up petty cash boxes", ar: "أعدّ صناديق النثرية" },
    why: {
      en: "Small cash spending is recorded against a box with a custodian and a limit.",
      ar: "تُسجَّل المصروفات النقدية الصغيرة على صندوق له أمين وحدّ أعلى.",
    },
  },
  // finance_fees ------------------------------------------------------------------------------
  {
    id: "fee_structure",
    role: "FINANCE",
    group: "finance_fees",
    permission: "billing:update",
    path: "/portal/finance/fees",
    skippable: false,
    requires: ["grades_sections"],
    // Done once this year's fee structure is submitted (a draft cannot be billed).
    title: {
      en: "Set and publish this year's tuition fees",
      ar: "حدّد رسوم هذه السنة وانشرها",
    },
    why: {
      en: "Every invoice is built from the fee structure, and only a submitted one can be billed.",
      ar: "تُنشأ كل الفواتير من هيكل الرسوم، ولا يُفوتَر إلا الهيكل المعتمد.",
    },
  },
  {
    id: "discounts",
    role: "FINANCE",
    group: "finance_fees",
    permission: "billing:update",
    path: "/portal/finance/scholarships",
    skippable: true,
    requires: ["fee_structure"],
    title: { en: "Set up scholarships", ar: "أعدّ المنح الدراسية" },
    why: {
      en: "Scholarships are then applied to invoices automatically.",
      ar: "تُطبَّق المنح بعدها على الفواتير تلقائيًا.",
    },
  },
  {
    id: "opening_balances",
    role: "FINANCE",
    group: "finance_fees",
    permission: "billing:update",
    path: "/portal/finance/opening-balances",
    skippable: true,
    requires: ["students_parents", "bank_accounts"],
    addedOn: FINANCE_STEPS_ADDED_ON,
    // Done once student opening balances were posted (an Excel import or one entered by hand) or
    // the opening entry for cash and bank was posted.
    title: {
      en: "Carry over balances from before Studafy",
      ar: "انقل الأرصدة السابقة إلى Studafy",
    },
    why: {
      en: "What families still owe from before, and the cash and bank balances you start with. Not needed for a brand-new school.",
      ar: "ما تبقّى على الأسر من قبل، وأرصدة الصندوق والبنك التي تبدأ بها. غير مطلوبة لمدرسة جديدة تمامًا.",
    },
  },
  // finance_billing ---------------------------------------------------------------------------
  {
    id: "student_ai_billing",
    role: "FINANCE",
    group: "finance_billing",
    permission: "billing:update",
    path: "/portal/finance/settings/student-ai",
    skippable: false,
    requires: ["student_ai_offer"],
    title: {
      en: "Decide how Student AI is billed",
      ar: "حدّد طريقة تحصيل رسوم مساعد الطالب الذكي",
    },
    why: {
      en: "Choose whether Studafy adds it to tuition invoices or you bill it yourself.",
      ar: "اختر أن تضيفه Studafy إلى فواتير الرسوم أو أن تحصّله المدرسة بنفسها.",
    },
  },
  {
    id: "first_invoices",
    role: "FINANCE",
    group: "finance_billing",
    permission: "billing:update",
    path: "/portal/finance/invoices/batches/new",
    skippable: false,
    requires: [
      "fee_structure",
      "discounts",
      "opening_balances",
      "student_ai_billing",
      "bank_accounts",
      "students_parents",
      "tax_settings",
      "einvoicing",
      "sibling_discount",
    ],
    title: {
      en: "Issue the first invoices, in one payment or instalments",
      ar: "أصدر الفواتير الأولى، دفعة واحدة أو على أقساط",
    },
    why: {
      en: "Parents can pay only once an invoice is issued. Give the batch due dates to bill in instalments.",
      ar: "لا يستطيع أولياء الأمور الدفع إلا بعد إصدار الفاتورة. حدّد مواعيد استحقاق للدفعة لتقسيطها.",
    },
  },
  // finance_payroll ---------------------------------------------------------------------------
  {
    id: "payroll_setup",
    role: "FINANCE",
    group: "finance_payroll",
    permission: "payroll:manage",
    path: "/portal/finance/payroll/settings",
    skippable: true,
    requires: ["teachers_staff", "bank_accounts"],
    addedOn: FINANCE_STEPS_ADDED_ON,
    // Done once the payroll settings were saved and someone on payroll has a salary, or a payroll
    // run was approved. Skippable: some schools run payroll elsewhere.
    title: { en: "Set up payroll", ar: "أعدّ الرواتب" },
    why: {
      en: "Save the payroll settings, then add your staff and their salaries. Not needed if salaries are paid outside Studafy.",
      ar: "احفظ إعدادات الرواتب، ثم أضف الموظفين ورواتبهم. غير مطلوبة إذا كانت الرواتب تُصرف خارج Studafy.",
    },
  },
  {
    id: "budgets",
    role: "FINANCE",
    group: "finance_payroll",
    permission: "billing:update",
    path: "/portal/finance/budgets",
    skippable: true,
    addedOn: FINANCE_STEPS_ADDED_ON,
    // Done once there is a budget for the fiscal year that includes today.
    title: { en: "Plan this year's budget", ar: "خطّط ميزانية هذه السنة" },
    why: {
      en: "You see spending against the plan, and get a warning before an expense goes over it.",
      ar: "ترى الإنفاق مقارنةً بالخطة، وتصلك تنبيهات قبل أن يتجاوزها أي مصروف.",
    },
  },
  // finance_extras ----------------------------------------------------------------------------
  {
    id: "payslip_settings",
    role: "FINANCE",
    group: "finance_extras",
    permission: "payroll:manage",
    path: "/portal/finance/payroll/settings",
    skippable: false,
    addedOn: GUIDE_V2_ADDED_ON,
    title: { en: "Choose what payslips show", ar: "اختر ما يظهر في قسائم الرواتب" },
    why: {
      en: "Staff see a payslip in their language with the details you choose.",
      ar: "يرى الموظفون قسيمة راتب بلغتهم وبالتفاصيل التي تختارها.",
    },
  },
];

/** The group with this id, or undefined. */
export function findSetupGroup(id: string): SetupGroup | undefined {
  return SETUP_GROUPS.find((group) => group.id === id);
}

/** Each role's steps in its derived order: phase, then group (SETUP_GROUPS order), then as written. */
function deriveSteps(): SetupStep[] {
  const groupIndex = new Map(SETUP_GROUPS.map((group, index) => [group.id, index]));
  return SETUP_ROLES.flatMap((role) =>
    STEP_DEFINITIONS.map((step, index) => ({ step, index }))
      .filter(({ step }) => step.role === role)
      .map(({ step, index }) => {
        const group = findSetupGroup(step.group);
        // index.test.ts checks every step names a group of its own role.
        if (!group) throw new Error(`Setup step ${step.id} names unknown group ${step.group}`);
        return { step, index, group, groupOrder: groupIndex.get(group.id)! };
      })
      .sort(
        (a, b) => a.group.phase - b.group.phase || a.groupOrder - b.groupOrder || a.index - b.index,
      )
      .map(({ step, group }, position) => ({
        ...step,
        order: position + 1,
        phase: group.phase,
        extra: group.extra === true,
      })),
  );
}

/** Every step, role by role (SETUP_ROLES order), each role's in its checklist order. */
export const SETUP_STEPS: readonly SetupStep[] = deriveSteps();

/** Every step id, for validating a path parameter or a database result. */
export const SETUP_STEP_IDS: readonly string[] = SETUP_STEPS.map((step) => step.id);

/** The step with this id, or undefined. */
export function findSetupStep(id: string): SetupStep | undefined {
  return SETUP_STEPS.find((step) => step.id === id);
}

/** A group's steps, in order. */
export function stepsOfGroup(groupId: string): SetupStep[] {
  return SETUP_STEPS.filter((step) => step.group === groupId);
}

/**
 * Ids of the steps that joined the checklist after `moment` (their `addedOn` day starts, in UTC,
 * after it). The reminder emails leave these out for a school created before them, so a school
 * that finished the checklist it started with is not emailed again when a step is added.
 */
export function stepsAddedAfter(moment: Date): string[] {
  return SETUP_STEPS.filter(
    (step) =>
      step.addedOn !== undefined && Date.parse(`${step.addedOn}T00:00:00Z`) > moment.getTime(),
  ).map((step) => step.id);
}

export function isSetupRole(role: string): role is SetupRole {
  return (SETUP_ROLES as readonly string[]).includes(role);
}
