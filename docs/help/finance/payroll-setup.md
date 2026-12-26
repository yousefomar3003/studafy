---
title: "Set up payroll"
description: "Save the payroll settings and social security scheme, add your staff with their salaries, and choose what payslips show."
keywords:
  [
    "payroll",
    "payroll settings",
    "salaries",
    "staff salaries",
    "social security",
    "ssc",
    "gosi",
    "allowances",
    "deductions",
    "income tax",
    "payslip settings",
    "setup step",
  ]
title_ar: "إعداد الرواتب"
description_ar: "احفظ إعدادات الرواتب ونظام الضمان الاجتماعي، وأضف الموظفين ورواتبهم، واختر ما تعرضه قسائم الرواتب."
keywords_ar:
  [
    "الرواتب",
    "إعدادات الرواتب",
    "رواتب الموظفين",
    "الضمان الاجتماعي",
    "التأمينات الاجتماعية",
    "البدلات",
    "الاقتطاعات",
    "ضريبة الدخل",
    "قسيمة الراتب",
    "إعدادات القسائم",
    "دليل الإعداد",
  ]
roles: [FINANCE, ORG_ADMIN]
action: payroll-settings
order: 13
---

# Set up payroll

Studafy can pay your staff once a month: it works out each person's pay,
records the salaries in the school's books and gives each person a payslip.
Before the first month you save the payroll settings and add your staff with
their salaries. Finance staff and the school admin can do this; the principal
cannot see salaries.

## What it is

- **Payroll settings** hold the currency salaries are paid in, the social
  security scheme deducted from pay and the account salaries are paid from.
- **Staff and salaries** lists who is paid, their bank details and their
  salary. A salary change is kept with the date it applies from.
- **Payslips** decides when staff see their payslip in Studafy and what a
  printed payslip shows.

## Why it matters

Until the settings are saved, no social security is deducted. A payroll month
is prepared only for the people on the staff list, from the salary in effect
at the month's end.

In the setup guide, the step **Set up payroll** shows `Done` once the
settings were saved and someone on payroll has a salary, or a payroll month
was approved. If salaries are paid outside Studafy, click `Not needed`.

## How to do it

### Save the payroll settings

1. On the finance home, under **Settings**, click `Payroll settings`. The
   school admin's finance home is view only, so they search for
   `Payroll settings` instead.
2. Enter the **Payroll currency**, for example JOD. It must match the
   school's books.
3. Choose the **Social security scheme**:
   - `Jordan Social Security (7.5% employee, 14.25% employer)`
   - `Saudi GOSI (depends on nationality)`: fill in each person's nationality.
   - `Custom`, to enter your own rows, or `None`.
4. Check the **Contribution rows** the scheme fills in: the names in English
   and Arabic, the **Employee rate**, the **Employer rate**, the
   **Monthly ceiling** and who each row **Applies to**. The presets are a
   starting point: check the rates and ceilings with the social security
   authority before paying salaries.
5. Optionally choose **Pay salaries from**, the bank account suggested when
   you mark a month paid.
6. Click `Save settings`.

Under **Ledger accounts**, every account should show `Ready`. If one shows
`Missing`, ask Studafy support to finish setting up payroll before you
approve a month.

Income tax is not calculated for you. Enter each person's monthly income tax
on their salary, and check the amounts with your tax adviser.

### Add your staff

Staff who use Studafy are chosen from their staff account; invite new ones
from `Staff accounts` first. Staff who never use Studafy, such as bus drivers,
cleaners, guards and nannies, need no account: see **Staff without an
account** below.

1. Open `Staff salaries` from the finance home, or `Staff and salaries` from
   the payroll pages. The school admin can search for `Staff and salaries`.
2. Click `Add a staff member` and choose the **Staff member**.
3. Fill in their details: **Employee number**, **Nationality** (a two-letter
   code such as JO or SA), **Bank**, **IBAN** and **Start date**.
4. Enter the **Monthly basic salary** and the date it **Applies from**.
5. Click `Add an allowance` for housing, transport or other allowances, each
   as an amount or a percent of the basic salary. Click `Add a deduction` for
   anything taken off every month, such as a loan repayment.
6. Enter the **Monthly income tax**, if any.
7. Click `Add to payroll`.

### Staff without an account

1. Click `Add staff without an account`.
2. Enter the **Name in English**, the **Name in Arabic**, or both, and
   optionally the **Job title**, **National ID or residence number**,
   **Phone** and **Email**.
3. Fill in the rest as above, from **Employee number** to the salary, and
   click `Add to payroll`.

They are paid in every month like everyone else. They cannot sign in, so they
never see a payslip in Studafy: print theirs from the payroll month, where
their row says `No account: print the payslip`. An Arabic payslip shows their
Arabic name, and so do the payroll pages when Studafy is in Arabic; without
an Arabic name, the English one is shown. The list marks them `No account`.

To give someone a raise, open them from the list, click `Change salary`, enter
the new salary and the date it applies from, and click `Save salary`. Months
already paid keep the old salary; **Salary history** keeps every version.

When someone leaves, set their **Leaving date**: their last month is paid up
to that day. Untick **On payroll** to leave them out of new months.

### Choose what payslips show

On `Payroll settings`, under **Payslips**:

1. Choose when **Staff see their payslip**: once the month is marked paid
   (recommended), once it is approved, or never in Studafy, when finance
   prints and hands them out.
2. Under **The payslip shows**, tick the school's social security
   contribution, the bank and the last four characters of the IBAN, and the
   totals since January.
3. Choose the **Payslip language**: the reader's language, always Arabic,
   always English, or Arabic and English on one page.
4. Optionally add a **Note at the foot of the payslip**, for example whom to
   ask about pay.
5. Click `Save payslip settings`.

These settings apply to every payslip, old and new. The amounts never change.

## Common mistakes

- **Adding staff before saving the settings.** Their first month then has no
  social security deducted. Save the settings first.
- **Leaving nationality empty under Saudi GOSI.** The rates depend on it,
  and a person without one is treated as non-Saudi.
- **Changing a salary with an old "Applies from" date.** Months already paid
  are not changed. Prepare the next month and add the difference as a one-off
  amount instead (see [Pay staff each month](/help/run-payroll)).
- **Inviting a driver or cleaner just to pay them.** They do not need an
  account. Use `Add staff without an account` instead.
