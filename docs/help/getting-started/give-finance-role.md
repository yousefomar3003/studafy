---
title: "Give the finance role to whoever does the finance"
description: "Invite your finance officer with the Finance role so they get the finance checklist, or mark the step not needed if you do the finance yourself."
keywords:
  [
    "finance role",
    "finance officer",
    "accountant",
    "invite",
    "invitation",
    "staff accounts",
    "fees",
    "invoices",
    "resend invitation",
    "not needed",
    "setup guide",
  ]
title_ar: "منح دور المالية لمن يتولى الشؤون المالية"
description_ar: "ادعُ المسؤول المالي بدور الشؤون المالية لتظهر له قائمة إعداد المالية، أو اجعل الخطوة غير مطلوبة إذا كنت تتولى المالية بنفسك."
keywords_ar:
  [
    "دور المالية",
    "الشؤون المالية",
    "المسؤول المالي",
    "المحاسب",
    "دعوة",
    "دعوة موظف",
    "حسابات الموظفين",
    "الرسوم",
    "الفواتير",
    "إعادة إرسال الدعوة",
    "دليل الإعداد",
  ]
roles: [ORG_ADMIN]
action: invite-staff
order: 11
---

# Give the finance role to whoever does the finance

The finance officer runs the school's fees, invoices, payments, bank accounts
and payroll. You give them the `Finance` role by inviting them from
`Staff accounts`. This is an optional step of the school admin's
`Setup guide`: if you do the finance yourself, mark it not needed.

## What it is

- `Staff accounts` is where you invite admins, principals and finance staff.
  You enter their email address and a role, and Studafy emails them an
  invitation link.
- They open the link and sign in with their Google or Microsoft (Outlook)
  account, using exactly the email address you invited. There is no password
  to set.
- Once they have signed in, their account has the `Finance` role and they get
  their own finance checklist under `Setup guide`: tuition fees, a payment
  schedule, discounts, Student AI billing, balances carried over from before
  Studafy, the first invoices, the school's bank accounts, payroll and the
  year's budget.

## Why it matters

- Fees, invoices, payments, banking and payroll are the finance officer's
  work, and their checklist walks them through it. See
  [Set up the fee structure](/help/fee-structure) for their first step and
  [Finance workflows](/help/workflows) for the whole cycle.
- The step counts as done when someone who has signed in holds the `Finance`
  role. Sending the invitation is not enough: the step stays `To do` while the
  invitation shows `Waiting for sign-in`.
- If you do the finance yourself, mark the step as not needed. As school admin
  you can already open the finance pages, from `Finance` in the sidebar or the
  search bar, but the finance checklist only shows to someone with the
  `Finance` role.
- Some money rules stay with you whoever holds the `Finance` role: VAT, late
  fees, the financial hold and e-invoicing, and approving refunds and
  scholarships.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Give the finance role to whoever does the finance**. You can also click
   `Staff accounts` in the sidebar.
2. Under **Invite an admin, principal or finance staff member**, type the
   person's **Email**.
3. Under **Role**, pick `Finance`. The list starts on `Principal`, so change
   it.
4. Click `Send invitation`. The page shows `Invitation sent to` and the
   address, and the invitation appears in the table as `Waiting for sign-in`.
5. Ask the person to open the email, click the link, and choose
   `Continue with Google` or `Continue with Microsoft` with that same email
   address.
6. When they have signed in, the invitation shows `Active`. Go back to
   `Setup guide`: the step shows `Done`.

If you do the finance yourself and the school has no separate finance
officer, click `Not needed` next to the step in `Setup guide` instead. Click
`Undo` to put it back on the list.

## Common mistakes

- **Leaving the role on `Principal`.** The person then gets the principal's
  access instead of finance. Check **Role** before you click
  `Send invitation`.
- **Expecting the step to tick when you send the invitation.** It ticks only
  after the person signs in. Until then the invitation shows
  `Waiting for sign-in`.
- **Waiting too long.** The link works for 7 days, then the invitation shows
  `Expired`. Click `Resend` on its row: the old link stops working and a new
  one is emailed.
- **Signing in with a different account.** The person must sign in with
  exactly the email address you invited, for example their school address
  rather than a personal Gmail.
- **A typo in the address.** If the invitation is still `Waiting for sign-in`,
  click `Revoke` on its row so the link stops working, then invite the right
  address.
- **Inviting the same person twice.** While an invitation for that address and
  role is still waiting, a second one is refused with
  `Couldn't send the invitation.` Click `Resend` on the existing row instead.
