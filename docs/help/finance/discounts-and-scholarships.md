---
title: "Set up sibling discounts and scholarships"
description: "Create the school's scholarships, request them for students, and check the sibling discount that new invoices apply."
keywords:
  [
    "scholarship",
    "scholarships",
    "sibling discount",
    "siblings",
    "discount",
    "fee discount",
    "award",
    "approval",
    "percentage off",
    "fixed amount",
    "fee category",
  ]
title_ar: "إعداد خصم الإخوة والمنح الدراسية"
description_ar: "أنشئ المنح الدراسية في المدرسة واطلبها للطلاب، وراجع خصم الإخوة الذي يُطبَّق على الفواتير الجديدة."
keywords_ar:
  [
    "خصم الإخوة",
    "الإخوة",
    "منحة",
    "المنح الدراسية",
    "خصم",
    "الخصومات",
    "تخفيض الرسوم",
    "نسبة الخصم",
    "مبلغ الخصم",
    "موافقة مدير المدرسة",
    "فئة الرسوم",
  ]
roles: [FINANCE]
action: scholarships
order: 7
---

# Set up sibling discounts and scholarships

Studafy takes two kinds of discount off tuition invoices: the school's sibling
discount and the scholarships you give to students. Both live on the
`Scholarships` page and are applied when invoices are generated, so set them up
before you bill.

## What it is

- **Sibling discount.** An automatic discount for a family's second and later
  enrolled children, eldest first by date of birth. It is set as tiers, for
  example 10% from the second child and 15% from the third, and can be limited
  to one fee category. Only the school admin can change it.
- **Scholarship.** A named discount: a percentage or a fixed amount, off all
  fees or off one fee category. Finance creates scholarships and requests them
  for students. The school admin approves each request, called an award,
  before it discounts that student's invoices.

## Why it matters

When an invoice is generated, Studafy takes off the student's approved
scholarships and the sibling discount, if it applies to them. Several
discounts add up, and the total never takes an invoice below zero. Only
invoices generated from then on are discounted; invoices already issued do not
change.

The setup guide has two steps for this page:

- The finance officer's step **Set up scholarships** ticks itself once at
  least one scholarship is `Active`. If your school gives no scholarships,
  click `Not needed` on the step.
- The school admin's step **Decide on the sibling discount** ticks itself once
  the sibling discount rule has been saved, on or off.

## How to do it

### Create a scholarship

1. Open `Finance`, then click `Scholarships →`.
2. Click `New scholarship`.
3. Enter a **Name**, for example "Top of class 50%".
4. Pick the **Type**: `Percentage` or `Fixed amount`.
5. Enter the **Percentage off** (more than 0, up to 100), or the **Amount off**
   and its **Currency**.
6. Leave **Fee category (optional)** empty to discount all fees, or enter one
   fee category exactly as it is named in the fee structure, such as Tuition.
7. Optionally pick **Students (optional)**. Each student you pick is sent to
   the school admin for approval.
8. Click `Create scholarship`.

The scholarship appears in the **Scholarships** list as `Active`. Its
**Students** column counts the students whose award is approved.

### Request a scholarship for a student

1. Click `Award to a student`. The button works once there is at least one
   active scholarship.
2. Pick the **Scholarship** and the **Student**.
3. Optionally fill in **Why the student qualifies (optional)** for the school
   admin.
4. Click `Request approval`.

The request appears under **Awards** as `Awaiting approval`. The school admin
approves it (`Approved`) or rejects it with a reason (`Rejected`), and can
later revoke an approved one (`Revoked`). Use the
**Status** filter above the list to find each group.

### Check the sibling discount

The **Sibling discount** panel shows whether it is `On` or `Off`, the
**Discount by child**, what it **Applies to**, the **Children discounted now**
and when it was **Last changed**. Finance sees the note "Only the school admin
can change this rule."

To turn it on, ask the school admin. Their finance home is view only, so they
open this page from the setup guide (`Open` next to
**Decide on the sibling discount**) or by searching for `Scholarships`. There
they click `Set up sibling discount` (or `Edit rule`), tick
`Apply the sibling discount to new invoices`, set each tier's
**From child number** (2 to 20) and **Discount**, and click `Save rule`. Each
tier applies from that child onward until a higher tier takes over. To decide
against it, they untick the box and click `Save rule`.

## Common mistakes

- **Expecting issued invoices to change.** A new scholarship, an approval or a
  sibling discount change applies only to invoices generated afterwards. Fix
  an issued invoice with a credit note.
- **Trying to change a scholarship's discount.** The type, value, currency and
  fee category are fixed once it is created. `Edit` changes only the **Name**
  and **Description**. To give a different discount, create a new scholarship.
- **Deleting a scholarship students hold.** It cannot be deleted; click
  `Deactivate` instead. A deactivated scholarship can no longer be awarded,
  and it is no longer taken off new invoices, even for students already
  approved.
- **Spelling the fee category differently.** A scholarship or sibling discount
  limited to one fee category only discounts fees whose category name matches
  the fee structure exactly.
- **Giving a fixed amount in another currency.** A fixed-amount scholarship is
  skipped on an invoice in a different currency.
- **Students with no parent linked.** The sibling discount only reaches
  children linked to the same family. A student with no guardian linked gets
  no sibling discount.
