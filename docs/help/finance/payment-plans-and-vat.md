---
title: "Set up payment plans and VAT"
description: "Split a fee structure into installments, and charge sales tax (VAT) on new invoices."
keywords:
  [
    "installments",
    "payment plan",
    "instalments",
    "fee schedule",
    "monthly fees",
    "term fees",
    "vat",
    "tax",
    "tax registration number",
    "tax exempt",
  ]
title_ar: "إعداد خطط الدفع وضريبة القيمة المضافة"
description_ar: "قسّم هيكل الرسوم إلى أقساط، وافرض ضريبة القيمة المضافة على الفواتير الجديدة."
keywords_ar:
  [
    "أقساط",
    "خطة دفع",
    "جدولة الرسوم",
    "رسوم شهرية",
    "رسوم فصلية",
    "ضريبة القيمة المضافة",
    "ضريبة",
    "الرقم الضريبي",
    "معفى من الضريبة",
    "نسبة الضريبة",
  ]
roles: [FINANCE, ORG_ADMIN]
action: add-fee-structure
order: 6
---

# Set up payment plans and VAT

## Split fees into installments

A payment plan splits a fee structure into installments, so parents see when
each one is due.

1. Open `Finance`, then click `Fee structures →`.
2. In the list, click the title of the fee structure. It opens with its
   **Payment plan** section.
3. Check that the structure is `Submitted`. A draft shows "Submit this
   structure in ERPNext before scheduling installments." and offers nothing
   else; submit it in ERPNext first.
4. Check that the structure has its student saved. The plan is created only
   for the students saved on the structure, picked in **Student (optional)**
   and saved with `Save students`. Until then the panel shows "Save the
   students this structure is for first."
5. Pick the **Schedule**: `By term` (the default), `Monthly`, `Quarterly` or
   `Yearly`.
6. Enter **Due date 1**. Click `Add a due date` for each further installment,
   up to twelve, or `Remove` to drop one. Each due date can be used once.
7. Click `Create installments`.

ERPNext divides the structure's total over the due dates. The page confirms
how many installments were created and links to `View overdue installments`.
The installments show on each student's account, on the overdue list and on
the dashboard.

The **Student (optional)** field holds one student, so this page creates plans
for structures made for one student. A structure left without a student, for
a whole grade, cannot be split into installments here.

In the setup guide, the step **Create a payment schedule** ticks itself once
any installment or fee schedule exists.

## Charge VAT on fees

Only a school admin can change these settings; finance staff can read them
and see "Only a school admin can change these settings." Whether your fees are
taxable depends on your country and the fee, so check with your accountant
first.

1. Open `Finance`, then under **Settings** click `Sales tax (VAT)`.
2. Tick `Charge tax on new invoices`.
3. Check the **Tax name on invoices**. It defaults to VAT.
4. Enter the **Rate**, between 0 and 100, and the **ERPNext tax account** the
   tax posts to, for example VAT 5% - SCH. Turning tax on needs a rate above 0
   and the account.
5. Enter your **Tax registration number**. It prints on invoices and receipts.
6. List the **Exempt fee categories**, one per line, as named in ERPNext, for
   fees the rate does not apply to.
7. Tick `Fee amounts already include tax` if your fees are quoted with tax in
   them.
8. Click `Save tax settings`.

The rate applies to invoices generated from then on. Invoices already issued
do not change; correct one with a credit note.
