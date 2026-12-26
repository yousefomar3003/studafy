---
title: "Choose school days and how attendance is taken"
description: "Pick the days your school is open and whether attendance is taken for every subject or once a day for each section."
keywords:
  [
    "attendance",
    "school days",
    "school week",
    "weekend",
    "daily attendance",
    "once a day",
    "per subject",
    "homeroom teacher",
    "attendance office",
    "setup guide",
  ]
title_ar: "اختيار أيام الدوام وطريقة تسجيل الحضور"
description_ar: "اختر الأيام التي تفتح فيها مدرستك، وهل يُسجَّل الحضور لكل مادة أو مرة واحدة يوميًا لكل شعبة."
keywords_ar:
  [
    "الحضور",
    "أيام الدوام",
    "الأسبوع الدراسي",
    "العطلة الأسبوعية",
    "الحضور اليومي",
    "مرة واحدة يوميًا",
    "لكل مادة",
    "مربي الشعبة",
    "مكتب الحضور",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: school-settings
order: 10
---

# Choose school days and how attendance is taken

Attendance is taken only on school days, and it is taken in one of two ways.
You choose both in the `Attendance` card on the school's `Settings` page. This
is a step of the school admin's `Setup guide`, in **Grades, subjects and school
days**.

## What it is

- **School days** are the days of the week your school is open, for example
  Sunday to Thursday. They are the same days as the timetable's school week:
  changing them in one place changes them in the other.
- **How attendance is taken** has two choices:
  - `One register per subject`: each subject teacher takes a register for
    their class, period by period. This is what every school starts with.
  - `Once a day per section`: the attendance office, or the section's
    homeroom teacher, takes one register for each section every school day.
- **Attendance by grade** lets a grade take attendance differently from the
  school, for example once a day in KG and primary and per subject in
  secondary. Each grade starts on `Same as school`. It shows once the school
  has grades.

## Why it matters

- A register can't be opened on a day that isn't a school day. Reports and
  absence alerts count only school days, so a weekend never shows as an
  absence.
- With `One register per subject`, a student's day is worked out from that
  day's subject registers. With `Once a day per section`, the section's daily
  register is the student's day.
- Changes apply from tomorrow. Today's registers and past registers stay as
  they were, and reports keep counting past days the way they were taken.
- The step counts as done once the school has saved the `Attendance` card,
  even without changing anything.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Choose school days and how attendance is taken**. You can also click
   `School settings →` on your `Home` page.
2. In the `Attendance` card, under **How attendance is taken**, pick
   `One register per subject` or `Once a day per section`.
3. Optional: under **Attendance by grade**, pick a different way for any grade
   that does not follow the school, or leave it on `Same as school`.
4. Under **School days**, tick the days your school is open and untick the
   others. At least one day must stay ticked. A new school may see days
   suggested for its country: check them and save.
5. Click `Save changes`. The page shows
   `Attendance settings saved. They apply from tomorrow.` If you changed
   something, a line under the card shows what applies from which date.
6. If you picked `Once a day per section` (for the school or a grade) and want
   homeroom teachers to take the daily register, click `Grades & sections →`
   on your `Home` page and, for each section, set its **Homeroom teacher**. The attendance office can take
   every section's register either way.
7. Go back to `Setup guide`. The step shows `Done`.

## Common mistakes

- **Expecting the change today.** A change made today starts tomorrow, so
  today's registers are taken the way they were set before.
- **Leaving the weekend ticked.** A ticked day is a school day, so registers
  can be opened on it by mistake. Untick the days the school is closed.
- **Switching mode mid-day and looking for the old registers.** In
  `Once a day per section` mode, subject teachers can't open subject
  registers, and in `One register per subject` mode no daily registers can be
  opened. Registers already taken stay visible in reports.
- **No homeroom teacher.** In `Once a day per section` mode a teacher who is
  not the section's homeroom teacher can't take its daily register. Set the
  homeroom teacher on the `Grades & sections` page, or let the attendance
  office take it.
