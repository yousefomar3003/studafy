---
title: "Create and start the school year"
description: "Add the academic year, add its two semesters, and start the year so it becomes your school's current year."
keywords:
  [
    "school year",
    "academic year",
    "terms",
    "semesters",
    "first semester",
    "second semester",
    "start this year",
    "current year",
    "rollover",
    "term dates",
    "setup guide",
    "arabic name",
    "copy last year's setup",
  ]
title_ar: "إنشاء السنة الدراسية وبدؤها"
description_ar: "أضف السنة الدراسية وفصليها الدراسيين، ثم ابدأ السنة لتصبح السنة الحالية لمدرستك."
keywords_ar:
  [
    "السنة الدراسية",
    "العام الدراسي",
    "الفصول الدراسية",
    "الفصل الدراسي الأول",
    "الفصل الدراسي الثاني",
    "الفصل الأول",
    "الفصل الثاني",
    "بدء السنة",
    "السنة الحالية",
    "تواريخ الفصول",
    "دليل الإعداد",
    "الاسم بالعربية",
    "نسخ إعدادات العام الماضي",
  ]
roles: [ORG_ADMIN]
action: school-years
order: 9
---

# Create and start the school year

Everything the school records belongs to a school year: sections, classes,
marks and fees. You add the year and its terms on the `School years & terms`
page, then start the year so it becomes the school's current year. This is the
second step of the school admin's `Setup guide`.

## What it is

- An **academic year** has a **Name** (for example `2026–2027`), a short
  **Code** that is unique in the school, and its start and end dates.
- Years and terms have an optional **Arabic name**. It is shown on Arabic and
  bilingual documents and to anyone using the app in Arabic; someone using the
  app in English sees the English name. Left blank, the English name shows in
  Arabic too.
- A year has one or more **terms**. A Jordanian school year usually has two
  semesters. Each term has a **Name**, a **Code** that is unique within the
  year, its dates, its **Order in the year** (1 for the first term, 2 for the
  second), and a **Status**: `Planned`, `Current` or `Closed`.
- A year has a status too. A new year is `Planned`. It becomes `Current` only
  when you click `Start this year`. A school has one current year at a time.

## Why it matters

- Sections, classes, marks and fees are all set up for a school year. The next
  setup steps, grades and sections first, work on the current year.
- The step counts as done when the school has a `Current` year with at least
  one term. A `Planned` year, however complete, does not count.
- Starting a year when another year is current closes the old year and marks
  every student's class enrolment in it completed. This can't be undone on
  this page.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Create and start the school year**. You can also click
   `School years & terms →` on your `Home` page.
2. If the table under **Academic years** already lists this year, skip to
   step 5. Otherwise click `Add year`.
3. Fill in **Name** (for example `2026–2027`), **Code** (for example
   `2026-27`), **Starts on** and **Ends on**. The end date must be after the
   start date. Optionally fill in **Arabic name** (for example
   `العام الدراسي 2026–2027`).
4. Click `Add year`. The year appears with the status `Planned`.
5. Click the year's name in the table. The section below shows
   **Terms of** that year.
6. Click `Add term` and fill in the first semester: **Name** (for example
   `First semester`), **Code** (for example `T1`), **Starts on**, **Ends on**
   and **Order in the year** `1`, and optionally its **Arabic name** (for
   example `الفصل الأول`). The term's dates must fall inside the year's dates.
   Click `Add term`.
7. Click `Add term` again for the second semester, with **Order in the year**
   `2` and code `T2`.
8. On the year's row, click `Start this year`. While the school has no
   current year, the same button also sits in a box above the table that says
   the year **hasn't started yet**. Read the dialog, tick `I understand` and
   click `Start the year`. The year's status changes to `Current`.
9. Go back to `Setup guide`. The step shows `Done`.

You can set a term's **Status** to `Current` while it is running and to
`Closed` once it ends: click `Edit` on its row and click `Save`. Use `Edit`
the same way to add an Arabic name to a year or term you created earlier.

For a later year, add it, then click `Copy last year's setup` on its row
(shown for a planned year once the school has more than one year). It copies
terms, sections, subjects per grade with their weights and assessments,
grading scales and grade settings into the new year. Marks, results and
enrolments are never copied, and the year stays `Planned` until you start it.

## Common mistakes

- **Adding the year but never starting it.** A `Planned` year doesn't count,
  and the next steps don't use it. Click `Start this year`.
- **Starting next year too early.** If last year is still `Current`, starting
  the new one closes it and marks its class enrolments completed. Start the
  new year only after last year's results are final.
- **Term dates outside the year.** A term that starts before the year or ends
  after it can't be saved, and you see `Couldn't save the term`. For the same
  reason, you can't shorten a year so that one of its terms falls outside it.
- **Keeping the old setup wizard's single term.** If your school used the old
  setup wizard (now retired), it
  created a current year with one term called `Full Year` that covers the
  whole year. That term is not `Planned`, so it can't be deleted. Click `Edit`
  on it and change it into the first semester (name, code and end date), then
  add the second semester.
- **Reusing a code.** Year codes must be unique in the school, and term codes
  unique within their year. A repeated code is refused when you save.
- **Deleting to start over.** Only a `Planned` year or term can be deleted.
  For a current or closed one, `Delete` explains why it can't be removed. Use
  `Edit` instead.
