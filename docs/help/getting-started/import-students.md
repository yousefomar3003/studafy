---
title: "Import students from a CSV file"
description: "Upload a spreadsheet of students, match its columns, check the preview, and confirm the import."
keywords:
  [
    "import",
    "csv",
    "spreadsheet",
    "excel",
    "bulk",
    "upload students",
    "template",
    "column mapping",
    "error report",
    "parent email",
    "arabic names",
    "grade and section",
    "login slips",
  ]
title_ar: "استيراد الطلاب من ملف CSV"
description_ar: "ارفع جدول بيانات بالطلاب، وطابق أعمدته، وراجع المعاينة، ثم أكّد الاستيراد."
keywords_ar:
  [
    "استيراد",
    "استيراد الطلاب",
    "ملف CSV",
    "جدول بيانات",
    "إكسل",
    "رفع ملف",
    "إضافة جماعية",
    "قالب",
    "مطابقة الأعمدة",
    "تقرير الأخطاء",
    "بريد ولي الأمر",
    "الأسماء بالعربية",
    "الصف والشعبة",
  ]
roles: [ORG_ADMIN]
action: import-students
order: 5
---

# Import students from a CSV file

Nothing is saved until you confirm. Every upload is checked first, and you see
exactly what the import would do before it runs. Only the school admin can
import students.

## Open the import page

From your `Home` page, click `Import data`, then `Import students` on the
**Import students and parents** card. You can also click `Manage students →`,
then `Import CSV`.

## Prepare the file

Click `Download Excel template` for a workbook with the expected columns,
dropdowns for your grades and sections, and instructions inside. You can also
click `CSV template` and fill in a CSV file instead.

- **Required:** Admission number, First name, Last name.
- **Optional:** Student email, Middle name, Preferred name, Date of birth
  (`YYYY-MM-DD`), Status, Grade, Section, Family number, the Arabic names
  (Arabic first name, Arabic father's name, Arabic family name), and up to two
  parents (email, name, relationship and phone for each).
- Nobody needs an email. Students and parents without one sign in with their
  Studafy ID and the one-time code on their login slip.
- A student email must be the student's own. An email that already belongs to
  another account in your school, such as the parent's, skips that row with
  `This email belongs to another account in your school, such as a parent.`
  Give the student their own email or leave it blank.
- Status is one of `applicant`, `enrolled`, `suspended`, `graduated`,
  `withdrawn` or `archived`. A blank status makes a new student enrolled.
- Grade and Section place the student in their class. Spell them as in
  Academics, in English or in Arabic: `Grade 1` or `الصف الأول`, `A` or `أ`.
  Leave Section blank only if the grade has just one section. The school needs
  a current or upcoming school year with these sections.
- A Preferred name that only repeats the student's first, family or full name
  is dropped.
- Parent relationship is one of `mother`, `father`, `guardian`,
  `step_parent`, `grandparent`, `sibling` or `other`. Arabic words such as
  أم or أب work too. A parent needs a name or an email, a relationship and a
  phone number; a row that gives a parent without them is rejected.

Your school's student record fields can be extra columns. Document fields
cannot be imported: upload those files on each student's Records tab.

## Upload and match columns

1. Choose your file under **Student file (Excel or CSV)**.
2. Under **Match your columns**, check which column of your file feeds each
   field. Studafy suggests a match and shows how sure it is. Pick `Not mapped`
   for a field your file does not have.
   - A column headed in Arabic, such as `الاسم الأول`, is matched to the
     English name field. A column that says it holds the Arabic spelling, such
     as `الاسم الأول بالعربية` or `Arabic first name`, is matched to the Arabic
     name field. Check both.
   - Studafy never guesses a student field from a column about a parent,
     guardian, mother, father or emergency contact, such as
     `Parent First Name`. If a student field is left `Not mapped`, choose its
     column yourself.
3. If you change a match, click `Apply mapping` to check the file again. To
   reuse the mapping next time, give it a name under **Save as (optional)**.

## Check the errors

The validation report shows **Rows in file**, **Valid rows** and **Rows with
errors**. Each error gives the line, the field and what is wrong. Click
`Download error report` to fix them in your spreadsheet, then
`Upload a different file`. Rows with errors are never imported.

## Preview the changes

**Preview changes** shows what confirming would do, row by row: new students,
updated students (an admission number that already exists), rows with no
change, rows skipped because of a conflict, new parent accounts, parents to
link by hand, students placed in a class and students not placed. Use
**Show** to filter the rows. A student who is not placed is still imported:
the row says why (for example, no grade of that name has sections this year),
so you can fix the spelling and import again, or place them by hand
afterwards.

## Confirm the import

Click `Confirm import (N students)`. The import runs in the background; you
can leave the page. When it finishes you see how many students, parent
accounts and guardian links were created, and how many students were placed
in a class. Click `Print login slips` to hand everyone their sign-in details,
or `Back to students` or `Import another file`.

## Parents in the import

- A parent email that is new to Studafy creates a parent account and links it
  to the student. So does a parent with a name but no email; they sign in with
  their Studafy ID. Brothers and sisters who share a Family number, or a new
  parent email, get one parent account between them: within a family, the
  same parent is recognised by their email, or by their name when there is no
  email, whichever column they are in.
- A student already in Studafy who has a parent gets no new parent from the
  file.
- A parent email that already belongs to an account is **never matched**. The
  student is still imported, but without a parent link, and the preview counts
  them under **Parents to link by hand**. Link them yourself afterwards (see
  [Link a parent to a student](/help/link-parent)).
- The `Setup guide` step **Import students into their sections and link
  parents** shows how far along you are, for example
  `212 of 300 students have a parent linked` and
  `290 of 300 students are in a section`, counting enrolled students. It shows
  `Done` once at least 8 in 10 of them have a parent linked and nearly every
  student is in a section.

## Past imports and columns Studafy did not use

Studafy keeps every file you import, so nothing in it is lost. Click
`Past imports` on the import page to see past imports, newest first: when,
who, the outcome, and the original file.

- Click `Download original file` to get your file back, or
  `Delete original file` to remove it now.
- Original files and the columns Studafy did not use are deleted
  automatically after 180 days. Under **How long files are kept** you can make
  that shorter.
- Click a file name, or **N unused columns**, to see the columns no field
  read. Studafy suggests a field type for each, and flags columns that look
  like ID numbers, passports, medical or salary data so you can keep them as a
  sensitive field.
- Click `Map column` to write a column to a student or parent record field: an
  existing one, or a new one made from the column. Only the students this
  import created or updated (and the parents it created) get the values. Click
  `Preview` to see exactly what would be written, then `Write to N people` to
  save it.

## Common mistakes

- Dates left in Excel's default format instead of `YYYY-MM-DD`, so every
  Date of birth fails. The Excel template avoids this.
- Changing a column match and confirming without clicking `Apply mapping`, so
  the file is still checked with the old mapping.
- Giving a parent without a relationship or phone number, which turns the row
  into an error.
- Putting the parent's email in the student email column. The row is skipped;
  put it in the parent email column instead.
- Reusing another student's admission number, which updates that student
  instead of creating a new one.
- Spelling a grade or section differently from Academics, so the student is
  imported without a class.
- Expecting a parent who already has an account to be linked automatically.
  Link them by hand after the import.
