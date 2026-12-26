---
title: "Finance workflows"
description: "The finance home and the billing cycle from start to finish, with fee structures, invoices, payments, refunds, scholarships, expenses and reports."
keywords:
  [
    "finance",
    "finance home",
    "finance overview",
    "finance statistics",
    "view only",
    "dashboard",
    "charts",
    "quick actions",
    "fees",
    "fee structure",
    "invoice",
    "batch",
    "payment",
    "refund",
    "scholarship",
    "discount",
    "expense",
    "reports",
  ]
title_ar: "سير العمل المالي"
description_ar: "الصفحة الرئيسية للمالية ودورة الفوترة كاملة، من هياكل الرسوم والفواتير والدفعات والمبالغ المستردة والمنح والمصروفات إلى التقارير."
keywords_ar:
  [
    "المالية",
    "الصفحة الرئيسية للمالية",
    "لوحة المعلومات",
    "نظرة عامة على المالية",
    "إحصاءات المالية",
    "المخططات",
    "إجراءات سريعة",
    "الرسوم",
    "هيكل الرسوم",
    "فاتورة",
    "دفعة",
    "استرداد",
    "منحة",
    "مصروفات",
    "تقارير",
  ]
roles: [FINANCE]
order: 1
---

# Finance workflows

Finance moves through a fixed sequence. Fee structures define what families
are charged, invoices apply them, payments and adjustments clear what is owed,
expenses track what the school spends, and reports close the loop. The finance
home links to every page in the workflow.

All amounts are kept in the school's books, which Studafy runs for you.

## The finance home

Click `Finance` in the sidebar. The page **Finance overview** has, from the
top:

- **Quick actions**: `Record a payment`, `Create invoices` and
  `Record an expense`, plus **Find a student** to open any student's account.
- **Shortcuts** to every finance page, in six groups: **Billing**,
  **Families & students**, **Money in & out**, **Payroll**, **Reports** and
  **Settings**.
- **Headline numbers**: collections against what is due this term, money
  **Collected this month**, and the number of **Overdue families**.
- **Finance statistics**: what was **Invoiced** and **Collected** in the
  period, what is **Outstanding** and what is **Overdue**, with charts of
  collections over time, **Invoices by status**, **How late is what's owed**,
  what each grade owes and **How money came in**. Filter them by **Period**,
  **Grade** and **Group by**, and by **Currency** when the school bills in
  more than one.
- **Charts** in three sections, each opening the page or report behind it.

### Money coming in

- **Collected each month**: money received in each of the last 12 months.
- **How families paid**: the share of cash, bank transfer, card and other
  methods over the last 12 months.
- **Recent payments**: the latest payments recorded.

### Money owed to the school

- **Overdue families**: the families owing money past its due date, oldest
  first.
- **Aging buckets**: what is owed, grouped by how many days late it is.
- **Unpaid by grade**: what issued invoices still owe, per grade.

### Spending, banks and payroll

