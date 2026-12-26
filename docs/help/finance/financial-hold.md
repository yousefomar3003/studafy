---
title: "Use the financial hold"
description: "Hold back a student's move to next year, and optionally their report cards in the parent app, while the family owes more than the school allows."
keywords:
  [
    "financial hold",
    "fees hold",
    "unpaid fees",
    "outstanding balance",
    "hold report cards",
    "withhold results",
    "block promotion",
    "re-enrolment",
    "lift hold",
    "override",
    "setup step",
  ]
title_ar: "استخدام الحجز المالي"
description_ar: "أوقف نقل الطالب إلى السنة التالية، واختياريًا شهاداته في تطبيق ولي الأمر، ما دامت العائلة مدينة بأكثر مما تسمح به المدرسة."
keywords_ar:
  [
    "الحجز المالي",
    "حجز الشهادات",
    "الرسوم غير المسددة",
    "الرصيد المستحق",
    "حجب النتائج",
    "منع الترفيع",
    "إعادة التسجيل",
    "رفع الحجز",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN, FINANCE]
action: financial-hold
order: 17
---

# Use the financial hold

Many schools do not move a student to next year, or do not release report
cards, while the family owes too much. The financial hold does this for you.
It is off unless the school admin turns it on.

## What it is

The school admin decides when a student is held:

- **Hold when a student owes at least** an amount, and/or
- **Count only fees overdue by at least** a number of days.

And what a hold stops:

- **Moving to next year**: the principal cannot place the student in a class
  for next year (re-enrolment and promotion).
- **Report cards in the parent app**: the family cannot see report cards and
  results until the hold is cleared.

A held student shows a `Financial hold` tag, with what they owe, on finance's
student list and student page and on the school admin's student profile.

## Why it matters

In the setup guide, the school admin's step **Decide on the financial hold**
shows `Done` once the setting is saved, on or off: either way the school has
decided.

## How to do it

### Turn it on (school admin)

1. In the setup guide, click `Open` next to **Decide on the financial hold**,
   or search for `Financial hold settings`. (Your finance home is view only;
   finance staff find `Financial hold` on theirs, under **Settings**.)
2. Tick **Turn on the financial hold**.
3. Enter the amount, the number of days, or both. Leave the amount blank to
   hold for any amount past the days; leave the days blank to count
   everything still owed, due or not.
4. Tick what the hold stops: moving held students to next year, hiding report
   cards and results in the parent app, or both.
5. Click `Save financial hold`.

To decide against it, leave it unticked and click `Save financial hold`.

### Lift the hold for one student (finance)

Sometimes a family has agreed to pay, or the principal needs the student
placed now.

1. Open the student's finance page.
2. On the `Financial hold` tag, click `Lift hold for this student`.
3. Enter the **Reason**, then click `Lift hold`.

The tag then reads `Hold lifted`, with the reason. The student can move to
next year and the family sees the report cards, even though the balance is
unpaid. Your name and reason are recorded in the finance activity log. Click
`Put the hold back` to restore it.

When the family pays enough, the hold clears by itself.

## Common mistakes

- **Expecting the principal to see why.** The principal's promotion screen
  says the student has a financial hold and that finance must clear the
  balance or lift the hold. Tell them who to ask.
- **Setting neither an amount nor days.** At least one is needed, and at least
  one thing for the hold to stop.
- **Forgetting the parents.** Tell families about the policy before turning
  it on, so a hidden report card does not come as a surprise.
