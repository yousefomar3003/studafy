---
title: "Create an invoice batch"
description: "Bill a whole school, some classes, or chosen students from one fee structure in a single background batch."
keywords:
  [
    "invoice batch",
    "generate invoices",
    "billing run",
    "bill students",
    "fee structure",
    "period title",
    "due date",
    "already existed",
  ]
title_ar: "إنشاء دفعة فواتير"
description_ar: "أصدر فواتير لكل المدرسة أو لصفوف محددة أو لطلاب مختارين من هيكل رسوم واحد في دفعة تعمل في الخلفية."
keywords_ar:
  [
    "دفعة فواتير",
    "إصدار الفواتير",
    "إنشاء فواتير",
    "فوترة الطلاب",
    "الرسوم الدراسية",
    "هيكل الرسوم",
    "تاريخ الاستحقاق",
    "الفصل الدراسي",
    "فاتورة",
    "فواتير",
  ]
roles: [FINANCE]
action: create-invoice-batch
order: 2
---

# Create an invoice batch

A batch creates one invoice per student from a fee structure. It runs in the
background, and running it twice never bills a student twice for the same
period.

## Before you start

- You need a **submitted** fee structure (`Finance`, then `Fee structures →`).
  Drafts are not offered.
- Link students to their parents first where you can. A student with no family
  is still billed, but gets no sibling discount and no parent can see or pay
  the invoice in the app.
- Set up discounts and decide how Student AI is billed first. Scholarships, the
  sibling discount and the Student AI line are worked out when each invoice is
  generated.

## Start the batch

1. Open `Finance`, click `Invoices →`, then `Generate invoices`. From a
   submitted fee structure you can also click
   `Bill students with this structure`, which preselects it.
2. Pick the **Fee structure**. Each option shows its total and currency.
3. Enter a **Period title**, for example "Spring 2026 Term 1", and optionally a
   **Due date (optional)**.
4. Under **Target students**, choose who to bill:
   - `Every enrolled student in the school` (the default),
   - `Students actively enrolled in specific classes`, then tick the classes,
   - or `Specific students`, then pick each student in **Students to bill**.
5. Click `Start batch`.

If the structure has its student saved on it, the target switches to
`Specific students` with that student already picked. You can still change it.

`Every enrolled student in the school` bills every enrolled student with the
structure you picked, whatever their grade. For a structure made for one
grade, choose `Students actively enrolled in specific classes` and tick that
grade's classes. One batch can bill up to 5,000 students.

## If some students have no family

If any student in the batch has no guardian linked, Studafy asks first and
lists them. Click `Review unlinked students` to open the list of unlinked
students (linking them is the school admin's job, see
[Link a parent to a student](/help/link-parent)), `Go back` to change the
batch, or `Generate anyway`.

## Follow the progress

The progress panel counts **Total**, **Created**, **Already existed** and
**Failed**. You can leave the page; the batch keeps running. Use
**Filter by status** to list the students in each group, with the invoice
created or the error for each one.

When the batch is `Completed` or `Failed`, click `Start another batch` for the
next one. `Batch history` on the Invoices page lists earlier batches.

The batch creates the invoices in ERPNext but does not submit them there.
Check their status on the Invoices page: a payment can be recorded only
against an invoice shown as `Issued` (submitted in ERPNext).

In the setup guide, the step **Generate the first invoices** ticks itself
once an invoice that is not cancelled has been issued since the current
school year started.

## Running a batch again

An invoice is identified by the student, the fee structure and the period
title. Run the same structure with the same period title again and students
already billed show as **Already existed**: they are not billed twice. Use a
new period title to bill a new period.
