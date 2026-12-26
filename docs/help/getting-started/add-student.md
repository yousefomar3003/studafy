---
title: "Add a student"
description: "Create one student from the Students list, with an optional Arabic name, guardians and record answers."
keywords:
  [
    "add student",
    "new student",
    "create student",
    "enrol",
    "enroll",
    "admission number",
    "student profile",
    "guardian",
    "arabic name",
    "add member",
  ]
title_ar: "إضافة طالب"
description_ar: "أنشئ طالبًا جديدًا من قائمة الطلاب، مع الاسم بالعربية وأولياء الأمور وبيانات السجل اختياريًا."
keywords_ar:
  [
    "إضافة طالب",
    "طالب جديد",
    "تسجيل طالب",
    "قيد طالب",
    "رقم القيد",
    "الرقم الأكاديمي",
    "ملف الطالب",
    "ولي الأمر",
    "تاريخ الميلاد",
    "حالة الطالب",
    "الاسم بالعربية",
    "إضافة عضو",
  ]
roles: [ORG_ADMIN]
action: add-student
order: 4
---

# Add a student

Use this to add students one at a time. For a whole class or school, import a
CSV file instead (see [Import students from a CSV file](/help/import-students)).

Only the school admin can add students. Principals see the student list in
Principal → `Students →`, but it is read-only there.

## Open the Students list

From your `Home` page, click `Manage students →`. The **Students** page lists
every student in the school.

## Fill in the new student form

1. Click `New student`.
2. Fill in the student's details:
   - **First name** and **Last name** (required).
   - **Middle name** and **Preferred name** (optional). A preferred name is
     shown instead of the legal name where it fits.
   - **Arabic name** (optional): **Arabic first name**, **Arabic father's
     name** and **Arabic family name**. They are shown on Arabic and bilingual
     report cards, certificates and transcripts, and to anyone using the app in
     Arabic. Someone using the app in English sees the English name; a student
     with no Arabic name shows the English name in Arabic too.
   - **Date of birth** and **Admission date** (optional).
   - **Admission number** (required). It must be unique within your school.
   - **Status**. Defaults to `Enrolled`. Pick another status, such as
     `Applicant`, for a student who is not attending yet.
3. Optional: under **Guardians (optional)**, search for the parent by name or
   email and pick them. Choose their relationship to the student. Only parents
   who already have an account appear here.
4. Optional: open **Records (optional)** to fill in your school's student
   record form now. Document files are uploaded later, from the student's
   Records tab.
5. Click `Create student`.

There is no email field. Students sign in on the Studafy mobile app with their
Studafy ID and the one-time code on their login slip, then choose their own
password (see [Print login slips](/help/login-slips)).

## After saving

You see "Added" with the student's name, and the student appears in the list
straight away. To open their profile, click `View` on their row. From the
profile you can add guardians later (see
[Link a parent to a student](/help/link-parent)).

If something is wrong, for example the admission number is already taken, the
student is not created and the error tells you why.

## Add a student from School members

You can also add a student from `School members` in the sidebar: click
`Add member`, choose the `Student` role, fill in **First name**, **Last name**,
**Admission number** and, if you like, the **Arabic name**, then click
`Create account`. This form has no guardians or records. Instead it shows the
student's username (their Studafy ID) and a one-time setup code straight away. Give them these
now: the code can't be shown again.
