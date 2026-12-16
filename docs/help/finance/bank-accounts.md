---
title: "Add bank accounts and reconcile statements"
description: "Add the school's bank accounts, import each month's statement and match it against the payments and expenses in the books."
keywords:
  [
    "bank accounts",
    "bank account",
    "bank statement",
    "import statement",
    "reconcile",
    "reconciliation",
    "match",
    "undo match",
    "bank charges",
    "cheque",
    "transfer",
    "iban",
    "setup step",
  ]
title_ar: "إضافة الحسابات البنكية ومطابقة الكشوف"
description_ar: "أضف حسابات المدرسة البنكية، واستورد كشف كل شهر، وطابقه مع الدفعات والمصروفات المسجلة في الدفاتر."
keywords_ar:
  [
    "الحسابات البنكية",
    "حساب بنكي",
    "كشف حساب",
    "استيراد كشف",
    "مطابقة",
    "المطابقة البنكية",
    "إلغاء المطابقة",
    "عمولات بنكية",
    "شيك",
    "حوالة",
    "آيبان",
    "دليل الإعداد",
  ]
roles: [FINANCE]
action: reconcile-bank
order: 10
---

# Add bank accounts and reconcile statements

`Bank accounts` holds the school's bank accounts. Each month you import the
bank's statement and match its lines to the payments and expenses recorded in
Studafy, so you know what really arrived and what really left.

## What it is

- A **bank account** has a **Bank**, an **Account name**, an
  **Account number**, an optional **IBAN** and a **Currency**. Each one has
  its own account in the school's books, shown as its **Ledger**.
- **Where fee payments go** decides which bank account receives fee payments
  recorded by transfer, cheque, card or bank draft.
- **Reconciling** means matching each statement line to the entry in the
  books it belongs to.

## Why it matters

A transfer a parent says they made is only real once it is on the statement.
Reconciling shows payments recorded but not yet received, bank charges and
interest nobody recorded, and the difference between the statement and the
books.

In the setup guide, the step **Add the school's bank accounts** shows `Done`
once the school has at least one bank account.

## How to do it

### Add a bank account

1. On the finance home, under **Money in & out**, click `Bank accounts →`.
2. Click `Add bank account`.
3. Enter the **Bank**, the **Account name** (how the school calls it, for
   example Fees account) and the **Account number**. Add the **IBAN** if you
   have it; it is checked before saving.
4. Leave **Currency** blank for the school's currency.
5. Leave **Ledger** on `Create a new ledger for this account`, unless your
   accountant tells you the books already have an account for it.
6. Click `Add account`.

Then, under **Where fee payments go**, pick the account for each payment
method. A change applies to payments recorded after it.

### Import a statement

1. Download the statement from online banking as Excel (.xlsx) or CSV.
2. On `Bank accounts`, click `Import statement` on the account's row, and
   choose the file under **Upload a statement**.
3. Under **Which column is which**, check the date, description, reference and
   amount columns, how dates are written and the decimal separator. Studafy
   guesses them the first time and remembers them for next time.
4. Click `Preview`. Fix anything listed as a problem, in the file or the
   columns, and preview again.
5. Click `Import new lines`. Lines imported before are recognised and
   skipped, so overlapping statements are safe.
6. Click `Reconcile now`.

### Match the statement lines

The `Reconcile` page shows the **Balances** at the top: the balance in the
books, what is not on the statement yet, and the **Difference**.

1. Under **Suggested matches**, Studafy pairs lines with the same amount
   dated within three days; a matching cheque or transfer number makes a
   suggestion stronger. Untick any you are not sure of, then click
   `Confirm selected`.
2. Under **Statement lines to reconcile**, click `Match…` on a line, tick the
   entries it covers and click `Confirm match`.
3. For a line nothing in the books covers, such as bank charges or interest,
   click `Post entry…`, choose **What is it?** and the account, then click
   `Post and match`.

When the statement agrees with the books, the page says so.

### Undo a match

Under **Matched statement lines**, click `Undo match` on the line, then
`Undo match` again to confirm. The line and its entries go back to the lists
to reconcile. An entry posted for the line stays in the books.

## Common mistakes

- **Importing a PDF.** Only Excel or CSV can be read. Most banks offer one of
  them next to the PDF download.
- **A file with more than 5,000 rows.** Split it by month and import each
  part.
- **Confirming every suggestion without looking.** A suggestion is a guess
  from the amount and date. Two families paying the same amount on the same
  day can swap; check the reference.
- **Expecting reconciling to record a payment.** Matching only links what is
  already in the books. Record a family's payment first, then match it.
