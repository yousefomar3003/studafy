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
    "stage",
    "secondary",
    "quick setup",
    "Excel",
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
    "المرحلة",
    "المرحلة الثانوية",
    "إعداد سريع",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: grades-sections
order: 10
---

# Add grades and sections

Students, timetables and marks are organised by section, such as Grade 10 – A.
You add the school's grades once, then give each grade its sections for the
school year, on the `Grades & sections` page. This is a step of the school
admin's `Setup guide`, in **Grades, subjects and school days**. Create and
start the school year first: see
[Create and start the school year](/help/school-year-and-terms).

## What it is

- A **grade** is a level the school teaches, such as `Grade 10`. Grades belong
  to the school and stay from year to year. Each has a **Name**, an optional
  **Arabic name**, a **Stage** and an **Order** that sorts the list from the
  lowest number up.
- **Stage** is `KG`, `Primary` or `Secondary`. In Jordan, grades 1 to 10 are
  the basic stage (`Primary`) and grades 11 and 12 are `Secondary`. A grade
  whose stage is `Secondary` brings the principal's **Secondary school** steps
  into the setup guide: external exams, graduation requirements, multi-year
  results and, in Jordan, Tawjihi equivalency.
- A **section** is one group of a grade in one academic year, such as `A`. Each
  has a **Grade**, a **Section name** and an optional **Arabic name**. The app
  shows it as the grade and section together, for example `Grade 10 – A`.
- Names show in the language you use the app in: in Arabic the app shows the
  Arabic names, for example `الصف العاشر – أ`, and falls back to the English
  name where the Arabic one is blank.
- Each section gets its own timetable, and its students are enrolled in its
  classes.
- There are three ways to add them: one by one on this page, all at once with
  `Quick school setup` in `Academic setup`, or from one Excel file with
  `Import from Excel`. The last two also add each grade's subjects.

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
   **Add grades and sections**. You can also search for `Grades & sections`.
2. Under **Grades**, click `Add grade`.
3. Fill in **Name** (for example `Grade 11`) and, if you like,
   **Arabic name** (for example `الصف الحادي عشر`).
4. Under **Stage**, leave `Work it out from the name` or pick `KG`,
   `Primary` or `Secondary`. **Order** is filled in to put the grade after the
   ones you already have; change it if needed. Click `Add grade`.
5. Repeat for every grade the school teaches, from KG to the highest grade.
   Check the **Stage** column: each grade 11 and 12 (or 10 to 12 in a Gulf
   school) should show `Secondary`.
6. Under **Sections**, check that **Academic year** shows the current school
   year. It opens on the current year.
7. Click `Add section`. Pick the **Grade**, type the **Section name** (for
   example `A`) and, if you like, the **Arabic name** (for example `أ`). Click
   `Add section`.
8. Repeat until every grade has its sections. A grade with only one group
   still needs one section.
9. Check the **Sections this year** column in the grades table. No grade
   should show 0.
10. Go back to `Setup guide`. The step shows `Done`.

To place students in a section by hand, click `Students` on the section's row,
find a student by name or admission number and click `Add`. Adding a student
moves them out of any other section this year and enrols them in this
section's classes. When you import students, the file's Grade and Section
columns can place them for you, spelled with either the English or the Arabic
names.

### Quick school setup

1. In `Setup guide`, click `Open quick school setup` under
   **Quick school setup adds the grades, sections and subjects in one go**.
   You can also open `Academic setup` and click `Quick school setup` on the
   `Overview` tab.
2. Tick the grades your school has and how many sections each has.
3. Tick the subjects, then click `Preview` and read what will be created.
4. Click `Create`.

Nothing is created until you click `Create`, and nothing you already set up is
changed: a grade you already have keeps its sections, and only missing ones are
added. See [Add the subjects each grade studies](/help/add-subjects).

### Import from Excel

1. On `Grades & sections`, click `Import from Excel`. You can also open
   `Import data` and choose `Import school structure`.
2. Click `Download Excel template` and fill in the grades, sections and the
   subjects each grade studies. Leave the teaching sheet empty if the teachers
   are not in Studafy yet.
3. Check the **Academic year**, choose the file under
   **Structure file (Excel)**, and read the preview.
4. Click `Create what is missing`.

Grades, sections and subjects the school already has are kept exactly as they
are. A new grade gets its stage from its name; check the **Stage** column
afterwards.

## Common mistakes

- **Adding sections before starting the year.** `Add section` stays disabled
  until a school year exists, and sections added to a year that is still
  `Planned` don't count. Start the year on `School years & terms` first.
- **Sections in the wrong year.** Sections belong to the year chosen under
  **Academic year**. Only sections of the current year count for this step.
- **A wrong or empty Stage.** A grade named in a way Studafy can't read, such
  as `Senior A`, gets no stage, and the **Secondary school** steps don't
  appear. Click `Edit` on the grade and pick its **Stage**. If you teach no
  secondary grades, the principal can click `We don't teach secondary` on that
  group instead.
- **A grade you don't teach.** It has no section, so the step stays `To do`.
  Click `Delete` on its row. A grade can be deleted only if it has no sections
  in any year.
- **Putting the grade in the section name.** Name the section `A`, not
  `10A`. The app adds the grade itself and shows `Grade 10 – A`.
- **Leaving out the Arabic name.** It is optional, but Arabic and bilingual
  documents and the app in Arabic show it; without it, Arabic readers see the
  English name. Add it under `Edit` for a grade or `Rename` for a section.
- **Deleting a section that is in use.** A section with classes or students
  can't be deleted, and you see
  `This section still has classes or students. Move them out first.`
