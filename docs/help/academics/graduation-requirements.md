---
title: "Set graduation requirements"
description: "Add a requirement set of credits, subjects passed, a GPA or average, or an external exam for the grades it applies to, and see which students are not on track."
keywords:
  [
    "graduation",
    "graduation requirements",
    "requirement set",
    "diploma",
    "credits",
    "credit hours",
    "subjects passed",
    "GPA",
    "cumulative average",
    "external exam",
    "not on track",
    "transcript",
  ]
title_ar: "متطلبات التخرج"
description_ar: "أضف مجموعة متطلبات للتخرج من ساعات معتمدة أو مواد ناجحة أو معدل أو امتحان خارجي للصفوف التي تنطبق عليها، واعرف الطلبة غير المستوفين لها."
keywords_ar:
  [
    "متطلبات التخرج",
    "التخرج",
    "مجموعة متطلبات",
    "الساعات المعتمدة",
    "المعدل التراكمي",
    "المعدل",
    "النجاح في المواد",
    "امتحان خارجي",
    "الصف الثاني عشر",
    "كشف الدرجات",
    "الطلبة غير المستوفين",
  ]
roles: [PRINCIPAL]
action: academic-graduation
order: 15
---

# Set graduation requirements

Graduation requirements say what a student needs to graduate. Studafy checks
each student against them and lists the students who are not on track. You set
them on the `Graduation requirements` tab of Academic setup. If your school
does not use graduation requirements, click `Not needed` on this step in the
setup guide.

## What it is

- A **requirement set** has a **Name**, the grades it is for (**Applies to grade
  levels**) and one or more requirements. It belongs to the school, not to the
  **Academic year** picked at the top of the page.
- **Applies from** limits a set to students placed in that academic year or a
  later one. It defaults to `Every year`.
- Each requirement has a **Type**:
  - `Total credits`: at least this many credits earned (**Credits earned, at
    least**).
  - `Credits in a group of subjects`: at least this many credits in the
    subjects you tick, under a **Group name** such as English.
  - `Subjects passed`: every subject you tick, under a **Group name**, is
    passed.
  - `Cumulative GPA`: **GPA, at least**, up to 10.
  - `Cumulative average`: **Average %, at least**, up to 100.
  - `External exam`: a result recorded for the **Exam** you choose, with an
    optional **Total, at least (optional)**.
- Credits come from each subject's **Credits** on the `Grades & subjects` tab.
  A subject with no credits adds none.
- Students are checked against their finalized annual results from every year
  and their recorded external exam results. While a student's current year is
  not finalized, a requirement not met yet shows as `In progress`, not
  `Not met`. A cumulative GPA or average stays `In progress` until then.

## Why it matters

- **Students not on track** lists the students of a grade, in the selected
  academic year, who have not met a set that applies to them, with what they
  are missing.
- **Check a student** shows how one student stands against a set, even before
  the set applies to them.
- With `Show students and parents their checklist in the app` ticked, students
  and parents see the checklist in the app. It is unticked by default.

## How to do it

1. On the `Home` page, click `Academic setup →`, then open the
   `Graduation requirements` tab. From the setup guide, click `Open` on this
   step instead.
2. Click `Add requirement set`.
3. Under **Set**, enter the **Name**, for example "Secondary diploma". Pick
   **Applies from**, or keep `Every year`. Keep
   `Active: check students against this set` ticked.
4. Under **Applies to grade levels**, tick the grades, for example Grade 11 and
   Grade 12.
5. Under **Requirements**, the form starts with one `Total credits`
   requirement. Choose its **Type** and fill in its fields. Click
   `Add requirement` for each further requirement, or `Remove` to drop one.
6. Read the check box under the form. It must say "The requirements are
   complete." Otherwise it lists each problem by requirement number.
7. Click `Save requirements`. The message "Graduation requirements saved."
   confirms it.
8. To test the set, go to **Check a student**: pick the **Requirement set**, a
   **Section** and a **Student**.
9. To see who is behind, go to **Students not on track** and pick a **Grade
   level**. Tick `Also show students whose year is still in progress` to
   include students who have not finished the year.

The setup guide marks this step done when the school has an active set with at
least one requirement.

## Common mistakes

- **A set with no requirements.** If you remove every requirement, the check
  still says "The requirements are complete." and the set saves, but it checks
  nothing and the step stays open. Add at least one requirement.
- **Unticking Active.** A set without
  `Active: check students against this set` is not checked against students and
  does not complete the step.
- **Subjects with no credits.** Credit requirements can't be met while your
  subjects have no **Credits** on the `Grades & subjects` tab.
- **An exam that isn't listed.** The **Exam** list shows the exams added on the
  `External exams` tab. Add the exam there first.
- **Expecting this year's marks to count.** Only finalized annual results
  count. Until the year is finalized, a requirement a student hasn't met yet
  shows `In progress`, and **Students not on track** hides those students
  unless you tick `Also show students whose year is still in progress`.
