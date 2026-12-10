/**
 * The guided-setup checklist: what each school role sets up, in order.
 *
 * A step is never ticked by hand. Whether it is done is read from the school's real data by
 * `app.school_setup_done_steps()` (db/migrations/000274_school_setup_guide.sql), which returns the
 * ids below; this file only describes the steps. The two must agree on the ids -- the API's
 * integration test checks that the database never returns an id that is not listed here.
 *
 * Adding a step: add it here, then teach `app.school_setup_done_steps()` (a new migration with
 * CREATE OR REPLACE) when it is done. Removing one: drop it from both; a skip row left behind for
 * a removed id is ignored by `summarize`.
 */

/** The school roles that have a setup checklist (packages/constants ROLES values). */
export const SETUP_ROLES = ["ORG_ADMIN", "PRINCIPAL", "FINANCE"] as const;

export type SetupRole = (typeof SETUP_ROLES)[number];

/** Text in both of the app's languages. */
export interface LocalizedText {
  readonly en: string;
  readonly ar: string;
}

export interface SetupStep {
  /** Stable id, stored in app.school_setup_skips.step_id and returned by the database check. */
  readonly id: string;
  /** Whose checklist the step is on. */
  readonly role: SetupRole;
  /** 1-based position in that role's checklist. */
  readonly order: number;
  /** The web portal page that does the step (apps/web routes). */
  readonly path: string;
  /** Whether a school may mark the step as not needed. */
  readonly skippable: boolean;
  readonly title: LocalizedText;
  /** One short line on why the step matters. */
  readonly why: LocalizedText;
}

const ACADEMIC_SETUP = "/portal/principal/academic-setup";

