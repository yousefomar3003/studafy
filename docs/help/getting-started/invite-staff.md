---
title: "Invite staff"
description: "Send admins, principals and finance staff an email invitation, and create accounts for teachers and attendance officers."
keywords:
  [
    "invite",
    "invitation",
    "staff",
    "principal",
    "finance",
    "teacher",
    "attendance officer",
    "employee number",
    "setup code",
    "import teachers",
    "resend",
    "revoke",
  ]
title_ar: "دعوة الموظفين"
description_ar: "أرسل دعوة بالبريد الإلكتروني إلى المسؤولين ومدير المدرسة وموظفي المالية، وأنشئ حسابات المعلمين ومسؤولي الحضور."
keywords_ar:
  [
    "دعوة",
    "دعوة موظف",
    "الموظفين",
    "مدير المدرسة",
    "المالية",
    "محاسب",
    "معلم",
    "مسؤول الحضور",
    "حساب جديد",
    "الرقم الوظيفي",
    "رمز الإعداد",
    "استيراد المعلمين",
    "إعادة إرسال الدعوة",
    "إلغاء الدعوة",
  ]
roles: [ORG_ADMIN]
action: invite-staff
order: 3
---

# Invite staff

How a staff member joins depends on their role:

- **Other school admins, principals and finance staff** work in the web portal.
  You send them an email invitation and they sign in with Google or Microsoft.
- **Teachers and attendance officers** use the Studafy mobile app. You create
  their account and hand them their Studafy ID and a one-time setup code. No
  email is needed.

Only the school admin can do either. The setup guide's `Add teachers and staff`
step is done once the school has at least one teacher added as described
below whose employment status is not `Left the school` or `Archived`.

## Invite an admin, principal or finance staff member

1. In the sidebar, open `Staff accounts`.
2. Under **Invite an admin, principal or finance staff member**, enter their
   **Full name** and **Email**, and pick the **Role**: `Principal`, `Finance`
   or `Org admin`.
3. Click `Send invitation`.

Studafy emails them an invitation link. They open it and choose
`Continue with Google` or `Continue with Microsoft`, signing in with exactly the
email address you invited. There is no password to set. The link expires after
7 days.

If they sign in with a different email address, their account is not
activated. Ask them to click `Try a different account` and sign in with the
address you invited; the same link still works.

## Resend or revoke an invitation

The invitations table on the same page shows each invitation's status:
`Waiting for sign-in`, `Active`, `Expired`, or `Revoked`.

- `Resend` (waiting or expired) cancels the old link and emails a new one.
- `Revoke` (waiting only) cancels the invitation, so the link stops working.

## Add a teacher or attendance officer

1. In the sidebar, open `School members` and click `Add member`.
2. Pick the **Role**: `Teacher` or `Attendance officer`.
3. Fill in **Full name**. A teacher also needs an **Employee number**, which
   no other teacher may have. **Email (optional)** can stay empty.
4. Click `Create account`.

Studafy shows their **Username** (their Studafy ID; a teacher's starts with
`TCH-`), their **Setup code** and the date it **Expires**. Give them these
details now: the code is shown only once. They sign in to the mobile app with
the ID and the code, and choose their own password the first time. A code
works for 14 days. Click `Add another` for the next person, or `Done`.

You can also add a teacher on the `Teachers` page: click `Add teacher`, fill
in **Full name** and **Employee number** (both required), and if you like
**Phone (optional)** and **Email (optional)**, then click `Add teacher`. The
teacher is added straight away. No setup code is shown here: they sign in
once you give them their login slip.

If someone forgets their password, or their code expires before they use it,
open `School members`, click `Show teachers` (or `Show attendance officers`),
find them and click `Reset password`. You get a new setup code for them alone.

## Import teachers from a file

The setup guide's `Add teachers and staff` step opens the `Teachers` page. It
lists every teacher's employment record: employee number, employment status,
hire date and end date. Click `Edit` on a row to change them. To add many
teachers at once:

1. On `Teachers`, click `Import file`.
2. Click `Download template` and fill in one row per teacher. Name, Employee
   number and Phone are required; Email, Hire date and Employment status are
   optional. A teacher is `active` unless the file says otherwise. A file can
   hold up to 1,000 rows.
3. Choose the file under **File (Excel or CSV)**, check the summary of valid
   and invalid rows, and click the import button (for example
   `Import 12 rows`).

Imported teachers do not get a setup code yet. Print their login slips from
`Login slips` on your `Home` page (pick `Teachers` under **Slips for**), or click
`Issue codes to teachers not signed up` on `School members` to download their
codes as a file.

## Common mistakes

- **Adding a teacher from `Users`.** A user created with `New user` and the
  `Instructor` role gets no employment record, so they are not listed on
  `Teachers` and the setup step stays open. Add teachers on `School members`
  or on `Teachers` (`Add teacher` or `Import file`).
- **Reusing an employee number.** Each teacher needs their own. A number
  another teacher already has is refused: `Add member` shows
  `Couldn't create the account.`, and an import reports that row as failed.
- **Inviting a teacher from `Staff accounts`.** That page only invites admins,
  principals and finance staff. Teachers are added on `School members`.
- **Losing the setup code.** It cannot be shown again. Use `Reset password` to
  issue a new one.
