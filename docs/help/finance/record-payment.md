---
title: "Record a payment"
description: "Record a cash, bank transfer or card payment against a family's invoice and get the receipt."
keywords:
  [
    "record payment",
    "payment",
    "pay invoice",
    "cash",
    "bank transfer",
    "card",
    "cheque",
    "receipt",
    "partial payment",
    "reference number",
  ]
title_ar: "تسجيل دفعة"
description_ar: "سجّل دفعة نقدية أو تحويلًا بنكيًا أو دفعة بالبطاقة على فاتورة الأسرة واحصل على الإيصال."
keywords_ar:
  [
    "تسجيل دفعة",
    "دفعة",
    "سداد",
    "سداد فاتورة",
    "نقدًا",
    "كاش",
    "تحويل بنكي",
    "بطاقة",
    "إيصال",
    "دفعة جزئية",
    "رقم المرجع",
  ]
roles: [FINANCE]
action: record-payment
order: 3
---

# Record a payment

Use this for money the school received at the desk or by bank transfer.
Payments are recorded in the school's books, which Studafy runs for you, and
confirmed there.

## Open the payment form

On the finance home, click `Record a payment` under **Quick actions**. You can
also open `Payments →`, then `Record a payment`. To take one payment for
several children, open the family from **Families & students** instead.

## Fill in the payment

1. Under **Invoice**, search by student name or invoice number and pick the
   invoice. Only issued invoices with an outstanding balance are listed.
2. Enter the **Amount**. The form tells you whether it is a full payment or a
   partial payment, and what will remain outstanding. If the amount is more
   than the outstanding balance, lower it: overpayments are refused.
3. Pick the **Payment method**: `Cash`, `Bank transfer`, `Cheque` or
   `Card (external)`.
4. For a bank transfer or card payment, enter the **Reference number** from
   the bank or card terminal (required), and the **Reference date** if you
   have it. For a cheque, enter the **Cheque number** and the **Cheque date**
   written on it, which may be later than today for a post-dated cheque. You
   can also enter the bank it is **Drawn on (bank)**.
5. Optionally set the **Posting date** (defaults to today) and **Remarks**.
6. Click `Record a payment`.

## Get the receipt

The page shows `Payment recorded` with the amount, and the payment's status.
Click `Print receipt` to hand the family a receipt straight away, even while
the payment still shows `Pending`. It stays `Pending` while the school's books
confirm it; the page checks again on its own until it is `Confirmed`.

If the payment is rejected, the status becomes `Failed`. Check the payment
history for the reason before trying again.

Click `Record another payment` for the next one, or `View payment history` to
see all payments.

## Avoid recording it twice

Clicking `Record a payment` twice records the payment only once. If Studafy says
the submission may have already been recorded, check the payment history
before you try again.
