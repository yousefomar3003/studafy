---
title: "Add this term's classes"
description: "Create a class for every subject in every section, from the teacher assignments or by copying another term, so the timetable and mark entry can start."
keywords:
  [
    "classes",
    "add class",
    "create classes",
    "teacher assignments",
    "copy classes",
    "copy from another term",
    "lead teacher",
    "course",
    "term",
    "import classes",
    "setup guide",
  ]
title_ar: "إضافة صفوف المواد لهذا الفصل"
description_ar: "أنشئ صفًا لكل مادة في كل شعبة، من إسناد المعلمين أو بنسخه من فصل آخر، ليبدأ الجدول الدراسي ورصد العلامات."
keywords_ar:
  [
    "الصفوف",
    "صفوف المواد",
    "إضافة صف",
    "إنشاء الصفوف",
    "إسناد المعلمين",
    "نسخ الصفوف",
    "نسخ من فصل آخر",
    "المعلم المسؤول",
    "المقرر",
    "الفصل الدراسي",
    "استيراد الصفوف",
    "دليل الإعداد",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: principal-classes
order: 3
---

# Add this term's classes

A class is one subject taught to one section in one term by a lead teacher,
for example Grade 7 A Mathematics in the first semester. Classes are what the
timetable places in periods, and students are enrolled in them. You add them
on the `Classes` page, usually in one click from the teacher assignments.

## What it is

- The `Classes` page lists every class of the **Term** you pick under
  **Academic year** and **Term**, with its `Lead teacher`, `Section`,
  `Enrolled` count and `Status`.
- `Create from teacher assignments` adds one class for each subject in each
  section, taught by the teacher assigned to it on the `Sections` tab of
  Academic setup. See
  [Assign a teacher to every subject in every section](/help/assign-teachers).
- `Copy from another term` copies the classes of an earlier term into the
  term you picked, for example from the first semester into the second.
- `Add class` adds a single class by hand, and `Import file` adds many from
  an Excel or CSV file.
- The school admin and the principal can do all of this. Other staff see the
  list only.

## Why it matters

- The timetable is built from classes: a section's lessons come from the
  classes linked to it. Build the timetable next, see
  [Build and publish the timetable](/help/build-timetable).
- Students placed in a section are enrolled in its classes, so teachers see
  them in their class lists.
- Classes belong to one term. Each new term needs its own classes, which is
  what `Copy from another term` is for.
- The setup guide ticks this step when at least 9 in 10 of the subjects your
  sections take have a `Planned` or `Active` class in the current term, linked
  to that section. Subjects marked `Not offered` don't count. The 1 in 10 is
  room for subjects such as conduct that have no class.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Add this term's classes (subject, section, teacher)**. You can also click
   `Classes →` on the principal's home page.
2. Check **Academic year** and **Term**. They start on the current term.
3. Click `Create from teacher assignments`, unless its window is already
   open. The window works out what it will do and shows it under `What will happen`: `Classes to create`,
   `Already have a class`, `Subjects with no teacher` and `New courses`.
4. Read the lists. Subjects with no teacher get no class: assign their
   teachers first (`Assign teachers`), then run this again. Under
   `New courses`, a course is added for each subject that has none.
5. Click the create button, for example `Create 42 classes`. You see
   `42 classes created` and the classes appear in the list as `Planned`.
6. For the next term, pick that **Term**, click `Copy from another term`,
   choose the term under **Copy from**, read the preview and click the copy
   button, for example `Copy 42 classes`.
7. Open `Setup guide`: the step shows `Done` once 9 in 10 subjects have a
   class this term.

### What Create from teacher assignments does

- It reads each section's subjects (the grade's subjects plus the section's
  own changes, without `Not offered` ones) and each subject's teacher. When a
  subject has several teachers, the first one assigned leads the class. A
  teacher who has left the school is passed over.
- It uses the course the grade already uses for that subject, otherwise the
  subject's course with the lowest code, otherwise it adds a new course named
  after the subject.
- Each class gets a code such as `Grade 7 A — Mathematics (S1)`, ending with
  the term's code. If that code is taken, the year's code is added too.
- Every student placed in the section is enrolled. A class with a capacity
  takes students up to it.
- A subject that already has a `Planned` or `Active` class in the term is
  left as it is, so you can run it again after assigning more teachers.

### What Copy from another term does

- Each class keeps its course, section, lead teacher, room and capacity, and
  gets a code for the new term. `Planned`, `Active` and `Completed` classes are
  copied.
- From another year, a class goes to the section of the same grade with the
  same name in the new year.
- Some classes are listed under `Not copied`, with the reason:
  `its section doesn't exist in this year`,
  `its teacher has left the school`, or
  `a class for the same section and subject is already copied`.
- Classes the term already has are left as they are, and students placed in
  each section are enrolled.

### Add one class, or import a file

- Click `Add class`, choose the **Course**, **Academic year**, **Term**,
  **Lead teacher** and **Grade section**, type a **Class code** and click
  `Add class`. `Add new course` and `Add new teacher` add a missing one from
  the same window. Leave **Capacity** blank for no limit.
- In `Add new course`, **Course Arabic name** (and **Subject Arabic name**,
  for a `New subject…`) are optional. When the app is in Arabic it shows the
  Arabic name, and the English one when the Arabic is left blank.
- Click `Import file` and `Download template`. Fill in **Class code**,
  **Course code**, **Term** (blank means the term you picked),
  **Lead teacher employee number**, **Capacity** and **Status**, then choose
  the file and click the import button.

## Common mistakes

- **Creating classes before assigning teachers.** Every subject without a
  teacher is left out. Assign teachers on the `Sections` tab of Academic
  setup, then click `Create from teacher assignments` again.
- **Working in the wrong term.** Classes belong to the **Term** you picked.
  The setup guide checks the current term only.
- **Leaving out the section.** A class added by hand with `No section` is
  not on any section's timetable, gets no students from a section and
  doesn't count for the setup step. Pick the **Grade section**.
- **Copying from another year without the sections.** A class whose section
  name doesn't exist in the new year is not copied. Add the sections on
  `Grades & sections` first.
- **Deleting a class with students.** `Delete` cancels a class that has
  enrolled students instead of removing it, so its records are kept.
