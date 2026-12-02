---
title: "Set up lesson plan approvals"
description: "Set how many days before a lesson its plan is due and when term plans are due, then approve or return the plans teachers submit."
keywords:
  [
    "lesson plans",
    "lesson plan approvals",
    "term plans",
    "plan due date",
    "days before the lesson",
    "late plans",
    "overdue plans",
    "plan review",
    "approve plan",
    "return plan",
    "subject coordinator",
    "achievement levels",
  ]
title_ar: "إعداد اعتماد خطط الدروس"
description_ar: "حدّد قبل كم يومًا من الحصة تُسلَّم خطة الدرس ومتى تُسلَّم الخطة الفصلية، ثم اعتمد الخطط التي يسلّمها المعلمون أو أعدها لهم."
keywords_ar:
  [
    "خطط الدروس",
    "خطة الدرس",
    "التحضير",
    "اعتماد خطط الدروس",
    "الخطة الفصلية",
    "موعد تسليم الخطة",
    "خطط متأخرة",
    "مراجعة الخطط",
    "اعتماد",
    "إعادة الخطة",
    "منسق المادة",
    "مستويات التحصيل",
  ]
roles: [PRINCIPAL]
action: academic-outcomes
order: 14
---

# Set up lesson plan approvals

Teachers write term plans and daily lesson plans in the Studafy mobile app and
submit them for review. This step sets when those plans are due. You set it on
the `Learning outcomes` tab of Academic setup, under **When plans are due**.

## What it is

- **Lesson plans: days before the lesson** is how many days before a lesson
  its plan is due. It defaults to 1. 0 means by the day of the lesson. The
  most is 30.
- **Term plans: days after the term starts** is how many days after the
  term's first day the term plan is due. It defaults to 7. A negative number
  means before the term starts. It can be from -90 to 90.
- Days are calendar days in your school's time zone. Weekends and holidays
  count.
- A plan is on time when the teacher first submits it on or before its due
  date. Submitting a returned plan again does not change that.
- These settings are for the whole school. They do not change with the
  **Academic year** picked at the top of the page.

## Why it matters

- A due date never stops a teacher from submitting. It marks the plan: a plan
  submitted after its due date shows `Late`, for you on the `Lesson plans` tab
  and for the teacher in the mobile app.
- Under **Plan coverage** on the `Lesson plans` tab, each class shows how many
  lesson plans came in on time, how many were late, and how many are overdue
  (not submitted, and the due date has passed).
- Plans are reviewed by the subject's coordinator in the mobile app, or by
  school leadership on the `Lesson plans` tab.

## How to do it

1. On the `Home` page, click `Academic setup →`, then open the
   `Learning outcomes` tab. From the setup guide, click `Open` on this step
   instead.
2. Under **When plans are due**, fill in **Lesson plans: days before the
   lesson**. For example, 2 means the plan for a Thursday lesson is due by
   Tuesday.
3. Fill in **Term plans: days after the term starts**, for example 7.
4. The same box holds **Achievement levels**, the levels teachers give students
   on learning outcomes, lowest first. If you are not sure yet, keep them as
   they are.
5. Click `Save settings`. The message "Settings saved." confirms it.
6. Tell your teachers the due dates you chose.

The setup guide marks this step done once these settings have been saved, even
if you kept the defaults.

To review the plans teachers submit:

1. Open the `Lesson plans` tab. **Plans to review** lists plans with the
   status `Submitted`.
2. Click `Review` on a plan to read it.
3. Click `Approve`, or write what to change in **Comment for the teacher** and
   click `Return`. The teacher edits a returned plan and submits it again.

## Common mistakes

- **Forgetting the weekend.** Days are calendar days. With 1 day, the plan for
  a Sunday lesson is due on Saturday. To have it by Thursday, enter 3.
- **Leaving a box empty.** An empty **Lesson plans: days before the lesson** is
  saved as 0, which means by the day of the lesson.
- **Looking for the approve buttons here.** This tab only sets due dates.
  Approving and returning plans is on the `Lesson plans` tab.
- **An achievement level with no name.** `Save settings` stays disabled while
  any level is empty. Fill it in or click `Remove`.
- **Removing a level students already hold.** A level some student already
  holds cannot be removed, so saving fails. Keep at least that many levels.
- **Returning a plan with no comment.** `Return` asks you to "Say what to change
  before returning the plan."
