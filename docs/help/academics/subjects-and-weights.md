---
title: "Set subjects and assessment weights for each grade"
description: "Give every grade its subjects and make each subject's assessment weights add up to 100% so you can publish the year."
keywords:
  [
    "subjects",
    "grade subjects",
    "assessment weights",
    "weights",
    "100%",
    "categories",
    "term weights",
    "first exam",
    "final exam",
    "participation",
    "quick setup",
    "publish",
  ]
title_ar: "مواد كل صف وأوزان التقييم"
description_ar: "أضف مواد كل صف واجعل مجموع أوزان التقييم في كل مادة 100% حتى تتمكن من نشر العام الدراسي."
keywords_ar:
  [
    "المواد",
    "مواد الصف",
    "الأوزان",
    "أوزان التقييم",
    "توزيع العلامات",
    "الامتحان الأول",
    "الامتحان الثاني",
    "الامتحان النهائي",
    "المشاركة",
    "الواجبات",
    "الفصل الدراسي",
    "الإعداد السريع",
    "نشر",
  ]
roles: [PRINCIPAL]
action: set-up-academics
order: 2
---

# Set subjects and assessment weights for each grade

Before teachers can enter marks, every grade needs its subjects, and every
subject needs assessment weights that add up to 100%. You do both on the
`Grades & subjects` tab of Academic setup. To add a subject the school
doesn't have yet, see
[Add the subjects each grade studies](/help/add-subjects); for the grading
scale, see [Set the grading scale for the year](/help/grading-scale).

## What it is

- A grade's subjects are its defaults. Every section of the grade inherits
  them unless the section has its own override.
- A subject graded by `Weighted categories` is built from categories, such as
  First exam and Final exam. Each category has a **Weight** in percent and at
  least one assessment.
- Two totals must each be exactly 100%. The categories that count for
  `Each term` make up each term's mark. The **Term weights**, plus any
  categories that count for the `Whole year`, make up the year mark.
- Subjects graded by `Total points` or `Descriptive (no marks)` have no
  weights to check.

## Why it matters

- You can't publish the year while a set-up grade has no subjects or any
  subject has a problem, and teachers can't enter marks until you publish.
- In a `Draft` year you can save a subject whose weights are off and finish
  later. It shows a red problem count in the `Check` column and is counted
  under `Subjects with problems` on the `Overview` tab.
- In a `Published` year, `Save` stays disabled until every problem is fixed.

## How to do it

1. Open the principal portal, click `Academic setup →` and pick the
   **Academic year**.
2. Open the `Grades & subjects` tab and pick the **Grade**. A grade shown as
   "(not set up)" needs its policies first: click `Set up grade`.
3. Under **Add a subject**, choose the subject and click `Set up subject`. The
   list shows only subjects the grade doesn't have yet.
4. The form opens filled in from your school's exam system (School Settings):
   one category per exam part, and the terms weighted equally. Keep
   **Grading method** on `Weighted categories`.
5. Under **Term weights**, give each term its share. For two semesters, enter
   50 and 50.
6. Under **Categories and assessments**, set each category's **Category
   name**, **Kind** and **Weight**, with **Counts for** on `Each term`. A
   typical Jordanian split is First exam (`First period exam`) 20, Second
   exam (`Second period exam`) 20, Participation, homework and projects
   (`Participation`) 20, and Final exam (`Final exam`) 40. Use `Add category`
   to add one and `Remove` to drop one.
7. Give every category at least one assessment in each semester. Click
   `Add assessment`, then fill in the **Assessment name**, **Term** and
   **Max marks**. **Weight in category** only matters when a category has
   several assessments in one term: 1 and 1 share it equally.
8. Read the `Check` box. Both totals must show `OK` and it must say
   `Weights add up.` A total marked `Must be 100%` shows what it adds up to now.
9. Click `Save`. Repeat for every subject of every grade.
10. On the `Overview` tab, click `Publish`. When the dialog says
    `Everything required is in place.`, click `Publish` again. Publishing is
    its own step in the setup guide; see
    [Publish grading so teachers can enter marks](/help/publish-grading).

To fill many grades at once, use the buttons on the `Overview` tab, then
check the result with the steps above:

- `Quick school setup` creates the grades you tick with their sections, two
  semesters, each grade's subjects and the 20/20/20/40 split in each
  semester, with the year mark the average of both. KG and Grades 1 to 3 are
  assessed descriptively. Click `Preview`, then `Create`. Nothing you already
  set up is changed.
- `Use a curriculum template` sets up the grades you pick from a built-in
  curriculum. Click `Preview`, then `Apply`.
- `Copy from a previous year` appears only in a `Draft` year with nothing set
  up yet. Pick the year under **Copy from** and click `Copy`. Marks are never
  copied.

## Common mistakes

- **Putting the semester split into the categories.** Category weights are
  per term and total 100 on their own (20 + 20 + 20 + 40). The split between
  semesters belongs in **Term weights** (50 + 50).
- **A category with no assessment in one semester.** The `Check` box lists it
  as a problem. Add an assessment for that term.
- **Renaming a pre-filled category but not its assessments.** The assessments
  keep the old name and **Max marks**. Rename them and set the right maximum.
- **Blank names or maximums.** Clicking `Save` shows "Fill in every name and
  number before saving." until each category and assessment is complete.
- **Leaving problems behind in a draft.** Saved problems block publishing.
  Open `Subjects with problems` on the `Overview` tab to find them.
- **Changing weights after marks are recorded.** In a `Published` year the
  change recalculates those marks, so a confirmation lists what is affected.
  Click `Recalculate and save` only if that is what you want. Assessments and
  subjects that already have marks can't be removed.
