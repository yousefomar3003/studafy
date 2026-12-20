---
title: "Open Student AI sign-up for parents"
description: "Open an opt-in window so parents can choose Student AI for their child in the app, and record the choice for parents who tell the school directly."
keywords:
  [
    "student ai",
    "opt-in",
    "opt-in window",
    "sign-up",
    "parents",
    "parent app",
    "record on behalf",
    "admission number",
    "transfer seat",
    "release seat",
    "setup guide",
  ]
title_ar: "افتح اشتراك أولياء الأمور في مساعد الطالب الذكي"
description_ar: "افتح فترة اشتراك ليختار أولياء الأمور الذكاء الاصطناعي لأبنائهم من التطبيق، وسجّل اختيار من يبلغ المدرسة مباشرة."
keywords_ar:
  [
    "الذكاء الاصطناعي للطلاب",
    "مساعد الطالب الذكي",
    "فترة الاشتراك",
    "اشتراك أولياء الأمور",
    "تطبيق ولي الأمر",
    "التسجيل نيابةً عن ولي الأمر",
    "رقم القيد",
    "نقل المقعد",
    "تحرير المقعد",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: license-student-ai
order: 3
---

# Open Student AI sign-up for parents

Parents add Student AI for their child for the rest of the school year. It is
paid with tuition and cannot be cancelled mid-year. They can choose it in the
app only while the school has an opt-in window open. You open that window on
the `Student AI` page of `License`. This is a step of the school admin's
`Setup guide`.

## What it is

- An opt-in window has an **Academic year**, an **Opens on** and a
  **Closes on** date, and the students it is for: every enrolled student, or
  only some **Grades (optional)** or **Sections (optional)**.
- While the window is open, parents see Student AI for their child in the app.
  Each choice is the parent's commitment for the rest of the school year. When
  the window closes, opt-ins already recorded stay for the whole year.
- `Seats and price` shows the licence's **Student seats**, **How it's billed**,
  the **Price parents see** each month, and what **Opting in today** costs for
  the months left in the year.
- `Who opted in` counts the opt-ins against the eligible students. The
  `Students` table lists every student with their choice.
- The school can also record a choice for a parent who tells the school
  directly, one student at a time, a selection, or a CSV file of admission
  numbers.

## Why it matters

- Without an open window, no parent can choose Student AI, and the school
  cannot record a choice for them either.
- The setup guide shows this step only when your licence has a Student AI tier
  for students (`Awaiting payment` or `Active`) and Studafy adds Student AI to
  tuition, that is, the finance officer left
  `Add Student AI to the fee schedule` on
  ([Decide how Student AI is billed](/help/student-ai-billing)). It waits for
  that choice and for students to be imported and linked to their parents.
- The step shows `Done` once the current school year has an opt-in window, even
  one that has since closed.
- If you do not want parents to sign up yet, click `Not needed` next to the
  step.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Open Student AI sign-up for parents**. You can also click `License` in
   the sidebar, then `Student AI`.
2. If the page shows `An opt-in window can't be opened yet`, fix what it says
   first. For example, the licence needs a Student AI tier for students, or
   Studafy has not yet set the price parents see.
3. Click `Open opt-in window`.
4. Check the **Academic year**. It starts on the current one.
5. Set **Opens on** and **Closes on**. The window must close on or after the
   day it opens.
6. To offer Student AI to every enrolled student, leave **Grades (optional)**
   and **Sections (optional)** empty. Otherwise tick the grades or sections it
   is for.
7. Add a **Note (optional)** and click `Open window`. The page shows
   `Opt-in window opened.` and the window as `Scheduled` or `Open`.
8. Tell parents that Student AI is now in the app, for example with an
   announcement.
9. To record a choice a parent gave the school, find the student under
   `Students` and click `Record`. For several students, tick them and click
   `Record on parents' behalf`, or click `Import CSV` and choose a file with a
   column headed "Admission number". Fill in
   **How did the parent tell the school?** and click `Record`.

To stop new sign-ups before the closing date, click `Close window`, then
`Close window` again to confirm.

## Common mistakes

- **Students not marked enrolled.** A student still marked applicant or
  suspended cannot get Student AI. The page lists them under
  `Some students can't opt in yet`. Mark them enrolled in `Students`.
- **A window for some grades while students have no section.** A student with
  no section this school year is left out of a window limited to grades or
  sections. Place them in a section first.
- **Using government ID numbers in the CSV.** Use only your school's admission
  numbers.
- **Recording a choice the parent did not make.** Each recorded opt-in is the
  parent's commitment for the rest of the year, saved with your name.
- **Unassigning a Student AI seat on `Seats`.** A seat held by an opt-in
  cannot be unassigned there. When a student leaves, click `Transfer` or
  `Release` on their row on `Student AI`. Any refund between the school and the
  parent happens outside Studafy.
