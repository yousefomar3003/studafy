---
title: "Add the external exams your students sit"
description: "List the external exams your students sit, such as IGCSE, SAT or IELTS, from a built-in exam or your own, so results can be recorded and shown on transcripts."
keywords:
  [
    "external exams",
    "IGCSE",
    "A Level",
    "SAT",
    "IELTS",
    "TOEFL",
    "AP",
    "IB",
    "international exams",
    "exam board",
    "test scores",
    "transcript",
    "secondary school",
  ]
title_ar: "إضافة الامتحانات الخارجية التي يتقدّم لها طلبتك"
description_ar: "أضف الامتحانات الخارجية التي يتقدّم لها طلبتك مثل IGCSE وSAT وIELTS، من امتحان جاهز أو امتحان تعرّفه بنفسك، لتسجيل نتائجها وإظهارها في كشوف الدرجات."
keywords_ar:
  [
    "الامتحانات الخارجية",
    "امتحان خارجي",
    "IGCSE",
    "SAT",
    "IELTS",
    "الامتحانات الدولية",
    "نتائج الاختبارات",
    "كشف الدرجات",
    "المرحلة الثانوية",
    "امتحان جاهز",
  ]
roles: [PRINCIPAL]
action: academic-external-exams
order: 16
---

# Add the external exams your students sit

External exams are the exams set outside the school: IGCSE and A Level,
SAT, IELTS, TOEFL, AP, IB Diploma subjects, national exams and others. You
list the ones your students sit on the `External exams` tab of Academic setup.
This is a step of the principal's `Setup guide`, in the **Secondary school**
group.

## What it is

- Each exam has a **Name**, a **Code** that no other exam of the school uses,
  and one or more **Scored parts**. A part is scored as `A number` between a
  **Lowest** and a **Highest** value (with a **Step**), or as `A grade` from a
  list such as `A*, A, B, C`.
- **Total** says how the parts combine: `Sum`, `Average` or `No total`. An
  average can be rounded, for example to 0.5 for an IELTS overall band. A sum
  or an average needs every part scored as a number.
- `One result per subject (for example IGCSE or AP)` records a separate result
  for each subject. `Show on transcripts` puts the exam on students'
  transcripts; it is ticked by default.
- **Built-in exam** lists ready-made exams: `SAT`, `PSAT/NMSQT`, `ACT`,
  `AP Exam`, `IELTS Academic`, `TOEFL iBT`, `IGCSE (A*-G)`, `IGCSE (9-1)`,
  `A Level`, `IB Diploma subject`,
  `High school exam (General Secondary Education Certificate)` (the Tawjihi),
  `Thanaweya Amma (General Secondary Certificate)` and `State assessment`. Adding one makes a copy that belongs
  to your school, which you can edit.
- Exams belong to the school, not to one academic year.

## Why it matters

- Once an exam is listed, results can be recorded on a student's profile under
  **Test scores**, and students can be entered for a session on the
  `Exam entries` tab.
- Graduation requirements and Tawjihi equivalency rules can only use exams
  listed here.
- The setup guide marks this step done when the school has at least one exam
  that is not archived.
- The **Secondary school** group shows only when at least one grade's stage is
  secondary (see [Add grades and sections](/help/grades-and-sections)), or when
  the school already has an external exam. If your school does not teach the
  secondary stage, click `We don't teach secondary` on the group: every step
  in it is marked `Not needed` at once.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Add the external exams your students sit (IGCSE, SAT, IELTS…)**. You can
   also open `Academic setup`, then the `Exams & graduation` menu, then
   `External exams`.
2. To use a ready-made exam, pick it under **Built-in exam** and click
   `Add exam`. A message such as "SAT added." confirms it and the exam appears in
   the table.
3. To check or change it, click `Edit` on its row. Change the **Name**, the
   **Total** or the **Scored parts** to match the exam your students sit, then
   click `Save exam`.
4. For an exam that is not in the list, click `Add custom exam`. Enter the
   **Name** and **Code**, choose the **Total**, and tick
   `One result per subject (for example IGCSE or AP)` if each subject gets its
   own result.
5. Under **Scored parts**, fill in each part's **Part name** and **Scored as**.
   For `A number`, enter **Lowest**, **Highest** and **Step**. For `A grade`,
   type the **Grades** separated by commas, best first. Click `Add part` for
   each further part.
6. Read the check box under the form. It must say "This exam is ready to save."
   Otherwise it lists what to fix.
7. Click `Save exam`. The message "Exam saved." confirms it.
8. Go back to `Setup guide`: the step shows `Done`.

To stop using an exam, click `Archive` on its row. Results already recorded
stay. Tick `Show archived exams` and click `Restore` to bring it back.

## Common mistakes

- **Adding the same exam twice.** Each exam needs its own **Code**. Adding a
  built-in exam whose code is already used is refused. Edit the existing exam
  instead, or give the new one another code.
- **A sum or an average with a part scored as a grade.** Every part must be
  scored as `A number` for a total. Choose `No total`, or change the part.
- **Changing how an exam is scored after results are in.** Once results are
  recorded, its **Total**, the per-subject setting and how each part is scored
  are locked. Names, the total's range and `Show on transcripts` can still
  change.
- **Archiving the only exam.** An archived exam does not count, so the step
  goes back to `To do`.
- **Skipping the step while you teach the secondary stage.** Graduation
  requirements and equivalency rules need these exams. Add them before you set
  up those steps.
