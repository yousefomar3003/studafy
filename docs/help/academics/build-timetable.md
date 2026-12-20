---
title: "Build and publish the timetable"
description: "Build this term's weekly timetable on the principal's Timetable page, from the school week to publishing it to teachers and students."
keywords:
  [
    "build timetable",
    "create timetable",
    "schedule",
    "school week",
    "periods",
    "lessons",
    "draft",
    "publish",
    "clash",
  ]
title_ar: "بناء الجدول الدراسي ونشره"
description_ar: "ابنِ الجدول الأسبوعي لهذا الفصل الدراسي من صفحة الجدول الدراسي لدى المدير، من أيام الدراسة حتى نشره للمعلمين والطلاب."
keywords_ar:
  [
    "بناء الجدول",
    "إنشاء الجدول",
    "الجدول الدراسي",
    "جدول الحصص",
    "الأسبوع الدراسي",
    "عدد الحصص",
    "حصة",
    "مسودة",
    "نشر الجدول",
    "تعارض",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: build-timetable
order: 3
---

# Build and publish the timetable

The principal builds the term's weekly timetable on the `Timetable` page and
publishes it to teachers and students. It is a step of the principal's
`Setup guide`, in the group **Classes, timetable and gradebook**. For every
option on the screen, see [Timetable](/help/timetable).

## What it is

- The timetable places this term's classes into the school week: each lesson
  is one class, on one day and period, with its teacher.
- You always work on a draft. Teachers and students keep seeing the live
  (published) timetable until you click `Publish`.
- Each term has its own timetable. Jordan's two semesters mean two
  timetables, one per term.

## Why it matters

- Teachers' and students' daily schedules, and attendance taken per subject,
  follow the published timetable.
- The step needs two things first: this term's classes (see
  [Add this term's classes](/help/add-classes)), and the school admin's
  **Choose school days and how attendance is taken** step, which sets the
  school's teaching days.
- The step shows `Done` once the **current term** has a published timetable.
  A timetable published for another term, or one still in draft, does not
  count.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Build and publish the timetable**. You can also click `Timetable →` on
   your `Home` page. A school admin can use `Build timetable →` on their
   `Home` page, which opens the same screen.
2. Check the **Academic year** and **Term**. The current ones are selected for
   you.
3. Click `Create timetable` if the term has none yet, or `Edit timetable` to
   change the live one. If a draft is already open, click `Continue editing`.
4. Click `School week`, tick the **Teaching days** (or use the
   `Sunday–Thursday` preset), set the **Periods per day**, and click
   `Save school week`. The grid shows those days as columns and those periods
   as rows.
5. Add lessons. Hover a cell, click `+`, choose the **Class** (its teacher is
   filled in) and click `Add lesson`. Or drag a class from the `Classes` list
   onto a cell, or click `Import file` to add many lessons from a spreadsheet.
6. Click a lesson to open `Edit slot`, where you can change its class,
   teacher, day or period, or `Remove` it.
7. When every class is placed, click `Publish`. The page shows
   `Timetable published`, and the draft becomes the live timetable straight
   away.

## Common mistakes

- **Starting before the classes exist.** The `Classes` list then shows
  `No schedulable classes in this term.` Add the term's classes first, for
  example with `Create from teacher assignments` on the `Classes` page.
- **Building on the wrong term.** Check **Academic year** and **Term** before
  you add lessons. A timetable for another term does not finish the step.
- **Leaving the draft unpublished.** Teachers and students see nothing new,
  and the step stays `To do`, until you click `Publish`.
- **Booking a teacher twice.** If the teacher already has a lesson at that day
  and period, the lesson is refused and the clashing lesson is outlined in
  red. Move one of the two lessons, or give it another teacher.
- **Clicking `Discard draft` to leave the page.** That throws away every
  unpublished change. Just leave the page: `Continue editing` reopens your
  draft later.
