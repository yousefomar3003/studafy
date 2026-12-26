---
title: "Student and parent records"
description: "Build your school's record forms, fill in records for students and parents, handle sensitive information, and track what is missing."
keywords:
  [
    "records",
    "student record",
    "parent record",
    "template",
    "publish",
    "documents",
    "sensitive",
    "passport",
    "national id",
    "medical",
    "missing information",
    "import",
    "staff record",
    "class record",
    "qualification",
  ]
title_ar: "سجلات الطلاب وأولياء الأمور"
description_ar: "أنشئ نماذج سجلات مدرستك، واملأ سجلات الطلاب وأولياء الأمور، وتعامل مع البيانات الحساسة، وتابع المعلومات الناقصة."
keywords_ar:
  [
    "سجلات",
    "سجل الطالب",
    "سجل ولي الأمر",
    "نموذج",
    "نشر النموذج",
    "مستندات",
    "وثائق",
    "بيانات حساسة",
    "جواز السفر",
    "الهوية الوطنية",
    "ملف طبي",
    "معلومات ناقصة",
    "استيراد",
    "سجل الموظف",
    "سجل الشعبة",
  ]
roles: [ORG_ADMIN, PRINCIPAL]
order: 2
---

# Student and parent records

Every school collects different information about its students and their
parents: a birth certificate, a vaccination record, a bus stop, emergency
contacts, a passport number. You decide what to collect by building record
forms: one for students, one for parents, and, if you want them, one for staff
and one for classes. School staff fill the records in. Parents never enter
anything.

School admins and principals can do everything on this page. A principal works
on records of people who already exist and does not create students or users.

## Build the forms

On your `Home` page, click `School settings →`, then `Edit the record forms`
in the **School records** card. You can also click `School records` on your
`Home` page, or, as a principal, open Principal → `School records`. Pick the
`Student record`, `Parent record`, `Staff record` or `Class record` tab.

1. Click `Add field`. Pick its **Type**: `Short text`, `Long text`, `Number`,
   `Date`, `One choice`, `Several choices`, `Yes or no`, `Phone`, `Email` or
   `Document`. Enter **Label (English)** and **Label (Arabic)** (both are
   required), and optional help text in each language. A choice field needs at
   least one choice, each with a value and both labels; click `Add a choice`
   for each one. A document field can also have an expiry date: tick
   `Has an expiry date`.
2. Choose **Who can see it**. It starts at `Leadership only` (the school admin
   and the principal). You can widen it to `Finance and leadership`, then
   `Teachers, finance and leadership`, then
   `Parents, teachers, finance and leadership`. Each level includes the ones
   before it.
3. Tick **Required** if you want the field to show up on the missing-information
   list when it is empty. Required never stops you saving a record, creating a
   student, enrolling them or billing them.
4. Click `Add field` in the window to save it to the draft. Use the buttons on
   each field's row to move it up or down, edit it or archive it.
5. Under **Preview**, click `English` or `العربية` to check the form in each
   language.
6. Click `Publish`. Your edits stay a draft, marked `Unpublished changes`, until
   you publish. The button is greyed out while there is nothing new to publish.

Until a form is published, staff cannot fill that record in. The setup guide's
**Choose what you keep on students and parents** step is done once any one of
the four forms has been published.

Publishing creates a new version. Changing a field later never rewrites
answers already given. Archiving a field takes it off the form at the next
publish but keeps its answers, which leadership can still see. To bring it
back, click its restore button under the archived fields. You cannot change a published field's type:
archive it and add a new one instead.

## Sensitive information

Tick **Sensitive** for anything like an ID or passport number, a medical note
or a diagnosis. When a label looks like one, Studafy marks the field
`Looks sensitive` and offers `Mark as sensitive`. A sensitive field:

- is encrypted, and shows masked everywhere (for example `•••• 1234`);
- is never shown to finance, teachers or parents, whatever **Who can see it**
  says;
- needs an extra step to see in full: click `Reveal`. The value shows for 30
  seconds, and every reveal is recorded with who looked, when, and at which
  field;
- is deleted 12 months after the person leaves the school, or after the
  number of months you enter in **Delete after (months)** (1 to 120). For a
  parent, the clock starts when their last child leaves.

Once published as sensitive, a field stays sensitive. A class form has no
sensitive fields.

## Fill in a record

Open a student and choose the `Records` tab, then click `Edit record`, change
the answers and click `Save record`. To open a parent's record, click
`Records` next to the parent on the student's `Guardians` tab. Principals can
also click a student in Principal → `Students`.

For a document field, click `Upload file` and choose a PDF or an image, save an
expiry date if the field has one, and click `Mark verified` once you have
checked it. Sensitive documents open through a link that lasts one minute, and
every download is recorded.

You can also fill in the form while creating a student, or a user with the
Parent role, in the optional `Records (optional)` section. Upload document
files on the `Records` tab afterwards.

## Missing information

`Missing information` (on the admin home, and in the principal portal) lists
current students, parents, staff and classes with an empty required field or
document, and documents that have expired or expire within 30 days. Pick a tab,
search by name, filter by issue under **Show**, and open a row to complete that
record. Your dashboard shows the counts.

## Staff and class records

The same forms work for your staff and your classes: a teacher's qualifications
or contract type, a class's homeroom notes or bus group. Open the
`Staff record` or `Class record` tab next to the student and parent ones.

- **Staff records** are kept by the school admin, who fills them in and reveals
  sensitive fields such as a salary or a national ID. A principal sees only the
  fields that are not sensitive. Each member of staff can see their own record's
  fields that are not sensitive, under Account → **My staff record** on the
  web or Profile → **My staff record** in the app. Open someone's record from
  `Teachers` or `Users` (`Staff record`). A staff field is always
  `Leadership only`.
- **Class records** are filled in by whoever manages the classes. A class's own
  teachers see the fields you set to `Teachers, finance and leadership`. Open
  one from `Classes` (`Record`); admins reach it from `Classes →` on their
  `Home` page.
- When you import users, teachers or classes from a file, any column Studafy
  does not know can be kept as a record field afterwards: choose
  `Keep as a record field`, check the preview, and confirm. Only the rows that
  import created are written.

## Importing records from a CSV

When you import students from a CSV file, the student form's fields appear as
extra columns you can map. A document field cannot be imported: upload its
files on the `Records` tab. A blank cell never clears an answer already on
file. Sensitive columns show masked in the preview.

A parent email that already belongs to an account is never matched. The student
is imported without a parent link, and the preview tells you so. Link the
parent yourself from the student's `Guardians` tab or from the `Needs linking`
tab of the finance page **Families & students**.
Brothers and sisters in the same file who share a new parent email get one new
parent account between them. A student email that already belongs to another
account, such as the parent's, is refused and that row is skipped. See
[Import students from a CSV file](/help/import-students) for the other
columns.
