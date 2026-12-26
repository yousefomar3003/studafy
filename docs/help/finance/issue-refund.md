---
title: "Issue a refund"
description: "Request a refund against a paid invoice and have a second person approve it before the credit note is issued."
keywords:
  [
    "refund",
    "issue refund",
    "request refund",
    "approve refund",
    "reject refund",
    "credit note",
    "maker checker",
    "overpayment",
    "withdrawal",
  ]
title_ar: "إصدار استرداد"
description_ar: "اطلب استرداد مبلغ من فاتورة مدفوعة، ثم يعتمده شخص آخر قبل إصدار إشعار الدائن."
keywords_ar:
  [
    "استرداد",
    "استرجاع مبلغ",
    "طلب استرداد",
    "اعتماد الاسترداد",
    "رفض الاسترداد",
    "إشعار دائن",
    "موافقة",
    "دفعة زائدة",
    "انسحاب طالب",
    "تصحيح خطأ",
  ]
roles: [FINANCE, ORG_ADMIN]
action: issue-refund
order: 4
---

# Issue a refund

Every refund needs two people. One requests it, and a **different** user with
refund approval rights approves it. Only then is the credit note recorded in
the school's books. Finance staff request refunds; the school admin approves or rejects
them.

## Request a refund

1. Open `Finance`, click `Refunds →`, then `Request refund`.
2. Under **Invoice**, search by student name or invoice number and pick the
   invoice. Only issued invoices with a paid amount are listed. The form
   shows what has been paid to date.
3. Pick the **Reason**: `Overpayment`, `Withdrawal`, `Discount adjustment`,
   `Error correction` or `Write-off`. Add **Notes** if they help the approver.
4. Enter the **Amount**. How much you can enter depends on the reason: what was
   paid for an overpayment or withdrawal, the invoice total for a discount
   adjustment or error correction, and what is still owed for a write-off.
5. Click `Review refund`, check the summary, then click `Request refund`.

The refund is now `Pending approval`. Nothing has been paid back yet.

## Approve or reject a refund

The approver opens the **Refunds and corrections** page. The school admin's
finance home is view only and has no link to it, so search for
`Refunds and corrections` (finance staff use `Refunds →` on the finance home).
Refunds waiting for a decision show `Approve` and `Reject` on their row.

- **Approve:** click `Approve`, check the invoice, amount and reason, then
  click `Approve refund`. The refund is recorded in the school's books as a
  credit note. This cannot be undone from Studafy.
- **Reject:** click `Reject`, enter the **Reason** (required), then click
  `Reject`.

You cannot approve or reject a refund you requested yourself: both buttons
are disabled on your own requests.

## Refund statuses

| Status             | Meaning                                            |
| ------------------ | -------------------------------------------------- |
| `Pending approval` | Requested, waiting for a different user to decide. |
| `Being recorded`   | Approved; the credit note is being recorded.       |
| `Completed`        | The credit note is in the school's books.          |
| `Rejected`         | The approver turned it down, with a reason.        |
| `Failed`           | The credit note could not be recorded.             |
