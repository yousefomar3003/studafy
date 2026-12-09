---
title: "Print login slips"
description: "Print a slip with a Studafy ID and a one-time code for every student, parent, teacher and attendance officer who has not signed in yet."
keywords:
  [
    "login slips",
    "sign-in codes",
    "setup code",
    "one-time code",
    "Studafy ID",
    "first sign-in",
    "print",
    "excel",
    "reprint",
    "password",
    "parents",
    "students",
    "teachers",
  ]
title_ar: "طباعة بطاقات الدخول"
description_ar: "اطبع بطاقة فيها الرقم في Studafy ورمز لمرة واحدة لكل طالب وولي أمر ومعلم ومسؤول حضور لم يسجّل الدخول بعد."
keywords_ar:
  [
    "بطاقات الدخول",
    "بطاقة الدخول",
    "رمز الدخول",
    "رمز لمرة واحدة",
    "رمز الإعداد",
    "كلمة المرور",
    "أول تسجيل دخول",
    "اسم المستخدم",
    "رقم الطالب",
    "طباعة",
    "إكسل",
    "إعادة الطباعة",
    "أولياء الأمور",
    "المعلمين",
  ]
roles: [ORG_ADMIN]
action: login-slips
order: 5
---

# Print login slips

Students, parents, teachers and attendance officers do not need an email
address to use Studafy. Each of them signs in to the Studafy mobile app with
their Studafy ID and a one-time code that you hand them on a printed login
slip. At that first sign-in they choose their own password, and the code stops
working. This is the last step of `Import data`, and it is how you get most
people signed in at least once.

## What it is

The `Login slips` page makes one slip for each person of one role who cannot
sign in yet. Each slip shows:

- The person's name, and their class if they have one.
- For a parent, `Parent of` followed by their children's names.
- `Studafy ID`, the username they sign in with, for example `STU-100001`. A
  person with more than one ID sees them all, separated by `/`.
- `One-time code`, 16 letters and digits in four groups, such as
  `7K3M-QX9P-2HDR-WT5B`.
- A line saying how to sign in and the date the code works until. Codes work
  for 14 days.

A person gets a slip only if their account is active or invited, they have
never set a password, and they hold no unused code that is still valid.
Principals, finance staff and school admins never get a slip: they sign in with
Google or Microsoft. Slips are sorted class by class, then by name. A parent's
slip is sorted by their first child's name, so a family's slips sit together.

## Why it matters

- Nobody in these roles can use the app until they have signed in once.
- The codes are shown only once, on this page, right after you prepare them.
  Studafy keeps only a scrambled copy of each code, so nobody can look one up
  later, not even you.
- A slip is a key to an account. Anyone who holds it can sign in as that
  person and set the password. Keep the codes private: hand each slip only to
  its owner, and never post the list or share it in a group chat.
- The `Setup guide` step **Hand out login slips** shows `Done` once you have
  clicked `Prepare slips` for `Students`, `Parents` and `Teachers`, even if
  the page says nobody in a role needs a slip. A role your school has nobody
  in yet doesn't hold the step back. When the first people of that role are
  added, the step opens again until you prepare their slips. Attendance
  officers are optional. A school where most people have already signed in
  also has the step done.

## How to do it

1. From your `Home` page, click `Import data`. After a student import you can
   also click `Print login slips` on the import summary.
2. In step 4, **Print login slips**, click `Login slips`.
3. Under **Slips for**, pick `Students`, `Parents`, `Teachers` or
   `Attendance officers`.
4. For a first print, leave
   `Also reprint slips that were printed before but not used yet` unticked.
5. Click `Prepare slips`. The button shows `Preparing…` while the codes are
   made, then the page says how many slips are ready.
6. Click `Print`. Only the slips are printed, three across each page. There is
   no separate PDF download; to keep a PDF, choose to save as PDF in your
   browser's print window.
7. To work on the list in a spreadsheet, click `Download Excel`. The file has
   one row per person with the columns Name, Class, Parent of, Studafy ID,
   One-time code, Code works until and Sign in with.
8. Pick the next role under **Slips for** and repeat from step 4. Changing the
   role clears the slips on screen, so print or download first.
9. Hand out the slips. Each person opens the Studafy mobile app, types the ID
   in `Your ID` and the code in `Password`, and taps `Sign in`. They then
   choose a new password of at least 8 characters (not the code or their ID)
   and tap `Save and sign in`. Capital letters, spaces and dashes in the code
   do not matter.

Running these steps again is safe. People who already hold a valid code are
skipped, so slips you have handed out keep working, and only new people get a
slip. If the page says
`Everyone has already signed in or has an unused slip`, nobody in that role
needs one.

## Common mistakes

- **Leaving the page before printing.** The codes cannot be shown again. Come
  back, tick `Also reprint slips that were printed before but not used yet`
  and click `Prepare slips`. Everyone in that role who has not used their code
  gets a new one.
- **Reprinting a whole role to replace one lost slip.** A reprint gives new
  codes to everyone who has not signed in yet, so every slip you printed for
  them earlier stops working. To replace one slip, open `School members`, find
  the person and click `Reset password`. You get a new one-time code for them
  alone.
- **Waiting more than 14 days.** An expired code is refused with
  `That ID, password or setup code is not correct.` Click `Prepare slips`
  again without ticking the reprint box: everyone whose code has expired gets
  a new slip.
- **Looking for someone who already chose a password.** They never appear on
  slips, even with the reprint box ticked. If they forgot their password, use
  `Reset password` in `School members`. It also signs them out on every
  device.
- **Leaving the Excel file around.** The file holds working sign-in codes.
  Keep it private, and delete it once the slips are handed out.
- **Signing in on the website.** Students, parents, teachers and attendance
  officers sign in on the Studafy mobile app. The website only offers Google
  and Microsoft sign-in, for staff.
