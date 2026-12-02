# Jordan quick setup: data review

Review of `JORDAN_PRIVATE_SCHOOL` in `packages/grading-engine/src/templates.ts`: its subjects, which
grades take which subject, and the assessment weights. The review was done on 2026-12-02 against the
Ministry of Education's rules, the January 2026 Tawjihi amendments and published material from
private schools.

## Sources

| Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | What it gave                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ministry "أسس النجاح والإكمال والرسوب" (pass, completion and fail rules), as republished by International Independent Schools: <https://www.iis.edu.jo/iis2/academics/moey.aspx?lang=ar>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Semester mark split, pass mark, how the year mark is worked out, the art/music/PE rule, French, vocational education |
| Petra, 2026-01-13, "مجلس التربية والتعليم يقر تعديلات على الخطة الدراسية للثانوية العامة": <https://petra.gov.jo/ar/news/%D9%85%D8%AC%D9%84%D8%B3-%D8%A7%D9%84%D8%AA%D8%B1%D8%A8%D9%8A%D8%A9-%D9%88%D8%A7%D9%84%D8%AA%D8%B9%D9%84%D9%8A%D9%85-%D9%8A%D9%82%D8%B1-%D8%AA%D8%B9%D8%AF%D9%8A%D9%84%D8%A7%D8%AA-%D8%B9%D9%84%D9%89-%D8%A7%D9%84%D8%AE%D8%B7%D8%A9-%D8%A7%D9%84%D8%AF%D8%B1%D8%A7%D8%B3%D9%8A%D8%A9-%D9%84%D9%84%D8%AB%D8%A7%D9%86%D9%88%D9%8A%D8%A9-%D8%A7%D9%84%D8%B9%D8%A7%D9%85%D8%A9> (same text in Jordan News: <https://www.jordannews.jo/Section-109/News/Approval-of-Amendments-to-the-Tawjihi-Curriculum-Starting-2026-48051>, and Al-Anbat: <https://alanbatnews.net/article/470587>) | Tawjihi changes from 2026/2027                                                                                       |
| Amman National School: <https://ans.edu.jo/academic-departments>, <https://ans.edu.jo/schools/2/elementary-school-%281-3%29>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | A private school's subject departments on the national programme                                                     |
| International Independent Schools: <https://www.iis.edu.jo/iis1/Academics/ElementarySchool.aspx>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A private school's subject list for Grades 1–6                                                                       |
| National Center for Curriculum Development, Computer and Digital Skills framework: <https://www.nccd.gov.jo/EBV4.0/Root_Storage/EN/إطار_المنهاج_الخاص_بمبحث_الحاسوب_والمهارات_الرقمية.pdf>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The subject is officially "Computer and Digital Skills" (الحاسوب والمهارات الرقمية)                                  |

Could not be read: the Ministry's study plan with weekly periods per grade (moe.gov.jo now redirects
to moehrd.gov.jo, which links no study plan; nccd.gov.jo failed on a certificate error); Arab Model
Schools and National Orthodox School (both sites unreachable or empty).

## Confirmed: no change

- **Semester split 20/20/20/40.** The Ministry rules, for Grades 4–12: two teacher tests of 20% each,
  continuous assessment of 20%, and an end-of-semester exam of 40%.
- **Pass at 50%** in every subject.
- **Year mark = the average of the two semesters** for Grades 1–11. For Grade 12 the Ministry adds
  the two semesters instead. On a 100 scale with equal semesters that gives the same result, so the
  equal term weights stay.
- **Two semesters.**
- **Islamic or Christian religious education** as alternatives. Amman National School teaches both
  "as set by the Ministry".

## Changed

- **Art, music and physical education** must be passed but do not count in the total or average
  (Ministry rules, article 7, item 6). They are now created with `include_in_average = false`
  (`inAverage: false` in the template). Each still has a pass mark of 50%.

## Second pass (2026-12-02): subjects per grade from the official textbook lists

Source: the National Center for Curriculum Development's textbook lists for 2026/27, one page per
grade (<https://nccd.gov.jo/ar/pages/TextBooksGrade/68> to `/77` for Grades 1–10, `/118` for
Grade 11 and `/143` for Grade 12). These list the subjects the Ministry issues books for in each
grade. They are not timetables, and Grades 11–12 show the first semester only.

| Subject                                                 | Was                                         | Now (official list)                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Social Studies (الدراسات الاجتماعية)                    | "Social and National Education", Grades 1–6 | Grades 1–8; renamed, the old name still matches                                                                                       |
| History (التاريخ)                                       | Grades 7–12                                 | Grades 9, 10 and 12                                                                                                                   |
| History of Jordan (تاريخ الأردن)                        | —                                           | Grade 11 (new subject)                                                                                                                |
| Geography (الجغرافيا)                                   | Grades 7–12                                 | Grades 9, 10 and 12                                                                                                                   |
| National and Civic Education                            | Grades 7–12                                 | Grades 9–10                                                                                                                           |
| Computer and Digital Skills (الحاسوب والمهارات الرقمية) | "Computer", Grades 1–12                     | Grades 1–10 and 12; renamed, "Computer" and "Digital Skills" still match                                                              |
| Vocational Education                                    | Grades 1–12                                 | Grades 4–9                                                                                                                            |
| Art, Music, Physical Education                          | KG–Grade 12                                 | KG–Grade 10 (the Ministry teaches art, music and drama as one subject; the setup keeps art and music separate, as private schools do) |
| Financial Culture                                       | Optional, Grades 7–12                       | Grades 7–12, ticked by default                                                                                                        |
| Philosophy; Psychology and Sociology                    | —                                           | Grade 12, optional (field subjects)                                                                                                   |

Unchanged and confirmed: Arabic, English, Mathematics and Islamic Education in every grade;
Science in Grades 1–8; Physics, Chemistry, Biology and Earth and Environmental Science in
Grades 9–12. French is not in the Ministry's lists, so it stays optional for private schools.

When a subject is renamed, a school that already has it under the old name keeps that subject as
it is. The quick setup matches its `formerNames` and never creates a duplicate.

## Decisions (2026-12-02)

- **Grades 1–3 stay descriptive.** The Ministry records marks for these grades with no failing,
  but private schools commonly report them descriptively, and a school can switch a grade to marks.
- **Computer is renamed** "Computer and Digital Skills", and the old names still match.

## Still open

1. **The four Grade 12 fields from 2026/27 and the subjects in each.** They are not published on
   any page read: Petra names five fields while saying four, and the official textbook list for
   Grade 12 mixes subjects from all the tracks. Grade 12 stays a superset that a school trims.
2. **The Grade 11 / Grade 12 weight** in the Tawjihi average is not stated in the amendment.
3. **The Ministry's 2026/27 promotion rules PDF** (<https://moehrd.gov.jo/node/79573>, 28 MB)
   could not be read. The 20/20/20/40 split is confirmed from the earlier rules, and the 2026/27
   copy should be checked to see whether it changed.
4. **Vocational education** is 60% practical and 40% theory, not 20/20/20/40. It keeps the default
   split, and a school can edit it.
