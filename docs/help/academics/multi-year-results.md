---
title: "Combine results over several years"
description: "Set up a result weighted across grades, such as grade 11 at 40% and grade 12 at 60%, worked out from each year's finalized annual results."
keywords:
  [
    "multi-year results",
    "weighted result",
    "grade 11",
    "grade 12",
    "two-year average",
    "cumulative result",
    "final average",
    "weights",
    "secondary school",
    "annual results",
  ]
title_ar: "جمع نتائج أكثر من سنة"
description_ar: "أعدّ نتيجة موزونة عبر عدة صفوف، مثل الصف الحادي عشر بنسبة 40% والصف الثاني عشر بنسبة 60%، تُحسب من النتائج السنوية المعتمدة لكل سنة."
keywords_ar:
  [
    "النتائج متعددة السنوات",
    "نتيجة موزونة",
    "الصف الحادي عشر",
    "الصف الثاني عشر",
    "معدل سنتين",
    "المعدل التراكمي",
    "المعدل النهائي",
    "الأوزان",
    "المرحلة الثانوية",
    "النتائج السنوية",
  ]
roles: [PRINCIPAL]
action: academic-multi-year
order: 17
---

# Combine results over several years

Some schools give secondary students a final result that combines more than
one year, for example grade 11 at 40% and grade 12 at 60%. You set this up on
the `Multi-year results` tab of Academic setup. This is a step of the
principal's `Setup guide`, in the **Secondary school** group. If your school
reports each year on its own, click `Not needed` on the step.

## What it is

- A multi-year result has a **Name** and two to six grades, each with a
  weight, under **Grades and weights**.
- Weights are relative: 40 and 60 weigh the same as 2 and 3. Each weight is
  above 0 and at most 100, with up to two decimals.
- Studafy works the result out per subject and overall, from each year's
  finalized annual result. It stays `Pending` until every year in it is
  finalized. Nothing is stored per student, so you can change the weights at
  any time.
- `Active` turns the result on. It is ticked for a new result.
  `Show it to students and parents in the app` shows it in the app; it is not
  ticked by default.
- Multi-year results belong to the school, not to the academic year picked at
  the top of the page.

## Why it matters

- Each student's profile shows their **Multi-year results**, with each year's
  share and the weighted result.
- The setup guide marks this step done when the school has at least one active
  multi-year result.
- The **Secondary school** group shows only when at least one grade's stage is
  secondary (see [Add grades and sections](/help/grades-and-sections)), or when
  the school already has a multi-year result. If your school does not teach the
  secondary stage, click `We don't teach secondary` on the group: every step in
  it is marked `Not needed` at once.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Set how results over several years combine (e.g. grade 11 40% + grade 12
   60%)**. You can also open `Academic setup`, then the `Exams & graduation`
   menu, then `Multi-year results`.
2. Click `Add multi-year result`.
3. Under **Multi-year result**, enter the **Name**, for example "Secondary
   final result". Keep `Active` ticked. Tick
   `Show it to students and parents in the app` if families should see it.
4. Under **Grades and weights**, the form starts with two rows, weighted 40
   and 60. Pick the grade for each row under **Grade 1** and **Grade 2**, for
   example Grade 11 and Grade 12, and change the weights if your rules differ.
5. Click `Add grade` for a third grade, or `Remove` to drop a row.
6. Read the check box under the form. It must say
   "The multi-year result is complete." Otherwise it lists what to fix.
7. Click `Save multi-year result`. The message "Multi-year result saved"
   confirms it.
8. Go back to `Setup guide`: the step shows `Done`.

## Common mistakes

- **Leaving a row without a grade.** Every row needs a grade: the form says
  "Choose a grade for every row."
- **Listing a grade twice.** Each grade can appear once.
- **Typing weights as shares of a total you have in mind.** Weights are
  relative, so 40 and 60 give the same result as 2 and 3. They do not have to
  add up to 100.
- **Expecting a result before the year is finalized.** The result stays
  `Pending` until every year in it has a finalized annual result.
- **Unticking `Active`.** An inactive result is not worked out for students and
  does not complete the step.
