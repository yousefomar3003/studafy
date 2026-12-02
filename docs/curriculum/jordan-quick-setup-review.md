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

## Open: needs a decision or a source

1. **Grades 1–3 are descriptive in the template.** The Ministry rules assess Grades 1–3 with "varied
   assessment strategies", record the student's actual mark, and have no failing. They do not
   prescribe a descriptive scale. Keeping these grades descriptive is a reasonable product choice
   for private schools, but it is not a Ministry requirement. Options: keep it, or make Grades 1–3
   marked with no fixed split.
2. **New Tawjihi, Grades 11–12.** From 2026/2027 (Petra, 2026-01-13):
   - Grade 12 has four fields instead of six. The announcement names "الصحي، العلوم والتكنولوجيا
     والهندسة، العلوم الإنسانية والاجتماعية، الأعمال" (health; science, technology and engineering;
     humanities and social sciences; business).
   - The ministerial exam subjects are Arabic, Islamic Education and Jordan History, plus
     Mathematics, after the student passes all Grade 11 subjects at school.
   - English becomes compulsory in the exam for every field, after the student passes the Grade 12
     subjects.
   - Grade 11's share against Grade 12's (reported elsewhere as 30/70) is not stated in the
     amendment.

   The quick setup cannot model fields: a field is a choice each student makes. So Grades 11–12 keep
   a superset (all sciences, history, geography and civic education, which covers Jordan History) and
   a school deselects what it does not teach. Ministerial exam results belong in the external exams
   module, not in the school's semester marks. To do once the Ministry's per-field subject list is
   published: a field-aware option, or electives per field.

3. **Computer vs Computer and Digital Skills.** The official subject name is now "الحاسوب والمهارات
   الرقمية" (Computer and Digital Skills). The template keeps "Computer" (الحاسوب). A rename would
   stop matching the subject that schools which already ran the quick setup have, and would create
   a duplicate. Rename only together with matching on the old name.
4. **French.** The Ministry rules count French in Grades 8–10. Private schools often teach it
   earlier (National Orthodox School teaches it alongside the national programme). It stays optional
   for Grades 1–12.
5. **Vocational education** in the basic stage is 60% practical and 40% theory per semester, not
   20/20/20/40. It still uses the default split; a school can edit it.
6. **Grade ranges not confirmed by a primary source:**
   - Social and National Education in Grades 1–6
   - History, Geography and National and Civic Education in Grades 7–12
   - Earth Science and the separate sciences from Grade 9
   - Financial Culture in Grades 7–12

   These match common practice but need the Ministry's study plan to confirm.
