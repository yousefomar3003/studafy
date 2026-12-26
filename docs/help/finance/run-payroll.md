---
title: "Pay staff each month"
description: "Prepare a payroll month, add bonuses and absences, approve it, mark it paid, and download the bank and social security files."
keywords:
  [
    "run payroll",
    "payroll month",
    "pay salaries",
    "prepare payroll",
    "approve payroll",
    "mark as paid",
    "payslips",
    "bonus",
    "overtime",
    "absence",
    "bank transfer file",
    "social security report",
  ]
title_ar: "دفع رواتب الموظفين كل شهر"
description_ar: "جهّز شهر الرواتب، وأضف المكافآت والغياب، واعتمده، وسجّله مدفوعًا، ونزّل ملف التحويل البنكي وتقرير الضمان الاجتماعي."
keywords_ar:
  [
    "دفع الرواتب",
    "شهر الرواتب",
    "تجهيز الرواتب",
    "اعتماد الرواتب",
    "تسجيل كمدفوع",
    "قسائم الرواتب",
    "مكافأة",
    "عمل إضافي",
    "غياب",
    "ملف التحويل البنكي",
    "تقرير الضمان الاجتماعي",
  ]
roles: [FINANCE, ORG_ADMIN]
action: payroll
order: 14
---

# Pay staff each month

Each month goes through three states: `Draft` while you check it, `Approved`
once the salaries are recorded in the school's books, and `Paid` once the
money has left the bank. Set up payroll first (see
[Set up payroll](/help/payroll-setup)).

## Prepare the month

1. On the finance home, under **Payroll**, click `Payroll →`. The school
   admin's finance home is view only, so they search for `Payroll` instead.
2. Under **Prepare a month**, choose the **Month**.
3. Click `Prepare payroll`.

Each person's salary in effect at the month's end is used. People who joined
or left during the month are paid for their days only. The month opens as a
`Draft`: nothing is in the books and staff cannot see it yet.

## Check and adjust

The page lists **Staff this month** with each person's gross pay, deductions
and net pay.

1. Click `Edit` on a person's row.
2. Change **Days paid** if they should be paid for fewer days. Leave it empty
   to use the days from their start and leaving dates.
3. Under **This month only**, click `Add an amount` for a one-off: a
   `Bonus`, `Overtime` or `Other addition` is added; an `Absence`, a
   `Salary advance recovery` or an `Other deduction` is taken off.
4. Click `Save`. The person's pay is worked out again.

After changing someone's salary on their staff page, click `Recalculate` so
the draft uses it. To start over, click `Cancel this month`, then prepare it
again.

## Approve

1. Check the totals and the **Ledger entry** at the bottom, which shows what
   approving records in the books.
2. Click `Approve`, then `Approve` again to confirm.

The salaries owed to staff and the school's contributions are recorded in the
books. If you find a mistake, click `Unapprove`: the record is cancelled and
the month goes back to draft.

## Pay and mark as paid

1. Under **Downloads**, click `Bank transfer file (Excel)` and send the
   transfer through your bank.
2. When the money has left the bank, click `Mark as paid`.
3. Enter **Paid on**, choose **Paid from** and enter the
   **Transfer reference** printed on the bank statement. It helps match the
   payment when you reconcile.
4. Click `Mark as paid`.

## Payslips and files

Under **Downloads**:

- `Payroll register (Excel)`: everyone's pay, line by line.
- `Bank transfer file (Excel)`: each person's bank, IBAN and net pay.
- `Social security report (Excel)`: each person's insurable salary and the
  employee and employer shares.
- `Print all payslips`: one payslip per person, ready to print.

Click `Payslip` on a row for one person's payslip. Whether staff also see
their payslip in Studafy depends on the payslip settings; the page says when
they will. See [See your payslips](/help/my-payslips). Staff without a
Studafy account never see theirs in the app: their row says
`No account: print the payslip`, so print it and hand it to them.

## Common mistakes

- **Marking the month paid before the transfer left the bank.** Mark it paid
  on the day the money left, with the bank's reference.
- **Editing a salary after approving.** An approved month does not change.
  Unapprove it, then click `Recalculate`, or add the difference to next month
  under **This month only**.
- **Preparing a month twice.** Each month has one payroll. Open the existing
  one from **Payroll months** instead.
