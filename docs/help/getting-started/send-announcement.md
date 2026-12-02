---
title: "Send an announcement"
description: "Write a school notice, choose who receives it, and publish it now or schedule it for later."
keywords:
  [
    "announcement",
    "notice",
    "broadcast",
    "message parents",
    "notify",
    "notification",
    "schedule",
    "mandatory",
    "audience",
    "reach",
    "first announcement",
  ]
title_ar: "إرسال إعلان"
description_ar: "اكتب إعلانًا للمدرسة، واختر من يستلمه، وانشره فورًا أو حدّد له موعدًا لاحقًا."
keywords_ar:
  [
    "إعلان",
    "الإعلانات",
    "تعميم",
    "إشعار",
    "إشعارات",
    "رسالة لأولياء الأمور",
    "إرسال إعلان",
    "جدولة",
    "إعلان إلزامي",
    "الجمهور",
    "أول إعلان",
  ]
roles: [ORG_ADMIN]
action: create-announcement
order: 8
---

# Send an announcement

An announcement is a notice from the school to many people at once: a welcome
message, a holiday, a change to the school day. Sending your first one is the
last step of the school admin's setup guide. Principals can send announcements
too.

## What it is

The `Announcements` page has two tabs:

- `Compose`, where you write the notice, choose who receives it, and publish it
  now or at a time you pick.
- `History`, which lists every announcement, newest first, with its audience,
  its status (`Scheduled` or `Published`), when it went out, how many people it
  reached, and who sent it.

When an announcement is published, it lands in the notifications of everyone
in its audience. People who use the Studafy mobile app also get it on their
phone, unless they have turned phone notifications off or it arrives during
their quiet hours.

## Why it matters

- Families and staff learn that the school now talks to them in Studafy, and
  start checking the app.
- The setup guide's `Send your first announcement` step is done as soon as one
  announcement has been published. A scheduled announcement counts only once
  its time comes and it is published.

## How to do it

1. Open `Announcements`: click `Announcements →` on the admin home (or on the
   principal home), or open the step from the setup guide.
2. On the `Compose` tab, enter a **Title** (up to 200 characters) and a
   **Message** (up to 5,000 characters).
3. Tick `Mandatory — recipients cannot disable this notice` for a notice that
   everyone must get. A mandatory announcement reaches people even if they have
   turned announcements off in their notification settings.
4. Under **Audience**, pick one:
   - `Everyone in the school`: every active account in the school, including
     students, parents and staff.
   - `Everyone with a role`: then pick the **Role**, for example `Parent`,
     `Student` or `Instructor` (teachers).
   - `Everyone in a class`: then pick the **Class** by its code. Only the
     students actively enrolled in that class receive it.
5. To send it straight away, leave **Publish at** empty. To send it later, pick
   a date and time; it uses your device's time zone.
6. Click `Publish now`, or `Schedule announcement` if you picked a later time.
   The page shows `Announcement published` (or `Announcement scheduled`) and
   moves to the `History` tab.

On `History`, the **Reach** column shows two numbers: how many people were
notified, then how many were in the audience. A scheduled announcement goes out
within a few minutes of its time.

## Common mistakes

- **Choosing a class to reach parents.** `Everyone in a class` reaches only the
  students enrolled in it, not their parents or teachers. To reach parents,
  choose `Everyone with a role` and `Parent`, or `Everyone in the school`.
- **Expecting to edit or withdraw it.** An announcement cannot be changed or
  deleted once you click the button, and a scheduled one cannot be cancelled.
  Read it through before you send it. If something is wrong, send a short
  correction.
- **Sending before people have accounts.** The audience is fixed at the moment
  the announcement is published. Anyone added afterwards does not receive it,
  and staff who have not yet accepted their email invitation are not included.
  Import students and parents and add teachers first.
- **A Reach below the audience size.** People who turned announcements off do
  not get a notice that is not mandatory, but they still count in the audience.
  Tick `Mandatory — recipients cannot disable this notice` when everyone must
  see it.
