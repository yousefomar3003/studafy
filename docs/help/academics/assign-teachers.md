---
title: "Assign a teacher to every subject in every section"
description: "Give each subject in each section its teacher on the Sections tab of Academic setup so teachers can enter that section's marks."
keywords:
  [
    "assign teacher",
    "teacher assignment",
    "subject teacher",
    "section teacher",
    "sections",
    "no teacher",
    "class teacher",
    "subjects without a teacher",
    "mark entry",
    "exclude subject",
    "academic setup",
  ]
title_ar: "إسناد معلم لكل مادة في كل شعبة"
description_ar: "أسند لكل مادة في كل شعبة معلمها من تبويب الشعب في الإعداد الأكاديمي حتى يتمكن المعلمون من رصد علامات الشعبة."
keywords_ar:
  [
    "إسناد المعلمين",
    "إسناد معلم",
    "معلم المادة",
    "توزيع المعلمين",
    "توزيع المواد على المعلمين",
    "الشعب",
    "الشعبة",
    "بلا معلم",
    "مواد بلا معلم",
    "رصد العلامات",
    "استبعاد مادة",
    "الإعداد الأكاديمي",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: academic-sections
order: 11
---

# Assign a teacher to every subject in every section

Each subject a section takes needs a teacher, the person who enters that
section's marks for it. You assign them one section at a time on the
`Sections` tab of Academic setup.

## What it is

- The `Sections` tab shows the section you pick under **Section**: each
  subject it takes, the `Rules` it follows, its `Teachers` and the `Actions`
  you can take.
- The subjects come from the grade's subjects on the `Grades & subjects` tab,
  plus any subject added for this section only. A section with no subjects
  shows "This section has no subjects yet. Set up subjects for its grade
  first."
- A subject with no teacher shows a red `No teacher`. A teacher you assign
  appears as a name in the `Teachers` column. A subject can have more than one
  teacher.
- A name followed by `· class teacher` was not assigned here. It comes from a
  class already set up for that section and subject.
- A subject marked `Not offered` (excluded) is not taken by the section and
  needs no teacher.

## Why it matters

- Every subject in every section needs a teacher to enter marks.
- The `Overview` tab counts `Subjects without a teacher`, and its checklist
  keeps `Assign teachers` open until the count is 0.
- The setup guide keeps this step open until every subject has an assigned
  teacher.

## How to do it

1. Open the principal portal, click `Academic setup →` and pick the
   **Academic year**. In the setup guide, `Open` on this step takes you
   straight to the tab.
2. Open the `Sections` tab and choose the **Section**, for example Grade 7 A.
3. In a row that shows `No teacher`, click `Assign teacher`.
4. In the window, choose the teacher under **Teacher** and click
   `Assign teacher`. You see "Teacher assigned" and the name appears in the
   row.
5. Repeat for every row, then choose the next **Section**.
6. If a section doesn't take a subject, click `Exclude` on that row and
   confirm with `Exclude`. The subject shows `Not offered` and needs no
   teacher. `Offer again` brings it back.
7. Open the `Overview` tab and check that `Subjects without a teacher` is 0.

To take a teacher off a subject, use the remove button on their name in the
`Teachers` column. A `class teacher` name has no remove button.

The **Teacher** list shows the school's teachers who aren't already on that
subject. If someone is missing, ask the school admin to add them as a teacher.

You can assign teachers while the year is `Draft` or `Published`. In a
`Finalized` or `Archived` year the tab is read-only.

In a new `Draft` year with nothing set up yet, `Copy from a previous year` on
the `Overview` tab can bring last year's teachers across: tick
`Also copy teacher assignments` before you click `Copy`, then check each
section.

## When the step is done

The setup guide ticks this step when, in the school's current academic year
(the one marked `Current` under School years & terms), every subject that
every section takes has at least one teacher assigned with `Assign teacher`.
`Not offered` subjects are skipped. A subject also counts as covered when the
section already has a planned or active class for it this year; its teacher
shows here marked `class teacher`. At least one section must take a subject.

## Common mistakes

- **Checking only one section.** The tab shows one section at a time. Go
  through every section in the **Section** list.
- **Relying on a `class teacher` name for next year.** It comes from a class,
  and classes are made per term. Assign the teacher here as well, so
  `Create from teacher assignments` on the `Classes` page can make next
  term's classes. The **Teacher** list leaves out anyone already shown on the
  subject, including a class teacher.
- **Adding subjects later.** A new subject for a grade, or one added for a
  single section, arrives with `No teacher` in every section that takes it,
  and the step opens again until you assign one.
- **Excluding a subject the section really takes.** Students in the section
  stop taking it. Use `Exclude` only when the section doesn't study the
  subject.
- **Working in the wrong year.** Assignments belong to the year in
  **Academic year**. Assigning teachers in next year's draft doesn't tick the
  step for the current year.
