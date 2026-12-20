---
title: "Add this year's holidays to the school calendar"
description: "Put the school's holidays, events, meetings and exam periods on the school calendar, so exam weeks avoid them and every school day is counted right."
keywords:
  [
    "school calendar",
    "holiday",
    "holidays",
    "vacation",
    "public holiday",
    "eid",
    "school event",
    "meeting",
    "exam period",
    "term dates",
    "setup guide",
  ]
title_ar: "إضافة عطل هذه السنة إلى التقويم المدرسي"
description_ar: "أضف عطل المدرسة وفعالياتها واجتماعاتها وفترات الاختبارات إلى التقويم المدرسي، ليتجنّبها أسبوع الامتحانات وتُحتسب أيام الدوام بدقة."
keywords_ar:
  [
    "التقويم المدرسي",
    "عطلة",
    "العطل الرسمية",
    "إجازة",
    "عيد الفطر",
    "عيد الأضحى",
    "فعالية مدرسية",
    "اجتماع",
    "فترة الاختبارات",
    "مواعيد الفصل الدراسي",
    "دليل الإعداد",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: school-calendar
order: 6
---

# Add this year's holidays to the school calendar

The `School calendar` shows one month of the school year at a time: when each
term starts and ends, every class's exams, and the school's own holidays,
events, meetings and exam periods. The principal and the school admin add the
school's own entries. This is the first step of the principal's
`Setup guide`.

## What it is

- Term dates and class exams appear on the calendar by themselves. They come
  from the school year and its terms, and from the exams teachers set.
- Everything else is an entry you add, each with a **Title**, a **Type**, a
  **Starts** and **Ends** date, and optional **Details**. The types are
  `Holiday`, `School event`, `Meeting` and `Exam period`.
- An entry can cover one day or several, for example a whole Eid holiday or the
  mid-year break. It shows on every day it covers.
- Under the month grid, `This month` lists the same entries in date order.

## Why it matters

- When you plan an exam week, Studafy warns about any exam placed on a day of a
  school holiday, for example `Maths is on a school holiday (Eid al-Adha).`
- Student AI's upload consistency counts school days as the school's teaching
  days minus its calendar holidays, so a missing holiday makes it look as if
  teachers uploaded nothing that day.
- Staff see the year's holidays in one place instead of a separate list.
- The step shows `Done` once the calendar has at least one entry of type
  `Holiday` that falls inside the current school year. Entries of other types
  do not count.
- If your school has no holidays to add yet, click `Not needed` next to the
  step. You can add them later.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Add this year's holidays to the school calendar**. You can also open
   `School calendar` from the principal's home page.
2. Click `Add event`, or click the day the holiday starts in the month grid.
   Use `Previous` and `Next` to move between months.
3. In **Title**, type the holiday's name, for example "Eid al-Fitr".
4. Under **Type**, pick `Holiday`. The list starts on `School event`, so change
   it.
5. Set **Starts** and **Ends**. For a one-day holiday, keep both on the same
   day.
6. Add **Details (optional)** if you want, then click `Save`. The page shows
   `Calendar updated` and the holiday appears on the grid.
7. Repeat for each holiday of the year: national days, both Eids, the mid-year
   break and any other days the school is closed.
8. To change or remove an entry, click it on the grid or in `This month`, then
   change it and click `Save`, or click `Remove`.

## Common mistakes

- **Leaving the type on `School event`.** Only `Holiday` entries count for the
  step and for the exam-week warning. Open the entry and change **Type**.
- **Adding next year's holidays before the year exists.** The step looks at
  the current school year. A holiday outside its dates does not tick it.
- **Expecting term dates to be editable here.** Term start and end dates come
  from the school year. Change them on `School years & terms`.
- **An end date before the start date.** The form refuses it with
  `The end date can't be before the start date.`
- **Holidays whose dates move.** Religious holidays follow the moon. When the
  official date is announced, open the entry and adjust **Starts** and
  **Ends**.
