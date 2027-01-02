---
title: "Add the subjects each grade studies"
description: "Give every grade its subjects for the year, one by one, with the quick school setup, or from an Excel file."
keywords:
  [
    "subjects",
    "add subjects",
    "grade subjects",
    "set up grade",
    "set up subject",
    "quick school setup",
    "curriculum template",
    "import from excel",
    "school structure",
    "copy from a previous year",
    "arabic name",
    "setup guide",
  ]
title_ar: "إضافة المواد التي يدرسها كل صف"
description_ar: "أضف لكل صف مواده لهذا العام، مادة مادة أو بإعداد المدرسة السريع أو من ملف Excel."
keywords_ar:
  [
    "المواد",
    "إضافة مادة",
    "مواد الصف",
    "الخطة الدراسية",
    "إعداد الصف",
    "إعداد المادة",
    "إعداد المدرسة السريع",
    "قالب منهاج",
    "استيراد من Excel",
    "هيكل المدرسة",
    "الاسم بالعربية",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN, PRINCIPAL]
action: academic-subjects
order: 9
---

# Add the subjects each grade studies

Every grade needs the list of subjects it studies this year, for example
Arabic, English, Mathematics and Science. You add them on the
`Grades & subjects` tab of `Academic setup`. It is a step of the school
admin's `Setup guide`, in **Grades, subjects and school days**, after the
grades and sections and the exam system.

## What it is

- A grade's subjects are its defaults. Every section of the grade inherits
  them unless the principal gives a section its own changes.
- A grade must be set up for the year before it can have subjects. Setting it
  up saves its policies, such as its grading scale and how many failed
  subjects still allow a supplementary exam.
- **Add a subject** lists the school's subjects that the grade doesn't have
  yet. The school's subjects live on the `Subjects & courses` page.
- Each new subject starts from the school's exam system: one category per
  exam part, with its share. See [Choose the exam system](/help/exam-system).
- Instead of one subject at a time, you can use `Quick school setup`, which
  creates grades, sections, two semesters and the subjects you tick in one go, or
  import grades, sections and subjects from one Excel file.

## Why it matters

- Teachers, classes, the timetable, fees and report cards all build on each
  grade's subjects.
- The step counts as done when every grade that has a section this year has
  at least one subject that is not excluded.
- Checking each subject's weights and each grade's rules is the principal's
  next step. See
  [Set subjects and assessment weights for each grade](/help/subjects-and-weights).

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Add the subjects each grade studies**. It opens the `Grades & subjects`
   tab of `Academic setup`. You can also search for `Grades & subjects`.
2. Check the **Academic year** at the top of the page.
3. Pick the **Grade**. A grade shown as "(not set up)" needs its policies
   first: check them and click `Set up grade`. The page shows
   `Grade policies saved`.
4. Under **Add a subject**, choose the subject and click `Set up subject`.
5. The form opens filled in from the exam system. Check the **Requirement**,
   then click `Save`. The page shows `Grading rules saved`.
6. Repeat for every subject of the grade, then pick the next **Grade** and do
   the same.
7. Go back to `Setup guide`. The step shows `Done` once every grade with a
   section has its subjects.

A subject missing from **Add a subject** is not in the school's list yet.
Search for `Subjects & courses`, click `Add subject`, type the
**Subject name**, for example Math, and click `Add subject`. Its code is made
for you. **Arabic name** is optional: when the app is in Arabic it shows the
Arabic name, and the English one when the Arabic is left blank. To change a
name or code later, click `Edit` next to the subject. `Remove` takes a subject
off the list; one that is still used is archived, so nothing recorded is lost.

### Quick school setup

1. On the `Overview` tab of `Academic setup`, click `Quick school setup`. In
   `Setup guide`, `Open quick school setup` (under
   **Quick school setup adds the grades, sections and subjects in one go**)
   opens it too.
2. Tick the grades your school has and how many sections each has.
3. Tick the subjects your school teaches; none is ticked to begin with. Each
   goes to the grades that study it.
4. Click `Preview`, read what will be created, then click `Create`.

Nothing is created until you click `Create`, and nothing you already set up
is changed. Grades and subjects are matched by name, so the ones you have are
reused.

### Import from Excel

1. On the `Grades & sections` page, click `Import from Excel`. You can also
   open `Import data` and choose `Import school structure`.
2. Click `Download Excel template`. It has a sheet each for grades, sections,
   subjects and teaching, with instructions and an example.
3. Fill in the grades, sections and the subjects each grade studies. The
   teaching sheet is optional: leave it empty if the teachers are not in
   Studafy yet.
4. Check the **Academic year**, choose the file under
   **Structure file (Excel)**, and read the preview.
5. Click `Create what is missing`.

Rows marked as already there are kept unchanged, and rows with an error are
left out.

## Common mistakes

- **No `Add a subject` box.** The grade is not set up yet. Click
  `Set up grade` first.
- **Adding subjects to some grades only.** The step stays `To do` until every
  grade that has a section this year has at least one subject.
- **Adding subjects before the exam system.** New subjects copy the exam
  system as it is when you add them. Choose the exam system first; to rebuild
  subjects that have no marks yet, use `Apply to all subjects` in the
  `Exam system` card.
- **Expecting `Use a curriculum template` to add subjects.** It sets the
  grading scale, result format and categories of the grades you pick, and
  rebuilds subjects they already have. It adds no subjects.
- **Filling the teaching sheet before the teachers exist.** A row naming a
  teacher who is not in Studafy shows an error and is left out. Add teachers
  first, or leave the sheet empty and let the principal assign teachers.
- **Fixing weights here.** Category weights and term weights are checked by the
  principal in their own step. You only need each grade's subjects.
