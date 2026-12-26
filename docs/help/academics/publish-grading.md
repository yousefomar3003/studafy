---
title: "Publish grading so teachers can enter marks"
description: "Publish the year's grading set-up from the Overview tab of Academic setup, so teachers can start entering marks."
keywords:
  [
    "publish",
    "publish grading",
    "mark entry",
    "enter marks",
    "grading configuration",
    "draft",
    "published",
    "back to draft",
    "finalize year",
    "academic setup",
    "setup guide",
  ]
title_ar: "اعتماد إعدادات التقييم ليبدأ المعلمون بإدخال العلامات"
description_ar: "انشر إعداد التقييم للعام من تبويب نظرة عامة في الإعداد الأكاديمي، ليبدأ المعلمون رصد العلامات."
keywords_ar:
  [
    "نشر",
    "نشر التقييم",
    "رصد العلامات",
    "إدخال العلامات",
    "إعداد التقييم",
    "مسودة",
    "منشور",
    "إرجاع إلى مسودة",
    "اعتماد العام نهائيًا",
    "الإعداد الأكاديمي",
    "دليل الإعداد",
  ]
roles: [PRINCIPAL]
action: set-up-academics
order: 13
---

# Publish grading so teachers can enter marks

A new year's grading set-up starts as a `Draft`. While it is a draft you can
change anything, but teachers can't enter marks. Publishing the year opens
mark entry. You do it once a year, from the `Overview` tab of Academic setup.

## What it is

- The `Overview` tab shows **Grading for** the year with its status:
  `Draft`, `Published`, `Finalized` or `Archived`.
- `Publish` first checks the year's set-up. Problems marked `Must fix` block
  publishing. Problems marked `Check` are warnings: you can still publish.
- Publishing moves the year from `Draft` to `Published`. Later in the year,
  `Finalize year` locks the rules for good, and `Archive year` makes the year
  read-only.

## Why it matters

- Teachers can't enter marks until the year is published.
- The setup guide ticks this step once the current school year is
  `Published` or `Finalized`. It comes after
  [checking each grade's rules and subject weights](/help/subjects-and-weights),
  because those must be right first.
- In a `Published` year you can still change the rules, but a change that
  affects marks already recorded asks you to confirm, and subjects or
  assessments that have marks can't be removed.
- `Back to draft` is only possible while no marks have been recorded.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Publish grading so teachers can enter marks**. You can also click
   `Academic setup →` on the principal's home page.
2. Check **Academic year**: it must be the school's current year.
3. On the `Overview` tab, read `Readiness` and the `Setup checklist`. Fix
   anything that needs it, for example click `Subjects with problems` and fix
   those subjects on the `Grades & subjects` tab.
4. Click `Publish`. The window **Publish the grading configuration?** runs the
   check.
5. If it says `Everything required is in place.`, click `Publish`. You see
   `Grading published` and the status shows `Published`.
6. If it says `Fix the problems below before publishing.`, the `Publish`
   button stays disabled. Fix each `Must fix` problem in the list, then click
   `Publish` again.
7. Open `Setup guide`: the step shows `Done`.

## Common mistakes

- **Publishing next year instead of this one.** Publishing belongs to the
  year in **Academic year**. The setup guide checks the current year only.
- **A grade with no subjects.** The check stops with "has no subjects". Give
  the grade its subjects on the `Grades & subjects` tab.
- **Weights that don't add up.** A subject with a problem blocks publishing.
  Open it on the `Grades & subjects` tab and fix what its `Check` box shows.
- **Ignoring the warnings.** `Check` items such as a subject with no teacher
  don't block publishing, but teachers can't enter marks for a subject nobody
  teaches. Assign the teachers too.
- **Publishing too early.** Once marks are recorded you can't go
  `Back to draft`, and every later change to the rules recalculates those
  marks.
