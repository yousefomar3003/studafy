---
title: "Academic setup: what each page does"
description: "Find your way around Academic setup: its checklist, quick school setup, the pages for subjects, scales, sections and exams, and publishing grading."
keywords:
  [
    "academic setup",
    "subject",
    "course",
    "grading scale",
    "grade scale",
    "grade bands",
    "gpa",
    "pass mark",
    "grading rules",
    "weighted categories",
    "quick school setup",
    "curriculum template",
    "publish grading",
  ]
title_ar: "الإعداد الأكاديمي: ما تفعله كل صفحة"
description_ar: "تعرّف إلى صفحات الإعداد الأكاديمي: قائمة الإعداد، وإعداد المدرسة السريع، وصفحات المواد والسلالم والشعب والامتحانات، ونشر إعدادات التقييم."
keywords_ar:
  [
    "الإعداد الأكاديمي",
    "مادة دراسية",
    "المواد",
    "مقرر",
    "سلم الدرجات",
    "سلم التقديرات",
    "التقدير",
    "المعدل",
    "درجة النجاح",
    "قواعد التقييم",
    "الصف",
    "توزيع الدرجات",
    "إعداد المدرسة السريع",
    "قالب منهاج",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: set-up-academics
order: 2
---

# Academic setup: what each page does

`Academic setup` is where a school decides, for each academic year, what each
grade studies and how it is assessed: subjects and weights, grading scales,
report cards, exams and final results. School admins and principals change
it; teachers can look but not change anything.

There is no separate setup wizard. The steps that use these pages are on the
`Setup guide` (`/portal/setup`), in order, for the school admin and the
principal; see [The setup guide](/help/onboarding-guide).

## Open Academic setup

- **Principal:** on your `Home` page, under **Academics**, click
  `Academic setup →`.
- **School admin:** on your `Home` page, under **School year & classes**, click
  `Academic setup →`.
- From the `Setup guide`, `Open` next to a step goes straight to the right
  page.

Pick the **Academic year** at the top. If there is none, the page says
`Create an academic year first, then come back to set up its grading.`: see
[School year and terms](/help/school-year-and-terms).

## The Overview page

`Overview` shows **Grading for** the year with its status, the year's
**Readiness** counts, a `Setup checklist` and a **Grades** table (its
**With problems** column counts the subjects that still need fixing).

- `Start quick school setup` creates the grades, sections, two semesters,
  subjects and weights in one go, for you to adjust afterwards.
- `Use a curriculum template` sets up a curriculum's grading scale, result
  format and assessment categories for the grades you choose. It adds no
  subjects.
- `Copy from a previous year` copies last year's set-up into this year.
- `Publish` checks everything, lists any problems to fix first, and opens mark
  entry to teachers (see [Publish grading](/help/publish-grading)).

The year's grading status is `Draft` (rules can change freely; teachers can't
enter marks yet), `Published` (teachers enter marks; changes that affect
recorded marks need confirmation), `Finalized` (rules locked) or `Archived`
(read-only).

## The other pages

The pages are grouped in three menus:

- **Setup:** `Grades & subjects` (each grade's subjects, weights and policies;
  see [Add the subjects each grade studies](/help/add-subjects) and
  [Subjects and weights](/help/subjects-and-weights)), `Sections` (teachers
  per section, and section changes; see
  [Assign teachers](/help/assign-teachers)), `Grading scales` (see
  [Grading scale](/help/grading-scale)), `Subject coordinators`,
  `Learning outcomes` and `Lesson plans`.
- **Marks & results:** `Approvals`, `Import marks`,
  `Results & certificates`, `Report cards`, `Top students`, `Remedial plans`
  and `Ministry export`. Each shows only to those who can use it.
- **Exams & graduation:** `External exams`, `Exam entries`,
  `Graduation requirements`, `Multi-year results` and
  `High school equivalency` (Tawjihi equivalency).

## Who does what in the setup guide

1. The school admin chooses the exam system, adds grades and sections, and
   adds the subjects each grade studies (or does all three with
   `Start quick school setup`).
2. The principal chooses the grading scale, checks each grade's rules and
   subject weights, chooses what the report card shows, and gives every
   subject in every section a teacher.
3. For secondary grades, the principal adds external exams, graduation
   requirements, multi-year results and Tawjihi equivalency rules, or clicks
   **We don't teach secondary** on the guide. A grade counts as secondary when
   its **Stage** is `Secondary` on the `Grades & sections` page.
4. The principal publishes grading from `Overview`, so teachers can enter
   marks.

## Common mistakes

- **Working on the wrong year.** Every page follows the **Academic year**
  picked at the top. Check it first.
- **Looking for the old setup wizard.** It was retired; the old link opens the
  `Setup guide`.
- **Changing rules after publishing without reading the warning.** In a
  `Published` year, a change that affects marks already recorded asks for
  confirmation first.
- **Setting up a grade before the exam system is chosen.** The school admin's
  **Choose the exam system** step comes first, so subjects start with the
  right weights.
