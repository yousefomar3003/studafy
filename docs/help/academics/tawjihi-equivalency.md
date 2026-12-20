---
title: "Set Tawjihi equivalency rules"
description: "Write your school's rules for estimating the Tawjihi-equivalent percentage of IGCSE / A Level, IB or American students, and list a grade's estimates as CSV."
keywords:
  [
    "Tawjihi",
    "Tawjihi equivalency",
    "high school equivalency",
    "equivalency",
    "IGCSE",
    "A Level",
    "IB Diploma",
    "American diploma",
    "GPA",
    "international programmes",
    "estimate",
    "rule set",
  ]
title_ar: "قواعد معادلة التوجيهي"
description_ar: "حدّد قواعد مدرستك لتقدير النسبة المعادلة للتوجيهي لطلبة IGCSE / A Level أو IB أو النظام الأمريكي، ونزّل تقديرات طلبة الصف بصيغة CSV."
keywords_ar:
  [
    "التوجيهي",
    "معادلة التوجيهي",
    "معادلة الثانوية العامة",
    "المعادلة",
    "IGCSE",
    "البكالوريا الدولية",
    "الدبلوم الأمريكي",
    "المعدل التراكمي",
    "البرامج الدولية",
    "النسبة المعادلة",
    "مجموعة قواعد",
  ]
roles: [PRINCIPAL]
action: academic-equivalency
order: 18
---

# Set Tawjihi equivalency rules

Students on an international programme (IGCSE / A Level, IB or American)
often need a Tawjihi-equivalent percentage, for example to apply to a
Jordanian university. Studafy estimates it from your school's own rules. You
write them on the `High school equivalency` tab of Academic setup. This is a
step of the principal's `Setup guide`, in the **Secondary school** group. It
shows only for schools in Jordan. If you teach only the national programme,
click `Not needed` on the step.

## What it is

- A **rule set** has a **Name**, a **Qualification** (`IGCSE / A Level`,
  `IB Diploma`, `American` or `Other`), the grades it applies to, and one or
  more **Parts**.
- Each part turns one kind of record into a percentage. **Based on** is one of:
  - `Exam subject grades`: the grades of chosen external exams' subjects, with a
    grade table (for example `A*` = 100). You can count only the best subjects
    (**Subjects counted**) and name subjects that always count.
  - `IB Diploma total`: the diploma total, optionally
    `Only when the diploma is awarded`.
  - `GPA`: the cumulative or weighted GPA.
  - `Exam total`: the total of one external exam.
- A total or a GPA becomes a percentage through a **Conversion**:
  `Table (from a value up)` or `Formula` (value times a number, plus a number,
  kept between 0 and 100).
- The estimate is the weighted average of the parts. A **Weight** is relative:
  70 and 30 weigh the same as 7 and 3. An optional part with no data is left
  out; missing data in a required part leaves the estimate incomplete.
- **Start from an example** fills the parts with example values for a
  qualification. They are examples only, not the Ministry's rules.
- Every figure is an estimate under your school's rules, which the school
  confirms. It is not an official Ministry of Education conversion.
- Rule sets belong to the school, not to the academic year picked at the top of
  the page.

## Why it matters

- **Estimates for a grade** lists every student placed in a grade this year
  with their estimate and any missing data, and downloads the list as CSV.
- Each student's profile shows their estimate. With
  `Show the estimate to students and parents in the app` ticked, families see
  it in the app too. It is not ticked by default.
- The setup guide marks this step done when the school has at least one active
  rule set.
- The **Secondary school** group shows only when at least one grade's stage is
  secondary (see [Add grades and sections](/help/grades-and-sections)). This
  step also needs the school to be in Jordan, unless a rule set already exists.
  If your school does not teach the secondary stage, click
  `We don't teach secondary` on the group: every step in it is marked
  `Not needed` at once.

## How to do it

1. Add the exams the rules use first, on the `External exams` tab (see
   [Add the external exams your students sit](/help/external-exams)).
2. In the sidebar, open `Setup guide` and click `Open` next to
   **Set Tawjihi equivalency rules (international programmes)**. You can also
   open `Academic setup`, then the `Exams & graduation` menu, then
   `High school equivalency`.
3. Click `Add rule set`.
4. Under **Rule set**, enter the **Name** and choose the **Qualification**. To
   start from an example, pick one under **Start from an example**; it replaces
   the parts below.
5. Keep `Active` ticked. Tick
   `Show the estimate to students and parents in the app` only once you have
   checked the rules.
6. Under **Grades it applies to**, tick the grades, for example Grade 11 and
   Grade 12.
7. Under **Parts**, set each part's **Based on**, **Part name** and **Weight**,
   then its exams, grade table or conversion. Replace every example number
   with the rules your school has been given. Click `Add part` for each
   further part.
8. Read the check box under the form. It must say "The rule set is complete."
   Otherwise it lists what to fix.
9. Click `Save rule set`. The message "Rule set saved" confirms it.
10. To check the results, go to **Estimates for a grade**, pick the
    **Rule set** and the **Grade**, and click `Download CSV` if you need the
    list.

## Common mistakes

- **Keeping the example numbers.** The examples are not the Ministry's rules.
  Replace every number with your school's rules before anyone relies on the
  estimates.
- **No exams to choose.** A part based on exam grades or an exam total lists
  only the exams on the `External exams` tab. Add them there first.
- **No grade ticked.** A rule set needs at least one grade: the form says
  "Choose at least one grade."
- **Showing estimates to families too early.** Leave
  `Show the estimate to students and parents in the app` unticked until the
  rules are checked.
- **Unticking `Active`.** An inactive rule set does not complete the step.
