---
title: "Set up the fee structure"
description: "Set the tuition for each grade by building one fee structure per grade and academic year."
keywords:
  [
    "fee structure",
    "tuition",
    "tuition fees",
    "school fees",
    "fees per grade",
    "fee category",
    "fee components",
    "academic year",
    "grade",
    "invoice preview",
  ]
title_ar: "إعداد هيكل الرسوم"
description_ar: "حدّد الرسوم الدراسية لكل صف بإنشاء هيكل رسوم لكل صف وعام دراسي."
keywords_ar:
  [
    "هيكل الرسوم",
    "هياكل الرسوم",
    "رسوم",
    "الرسوم الدراسية",
    "رسوم الصف",
    "قسط",
    "الأقساط",
    "فئة الرسوم",
    "مكونات الرسوم",
    "العام الدراسي",
    "معاينة الفاتورة",
  ]
roles: [FINANCE]
action: add-fee-structure
order: 2
---

# Set up the fee structure

A fee structure says what one grade pays for one academic year. Every invoice
Studafy generates is built from a fee structure, so set one up for each grade
before you bill anyone.

## What it is

A fee structure has a **Title**, an **Academic year**, a **Grade**, a
**Currency**, and a list of **Fee components**. Each component is a
**Fee category**, such as Tuition, with an **Amount**. The structure's total is
the sum of its components.

## Why it matters

Invoice batches, installments and discounts all start from the fee structure.
Only a `Published` structure can be invoiced or split into installments, and
scholarships and the sibling discount are taken off its fee categories when
invoices are generated.

## How to do it

1. On the finance home, under **Billing**, click `Fee structures →`.
2. Click `New fee structure`.
3. Enter a **Title**, for example "Grade 5 — 2025/2026".
4. Pick the **Academic year**. The structure is dated by that year; it has no
   dates of its own.
5. Pick the **Grade** the structure is for, or `All grades` for fees every
   student pays.
6. Leave **Student (optional)** empty for a whole grade. Picking a student
   makes the structure that student's own and renames it after them.
7. Check the **Currency**. It defaults to JOD.
8. In the first component row, pick or type the **Fee category**, for example
   Tuition, and enter the **Amount**. A new category is added when you save.
   Click `Add component` for other fees, or `Remove` to drop a row. The
   **Subtotal** updates as you type.
9. Check the **Invoice preview**, which shows the invoice the structure will
   produce.
10. Click `Create fee structure`.

The structure appears in the list as `Draft`, and you can still change it.
When it is right, open it and click `Publish`, then `Publish structure`. A
published structure shows `Bill students with this structure` and its
**Payment plan**, where you create installments (see
[Set up payment plans and VAT](/help/payment-plans-and-vat)).

Repeat these steps for every grade. Use the **Academic year** filter above the
list to check that each grade has one.

## Common mistakes

- **Trying to edit a published structure.** Once a structure is `Published`
  or `Cancelled`, its fees cannot change. Create a new fee structure instead.
  A draft you no longer need can be deleted; a published one can be
  cancelled, which stops new invoices but leaves those already issued.
- **Expecting to see the old components when editing a draft.** They are not
  loaded. Leave them alone to keep them, or click `Change components` and enter
  the full set: saving replaces all components at once.
- **Spelling a fee category differently elsewhere.** A scholarship or sibling
  discount limited to one fee category, and a VAT-exempt category, must use
  the name exactly as it is in the fee structure.
- **Expecting the sibling discount in the preview.** The preview shows only a
  picked student's approved scholarships. The sibling discount is applied when
  invoices are generated.
- **Leaving a field invalid.** The **Title** is required, the **Currency**
  must be a 3-letter code such as JOD, a new structure needs at least one
  component, and amounts cannot be negative. If the save is refused, the
  reason shows under the form.
