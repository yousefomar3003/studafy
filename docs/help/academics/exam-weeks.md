---
title: "Plan exam weeks"
description: "Build an exam period's timetable, seat students in exam rooms, assign invigilators and print seating lists and door sheets."
keywords:
  [
    "exam weeks",
    "exam timetable",
    "exam schedule",
    "finals",
    "midterms",
    "exam rooms",
    "seating plan",
    "seat numbers",
    "invigilators",
    "door sheets",
  ]
title_ar: "تخطيط أسابيع الامتحانات"
description_ar: "أنشئ جدول فترة الامتحانات، ووزّع الطلاب على مقاعد القاعات، وعيّن المراقبين، واطبع قوائم المقاعد وأوراق الأبواب."
keywords_ar:
  [
    "أسابيع الامتحانات",
    "جدول الامتحانات",
    "برنامج الامتحانات",
    "الامتحانات النهائية",
    "امتحانات منتصف الفصل",
    "قاعات الامتحان",
    "توزيع المقاعد",
    "أرقام الجلوس",
    "المراقبون",
    "أوراق الأبواب",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: plan-exam-week
order: 5
---

# Plan exam weeks

Principals and school admins plan exam weeks. Students, parents and teachers
see an exam period in the app only after you publish it.

The setup guide step "Plan the first exam week" is done as soon as the current
academic year has one exam period, draft or published.

## Open exam weeks

From your `Home` page, click `Exam weeks →`, or click `Open` on the step in the
setup guide. School admins can search for "Exam weeks". The page opens on the
current **Academic year**. Pick another one if you need to.

## Set up the rooms

The rooms are listed under **Rooms**, below the exam periods. They are the
school's own rooms, the same ones the weekly timetable uses. Click `Add room`
for each room you hold exams in and fill in the **Code**, **Name** and
**Building**. The code can't be changed later. Fill in the **Exam capacity**:
how many students sit an exam there with spacing. Leave it empty to use the
room's everyday **Capacity**. A room with neither seats nobody. Click
`Save room`.

## Add an exam period

Click `Add exam period`. Give it a **Name** (for example "Term 1 finals"), a
**Kind** (`Midterm`, `Final`, `Monthly`, `Mock` or `Other`), optionally a
**Term** (or `Not tied to a term`), the **First day** and **Last day**, and
tick the **Grades it covers** (`Select all grades` ticks every grade). The days must fall within the academic year, and a period's name
must be new for that year. Click `Save exam period`. The period starts as a
`Draft`.

## Build the exam timetable

Click `Open` on the period, then `Add exam` for each exam:

- the **Grade** (one of the grades the period covers), the **Subject** and the
  **Sections sitting it**;
- the **Date** (within the period), and the **Starts** and **Ends** times, in
  school time;
- the **Rooms**, ticked in the order seats are given;
- optionally the **Gradebook assessment** the exam is, such as "Final exam",
  and **Notes**.

Click `Save exam`. Students exempt from a subject, and students who do not take
an optional or elective subject, are left out of its exam.

## Seat the students

Click `Seating` on an exam. The button works once the exam has rooms. Under
**Seat students**, choose how:

- `By section`: section by section, each in name order.
- `Alphabetically`: everyone in name order.
- `Mixed sections`: one student from each section in turn, so neighbours are
  from different sections.

Click `Generate seating`. With
`Keep the seats already given (only seat students without one)` ticked, the
default, students who already have a seat keep it, so you can regenerate after
a change without moving everyone. Seating skips seats that another exam in the
same room at the same time already uses. Students who don't fit are listed
under "Without a seat": add a room or raise a room's exam capacity.

To change one seat, click `Move`, choose the **Room** and **Seat**, and click
`Move student`. If a student of the same exam sits there, the two swap.

## Assign invigilators

Click `Invigilators` on an exam, tick who watches each room, and click
`Save invigilators`.

## Fix clashes

**Clashes**, at the top of the period, lists problems first, then warnings.

- Problems: a teacher invigilating two rooms at once, students with two exams
  at once, a room with more students seated than seats, or a seat given twice.
- Warnings: a room with no exam capacity, rooms too small for an exam's
  students, students without a seat, a room nobody watches, or an exam on a
  school holiday.

Fix each one by changing the time, the rooms, the invigilators or the seating.
Clashes don't stop you publishing, so clear them first.

## Publish and print

Click `Publish`. Students and parents now see the student's exams with room
and seat in the app, and teachers their invigilation duties. Click `Unpublish`
to hide the timetable again.

Click `Print seating lists` for each exam's students in name order with room
and seat, or `Print door sheets` for each room's seats for one sitting, with
its invigilators, to put on the door. Both work once the period has an exam.
Click `Print` on the sheets, or `← Back to the exam period`.
