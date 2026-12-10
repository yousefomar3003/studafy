---
title: "Add grades and sections"
description: "Add every grade your school teaches and give each one at least one section in the current school year."
keywords:
  [
    "grades",
    "grade levels",
    "sections",
    "classes",
    "add grade",
    "add section",
    "Grade 10 A",
    "school year",
    "place students",
    "setup guide",
  ]
title_ar: "إضافة الصفوف والشعب"
description_ar: "أضف كل صف تدرّسه مدرستك، وأعطِ كل صف شعبة واحدة على الأقل في السنة الدراسية الحالية."
keywords_ar:
  [
    "الصفوف",
    "الصفوف الدراسية",
    "الشعب",
    "شعبة",
    "إضافة صف",
    "إضافة شعبة",
    "الصف العاشر",
    "العاشر أ",
    "السنة الدراسية",
    "توزيع الطلاب",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: grades-sections
order: 10
---

# Add grades and sections

Students, timetables and marks are organised by section, such as Grade 10 – A.
You add the school's grades once, then give each grade its sections for the
school year, on the `Grades & sections` page. This is the fourth step of the
school admin's `Setup guide`. Create and start the school year first: see
[Create the school year and its terms](/help/school-year-and-terms).

## What it is

- A **grade** is a level the school teaches, such as `Grade 10`. Grades belong
  to the school and stay from year to year. Each has a **Name**, an optional
  **Arabic name**, and an **Order** that sorts the list from the lowest number
  up.
- A **section** is one group of a grade in one academic year, such as `A`. Each
  has a **Grade**, a **Section name** and an optional **Arabic name**. The app
  shows it as the grade and section together, for example `Grade 10 – A`.
- Each section gets its own timetable, and its students are enrolled in its
  classes.

## Why it matters

- The timetable is built per section, and teachers take attendance and enter
  marks for the classes of a section.
- The student import's Excel template offers your grades and sections in
  dropdowns, so add them before you import students.
- The step counts as done when the school has at least one grade and every
  grade has at least one section in the current school year. One grade with no
  section this year keeps the step at `To do`.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Add grades and sections**. You can also open `Principal` and click
   `Grades & sections →`.
2. Under **Grades**, click `Add grade`.
3. Fill in **Name** (for example `Grade 10`) and, if you like,
   **Arabic name** (for example `الصف العاشر`). **Order** is filled in to put
   the grade after the ones you already have; change it if needed. Click
   `Add grade`.
4. Repeat for every grade the school teaches, from KG to the highest grade.
5. Under **Sections**, check that **Academic year** shows the current school
   year. It opens on the current year.
6. Click `Add section`. Pick the **Grade**, type the **Section name** (for
   example `A`) and, if you like, the **Arabic name** (for example `أ`). Click
   `Add section`.
7. Repeat until every grade has its sections. A grade with only one group
   still needs one section.
8. Check the **Sections this year** column in the grades table. No grade
   should show 0.
9. Go back to `Setup guide`. The step shows `Done`.

To place students in a section by hand, click `Students` on the section's row,
find a student by name or admission number and click `Add`. Adding a student
moves them out of any other section this year and enrols them in this
section's classes. When you import students, the file's Grade and Section
columns can place them for you.

## Common mistakes

- **Adding sections before starting the year.** `Add section` stays disabled
  until a school year exists, and sections added to a year that is still
  `Planned` don't count. Start the year on `School years & terms` first.
- **Sections in the wrong year.** Sections belong to the year chosen under
  **Academic year**. Only sections of the current year count for this step.
- **A grade you don't teach.** It has no section, so the step stays `To do`.
  Click `Delete` on its row. A grade can be deleted only if it has no sections
  in any year.
- **Putting the grade in the section name.** Name the section `A`, not
  `10A`. The app adds the grade itself and shows `Grade 10 – A`.
- **Leaving out the Arabic name.** It is optional, but Arabic and bilingual
  documents show it. Add it under `Edit` for a grade or `Rename` for a
  section.
- **Deleting a section that is in use.** A section with classes or students
  can't be deleted, and you see
  `This section still has classes or students. Move them out first.`
