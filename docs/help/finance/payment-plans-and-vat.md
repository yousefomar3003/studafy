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

A payment plan bills a fee structure in installments, so parents see when
each one is due. Each student gets one invoice, split evenly over the due
dates.

1. On the finance home, under **Billing**, click `Fee structures →`.
2. In the list, click the title of the fee structure. It opens with its
   **Payment plan** section.
3. Check that the structure is `Published`. A draft shows "Publish this
   structure before billing it in installments." and offers nothing else;
   publish it first (see [Set up the fee structure](/help/fee-structure)).
4. Check that the structure has its student saved. The plan is created only
   for the students saved on the structure, picked in **Student (optional)**
   and saved with `Save students`. Until then the panel shows "Save the
   students this structure is for first."
5. Enter the **Billing period**. It is shown on the invoices.
6. Enter **Due date 1**. Click `Add a due date` for each further installment,
   or `Remove` to drop one. Each due date can be used once, and none can be
   before today.
7. Click `Bill in installments`.

The page confirms how many students are being billed and links to
`View progress`. The installments show on each student's account, on the
**Overdue** tab of **Families & students** and on the finance home. A student
already billed for this structure and period keeps their invoice.

The **Student (optional)** field holds one student, so this page creates plans
for structures made for one student. A structure left without a student, for
a whole grade, cannot be split into installments here.

The setup guide has no separate step for payment plans. The finance
officer's step **Issue the first invoices, in one payment or instalments**
ticks itself once any invoice is issued this school year, in one payment or in
installments.

## Charge VAT on fees

Only a school admin can change these settings; finance staff can read them
and see "Only a school admin can change these settings." Whether your fees are
taxable depends on your country and the fee, so check with your accountant
first.

1. Open the tax settings. The school admin's finance home is view only, so
   they click `Open` next to **Decide on VAT** in the setup guide, or search
   for `Sales tax (VAT) settings`. Finance staff find `Sales tax (VAT)` on the
   finance home, under **Settings**.
2. Tick `Charge tax on new invoices`.
3. Check the **Tax name on invoices**. It defaults to VAT.
4. Enter the **Rate**, between 0 and 100, and the **Tax account** the tax
   posts to in the school's books, for example VAT 5% - SCH. Turning tax on
   needs a rate above 0 and the account.
5. Enter your **Tax registration number**. It prints on invoices and receipts.
6. List the **Exempt fee categories**, one per line, named exactly as in the
   fee structures, for fees the rate does not apply to.
7. Tick `Fee amounts already include tax` if your fees are quoted with tax in
   them.
8. Click `Save tax settings`.

The rate applies to invoices generated from then on. Invoices already issued
do not change; correct one with a credit note.
