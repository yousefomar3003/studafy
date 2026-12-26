---
title: "Set the school's language, time zone and identity"
description: "Check your school's language, time zone, name, address and logo on the Settings page so dates, documents and messages come out right."
keywords:
  [
    "school profile",
    "school settings",
    "settings",
    "time zone",
    "timezone",
    "Asia/Amman",
    "language",
    "school identity",
    "school name",
    "logo",
    "address",
    "attendance alerts",
    "parent app",
    "setup guide",
  ]
title_ar: "ضبط لغة المدرسة ومنطقتها الزمنية وهويتها"
description_ar: "راجع لغة المدرسة ومنطقتها الزمنية واسمها وعنوانها وشعارها في صفحة الإعدادات لتظهر التواريخ والمستندات والرسائل بشكل صحيح."
keywords_ar:
  [
    "ملف المدرسة",
    "إعدادات المدرسة",
    "الإعدادات",
    "المنطقة الزمنية",
    "التوقيت",
    "اللغة",
    "هوية المدرسة",
    "اسم المدرسة",
    "شعار المدرسة",
    "العنوان",
    "تنبيهات الحضور",
    "تطبيق أولياء الأمور",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: school-settings
order: 8
---

# Set the school's language, time zone and identity

The school's language, time zone and identity (name, address, phone and logo)
are set on the `Settings` page. Setting the language and time zone is the
first step of the school admin's `Setup guide`:
**Set the school's language and time zone**. Two other cards on the page,
`Attendance alerts` and `Parent app`, are an optional step at the end of the
guide.

## What it is

The `Settings` page is a set of cards. Each card has its own
`Save changes` button and saves only its own fields:

- `Profile` is your own account, not the school: your **Display name**, with
  your **Email** and **Role** shown for reference.
- `School identity` holds the school's **School name**,
  **School name in Arabic**, **Address**, **Phone** and **Logo**, as they
  appear on documents. The **Contact email** is the one the school registered
  with; to change it, contact Studafy support.
- `Locale and timezone` holds the school's **Default language** and
  **Timezone**.
- `Grades and letters` only points to `Academic setup`, where grades, letters
  and pass marks are set.
- `Exam system` sets which exams every term has. It is its own setup step; see
  [Choose the exam system](/help/exam-system).
- `Attendance` sets how attendance is taken and the school days; see
  [Attendance settings](/help/attendance-settings).
- `Attendance alerts` sets when attendance alerts fire, how long teachers can
  correct attendance, and whether parents see resolved discipline incidents.
- `Parent app` sets whether parents can add their child's account to their
  phone and whether parents and teachers can send voice messages in chats.
- `Invitations` sets how many days an emailed invitation link stays valid
  (**Invitation link valid for (days)**, from 1 to 365).
- `School records` has no fields of its own: `Edit the record forms` opens the
  student, parent, staff and class record forms; see
  [Student and parent records](/help/student-and-parent-records).

## Why it matters

- The time zone decides the school's dates and times: the timetable, deadlines
  and the times alerts are sent. A new school starts on its country's time
  zone, for example `Asia/Amman` for Jordan, `Asia/Riyadh` for Saudi Arabia or
  `Asia/Dubai` for the UAE. A school whose country has no listed time zone
  starts on `Africa/Casablanca`, so check it.
- The default language is used for system emails and is the portal language
  for new users.
- The school name, Arabic name, address and phone are how the school appears
  on documents. Keep them exactly as they should be printed.
- The step counts as done the first time you save the `Locale and timezone`
  card, even if you keep the values it already shows. Saving another card,
  such as `School identity` or `Profile`, does not tick it.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Set the school's language and time zone**. You can also click
   `School settings →` on your `Home` page.
2. In `Locale and timezone`, pick the **Default language**, for example
   `العربية` or `English`.
3. Check the **Timezone**. If it is wrong, open the list and pick the city
   whose clock the school follows, for example `Asia/Amman`. You can type a
   city's name in English to jump to it.
4. Click `Save changes` on that card. The page shows
   `Locale and timezone updated`.
5. In `School identity`, check **School name** and fill in
   **School name in Arabic**, **Address** and **Phone**. Click
   `Save changes`. The page shows `School details saved`.
6. To add a logo, click `Upload a logo` in the same card and choose a PNG,
   JPEG or WebP image of up to 2 MB. The card shows
   `We are checking the new logo. It will show here in a moment.` until the
   safety check passes. Once it passes, the logo, the address and the phone
   print at the top of receipts, invoices, payslips, report cards,
   certificates and transcripts, and an Arabic document prints the Arabic
   name. Use PNG or JPEG: a WebP logo shows on screen but is left off PDFs.
7. Go back to `Setup guide`. The step shows `Done`. The next steps are
   [Create and start the school year](/help/school-year-and-terms) and
   [Choose the exam system](/help/exam-system).

Later, look over `Attendance alerts` and `Parent app`. The defaults are fine
for most schools. Saving either one ticks the optional step
**Review attendance alerts and parent app options**.

## Common mistakes

- **Saving only the Profile or School identity card.** Neither is the
  language and time zone, so the step stays `To do`. Click `Save changes` on
  `Locale and timezone`, even if the values are already right.
- **Leaving the time zone on `Africa/Casablanca`.** Times on the timetable and
  in alerts are then off for a school in Jordan or the Gulf. Pick your city,
  for example `Asia/Amman`. Schools that registered before time zones
  followed the country may still have it.
- **Clicking one Save button for the whole page.** Each card saves only its own
  fields. Click `Save changes` on every card you changed.
- **A phone number with letters or dots.** **Phone** takes digits, spaces,
  brackets and dashes, with an optional `+` at the start, for example
  `+962 6 555 1234`. Anything else shows
  `Enter a phone number using digits, with an optional + at the start.`
- **Uploading an SVG or a large logo.** Only PNG, JPEG or WebP up to 2 MB are
  accepted. A logo that fails the safety check shows
  `This logo did not pass our safety check. Upload another file.`
- **Looking for the grading scheme here.** Grades, letters and pass marks are
  set per grade in `Academic setup`; see
  [Set the grading scale for the year](/help/grading-scale).
