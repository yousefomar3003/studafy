---
title: "Create an invoice batch"
description: "Bill a whole school, chosen grades or sections, or chosen students from one fee structure in a single background batch."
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
    "grade",
    "section",
  ]
title_ar: "إنشاء دفعة فواتير"
description_ar: "أصدر فواتير لكل المدرسة أو لصفوف أو شعب محددة أو لطلاب مختارين من هيكل رسوم واحد في دفعة تعمل في الخلفية."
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
    "الصف",
    "الشعبة",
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

- You need a **published** fee structure (`Finance`, then `Fee structures →`).
  Drafts are not offered.
- Link students to their parents first where you can. A student with no family
  is still billed, but gets no sibling discount and no parent can see or pay
  the invoice in the app.
- Set up discounts and decide how Student AI is billed first. Scholarships, the
  sibling discount and the Student AI line are worked out when each invoice is
  generated.

## Start the batch

1. On the finance home, click `Create invoices`, or open `Invoices →`, then
   `Generate invoices`. From a published fee structure you can also click
   `Bill students with this structure`, which preselects it.
2. Pick the **Fee structure**. Each option shows its total and currency.
3. Enter a **Period title**, for example "Spring 2026 Term 1", and optionally a
   **Due date (optional)**.
4. Under **Target students**, choose who to bill:
   - `Every enrolled student in the school` (the default),
   - `Chosen grades or sections`, then tick a whole grade (`All of Grade 5`)
     or only some of its sections. Studafy shows how many students that bills,
   - or `Specific students`, then pick each student in **Students to bill**.
5. Click `Start batch`.

If the structure has its student saved on it, the target switches to
`Specific students` with that student already picked. You can still change it.

`Every enrolled student in the school` bills every enrolled student with the
structure you picked, whatever their grade. For a structure made for one
grade, choose `Chosen grades or sections` and tick that grade. Grades and
sections are this school year's: a student who is not placed in a section
this year is not billed by grade, so bill them as `Specific students`. One
batch can bill up to 5,000 students.

`Batch history` shows the grades and sections each batch billed.

## If some students have no family

If any student in the batch has no guardian linked, Studafy asks first and
lists them. Click `Review unlinked students` to open the list of unlinked
students (linking them is the school admin's job, see
[Link a parent to a student](/help/link-parent)), `Go back` to change the
batch, or `Generate anyway`.

## If some scholarships are not approved yet

Only scholarship awards the school admin has approved are deducted. If some
students in the batch have awards still waiting for approval, Studafy says
how many: those students would be billed without the discount. Click
`Review awards waiting for approval` to open them (approving is the school
admin's job), `Go back`, or `Generate anyway`. An award approved later
applies only to invoices raised after it.

## Follow the progress

The progress panel counts **Total**, **Created**, **Already existed** and
**Failed**. You can leave the page; the batch keeps running. Use
**Filter by status** to list the students in each group, with the invoice
created or the error for each one.

When the batch is `Completed` or `Failed`, click `Start another batch` for the
next one. `Batch history` on the Invoices page lists earlier batches.

Each invoice is issued as it is created. Check their status on the Invoices
page: a payment can be recorded only against an invoice shown as `Issued`.

In the setup guide, the step
**Issue the first invoices, in one payment or instalments** ticks itself
once an invoice that is not cancelled has been issued since the current
school year started. Until the steps it depends on are done or marked not
needed (the fee structure, scholarships, opening balances, bank accounts, how
Student AI is billed, and the school admin's VAT, JoFotara and sibling
discount decisions, among others), it lists them under `Do this first:`.

## Running a batch again

An invoice is identified by the student, the fee structure and the period
title. Run the same structure with the same period title again and students
already billed show as **Already existed**: they are not billed twice. Use a
new period title to bill a new period.