export const SETUP_STEPS: readonly SetupStep[] = [
  // -------------------------------------------------------------------------------------------
  // School admin (ORG_ADMIN)
  // -------------------------------------------------------------------------------------------
  {
    id: "school_profile",
    role: "ORG_ADMIN",
    order: 1,
    path: "/portal/admin/settings",
    skippable: false,
    title: { en: "Set up the school profile", ar: "أكمل ملف المدرسة" },
    why: {
      en: "The time zone, language and exam system set dates, report cards and messages correctly.",
      ar: "تضبط المنطقة الزمنية واللغة ونظام الامتحانات التواريخَ والشهادات والرسائل بشكل صحيح.",
    },
  },
  {
    id: "academic_year",
    role: "ORG_ADMIN",
    order: 2,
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
  {
    id: "attendance_settings",
    role: "ORG_ADMIN",
    order: 3,
    path: "/portal/admin/settings",
    skippable: false,
    // Done once the school saved its attendance settings (school days and mode) at least once
    // (000280), even when it kept the defaults.
    title: {
      en: "Choose school days and how attendance is taken",
      ar: "اختر أيام الدوام وطريقة تسجيل الحضور",
    },
    why: {
      en: "Registers can only be taken on school days, and reports count only those days. Choose one register per subject, or one register a day for each section.",
      ar: "لا يُسجَّل الحضور إلا في أيام الدوام، والتقارير تحتسب هذه الأيام فقط. اختر سجلًّا لكل مادة، أو سجلًّا واحدًا في اليوم لكل شعبة.",
    },
  },
  {
    id: "grades_sections",
    role: "ORG_ADMIN",
    order: 4,
    path: "/portal/principal/sections",
    skippable: false,
    title: {
      en: "Add grades and sections, or import them from Excel",
      ar: "أضف الصفوف والشُّعب، أو استوردها من ملف Excel",
    },
    why: {
      en: "Students, timetables and marks are organised by section. On that page, Import from Excel brings in the whole structure from one template.",
      ar: "يُنظَّم الطلبة والجداول والعلامات حسب الشُّعب. في تلك الصفحة، يجلب زر «استيراد من ملف Excel» الهيكل كاملًا من نموذج واحد.",
    },
  },
  {
    id: "teachers_staff",
    role: "ORG_ADMIN",
    order: 5,
    path: "/portal/admin/teachers",
    skippable: false,
    title: { en: "Add teachers and staff", ar: "أضف المعلمين والموظفين" },
    why: {
      en: "Teachers need an account and the teacher role to take attendance and enter marks.",
      ar: "يحتاج المعلم إلى حساب ودور معلم ليسجّل الحضور ويُدخل العلامات.",
    },
  },
  {
    id: "records",
    role: "ORG_ADMIN",
    order: 6,
    path: "/portal/admin/settings/records",
    skippable: false,
    title: { en: "Publish a record template", ar: "انشر نموذج السجلات" },
    why: {
      en: "Choose what you keep for each person, such as health notes and emergency contacts.",
      ar: "حدّد البيانات التي تحتفظ بها لكل شخص، مثل الملاحظات الصحية وأرقام الطوارئ.",
    },
  },
  {
    id: "students_parents",
    role: "ORG_ADMIN",
    order: 7,
    path: "/portal/admin/family-links?show=students",
    skippable: false,
    title: {
      en: "Import students and link their parents",
      ar: "استورد الطلبة واربط أولياء أمورهم",
    },
    // Done once at least 80% of enrolled students have a parent linked; the API sends the counts.
    why: {
      en: "Parents see marks, attendance and fees only once they are linked to their children. Done when at least 8 in 10 students have a parent linked.",
      ar: "لا يرى أولياء الأمور العلامات والحضور والرسوم إلا بعد ربطهم بأبنائهم. تكتمل الخطوة عندما يكون لـ8 من كل 10 طلاب على الأقل وليّ أمر مرتبط.",
    },
  },
  {
    id: "timetable",
    role: "ORG_ADMIN",
    order: 8,
    path: "/portal/admin/timetable",
    skippable: false,
    title: { en: "Publish the timetable", ar: "اعتمد الجدول الدراسي" },
    why: {
      en: "Teachers and students see their day, and attendance follows the periods.",
      ar: "يرى المعلمون والطلبة يومهم الدراسي، ويُسجَّل الحضور حسب الحصص.",
    },
  },
  {
    id: "finance_access",
    role: "ORG_ADMIN",
    order: 9,
    path: "/portal/accounts",
    skippable: true,
    title: { en: "Give someone the finance role", ar: "امنح أحد الموظفين دور المالية" },
    why: {
      en: "The finance officer sets up fees, discounts and invoices.",
      ar: "يتولى المسؤول المالي إعداد الرسوم والخصومات والفواتير.",
    },
  },
  {
    id: "login_slips",
    role: "ORG_ADMIN",
    order: 10,
    path: "/portal/admin/import/slips",
    skippable: false,
    title: { en: "Hand out login slips", ar: "وزّع بطاقات الدخول" },
    // Done once slips were generated for students, parents and teachers (a group the school has
    // nobody in yet does not hold it back), or once most of them have signed in (000277).
    why: {
      en: "Students, parents and teachers get nothing from the app until they sign in. Done once you have prepared slips for each of the three.",
      ar: "لا يستفيد الطلبة وأولياء الأمور والمعلمون من التطبيق قبل تسجيل الدخول. تكتمل الخطوة بعد تجهيز البطاقات لكل فئة من الثلاث.",
    },
  },
  {
    id: "first_announcement",
    role: "ORG_ADMIN",
    order: 11,
    path: "/portal/admin/announcements",
    skippable: false,
    title: { en: "Send your first announcement", ar: "أرسل أول إعلان" },
    why: {
      en: "It shows families and staff that the school talks to them here now.",
      ar: "يعرف الأهالي والموظفون أن المدرسة أصبحت تتواصل معهم من هنا.",
    },
  },

  // -------------------------------------------------------------------------------------------
  // Principal
  // -------------------------------------------------------------------------------------------
  {
    id: "grading_system",
    role: "PRINCIPAL",
    order: 1,
    // Academic setup's Overview, opening the Jordan quick setup (grades, sections, subjects,
    // weights and the grading scale in one step) when it still has something to add. Done once
    // the year has a grading scale, however it was made.
    path: `${ACADEMIC_SETUP}?quickSetup=1`,
    skippable: false,
    title: {
      en: "Set up grading, or use the Jordan quick setup",
      ar: "أعدّ نظام التقييم، أو استخدم الإعداد السريع للمدارس الأردنية",
    },
    why: {
      en: "One step creates grades, sections, subjects, weights and the grading scale; you can edit all of it after.",
      ar: "خطوة واحدة تنشئ الصفوف والشعب والمواد والأوزان وسلّم التقدير، ويمكنك تعديلها كلها بعد ذلك.",
    },
  },
  {
    id: "subjects",
    role: "PRINCIPAL",
    order: 2,
    path: `${ACADEMIC_SETUP}/subjects`,
    skippable: false,
    title: { en: "Add subjects to every grade", ar: "أضف المواد لكل صف" },
    why: {
      en: "Teachers can enter marks only for the subjects a grade has.",
      ar: "لا يستطيع المعلم إدخال العلامات إلا للمواد المقررة على الصف.",
    },
  },
  {
    id: "weights",
    role: "PRINCIPAL",
    order: 3,
    path: `${ACADEMIC_SETUP}/subjects`,
    skippable: false,
    title: {
      en: "Make every subject's weights add up to 100%",
      ar: "اجعل مجموع أوزان كل مادة 100%",
    },
    why: {
      en: "Weights that do not add up give wrong final marks.",
      ar: "الأوزان التي لا يكتمل مجموعها تعطي علامات نهائية خاطئة.",
    },
  },
  {
    id: "teacher_assignments",
    role: "PRINCIPAL",
    order: 4,
    path: `${ACADEMIC_SETUP}/sections`,
    skippable: false,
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
    id: "coordinators",
    role: "PRINCIPAL",
    order: 5,
    path: `${ACADEMIC_SETUP}/coordinators`,
    skippable: true,
    title: { en: "Choose subject coordinators", ar: "حدّد منسقي المواد" },
    why: {
      en: "A coordinator follows the marks and plans of their subject across sections.",
      ar: "يتابع المنسق علامات مادته وخططها في جميع الشُّعب.",
    },
  },
  {
    id: "report_card",
    role: "PRINCIPAL",
    order: 6,
    path: `${ACADEMIC_SETUP}/report-cards`,
    skippable: false,
    title: { en: "Set up the report card", ar: "اضبط شكل الشهادة المدرسية" },
    why: {
      en: "Choose what parents see on the report card: comments, attendance and conduct.",
      ar: "اختر ما يظهر لأولياء الأمور في الشهادة: الملاحظات والحضور والسلوك.",
    },
  },
  {
    id: "exam_weeks",
    role: "PRINCIPAL",
    order: 7,
    path: "/portal/principal/exam-weeks",
    skippable: false,
    title: { en: "Plan the first exam week", ar: "خطّط لأسبوع الامتحانات الأول" },
    why: {
      en: "Students and parents see the exam schedule in good time.",
      ar: "يطّلع الطلبة وأولياء الأمور على برنامج الامتحانات في وقت مبكر.",
    },
  },
  {
    id: "lesson_plan_approvals",
    role: "PRINCIPAL",
    order: 8,
    path: `${ACADEMIC_SETUP}/learning-outcomes`,
    skippable: false,
    title: { en: "Set up lesson plan approvals", ar: "اضبط إعدادات اعتماد خطط الدروس" },
    why: {
      en: "Teachers know how early their plans are due for your review.",
      ar: "يعرف المعلمون قبل كم يومًا يسلّمون خططهم لاعتمادها.",
    },
  },
  {
    id: "graduation_requirements",
    role: "PRINCIPAL",
    order: 9,
    path: `${ACADEMIC_SETUP}/graduation-requirements`,
    skippable: true,
    title: { en: "Set graduation requirements", ar: "حدّد متطلبات التخرج" },
    why: {
      en: "See early which students are on course to graduate.",
      ar: "اعرف مبكرًا من الطلبة الذين يسيرون نحو استيفاء متطلبات التخرج.",
    },
  },

  // -------------------------------------------------------------------------------------------
  // Finance
  // -------------------------------------------------------------------------------------------
  {
    id: "fee_structure",
    role: "FINANCE",
    order: 1,
    path: "/portal/finance/fees",
    skippable: false,
    title: { en: "Set this year's tuition fees", ar: "حدّد الرسوم الدراسية لهذه السنة" },
    why: {
      en: "Every invoice is built from the fee structure.",
      ar: "تُنشأ كل الفواتير من هيكل الرسوم.",
    },
  },
  {
    id: "instalments",
    role: "FINANCE",
    order: 2,
    path: "/portal/finance/fees",
    skippable: false,
    title: { en: "Create a payment schedule", ar: "أنشئ جدول الأقساط" },
    why: {
      en: "Parents see when each instalment is due.",
      ar: "يعرف أولياء الأمور موعد استحقاق كل قسط.",
    },
  },
  {
    id: "discounts",
    role: "FINANCE",
    order: 3,
    path: "/portal/finance/scholarships",
    skippable: true,
    title: { en: "Set sibling discounts and scholarships", ar: "حدّد خصم الإخوة والمنح" },
    why: {
      en: "Discounts are then applied to invoices automatically.",
      ar: "تُطبَّق الخصومات بعدها على الفواتير تلقائيًا.",
    },
  },
  {
    id: "student_ai_billing",
    role: "FINANCE",
    order: 4,
    path: "/portal/finance/settings/student-ai",
    skippable: false,
    title: {
      en: "Decide how Student AI is billed",
      ar: "حدّد طريقة تحصيل رسوم الذكاء الاصطناعي للطالب",
    },
    why: {
      en: "Choose whether Studafy adds it to tuition invoices or you bill it yourself.",
      ar: "اختر أن تضيفه Studafy إلى فواتير الرسوم أو أن تحصّله المدرسة بنفسها.",
    },
  },
  {
    id: "first_invoices",
    role: "FINANCE",
    order: 5,
    path: "/portal/finance/invoices/batches/new",
    skippable: false,
    title: { en: "Generate the first invoices", ar: "أصدر الفواتير الأولى" },
    why: {
      en: "Parents can pay only once an invoice is issued.",
      ar: "لا يستطيع أولياء الأمور الدفع إلا بعد إصدار الفاتورة.",
    },
  },
];

/** Every step id, for validating a path parameter or a database result. */
export const SETUP_STEP_IDS: readonly string[] = SETUP_STEPS.map((step) => step.id);

/** The step with this id, or undefined. */
export function findSetupStep(id: string): SetupStep | undefined {
  return SETUP_STEPS.find((step) => step.id === id);
}

export function isSetupRole(role: string): role is SetupRole {
  return (SETUP_ROLES as readonly string[]).includes(role);
}
