---
title: "Set up the ministry results export"
description: "Build a template that lays out finalized results in the columns, codes and file type your ministry or platform asks for, then preview and download the file."
keywords:
  [
    "ministry export",
    "ministry of education",
    "results export",
    "export template",
    "subject codes",
    "national ID",
    "CSV",
    "Excel",
    "Noor",
    "eSIS",
    "finalized results",
  ]
title_ar: "إعداد تصدير النتائج إلى الوزارة"
description_ar: "أنشئ قالبًا يرتّب النتائج المعتمدة بالأعمدة والرموز ونوع الملف الذي تطلبه الوزارة أو المنصة، ثم عاين الملف ونزّله."
keywords_ar:
  [
    "التصدير إلى الوزارة",
    "وزارة التربية والتعليم",
    "تصدير النتائج",
    "قالب التصدير",
    "رموز المواد",
    "الرقم الوطني",
    "ملف Excel",
    "نور",
    "النتائج المعتمدة",
    "كشف العلامات",
  ]
roles: [PRINCIPAL]
action: academic-ministry-export
order: 22
---

# Set up the ministry results export

Many ministries and school platforms ask for students' results in their own
file layout. A ministry export template lays out your finalized results that
way: the columns in order, what each holds, the ministry's codes and the file
type. You set it up on the `Ministry export` tab of Academic setup. This is
an optional step of the principal's `Setup guide`, under
**Optional, when you need them**.

## What it is

- A template has a **Name**, who the file is **For** (for example Jordan MoE,
  Noor or eSIS), a **File type** (`CSV` or `Excel (XLSX)`), and for CSV an
  **Encoding**. Choose `CSV, UTF-8 with BOM (Excel, Arabic)` if the file will be
  opened in Excel with Arabic names.
- **One row per** is `Student and subject` or `Student (overall result)`.
- **Columns** are listed in the order the file has them. Each has a
  **Heading** and what it **Holds**: the student's name, number or national ID,
  grade, section, subject, mark, percentage, result and more, or **Fixed text**.
  A **Value map** swaps your values for the ministry's, one per line, for
  example `pass = 1`.
- **Ministry subject codes** holds the ministry's code for each of your
  subjects, for a column that holds `Subject code (ministry)`.
- **National ID from** names the student record field that holds the national
  ID. A sensitive field is masked in the preview and only included in full in
  the download, which is recorded in the audit log.
- **Start from an example** offers editable starting points: results by
  subject, overall results, and Arabic headings by subject. They are not
  official ministry formats.
- Templates belong to the school, not to one academic year. The tab shows to
  staff who can finalize results.

## Why it matters

- **Export results** runs a template over the finalized results of the year
  picked at the top of the page, for one term or the whole year. Sections not
  finalized for that period are left out and listed.
- The preview lists what is missing, such as a student with no national ID or a
  subject with no ministry code, so you can fix it before you send the file.
- The setup guide marks this step done when the school has at least one
  template.

## How to do it

1. In the sidebar, open `Setup guide` and click `Open` next to
   **Set up the ministry results export**. You can also open
   `Academic setup`, then the `Marks & results` menu, then `Ministry export`.
2. To start from an example, pick it under **Start from an example** and click
   `Use this example`. To start empty, click `New template`.
3. Under **Template**, enter the **Name** and **For**, and choose the
   **File type**, **Encoding**, **One row per** and the **Decimal places for
   marks and percentages**.
4. If the file needs the national ID, choose the field under
   **National ID from**.
5. Under **Columns**, set each column's **Heading** and **Holds**, and its
   **Value map** if the ministry uses its own values. Use `Up` and `Down` to
   reorder, `Add column` to add one and `Remove` to drop one.
6. Under **Ministry subject codes**, enter the ministry's code next to each
   subject.
7. Read the check box under the form. It must say
   "The template is ready to save." Otherwise it lists what to fix.
8. Click `Save template`. The message "Template saved" confirms it.
9. To export, go to **Export results**. Pick the **Template** and the
   **Period**, tick **Grades** (leave all unticked for every grade), then click
   `Preview`.
10. Fix anything listed under **What is missing**, then click the download
    button, for example `Download Excel (XLSX)`.

## Common mistakes

- **Exporting before results are finalized.** Only finalized results are
  exported. A section not finalized for the period is left out of the file.
- **A national ID column with no field to read it from.** Choose the field
  under **National ID from**, or the preview reports it.
- **Blank ministry subject codes.** A subject left blank is reported when you
  export. Fill in every code the ministry needs.
- **A value map line without `=`.** Each line is our value, `=`, then the
  ministry's value.
- **Treating an example as the official format.** Check every heading, code
  and value against what your ministry asks for this year.
