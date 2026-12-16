---
title: "Carry over balances from before Studafy"
description: "Bring in what each student still owed before the school moved to Studafy, and the cash and bank balances you start with."
keywords:
  [
    "opening balances",
    "opening balance",
    "previous balance",
    "carry over",
    "old balances",
    "migration",
    "import balances",
    "excel",
    "template",
    "opening entry",
    "cash and bank",
    "setup step",
  ]
title_ar: "نقل الأرصدة السابقة إلى Studafy"
description_ar: "أدخل ما بقي مستحقًا على كل طالب قبل انتقال المدرسة إلى Studafy، وأرصدة الصندوق والبنك التي تبدأ بها."
keywords_ar:
  [
    "الأرصدة الافتتاحية",
    "رصيد افتتاحي",
    "رصيد سابق",
    "ترحيل الأرصدة",
    "الأرصدة القديمة",
    "استيراد الأرصدة",
    "نموذج Excel",
    "القيد الافتتاحي",
    "أرصدة الحسابات",
    "الصندوق والبنك",
    "دليل الإعداد",
  ]
roles: [FINANCE]
action: opening-balances
order: 9
---

# Carry over balances from before Studafy

If the school used another system or paper records before Studafy, two kinds
of balance need to come with it: what each student still owed, and the
balances of the school's accounts (cash, bank and the rest) on the day you
started. Both live on the `Opening balances` page.

## What it is

- **Student balances** are amounts a student owed before Studafy. Each one is
  added to the student's account as a separate charge. Families see it on
  their statement and in the parent app as "Previous balance".
- **Ledger balances** are the school's account balances on the day it started
  using Studafy, entered once as an opening entry. Debits must equal credits.

## Why it matters

Without the student balances, a family that owed money last year looks paid
up, and reminders, the overdue list and the financial hold miss them. Without
the opening entry, the bank, cash and other balances in the reports start
from zero.

In the setup guide, the step **Carry over balances from before Studafy**
shows `Done` once student balances were added (by import or by hand) or the
opening entry was posted. A brand-new school with nothing to carry over can
click `Not needed`.

## How to do it

### Import student balances from Excel

1. On the finance home, under **Families & students**, click
   `Opening balances →`. The `Student balances` tab opens.
2. Click `Download template`. It lists every student with their
   **Admission number** and **Student name**.
3. Fill in the **Amount** each student owed. Leave the others blank. You can
   add a **Description** (up to 140 characters) and the **Original due date**
   (YYYY-MM-DD or DD/MM/YYYY).
4. Click `Upload filled template` and choose the file (.xlsx or .csv).
   Nothing is charged yet.
5. Under **Check the balances**, read the summary and the rows. Each row says
   `Will be added`, `Already added (skipped)` or what is wrong with it.
6. Click `Add` with the number of balances, for example `Add 120 balances`.
   The balances are added in the background; the page shows the progress.

Rows with problems are left out. Fix them in the sheet and upload it again:
rows already added are skipped, so nothing is charged twice. If some rows
fail, click `Retry failed rows`. Earlier uploads are listed under
**Previous imports**.

### Add one student's balance by hand

1. Open the student's finance page, for example with **Find a student** on the
   finance home.
2. Click `Add opening balance`.
3. Enter the **Amount**, and optionally a **Description** and the
   **Original due date**, then click `Add balance`.

### Enter the cash and bank balances

1. On `Opening balances`, open the `Ledger balances` tab.
2. For each line, choose the **Account** and enter its **Debit** or
   **Credit** balance on the day you started. Click `Add a line` for more
   accounts.
3. Check **Total debit**, **Total credit** and **Difference**. The entry can
   be posted only when the difference is zero.
4. Optionally set the **Opening date** (blank means today; it must fall in one
   of the school's financial years) and a **Note**.
5. Click `Post opening entry`.

It is posted once. The page then shows `Opening entry posted` with the date,
total and document number.

## Common mistakes

- **Typing the student's name differently.** The admission number decides who
  is charged. A row whose name does not match that number is flagged, so check
  it before confirming.
- **Entering a credit for a family that paid in advance.** Amounts must be
  above zero. Opening balances are for money owed to the school only.
- **Posting the opening entry with the wrong figures.** Ask your accountant
  for the balances first. To correct a posted entry, click
  `Reverse opening entry`, give the reason, then post a corrected one. Every
  account's balance changes when you reverse it.
- **Expecting the opening entry to bill families.** It only sets the
  school's account balances. What each student owes comes from the student
  balances.
