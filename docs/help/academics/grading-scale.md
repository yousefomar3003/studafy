---
title: "Set the grading scale for the year"
description: "Create the year's grading scale, the bands that turn a student's percentage into a grade such as Excellent or Very good."
keywords:
  [
    "grading scale",
    "scale",
    "grade bands",
    "bands",
    "grade boundaries",
    "letter grades",
    "excellent",
    "very good",
    "pass",
    "fail",
    "gpa points",
    "percentage",
    "academic setup",
  ]
title_ar: "سلّم التقدير للعام الدراسي"
description_ar: "أنشئ سلّم التقدير للعام الدراسي، أي فئات التقدير التي تحوّل النسبة المئوية للطالب إلى تقدير مثل ممتاز أو جيد جدًا."
keywords_ar:
  [
    "سلم التقدير",
    "سلم العلامات",
    "التقديرات",
    "فئات التقدير",
    "حدود التقدير",
    "ممتاز",
    "جيد جدا",
    "مقبول",
    "راسب",
    "النسبة المئوية",
    "نقاط المعدل التراكمي",
    "الإعداد الأكاديمي",
  ]
roles: [PRINCIPAL, ORG_ADMIN]
action: academic-scales
order: 10
---

# Set the grading scale for the year

A grading scale turns a percentage into a grade: 92% becomes Excellent, 75%
becomes Good. Every academic year has its own scales. You create them on the
`Grading scales` tab of Academic setup, then choose one for each grade.

## What it is

- A scale is a list of bands. Each band has a **Label**, a **From** percentage
  and, if you use a GPA, **GPA points (optional)**.
- **From** is the band's lower bound. The band runs up to the next band, so
  "Very good from 80" means 80% up to the start of Excellent.
- One band must start at 0, so every percentage gets a grade. Two bands can't
  start at the same percentage or use the same label.
- A scale belongs to the year picked under **Academic year**. A new year needs
  its own scale.
- A scale does nothing until a grade uses it. Each grade's policies on the
  `Grades & subjects` tab have a `Default grading scale`. A grade set to
  `None (percentages only)` uses no scale. A single subject can use a
  different scale under `Grading scale` in its rules.

## Why it matters

- Studafy uses the scale to give each student's percentage a grade label, and
  to work out GPA points for grades that report a GPA.
- The setup guide keeps this step open until the year has a scale.

## How to do it

1. Open the principal portal, click `Academic setup →` and pick the
   **Academic year**. In the setup guide, `Open` on this step takes you
   straight to the tab.
2. Open the `Grading scales` tab and click `Add scale`.
3. Enter the **Scale name**, for example National percentage.
4. The form starts with five bands: A from 90, B from 80, C from 70, D from 60
   and F from 0. Change each **Label** and **From** to your school's scale.
   Use `Add band` to add a row and `Remove` to drop one. A common scale in
   Jordanian schools:

   | Label        | From |
   | ------------ | ---- |
   | Excellent    | 90   |
   | Very good    | 80   |
   | Good         | 70   |
   | Satisfactory | 60   |
   | Pass         | 50   |
   | Fail         | 0    |

5. Leave **GPA points (optional)** empty unless the grade's final result is
   shown as a GPA. If you fill it in, give higher bands more points.
6. Read the check box under the bands. It shows `The scale is valid.` when
   everything is right. Otherwise it lists each problem, marked `Must fix` or
   `Check`. A scale with a `Must fix` problem is not saved.
7. Click `Save scale`. The scale appears in the list with `Valid` in the
   `Check` column.
8. Open the `Grades & subjects` tab and pick a **Grade**. Under
   `Default grading scale`, choose the scale and click `Save policies` (for a
   grade not set up yet the button is `Set up grade`). Repeat for every grade
   that is graded with marks.

You can also start from a built-in scale. On the `Grading scales` tab, click
`Use a curriculum template`, choose `National percentage` (the six bands
above), tick the grades and click `Preview`. The template also sets up those
grades and can rebuild their subjects, so read the preview before you click
`Apply`. `Quick school setup` and `Copy from a previous year` on the `Overview` tab can
create a scale too.

You can add and edit scales while the year is `Draft` or `Published`. In a
`Finalized` or `Archived` year the scale opens with `View` and can't be
changed.

## When the step is done

The setup guide ticks this step as soon as the school's current academic year
(the one marked `Current` under School years & terms) has at least one grading
scale. It doesn't check the bands or whether a grade uses the scale, so finish
step 8 yourself.

## Common mistakes

- **No band starting at 0.** The check shows `Must fix` and the scale can't be
  saved. Make the lowest band, such as Fail, start at 0.
- **Entering upper limits.** Excellent from 100 and Very good from 89 leaves
  most students one grade too low. Enter where each band starts: 90 and 80.
- **Keeping the A to F letters by mistake.** The new form is always filled with
  A, B, C, D and F. Replace them with your own labels before saving.
- **Making the scale but not choosing it.** A grade left on
  `None (percentages only)` ignores the scale. Set `Default grading scale` for
  each grade.
- **Working in the wrong year.** The scale belongs to the year in
  **Academic year**. A scale made in next year's draft doesn't tick the step
  for the current year.
- **Removing a scale in use.** Only a scale no grade or subject uses can be
  removed. Choose another scale for those grades first.
