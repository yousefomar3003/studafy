---
title: "Charge late fees"
description: "Set the school's late fee rule, keep some students or families out of it, and waive a late fee that should not stand."
keywords:
  [
    "late fee",
    "late fees",
    "late payment",
    "penalty",
    "overdue",
    "grace days",
    "waive",
    "waiver",
    "exclude",
    "exclusions",
    "setup step",
  ]
title_ar: "فرض غرامات التأخير"
description_ar: "حدّد قاعدة غرامة التأخير في المدرسة، واستثنِ منها طلابًا أو عائلات، وأعفِ من أي غرامة لا ينبغي أن تبقى."
keywords_ar:
  [
    "غرامة التأخير",
    "غرامات التأخير",
    "تأخر السداد",
    "غرامة",
    "المتأخرات",
    "أيام السماح",
    "إعفاء",
    "استثناء",
    "الرسوم المتأخرة",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN, FINANCE]
action: late-fee-settings
order: 16
---

# Charge late fees

A late fee is charged on an invoice or plan instalment still owed after its
due date. The school admin sets the rule; finance staff decide who is never
charged and waive a late fee when there is a good reason. Late fees are off
until the school admin turns them on.

## What it is

- The **Late fee rule** says how much is charged, after how many days, how
  often and up to what cap.
- A check runs every night. Each late fee is its own invoice on the student's
  account, named "Late fee / غرامة تأخير", and is never charged twice for the
  same invoice and period.
- Turning late fees on does not charge past months.

## Why it matters

Families see the late fee in the parent app with their other invoices, so the
rule should match what the school has told parents. In the setup guide, the
school admin's step **Decide on late fees** shows `Done` once the rule is
saved, on or off: either way the school has decided.

## How to do it

### Set the rule (school admin)

1. In the setup guide, click `Open` next to **Decide on late fees**, or search
   for `Late fee settings`. (Your finance home is view only; finance staff
   find `Late fees` on theirs, under **Settings**.)
2. Tick **Charge late fees**.
3. Under **Late fee**, choose `A fixed amount` per late invoice or instalment,
   or `A percentage of what is overdue`.
4. Check the **Currency**. Only invoices in this currency are charged.
5. Set the **Grace days**: the days after the due date before a fee is
   charged.
6. Under **How often**, choose `Once per late invoice or instalment` or
   `Every month while still owed`.
7. Optionally set **Most per invoice**, the most late fees one invoice can
   collect in total.
8. Click `Save`.

To decide against late fees, leave **Charge late fees** unticked and click
`Save`.

### See tonight's charges

Click `Tonight's charges and the late fees report`. **Tonight's charges**
lists what the next nightly check will charge and which late items are
skipped, for example because they are excluded or the cap is reached. While
late fees are off, it shows what would be charged if they were on.

**Late fees charged** lists every late fee with its status, `Charged` or
`Waived`, and the totals still owed.

### Keep someone out of late fees (finance)

Under **Never charged a late fee** on the settings page:

1. Choose **Exclude**: `Student` or `Family`, and pick who.
2. Add a **Reason**, for example "Staff child" or "Agreed payment plan".
3. Click `Exclude`.

To charge them again, click `Remove` on their row and confirm with
`Charge again`. They are charged from tonight's check.

### Waive a late fee (finance)

1. On the late fees report, find the fee and click `Waive`.
2. Enter the **Reason**, then click `Waive the late fee`.

A credit note cancels what the family still owed on that late fee. The waiver
and its reason are recorded.

## Common mistakes

- **Expecting old overdue invoices to be charged at once.** The rule applies
  from the night it is turned on; it does not go back.
- **A rule in a different currency.** Invoices in another currency are
  skipped. The preview lists them as skipped.
- **Waiving instead of excluding.** If a family should never pay late fees,
  exclude them. A waiver cancels one fee only.