- **Spend vs budget**: how much of the year's expense budget is used (see
  [Plan the year's budget](/help/budgets)).
- **Bank balances**: each bank account's balance on its last imported
  statement.
- **Payroll for** this month: the staff count, the cost and where the month
  stands. Shown to whoever handles payroll.

The school admin sees this page view only: it says
`View only. The finance team runs this area; here you can follow its figures.`
and shows the **Finance statistics**, **Recent payments**, **Overdue families**,
**Spend vs budget**, **Bank balances** and, for whoever handles payroll, the
payroll tile. It has no quick actions, shortcuts, setup progress or headline
numbers, and the overdue, payments and budgets pages it opens are view only
too. The school admin opens the settings that are theirs to set (VAT, late
fees, the financial hold, e-invoicing and the sibling discount) from the setup
guide or by searching for them.

### Families & students

`Families →`, `Students →`, `Overdue families` and `Needs linking` open the
four tabs of one area, **Families & students**:

- **Families**: each family's balance, statement and payments.
- **Students**: each student's balance.
- **Overdue**: families with fees past due.
- **Needs linking**: students with no guardian and parents with no children.
  They get no family statement or sibling discount until linked (see
  [Link a parent to a student](/help/link-parent)).

## 1. Fee structures

Finance → `Fee structures →`. A fee structure lists the fees one grade, or
one student, pays for an academic year. Step by step:
[Set up the fee structure](/help/fee-structure).

1. `New fee structure`.
2. Give it a **Title**, an **Academic year**, a **Grade** (or `All grades`)
   and a 3-letter **Currency** code. For a structure that belongs to one
   student, pick the **Student**.
3. Add components with `Add component`. The **Invoice preview** shows the
   invoice the structure produces.
4. `Create fee structure`, then `Publish` it when it is right.

A new structure is a `Draft` you can still change. Once it is `Published` it
can be billed but no longer changed: create a new structure instead. A
published structure has a `Bill students with this structure` button.

## 2. Create invoices

`Create invoices` on the finance home, or `Invoices →` → `Generate invoices`.
Step by step: [Create an invoice batch](/help/create-invoice-batch).

1. Pick a published fee structure.
2. Enter a **Period title** (e.g. "Spring 2026 Term 1") and optionally a due
   date.
3. Choose the **Target students**: every enrolled student,
   `Chosen grades or sections`, or `Specific students`.
4. `Start batch`.

The batch runs in the background; you can leave the page. Past runs are under
`Invoice runs`. Individual invoices appear on `Invoices →`, searchable by
student or invoice number. Families can pay an invoice once it is `Issued`.

## 3. Record payments

`Record a payment` on the finance home. Step by step:
[Record a payment](/help/record-payment).

1. Search for the **Invoice**. Only issued invoices with an outstanding
   balance are payable.
2. Enter the **Amount**. The form tells you when it is a full payment, a
   partial payment, or more than is owed.
3. Pick a **Payment method**. A **Reference number** is required for bank
   transfers and cards.
4. `Record a payment`.

The payment shows `Pending` until the school's books confirm it, then
`Confirmed`, with its receipt. Recording the same payment twice records it
only once.

## 4. Refunds and corrections

Finance → `Refunds →` → `Request refund`. Step by step, including approval:
[Issue a refund](/help/issue-refund) and
[Correct an invoice or a payment](/help/correct-invoice-or-payment).

Every refund and correction needs two people. Finance requests it; a
**different** user, the school admin, approves or rejects it. Track it on the
refunds list through `Pending approval`, `Being recorded` and `Completed`, or
`Rejected` with a reason. Click `History` on a row to see every step.

## 5. Scholarships and discounts

A scholarship takes a percentage or a fixed amount off a student's fees: every
fee, or one fee category such as Tuition. Step by step:
[Set up sibling discounts and scholarships](/help/discounts-and-scholarships).

- Finance → `Scholarships →` → `New scholarship` to create one.
- `Award to a student` to give it to a student. The award waits for the
  school admin's approval, then applies to invoices generated from then on.

## 6. Expenses

`Record an expense` on the finance home.

1. Pick the **Document type**: `Supplier bill (pay later)` or
   `Paid now (cash or bank)`. For money paid now, choose **Paid from**: the
   bank account or petty cash box.
2. Enter the **Amount**, the account and optionally the date, description and
   a receipt.
3. Leave **Post to the ledger now** ticked to record it in the books at once,
   or untick it to save a draft and post it after review.

If the expense takes its account over budget, the form warns you first.

For a supplier bill, pick the **Supplier**. A new one? Click `Add supplier`,
enter its name (Arabic or English) and, if you have it, its tax number. It is
picked for you. `Suppliers` on the Expenses page lists them all, where you can
rename a supplier or disable one you no longer use.

## 7. Reports and month end

Finance → `Reports →`. See [Use the finance reports](/help/finance-reports).
At month end:

1. Import the bank statements and reconcile them
   ([Add bank accounts and reconcile statements](/help/bank-accounts)).
2. Count the petty cash ([Keep petty cash](/help/petty-cash)).
3. Run the payroll ([Pay staff each month](/help/run-payroll)).
4. Check the **Overdue** tab and the aging report, and follow up.

## Order of operations

Do not skip steps: fee structures before invoices, invoices before payments,
payments before refunds.
