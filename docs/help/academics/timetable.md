---
title: "Timetable"
description: "How to build and change the weekly timetable: set the school week, edit a draft, add lessons, resolve clashes, and publish."
keywords:
  [
    "timetable",
    "schedule",
    "draft",
    "publish",
    "conflict",
    "period",
    "lesson",
    "school week",
    "grid",
  ]
title_ar: "الجدول الدراسي"
description_ar: "كيفية إنشاء الجدول الأسبوعي وتعديله، من أيام الدراسة والمسودة إلى إضافة الحصص وحل التعارضات والنشر."
keywords_ar:
  [
    "الجدول الدراسي",
    "جدول الحصص",
    "مسودة",
    "نشر",
    "تعارض",
    "حصة",
    "أيام الدراسة",
    "الأسبوع الدراسي",
    "الفترات",
    "المعلم",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
order: 1
---

# Timetable

The weekly timetable is on the `Timetable` page. A principal opens it with
`Timetable →` on their `Home` page; a school admin opens the same screen with
`Build timetable →` on theirs. Pick an **Academic year** and a **Term**; the
current ones are selected automatically. Everyone sees the term's live
timetable, and you can narrow it with the **Grade**, **Section** and
**Teacher** filters.

School admins and principals can change it. Other roles see it read-only. To
build a term's first timetable step by step, see
[Build and publish the timetable](/help/build-timetable).

## How changes reach teachers and students

You never edit the live timetable directly. Changes go through a draft:

1. Click `Edit timetable`. Studafy opens a draft copy of the live timetable.
2. Add, move, change, or remove lessons. Teachers and students keep seeing the
   live timetable while you work.
3. Click `Publish`. The draft becomes the live timetable straight away.

`Discard draft` throws away every unpublished change and leaves the live
timetable as it is. If you leave and come back, `Continue editing` reopens the
same draft.

A term with no timetable yet shows `Create timetable`, which starts an empty
draft.

## School week

`School week` sets the days your school teaches (**Teaching days**) and the
number of periods in a day (**Periods per day**). The grid shows exactly those
days as columns and those periods as rows. The default is Sunday to Thursday;
use the `Sunday–Thursday` or `Monday–Friday` preset, or tick the days
yourself. The teaching days are the same school days the school admin sets
under attendance settings, so a change here changes them there too.

Changing the school week never deletes lessons. If a day you remove still has
lessons, its column stays visible (in italics) until they are moved.

## Adding and changing lessons

While editing a draft:

- **Add a lesson:** hover a cell and click `+`, then choose the **Class**. Its
  usual teacher is filled in; change it if needed, and `Add lesson`.
- **Drag a class:** drag a chip from the `Classes` palette onto a cell. It is
  placed with the class's usual teacher.
- **Keyboard:** press Enter/Space on a class chip to pick it up, then
  Enter/Space on a cell's `+` to place it. Escape cancels the pick.
- **Change or move a lesson:** click it to open `Edit slot`. You can change the
  class, teacher, day, or period and click `Save changes`, or `Remove` the
  lesson.

A cell can hold several lessons at once, for classes running in parallel for
different sections. Lessons for the same course share a colour, and today's column
is highlighted.

## Clashes

Before a lesson is saved, Studafy checks that the teacher is not already booked
at that day and period. A clash raises an alert, for example:

> Teacher "Alex Davis" is already scheduled for class "MATH-A1" on Monday, period 2.

The lesson it clashes with is outlined in red, and the new lesson is not
saved. Dismiss the alert, then move one of the two lessons or change its
teacher.

A section with two lessons at the same time is only a warning: the lesson is
saved, and the message asks you to check that this is intended (for example
two groups of one section taught in parallel).

## Submitted timetables

Timetables submitted for review through the older two-step flow show as
`Submitted`. Use `Approve and publish` to make one live, or `Send back to draft`
to keep editing it.

## Import lessons

While a draft is open, `Import file` adds lessons from an Excel or CSV file.
Each row needs **Day (1 = Monday … 7 = Sunday)** (one of the school days),
**Period**, **Class code** and **Teacher employee number**. Click
`Download template` in the dialog to start from the right columns. Rows
with an unknown code, a day outside the school week, or a clash are reported by
line and skipped; the rest are added to the draft.
