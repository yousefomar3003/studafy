---
title: "Choose the exam system"
description: "Set which exams every term has and each part's share of the term mark, so every subject is set up the same way."
keywords:
  [
    "exam system",
    "exam structure",
    "exams",
    "midterm",
    "final exam",
    "first period exam",
    "second period exam",
    "quizzes",
    "homework",
    "term mark",
    "weights",
    "apply to all subjects",
    "setup guide",
  ]
title_ar: "اختيار نظام الامتحانات"
description_ar: "حدّد الامتحانات التي يتضمنها كل فصل دراسي ونصيب كل جزء من علامة الفصل، لتُعدّ جميع المواد بالطريقة نفسها."
keywords_ar:
  [
    "نظام الامتحانات",
    "نظام الاختبارات",
    "الامتحانات",
    "اختبار منتصف الفصل",
    "الاختبار النهائي",
    "اختبار الفترة الأولى",
    "اختبار الفترة الثانية",
    "الاختبارات القصيرة",
    "الواجبات",
    "علامة الفصل",
    "توزيع العلامات",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: school-settings
order: 10
---

# Choose the exam system

The exam system says how every term is examined at your school: which exams
each term has, plus quizzes and homework, and how much of the term mark each
part is worth. You set it in the `Exam system` card on the school's
`Settings` page. It is a step of the school admin's `Setup guide`, in
**Grades, subjects and school days**, before the subjects.

## What it is

- **Each term has** offers three systems:
  - `Midterm exam and final exam, plus quizzes and homework`
  - `First period exam, second period exam and final exam, plus quizzes and homework`
  - `First, second and third period exams and final exam, plus quizzes and homework`
- **Share of the term (%)** gives each part its share of the term mark. Each
  part is marked out of its share, so a 40% final exam is out of 40. Set a
  part to 0 to leave it out. The shares must add up to exactly 100.
- Picking a system fills in its usual shares. For two period exams that is
  20, 20 and 30 for the final exam, with 15 each for `Quizzes` and `Homework`.
  Change them to match your school.

## Why it matters

- Subjects are built from the exam system. Each new subject starts with one
  category per part, so teachers enter exactly these parts every term. The
  quick school setup and the Excel structure import use it too.
- Set it before you add subjects. Changing it later does not change subjects
  that already exist unless you apply it to them.
- The step counts as done the first time you save the `Exam system` card, or
  once the current academic year has subjects (they were built from the
  system already). Saving another card on the page does not tick it.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Choose the exam system**. You can also click
   `School settings →` on your `Home` page.
2. Find the `Exam system` card on the `Settings` page.
3. Under **Each term has**, pick the exams your school holds. Most Jordanian
   schools hold
   `First period exam, second period exam and final exam, plus quizzes and homework`.
4. Under **Share of the term (%)**, give each part its share. A common
   Jordanian split is 20 for each period exam and 40 for the final exam, with
   the last 20 shared between `Quizzes` and `Homework`.
5. Check the line under the fields. It must read
   `Total: 100% (must be 100%)`.
6. Click `Save changes` in the card. The page shows `Exam system saved`.
7. Go back to `Setup guide`. The step shows `Done`, and the next step,
   **Add the subjects each grade studies**, can start. See
   [Add the subjects each grade studies](/help/add-subjects).

### Change it after subjects exist

1. Pick the new system and shares, and click `Save changes`.
2. Click `Apply to all subjects`, then `Apply to all subjects` again in the
   confirmation.
3. Read the result under the button. It lists the subjects now on the new
   system, and any it left unchanged.

Every subject of the current academic year without marks gets the new parts
for each term, and its own categories and assessments are replaced. Subjects
that already have marks are not changed.

## Common mistakes

- **Shares that don't add up.** `Save changes` does nothing until the shares
  total exactly 100. A share outside 0 to 100 shows
  `Must be between 0 and 100.`
- **Saving another card instead.** Each card on the `Settings` page has its own
  `Save changes` button and saves only its own fields. Click the one in the
  `Exam system` card.
- **Applying before saving.** `Apply to all subjects` stays disabled and the
  card says `Save your changes before applying them to subjects.` Save first.
- **Expecting existing subjects to follow a change.** New subjects start from
  the new system, but existing ones keep theirs until you click
  `Apply to all subjects`. Subjects that already have marks never change; edit
  them in `Academic setup` instead.
- **Putting the semester split here.** These shares are within one term. How
  much each semester counts in the year mark is set per subject, under
  **Term weights**. See
  [Set subjects and assessment weights](/help/subjects-and-weights).
