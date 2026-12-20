---
title: "Mark electives and exemptions"
description: "Say which students take an elective subject, such as Islamic or Christian education, and exempt a student from a subject with the reason on record."
keywords:
  [
    "electives",
    "elective subject",
    "exemption",
    "exempt student",
    "Islamic education",
    "Christian education",
    "religion",
    "subject enrolment",
    "requirement",
    "sections",
    "setup guide",
  ]
title_ar: "تحديد المواد الاختيارية والإعفاءات"
description_ar: "حدّد الطلبة الذين يدرسون كل مادة اختيارية، مثل التربية الإسلامية أو التربية المسيحية، وأعفِ الطالب من مادة مع حفظ السبب في السجل."
keywords_ar:
  [
    "المواد الاختيارية",
    "مادة اختيارية",
    "الإعفاء",
    "إعفاء طالب",
    "التربية الإسلامية",
    "التربية المسيحية",
    "الدين",
    "تسجيل المادة",
    "نوع المادة",
    "الشعب",
    "دليل الإعداد",
  ]
roles: [PRINCIPAL]
action: academic-sections
order: 19
---

# Mark electives and exemptions

Not every student in a section takes every subject. Students choose between
Islamic and Christian education, some take an extra language, and a student
can be exempt from a subject. You record this per section on the `Sections`
tab of Academic setup, so results count only the subjects each student
really takes.

## What it is

- A subject's **Requirement** is `Mandatory`, `Optional` or `Elective`. You
  set it on the `Grades & subjects` tab when you edit the subject. Quick
  setup makes Islamic and Christian education electives when you offer both.
- An `Elective` subject counts only for students enrolled in it. Until you
  enrol them, every student shows `Not enrolled`.
- An exempt student is left out of that subject's results. You can exempt a
  student from any subject, and the reason is kept on record.
- The **Electives and exemptions** block sits under the section's subjects on
  the `Sections` tab. It lists the students placed in the section.

## Why it matters

- A student's average and result include only the subjects they take. A
  student left `Not enrolled` in an elective has no mark for it.
- Without an exemption, a student who doesn't sit a subject shows missing
  marks and an incomplete result.
- This is an optional step of the principal's setup guide. It counts as done
  once at least one student in the current year is enrolled in, or exempt
  from, a subject.

## How to do it

1. Open the principal portal, click `Academic setup →` and pick the
   **Academic year**.
2. If a subject is an elective, open the `Grades & subjects` tab, pick the
   **Grade**, click `Edit` on the subject, set **Requirement** to `Elective`
   and click `Save`.
3. Open the `Sections` tab and choose the **Section**.
4. Under **Electives and exemptions**, choose the **Subject**. Each subject
   shows its requirement, for example `Islamic Education — Elective`.
5. For each student who takes an elective, change their **Status** from
   `Not enrolled` to `Enrolled`. You see `Saved` after each change.
6. To exempt a student, change their **Status** to `Exempt`. In the window,
   type the **Reason** and click `Exempt`. The reason appears in the
   `Exemption reason` column.
7. To undo, set the **Status** back to `Not enrolled` (for an elective) or
   `Takes the subject` (for any other subject).
8. Repeat for every section that offers the subject.

You can change enrolments while the year is `Draft` or `Published`. In a
`Finalized` or `Archived` year the list is read-only.

## Common mistakes

- **Leaving an elective with nobody enrolled.** No student gets a mark or a
  result for it. Enrol the students who take it in each section.
- **Exempting instead of using an elective.** Exempt is for a student who is
  excused from a subject the section takes. For a choice between subjects,
  make them `Elective` and enrol each student in one.
- **No students in the list.** The block shows
  `No students are placed in this section.` until students are placed in the
  section. Place them first, see
  [Import students](/help/import-students).
- **Doing one section only.** Enrolments belong to a section. Go through
  every section in the **Section** list.
