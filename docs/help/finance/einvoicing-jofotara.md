---
title: "Connect to JoFotara e-invoicing"
description: "For schools in Jordan, send every invoice and credit note to the national e-invoicing system, test it with a dry run, go live and resend failed e-invoices."
keywords:
  [
    "jofotara",
    "e-invoicing",
    "e-invoice",
    "electronic invoice",
    "government e-invoicing",
    "tax authority",
    "istd",
    "jordan",
    "qr code",
    "dry run",
    "client id",
    "secret key",
    "setup step",
  ]
title_ar: "الربط مع نظام الفوترة الإلكترونية جو فوترة"
description_ar: "للمدارس في الأردن، أرسل كل فاتورة وإشعار دائن إلى نظام الفوترة الوطني، وجرّبه بتشغيل تجريبي، ثم فعّله وأعد إرسال الفواتير الفاشلة."
keywords_ar:
  [
    "جو فوترة",
    "الفوترة الإلكترونية",
    "فاتورة إلكترونية",
    "نظام الفوترة الوطني",
    "دائرة ضريبة الدخل والمبيعات",
    "الأردن",
    "رمز QR",
    "تشغيل تجريبي",
    "الرقم الضريبي",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN, FINANCE]
action: einvoicing-settings
order: 18
---

# Connect to JoFotara e-invoicing

Schools in Jordan must report their invoices to the national e-invoicing
system, JoFotara. Once connected, Studafy sends every invoice and credit note
for you and prints JoFotara's QR code on it. The school admin sets it up;
finance staff watch for failures.

## What it is

- **Dry run** builds and checks every invoice without sending it. Use it to
  test.
- **Production** sends real fiscal invoices. JoFotara has no test system:
  every invoice it accepts in production is real and can only be reversed by
  a credit note.
- Invoices dated from the day you turn it on are sent. Earlier invoices are
  not.

## Why it matters

The school admin's setup guide step **Connect to JoFotara** applies to
schools in Jordan only, and comes after **Decide on VAT**. It shows `Done`
once e-invoicing is on in production; a dry run does not count. Turn it on
before the first invoices.

## How to do it

### Connect and test (school admin)

You need the school's details from the JoFotara portal: the tax
identification number, the income source sequence, the registered name and
the API Client-Id and Secret-Key.

1. In the setup guide, click `Open` next to **Connect to JoFotara**, or search
   for `Government e-invoicing settings`. (Your finance home is view only;
   finance staff find `Government e-invoicing` on theirs, under **Settings**.)
2. Under **Taxpayer**, enter the **Tax identification number (TIN)**, the
   **Income source sequence** and the **Registered name**, exactly as in the
   JoFotara portal.
3. Choose the **Invoice type**: `Receivable` for fees invoiced before they
   are paid (most schools), or `Cash` when fees are paid on issue.
4. Choose how **Exempt fee categories are reported**: `Exempt (Z)` or
   `Zero-rated (O)`. Ask your tax adviser if unsure.
5. Under **API credentials**, enter the **Client-Id** and **Secret-Key**. They
   are stored encrypted and never shown again.
6. Tick **Send invoices to JoFotara**, set **Mode** to
   `Dry run (nothing sent)` and click `Save`.
7. Click `Test connection`. It should say JoFotara accepted the credentials.

Whether invoices are reported with or without sales tax follows the school's
VAT setting, shown on the page.

### Go live (school admin)

1. Issue a few invoices in dry run and check them on the e-invoices list: they
   should show `Checked (dry run)`.
2. Back on `Government e-invoicing`, set **Mode** to
   `Production (real fiscal invoices)` and click `Save`.

From then on each new invoice shows its JoFotara status, the government
reference and the QR code on the invoice page.

### Resend a failed e-invoice (finance)

1. On the finance home, under **Billing**, click `E-invoices →`.
2. Set the status filter to `Failed`. The **Problem** column says what
   JoFotara rejected.
3. Fix the cause, for example the student's details or a fee category.
4. Click `Send again`. It is sent again within minutes.

## Common mistakes

- **Going straight to production.** Every accepted invoice is real. Test with
  a dry run first.
- **Test connection is greyed out.** Save the Client-Id and Secret-Key first;
  the test uses the stored ones.
- **Expecting a cancelled invoice to disappear from JoFotara.** An accepted
  invoice can only be reversed by a credit note, which is reported too.
