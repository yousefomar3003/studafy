---
title: "Decide on VAT"
description: "Save whether your school charges sales tax (VAT) on fees, at what rate and on which fees, even if the answer is no."
keywords:
  [
    "vat",
    "sales tax",
    "general sales tax",
    "tax rate",
    "tax account",
    "tax registration number",
    "exempt fees",
    "tax inclusive",
    "jofotara",
    "setup guide",
  ]
title_ar: "تحديد ضريبة المبيعات على الرسوم"
description_ar: "احفظ هل تفرض مدرستك ضريبة المبيعات (القيمة المضافة) على الرسوم، وبأي نسبة، وعلى أي رسوم، حتى لو كان الجواب لا."
keywords_ar:
  [
    "ضريبة القيمة المضافة",
    "ضريبة المبيعات",
    "الضريبة العامة على المبيعات",
    "نسبة الضريبة",
    "حساب الضريبة",
    "الرقم الضريبي",
    "الرسوم المعفاة",
    "شاملة الضريبة",
    "جو فوترة",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN, FINANCE]
action: tax-settings
order: 6
---

# Decide on VAT

The `Sales tax (VAT)` page says whether your school's invoices carry sales
tax, at what rate, and which fees are exempt. Tax is off until the school turns
it on. Saving the page records your decision, on or off. It is a step of the
school admin's `Setup guide`, in **Fee rules and add-ons**.

## What it is

- `Charge tax on new invoices` turns tax on. With it off, invoices carry no
  tax.
- With tax on, the page needs a **Rate** above 0 and the **Tax account** the
  tax posts to in the school's books, for example VAT 5% - SCH.
- **Tax name on invoices** defaults to VAT. **Tax registration number** prints
  on invoices and receipts.
- **Exempt fee categories** lists fees the rate does not apply to, one per
  line, named exactly as in your accounts.
- `Fee amounts already include tax` is for fees quoted with the tax in them.
- Only a school admin can change these settings. Finance staff can open the
  page and read them.

## Why it matters

- The finance officer's first invoices wait for this step, so the tax on them
  is right from the start.
- In Jordan, connecting to JoFotara comes next and follows this setting:
  with tax on, invoices are reported on the general sales tax track; with tax
  off, on the income track. See
  [Connect to JoFotara e-invoicing](/help/einvoicing-jofotara).
- The step counts as done once the page has been saved, on or off. If your
  school charges no tax, save it with tax off: that is the right way to finish
  the step.
- Whether your fees are taxable depends on your country and the fee. Check with
  your accountant before you turn tax on.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Decide on VAT**. You can also search for `Sales tax (VAT) settings`.
   Your finance home is view only, so the page is not linked there for you;
   finance staff find it on their finance home, under **Settings**.
2. If your school charges no tax, leave `Charge tax on new invoices` unticked,
   click `Save tax settings` and skip to step 7.
3. To charge tax, tick `Charge tax on new invoices`.
4. Enter the **Rate**, between 0 and 100, and the **Tax account**.
5. Check the **Tax name on invoices** and enter your
   **Tax registration number**.
6. List any **Exempt fee categories**, tick
   `Fee amounts already include tax` if your fees include the tax, and click
   `Save tax settings`.
7. The page shows `Tax settings saved`. Go back to `Setup guide`: the step
   shows `Done`.

For more on the fields and on billing in instalments, see
[Set up payment plans and VAT](/help/payment-plans-and-vat).

## Common mistakes

- **Marking the step not needed instead of saving.** `Not needed` takes the
  step off your list without recording the school's decision. Saving with tax
  off records it and finishes the step.
- **Turning tax on without a rate or account.** `Save tax settings` stays
  disabled and the page shows
  `Turning tax on needs a rate above 0 and the tax account.`
- **A rate outside 0 to 100.** The page shows
  `Enter a rate between 0 and 100.`
- **Expecting issued invoices to change.** The settings apply to invoices
  generated from now on. Correct an issued invoice with a credit note.
- **Misspelling an exempt fee category.** A line that doesn't match the fee's
  name exactly is taxed. Copy the names from your accounts.
- **Finance staff trying to save.** The fields are read-only for them and the
  page shows `Only a school admin can change these settings.`
