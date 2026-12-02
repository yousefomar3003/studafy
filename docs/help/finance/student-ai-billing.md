---
title: "Decide how Student AI is billed"
description: "Choose whether Studafy adds each student's Student AI fee to their tuition invoices or the school bills it itself."
keywords:
  [
    "student ai",
    "ai add-on",
    "student ai billing",
    "auto-billing",
    "fee schedule",
    "tuition invoices",
    "instalments",
    "recalculate lines",
    "opt-in",
    "paid with tuition",
  ]
title_ar: "تحديد طريقة تحصيل رسوم الذكاء الاصطناعي للطالب"
description_ar: "اختر أن يضيف Studafy رسم الذكاء الاصطناعي لكل طالب إلى فواتير الرسوم المدرسية، أو أن تحصّله المدرسة بنفسها."
keywords_ar:
  [
    "الذكاء الاصطناعي للطالب",
    "رسم الذكاء الاصطناعي",
    "فوترة الذكاء الاصطناعي",
    "الفوترة التلقائية",
    "جدول الرسوم",
    "الأقساط",
    "قسط",
    "فاتورة",
    "الرسوم المدرسية",
    "ولي الأمر",
    "إعادة حساب البنود",
  ]
roles: [FINANCE]
action: student-ai-billing
order: 8
---

# Decide how Student AI is billed

Studafy is free for schools. Student AI is an optional, paid add-on that a
family can choose for their child. This page decides who charges families for
it: Studafy, on the school's tuition invoices, or the school itself.

## What it is

Open `Finance`, then under **Settings** click `Student AI on tuition`. The page
lists every student whose family chose Student AI, with their Student AI fee:
the monthly price times the months left in the school's academic year. Parents
see this fee in the app as paid with tuition.

The table shows, for each student, the **Fee** (for example "price/month × 8
months = total"), the **Period** it covers, what is already **Invoiced**, and
what is **Still to invoice**.

The page has one setting, `Add Student AI to the fee schedule`:

- **On**, the default. The fee is spread over the student's tuition
  instalments and added, as its own Student AI line, to the invoices generated
  for them. A student with no instalments in the school year is charged month
  by month, each month due on its first day. Scholarships and the sibling
  discount never reduce this line. If the school charges VAT, it applies to the
  line unless "Student AI" is listed as an exempt fee category.
- **Off**. Studafy adds nothing to invoices, and the **Still to invoice** column
  shows `Billed by the school`. Bill Student AI with tuition yourself; parents
  still see the line as paid with tuition.

## Why it matters

The setting decides whether each family's Student AI fee reaches them on the
invoices Studafy generates, or must be billed by the school. Either way, only
what is not yet invoiced changes.

The setup guide shows the step **Decide how Student AI is billed** only when
your school offers Student AI. The step ticks itself once the choice has been
saved at least once. It cannot be marked as not needed.

## How to do it

1. Open `Finance`, then under **Settings** click `Student AI on tuition`.
2. Check the **Student AI lines** table.
3. Click the `Add Student AI to the fee schedule` box. The page saves as soon
   as you click, with no separate save button, and shows how many lines were
   added, changed and removed.
   - To bill Student AI yourself, untick the box.
   - To keep Studafy billing it, untick the box and then tick it again. Do this
     before the school year starts or during its first month (see below).
4. After you create or change instalments, click `Recalculate lines`. This
   spreads each fee over the instalments that now exist. It is safe to repeat,
   and invoiced amounts never change.

## Common mistakes

- **Expecting the step to tick while the box is untouched.** The box starts
  ticked because on is the default, but nothing is saved until you click it.
- **Turning billing off and on again late in the year.** Turning it back on
  bills from the current month. Earlier months that were not yet invoiced are
  left for the school to bill.
- **Expecting invoiced amounts to change.** Invoiced Student AI amounts never
  change. Settle any difference with the family outside Studafy.
- **Trying to turn billing off while students have Student AI through the
  opt-in.** Studafy refuses: opt-ins need Studafy billing to stay on. In that
  case the box cannot be saved from this page; contact Studafy support to
  record your choice.
- **Creating instalments after the lines.** The fee is spread over the
  instalments that exist when the lines are calculated. Click
  `Recalculate lines` after you add a payment schedule.
