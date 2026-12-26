---
title: "Take attendance"
description: "How teachers and the attendance office take registers, in the mobile app or on the web, and how principals check and correct them."
keywords:
  [
    "attendance",
    "register",
    "roll call",
    "absent",
    "late",
    "excused",
    "mark all present",
    "correction",
    "correction window",
  ]
title_ar: "تسجيل الحضور"
description_ar: "كيف يسجّل المعلمون ومكتب الحضور الحضور من تطبيق الجوال أو من الويب، وكيف يراجع المدير السجلات ويصححها."
keywords_ar:
  [
    "الحضور",
    "الغياب",
    "تسجيل الحضور",
    "أخذ الحضور",
    "كشف الحضور",
    "غائب",
    "متأخر",
    "بعذر",
    "تأخير",
    "تصحيح الحضور",
    "مهلة التصحيح",
  ]
roles: [INSTRUCTOR, ATTENDANCE_OFFICER, PRINCIPAL]
action: take-attendance
order: 4
---

# Take attendance

Registers are taken by teachers in the Studafy mobile app, and by the
attendance office in the mobile app or on the web. School admins and the
attendance office see every register on the web; principals follow
attendance and correct records from their own `Attendance` page.

How a register is taken depends on the school's attendance settings
(see [Attendance settings](/help/attendance-settings)):

- **Per subject:** each class has its own register for each lesson.
- **Once a day:** each section has one daily register, taken by its homeroom
  teacher or by the attendance office. A grade can use a different mode from
  the rest of the school.

## Take attendance as a teacher

1. In the mobile app, on your `Home` tab, tap `Take attendance`.
2. If you teach more than one class, choose it under **Which class?**. Today's
   register for that class opens. In a school that takes attendance once a
   day, a homeroom teacher sees **Daily register · your homeroom** instead.
3. Everyone starts as present. Change anyone who isn't to `Absent`, `Late` or
   `Excused`. A late student needs the minutes late (1 or more).
4. Tap `Submit register`, then `Submit` to confirm.

Once submitted, the register is read-only for you. To change a record, ask the
attendance office.

## Take a register as the attendance office

1. In the mobile app, open the `Registers` tab. Pick the term and the register
   date if they are not today's.
2. Tap a class. Each class shows `Not started`, `In progress` or `Submitted`.
3. Use `Mark all present` if you need to reset everyone, then change anyone who
   is absent, late or excused.
4. Tap `Submit register`, then `Submit` to confirm.

On the web, open `Attendance` in the sidebar and pick the **Date**. Next to
each class (or each section, in a school that takes attendance once a day),
click `Take attendance`, or `Finish register` for one already started. Change
anyone who is not present and click `Submit register`.

## Check registers on the web

- **School admin and attendance office:** open `Attendance` in the sidebar and
  pick the **Date**. Each class shows its register as `Not started`,
  `In progress` or `Submitted`. Click `View register` to see who was marked
  what. `Attendance reports` has the exports.
- **Principal:** on your `Home` page, click `Attendance →`. The
  `Attendance monitoring` page shows attendance by class and the
  `Daily attendance` of every student placed in a section, with filters for
  grade, section and status. A student's mark comes from the daily register
  when one was taken, otherwise from their subject registers that day; a day
  with no register shows `Not taken`. Click a student to see their attendance
  history.

## Correct a record

After a register is submitted, a change needs a correction with a reason. The
reason is kept in the attendance history.

- **Attendance office (mobile):** tap `Correct` next to the student.
- **Attendance office (web):** open the register with `View register`, click
  `Correct` next to the student, pick the **Corrected status**, enter the
  **Reason**, and click `Submit correction`.
- **Principal (web):** on `Attendance monitoring`, click the student, click
  `Request correction` on the record, pick the **Corrected status**, enter
  the **Reason**, and click `Submit correction`. Only daily-register records
  can be corrected here; the others show `Read only`.

Corrections are allowed within the correction window: 48 hours by default,
set by the school admin under School settings → **Attendance alerts** →
**Correction window (hours)**. After it closes, only a principal can correct a
record.
