---
title: "Set up the school profile"
description: "Set your school's language, time zone and exam system on the Settings page so dates, report cards and messages come out right."
keywords:
  [
    "school profile",
    "school settings",
    "settings",
    "time zone",
    "timezone",
    "Asia/Amman",
    "language",
    "exam system",
    "grading scheme",
    "attendance alerts",
    "parent app",
    "setup guide",
  ]
title_ar: "إعداد ملف المدرسة"
description_ar: "اضبط لغة المدرسة ومنطقتها الزمنية ونظام الاختبارات من صفحة الإعدادات لتظهر التواريخ والشهادات والرسائل بشكل صحيح."
keywords_ar:
  [
    "ملف المدرسة",
    "إعدادات المدرسة",
    "الإعدادات",
    "المنطقة الزمنية",
    "التوقيت",
    "اللغة",
    "نظام الاختبارات",
    "نظام التقييم",
    "تنبيهات الحضور",
    "تطبيق أولياء الأمور",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: school-settings
order: 8
---

# Set up the school profile

The school profile is the set of school-wide defaults on the `Settings` page:
the language, the time zone and the exam system, plus the grading scheme,
attendance alerts and parent app options. It is the first step of the school
admin's `Setup guide`.

## What it is

The `Settings` page is a set of cards. Each card has its own
`Save changes` button and saves only its own fields:

- `Profile` is your own account, not the school: your **Display name**, with
  your **Email** and **Role** shown for reference.
- `School identity` holds the school's **School name**, **School name in
  Arabic**, **Address**, **Phone** and **Logo**, as they appear on documents.
  The **Contact email** is the one the school registered with; to change it,
  contact Studafy support. A new logo shows once its safety check passes.
- `Locale and timezone` holds the school's **Default language** and
  **Timezone**.
- `Grading scheme` sets how grades are shown on report cards and gradebooks,
  for example `Letter (A, B, C…)` or `Percentage (0-100%)`.
- `Exam system` sets which exams every term has (**Each term has**) and each
  part's share of the term mark (**Share of the term (%)**).
- `Attendance alerts` sets when attendance alerts fire, how long teachers can
  correct attendance, and whether parents see resolved discipline incidents.
- `Parent app` sets whether parents can add their child's account to their
  phone and whether parents and teachers can send voice messages in chats.

## Why it matters

- The time zone decides the school's dates and times: the timetable and the
  times alerts are sent. A new school starts on its country's time zone, for
  example `Asia/Amman` for Jordan. Check it anyway: a school whose country has
  no listed time zone starts on `Africa/Casablanca`.
- The default language is used for system emails and is the portal language
  for new users.
- Subjects are set up from the exam system, so teachers enter exactly those
  parts every term. Set it before the principal adds subjects.
- The step counts as done the first time you save any of the school's cards
  on this page. Saving the `Profile` card does not count, because it is your
  own name, not the school's. Any save ticks the step, so check the time zone
  and exam system yourself.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Set up the school profile**. You can also open `Admin` and click
   `School settings →`.
2. In `Locale and timezone`, pick the **Default language**, for example
   `العربية` or `English`.
3. In **Timezone**, type `Asia/Amman` exactly, with the capital letters and
   the slash. Click `Save changes`. The page shows
   `Locale and timezone updated`.
4. In `Exam system`, under **Each term has**, pick the exams your school
   holds. Most Jordanian schools hold
   `First period exam, second period exam and final exam, plus quizzes and homework`.
5. Under **Share of the term (%)**, give each part its share. Each part is
   marked out of its share, so a 40% final exam is out of 40. Set a part to 0
   to leave it out. A common split is 20 for each period exam and 40 for the
   final exam, with the last 20 shared between `Quizzes` and `Homework`. The
   line under the fields must read `Total: 100% (must be 100%)`.
6. Click `Save changes`. The page shows `Exam system saved`.
7. Only if you want to change how grades are shown, pick a new
   **Grading scheme** and click `Save changes`, then `Save anyway` in the
   confirmation.
8. Look over `Attendance alerts` and `Parent app`. The defaults are fine for
   most schools. If you change one, click that card's `Save changes`.
9. Go back to `Setup guide`. The step shows `Done`.

## Common mistakes

- **Saving only the Profile card.** It changes your own display name, so the
  step stays `To do`. Save `Locale and timezone` or `Exam system` instead.
- **Leaving the time zone on `Africa/Casablanca`.** Times on the timetable and
  in alerts are then off for a school in Jordan. Type `Asia/Amman`. Schools
  that registered before time zones followed the country may still have it.
- **Typing the time zone loosely.** `Amman`, `asia amman` or `GMT+3` show
  `Must be a valid IANA timezone (e.g. Africa/Casablanca).` The page checks only
  the shape of the name, not the spelling of the city, so check that it reads
  `Asia/Amman` before you save.
- **Clicking one Save button for the whole page.** Each card saves only its own
  fields. Click `Save changes` on every card you changed.
- **An exam system that doesn't add up.** `Save changes` does nothing until the
  shares total exactly 100. A share outside 0 to 100 shows
  `Must be between 0 and 100.`
- **Changing the exam system after subjects exist.** New subjects start from
  the new system, but existing ones keep theirs. To rebuild them, click
  `Apply to all subjects` and confirm. Every subject of the current academic
  year without marks gets the new parts, and its own categories and
  assessments are replaced. Subjects that already have marks are not changed.
- **Changing the grading scheme on a whim.** It relabels every grade the school
  already has, on every report card and gradebook, straight away.
