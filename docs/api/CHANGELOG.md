# API changelog

Human-readable log of changes to [`apps/api/openapi.json`](../../apps/api/openapi.json), the
generated HTTP contract. Every pull request that changes that file adds an entry here under
**Unreleased** — CI enforces this (see
[`api-versioning-policy.md`](./api-versioning-policy.md)).

Format loosely follows [Keep a Changelog](https://keepachangelog.com/): group entries as `Added`,
`Changed`, `Removed`, or `Fixed` under a heading. Mark a `Changed`/`Removed` entry **(breaking)**
when it required the `version-bump` label.

## Unreleased

### Added

- School identity (migration 000308), web channel, `organization:manageSettings`, audited as
  `school_identity`: `getSchoolIdentity` (`GET /api/schools/current/identity` -> `SchoolIdentity`
  `{name, name_ar, email, address, phone, logo, updated_at}`; `logo` is null or `SchoolLogo`
  `{content_type, size_bytes, status: ready|checking|rejected, url, url_expires_at}`, url only when
  ready), `updateSchoolIdentity` (`PATCH`, `UpdateSchoolIdentity`
  `{name?, name_ar?, address?, phone?}`), `setSchoolLogo` (`PUT .../identity/logo`,
  `SetSchoolLogo` `{upload_key}` from request-upload, content class `school.logo`: PNG, JPEG or
  WebP up to 2 MiB) and `removeSchoolLogo` (`DELETE .../identity/logo`).
- `getSchoolLetterhead` (`GET /api/schools/current/letterhead`, any member of the school) ->
  `SchoolLetterhead` `{name, name_ar, address, phone, logo_url, logo_url_expires_at}`, what the web
  prints on certificates and transcripts. `logo_url` only for a logo that passed its scan. Receipts,
  payslips and progress report PDFs now print the same letterhead (PNG/JPEG logos; a WebP logo is
  left off the PDF). No schema change for those.
- Classes in bulk (`timetable:manage`): `generateClasses` (`POST /api/academics/classes/generate`
  `{term_id, dry_run?, locale?}`) makes one class per section subject that has a teacher assigned
  and no class this term, enrolling the section's students; `copyClassesFromTerm`
  (`POST /api/academics/classes/copy-from-term`,
  `{source_term_id, target_term_id, dry_run?, locale?}`). Both answer counts plus `to_create`,
  `already_exist` and `no_teacher` / `skipped` lists; `dry_run` previews without writing. A course
  `generateClasses` creates takes the subject's English and Arabic names; with `locale: ar`,
  `copyClassesFromTerm`'s `course_name` is the course's Arabic name, else its subject's.
- Setup guide v2 (migration 000307): `setSetupGroupSkipped`
  (`POST /api/setup/groups/{groupId}/skip`, optional `{skipped}`, default true) skips every
  skippable step of a group that has a `group_skip_label` (today `principal_secondary`).
  `SetupProgress` adds `phases`, `current_phase`, `next_step_id`, `finance_ready`; each section
  adds `covered_by` and `groups` (`SetupGroup`); each step adds `group_id`, `phase`, `extra`,
  `skip_label`. `GradeLevel` and its create/update bodies add `stage` (`kg`, `primary`,
  `secondary` or null; guessed from the name when omitted on create).
- Suppliers (migration 000309; ERPNext stays the record): `listFinanceSuppliers`
  (`GET /api/finance/suppliers?include_disabled=`, `billing:read`), `createFinanceSupplier`
  (`POST`, `FinanceCreateSupplierBody` `{supplier_name, tax_id?}`, `billing:update`, 201) and
  `updateFinanceSupplier` (`PATCH .../{supplierId}`, `{supplier_name?, tax_id?, disabled?}`).
  409 on a duplicate name. New error code `ERPNEXT_SETUP_OUTDATED` (503): the school's ERPNext
  site does not yet let Studafy write Suppliers (its integration user lacks Purchase Master
  Manager); support re-runs provisioning.
- Staff without a Studafy account on payroll: `POST /api/finance/payroll/staff` takes no
  `user_id` with `full_name` and/or `full_name_ar`, plus optional `national_id`, `job_title`,
  `phone`, `contact_email` (`PATCH` the same person fields). The profile adds `user_id` (nullable),
  `has_account`, `full_name`, `full_name_ar`, `national_id`, `job_title`, `phone`; a run line adds
  nullable `user_id` and `staff_name_ar`.
- `POST /api/finance/invoices/batches/preflight` adds `pending_scholarship_award_count` and
  `pending_scholarship_student_count` (awards still waiting for approval).
- `RemedialPlanSettings` adds `decided`: true once anyone has saved the setting, even to keep it
  off. `updateRemedialPlanSettings` (`PUT /api/grading/remedial-plan-settings`) now takes
  `RemedialPlanSettingsUpdate` `{family_visible}` (same body as before, its own schema name).
- Finance dashboard statistics: `getFinanceOverview` (`GET /api/finance/reports/overview`,
  `report:viewFinancial`), query `{from_date, to_date, interval?, grade_level_id?, section_id?}`
  (at most 400 days; `interval` `day` | `week` | `month`, default `day`) -> `FinanceOverview`
  `{from_date, to_date, interval, currencies}`, one `FinanceOverviewCurrency` per currency:
  `invoiced` and `collected` in the range, `outstanding` and `overdue` today, the collections
  `trend`, `by_method`, `invoice_states` `{paid, partly_paid, unpaid, overdue}`, `aging` (minor
  units by days past due) and `by_grade` (per section within a chosen grade). Read from Studafy's
  invoice and payment records, so it answers while ERPNext is unavailable; drafts, cancelled
  invoices and unconfirmed payments are left out.
- Home dashboard headcounts: `getUserPeopleStats` (`GET /api/users/people-stats`, `user:read`),
  query `UserPeopleStatsQuery` `{class_id?, start_date?, end_date?}` (both dates or neither) ->
  `UserPeopleStats`: `users` (with `by_status`), `students`, `parents`, `teachers` and
  `attendance_officers`, each a `UserPeopleCount` `{total, joined}`. `total` leaves out archived
  accounts; `joined` counts accounts created in the range, in the school's timezone. With
  `class_id`, counts that class's actively enrolled students, their parents and its lead or
  timetabled teachers (404 for a class outside the school).
- Import marks from Excel (migration 000282), under
  `/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports`:
  `downloadMarksImportTemplate` (`GET .../template?term_id=&lang=`, the .xlsx template),
  `uploadMarksImport` (`POST`, `UploadMarksImportBody` `{file_name, content_base64}` -> 201
  `MarksImport`: per-student `MarksImportChange` old -> new, `MarksImportIssue` per cell with
  `message_en`/`message_ar`, `MarksImportCounts`, `can_confirm`), `getMarksImport`
  (`GET .../{importId}`) and `confirmMarksImport` (`POST .../{importId}/confirm` ->
  `ConfirmMarksImportResult` `{saved, import, sheet}`). Same access as `saveMarks`; confirm saves
  through it. New error codes `MARKS_IMPORT_INVALID_FILE`, `MARKS_IMPORT_WRONG_TEMPLATE`,
  `MARKS_IMPORT_TEMPLATE_OUTDATED`, `MARKS_IMPORT_STALE`, `MARKS_IMPORT_HAS_ERRORS`,
  `MARKS_IMPORT_EXPIRED`.
- Ask AI cited page images: `getAskAiCitedPageImage`
  (`GET /api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image`), returning the
  `AskAiPageImage` union: `ready` (short-lived signed `url`, `expires_at`, `material_title`,
  `page`), `pending` (`retry_after_seconds`; a render was queued, poll again) or `unavailable`.
  Same reach as material-scoped Ask AI: the student themselves, a material visible to them with
  AI on for its class (or their own personal source), ready, and the page cited by its chunks;
  anything else is 404. PDF pages are rendered on demand by the derivations worker; raster
  images return the original.
- Alerts when a school asks to take part (migration 000278): notification types
  `SCHOOL_APPLICATION_SUBMITTED` and `LICENSE_CHANGE_REQUESTED` (to super admins, in-app and push;
  `metadata.route` is the platform console page). No new routes.
- Ready-made record templates (docs/modules/student-records.md "Starter templates"):
  `getRecordTemplateStarter` (`GET /api/record-templates/{subjectKind}/starter`; `RecordStarter`
  of `RecordStarterField` with `already_on_template`) and `applyRecordTemplateStarter`
  (`POST` same path; `RecordStarterApplyResult` with `added` draft fields and `skipped` starter
  fields). `subjectKind` is `RecordStarterSubjectKind` (`student` or `staff`). Needs
  `recordTemplate:manage`; web channel only. Adds draft fields only, and never publishes.
- Remedial plans (migration 000269; docs/modules/remedial-plans.md), new tag "Remedial plans".
  `listRemedialPlans` (`GET /api/grading/remedial-plans`, query `academic_year_id`,
  `grade_level_id`, `section_id`, `subject_id`, `status`, `overdue`; `RemedialPlanList` with
  `counts` and `truncated`), `createRemedialPlan` (`POST` same path, `CreateRemedialPlanBody`),
  `getRemedialPlan` / `updateRemedialPlan` (`GET` / `PATCH /api/grading/remedial-plans/{planId}`,
  `UpdateRemedialPlanBody`), `addRemedialPlanNote`
  (`POST /api/grading/remedial-plans/{planId}/notes`, `AddRemedialPlanNoteBody`), all returning
  `RemedialPlan` (reviews, timeline `RemedialPlanNote`, `access`, `can_edit`, `can_add_note`);
  `getSectionRemedialPlans` (`GET /api/grading/sections/{sectionId}/subjects/{subjectId}/remedial-plans`,
  query `term_id`; `SectionRemedialPlans` with suggestions below the pass line);
  `getStudentRemedialPlans` (`GET /api/grading/students/{studentId}/remedial-plans`);
  `getRemedialPlanSettings` / `updateRemedialPlanSettings`
  (`GET` / `PUT /api/grading/remedial-plan-settings`, `RemedialPlanSettings.family_visible`).
  Reads `grade:read`; plan writes `grade:update` or `result:finalize`; the setting
  `academicConfig:read` / `academicConfig:manage`. New problem codes `REMEDIAL_PLAN_DUPLICATE` and
  `REMEDIAL_PLAN_CLOSED` (409).
- Learning outcomes and lesson and term plans (migration 000268;
  docs/modules/lesson-plans-and-outcomes.md), tags "Learning outcomes" and "Lesson plans".
  `getPlanningSettings` / `updatePlanningSettings` (`/api/grading/planning-settings`:
  achievement scale, `show_outcomes_on_report_cards`, plan due days); `listLearningOutcomes`,
  `createLearningOutcome`, `updateLearningOutcome`, `deleteLearningOutcome` and
  `importLearningOutcomes` (`/api/grading/learning-outcomes`, CSV with dry run; 409
  `LEARNING_OUTCOME_DUPLICATE` / `LEARNING_OUTCOME_IN_USE`); `getSectionOutcomeAchievements` /
  `saveSectionOutcomeAchievements` (`.../sections/{sectionId}/subjects/{subjectId}/outcome-achievements`,
  `grade:read` / `grade:update`); term plans (`listTermPlans`, `createTermPlan`, `getTermPlan`,
  `updateTermPlan`, `deleteTermPlan`, `submitTermPlan`, `reviewTermPlan`), lesson plans
  (`listLessonPlans`, `createLessonPlan`, `getLessonPlanOptions`, `getLessonPlan`,
  `updateLessonPlan`, `deleteLessonPlan`, `submitLessonPlan`, `reviewLessonPlan`,
  `saveLessonReflection`), `listPlanReviews` (`/api/grading/plan-reviews`) and `getPlanCoverage`
  (`/api/grading/plan-coverage`). Plan writes need `lesson:create` / `lesson:update` /
  `lesson:delete` and a teacher of the section and subject; reads and reviews `academicConfig:read`,
  narrowed to the section's teachers, the subject's coordinator and leadership. Additive:
  `FinalizedSubjectResult.outcomes` (`OutcomeAchievementResult[]`, empty unless the school shows
  outcomes on report cards) and `CertificateContentSubject.outcomes` (optional).
- Tawjihi equivalency estimates and multi-year results (migration 000267;
  docs/modules/tawjihi-equivalency.md), tags "Tawjihi equivalency" and "Multi-year results".
  Rule sets: `listEquivalencyRuleSets` (`GET /api/grading/equivalency-rule-sets`,
  `academicConfig:read`), `createEquivalencyRuleSet` (`POST`), `updateEquivalencyRuleSet`
  (`PUT .../{setId}`) and `deleteEquivalencyRuleSet` (`DELETE .../{setId}`), writes
  `academicConfig:manage`, with `EquivalencyRuleSet` / `EquivalencyRuleSetInput`
  (`EquivalencySourceSystem`, grade levels, ordered weighted `EquivalencyPart`s of an
  `EquivalencyPartType` — `exam_subjects`, `diploma_total`, `gpa`, `exam_total` — with a grade
  table or an `EquivalencyConversion` table/formula); a duplicate name is 409
  `CONFLICT_DUPLICATE_ENTRY`. `listEquivalencyStudents`
  (`GET /api/grading/equivalency-rule-sets/{setId}/students?academic_year_id=&grade_level_id=`,
  `academicConfig:manage`, `EquivalencyStudentList`) and `getStudentEquivalency`
  (`GET /api/grading/students/{studentId}/equivalency`, `grade:read` + `app.can_read_student`,
  `StudentEquivalency`: per set an `EquivalencyStatus`, the estimated percentage, each
  `EquivalencyPartResult` and `EquivalencyIssue`s). Estimates under the school's own rules, not
  official conversions; students and parents see only sets shown to them. Multi-year:
  `listMultiYearResultConfigs` / `createMultiYearResultConfig` / `updateMultiYearResultConfig` /
  `deleteMultiYearResultConfig` (`/api/grading/multi-year-result-configs[/{configId}]`,
  `MultiYearResultConfig` / `MultiYearResultConfigInput`: 2–6 grade levels with relative weights)
  and `getStudentMultiYearResults` (`GET /api/grading/students/{studentId}/multi-year-results`,
  `StudentMultiYearResults`: `MultiYearStatus`, weighted overall and per-subject percentages, each
  year's `MultiYearYearStatus`).
- Subject coordinators (migration 000261; docs/modules/subject-coordinators.md), tag "Academic
  grading". `listSubjectCoordinators` (`GET /api/grading/years/{yearId}/subject-coordinators`,
  `academicConfig:read`), `createSubjectCoordinator` (`POST` same path, `SubjectCoordinatorBody`:
  `subject_id`, `user_id`, `grade_level_ids`), `updateSubjectCoordinator`
  (`PATCH /api/grading/subject-coordinators/{coordinatorId}`, `SubjectCoordinatorUpdateBody`) and
  `deleteSubjectCoordinator` (`DELETE` same path), all writes `academicConfig:manage`, returning
  `SubjectCoordinator` / `SubjectCoordinatorList`; a repeat is 409 `SUBJECT_COORDINATOR_DUPLICATE`,
  a non-staff user 400. `listMyCoordinatedSubjects` (`GET /api/grading/my-coordinated-subjects`,
  `academicConfig:read`, query `academic_year_id`) returns `MyCoordinatedSubjects` (subjects,
  their sections, mark sheet status per period, current and finalized averages). `MarkSheet` adds
  `access` (`SectionSubjectAccess`: `leadership`, `teacher`, `coordinator`); `getMarkSheet` and
  `getSectionPredictedGrades` now also answer the subject's coordinator, read-only
  (`can_edit_marks`, `can_add_assessments` and `editable` false).
- Ministry results export (migration 000265; docs/modules/ministry-export.md), tag "Ministry
  export", leadership from web sessions only. Templates: `listMinistryExportTemplates`
  (`GET /api/grading/ministry-export-templates`), `createMinistryExportTemplate` (`POST`),
  `updateMinistryExportTemplate` (`PUT .../{templateId}`) and `deleteMinistryExportTemplate`
  (`DELETE .../{templateId}`), with `MinistryExportTemplate` / `MinistryExportTemplateInput`
  (`MinistryExportFileFormat` `csv`/`xlsx`, `MinistryExportEncoding` `utf8`/`utf8_bom`,
  `MinistryExportRowKind` `subject`/`overall`, ordered `MinistryExportColumn`s of a
  `MinistryExportField` with optional value maps, subject codes, the national ID's student record
  field), and `listMinistryExportExamples` (`GET /api/grading/ministry-export-examples`, editable
  examples, not official formats), all `academicConfig:manage`. Exports, `result:finalize`:
  `previewMinistryExport` (`POST /api/grading/ministry-exports/preview`, `MinistryExportPreview`:
  heading, first rows, counts and `MinistryExportIssue`s — `national_id_source_missing`,
  `missing_national_id`, `unmapped_subject`, `section_not_finalized`) and `downloadMinistryExport`
  (`POST .../download`, `text/csv` or XLSX), both over finalized results of a year and a term or
  the annual results (`MinistryExportRunInput`). A sensitive national ID is masked in the preview
  and opened for the download only with `studentRecord:readSensitive` (403; 503
  `RECORD_KEY_UNAVAILABLE`), audited as a reveal.
- Exam entries (migration 000262; docs/modules/exam-entries.md), tag "Exam entries". Sessions:
  `listExamSessions` (`GET /api/grading/external-exam-sessions?exam_id=`, `academicConfig:read`),
  `createExamSession` (`POST`), `updateExamSession` (`PUT .../{sessionId}`) and
  `deleteExamSession` (`DELETE .../{sessionId}`, 409 once it has entries), all
  `academicConfig:manage`, with `ExamSession` (series, entry deadline, first and last exam, results
  date, counts per `ExamEntryStatus`: `draft`, `entered`, `withdrawn`). Entries, all
  `academicConfig:manage`: `listExamSessionEntries` (`GET .../{sessionId}/entries`,
  `ExamSessionEntries` with `subject_counts`), `createExamEntries` (`POST .../{sessionId}/entries`,
  bulk by `student_ids`, `section_id` or `grade_level_id` + `academic_year_id`),
  `changeExamEntryStatus` (`POST .../{sessionId}/entries/status`), `assignExamCandidateNumbers`
  (`POST .../{sessionId}/candidate-numbers`), `exportExamSessionEntries`
  (`GET .../{sessionId}/entries/export?include_drafts=`, `text/csv`), `updateExamEntry`
  (`PUT /api/grading/external-exam-entries/{entryId}`, 409 `CONFLICT_DUPLICATE_ENTRY` for a
  candidate number used in the session) and `deleteExamEntry` (`DELETE`, drafts only). A student's
  own: `listStudentExamEntries` (`GET /api/grading/students/{studentId}/external-exam-entries`,
  `grade:read` + row scope, entered and withdrawn entries only, `StudentExamEntry`).
  `RecordExternalExamResultBody` / `UpdateExternalExamResultBody` take an optional `entry_id`
  (on update, absent keeps the link and null clears it); `ExternalExamResult` returns `entry_id`.

- IB Diploma total out of 45 (migration 000263; docs/database/academic-grading.md "IB Diploma
  total"). `ResultFormat` adds `points_total` (`result_scale_max` up to 1000, 45 for the IB) and
  `RankBasis` adds `points_total` (only on a `points_total` grade, else 400). `GradeProgramBody`
  takes optional `diploma_config` (`DiplomaConfig`: `counted_subjects`, 25-cell `core_matrix` of
  `DiplomaMatrixCell`, `conditions` of flat `DiplomaCondition`; null resets to the IB defaults) and
  `GradeProgram` returns it (null for other formats). `FinalizedStudentResult` and the result
  preview add `diploma` (`DiplomaResult`, nullable: `status` `awarded` / `not_awarded` /
  `pending`, `total`, `max`, `subject_points`, `core_points`, `counted_subject_ids`, `tok_grade`,
  `ee_grade`, `cas_complete`, `failing_conditions` of flat `DiplomaFailingCondition`,
  `pending_reasons`); `CertificateContentOverall` and `TranscriptYearOverall` add an optional
  `diploma` (absent on documents issued before). New `getSectionDiplomaCore` /
  `saveSectionDiplomaCore` (`GET`/`PUT /api/grading/sections/{sectionId}/diploma-core`,
  `grade:read`, writes `grade:update` or `result:finalize`; the section's teachers and leadership;
  `SaveDiplomaCoreBody` with `kind` `final` / `predicted`) and `getStudentDiploma`
  (`GET /api/grading/students/{studentId}/diploma`, `grade:read`) returning `StudentDiploma` with
  the predicted total. New error code `DIPLOMA_TOTAL_DISABLED` (409).
- Arabic + English documents (migration 000264; docs/modules/bilingual-documents.md). New
  `getDocumentLanguageSettings` / `updateDocumentLanguageSettings`
  (`GET/PUT /api/grading/document-language-settings`, `academicConfig:read` / `:manage`) with
  `DocumentLanguageSettings` (`report_card_language`, `certificate_language`,
  `transcript_language`: `viewer`, `en`, `ar`, `bilingual`; `school_name_ar`). Optional Arabic
  names: `StudentProfile`, `StudentDemographics`, `StudentSelf` and the create/update bodies add
  `first_name_ar`, `middle_name_ar`, `last_name_ar`; `Subject`, `GradeLevel`, `Section`, `Term`,
  `AcademicYear` and their bodies add `name_ar` (`Section` also `grade_level_name_ar`); omitted
  keeps, null or blank clears. `Course` (list/get), `PublishedGrade.course`,
  `ChildTimetableCourse`, `FinalizedSubjectResult` and `ReleasedMarkSubject` add the subject's
  `subject_name_ar`; `FinalizedStudentResult` adds the student's Arabic names.
  `CertificateContent` and `TranscriptContent` add optional `language` and `name_ar` /
  `*_name_ar` fields, present only on documents issued with them. The student list search and the
  global search also match a student's Arabic name.

- Exam weeks (migration 000266; docs/modules/exam-weeks.md), tag "Exam weeks". Leadership
  (`timetable:manage`): `listExamPeriods` / `createExamPeriod`
  (`GET`/`POST /api/academics/exam-periods`, `?academic_year_id`), `getExamPeriod` /
  `updateExamPeriod` / `deleteExamPeriod` (`.../{periodId}`; `ExamPeriod`, `ExamPeriodInput` with
  `ExamPeriodKind` and `ExamPeriodStatus` `draft`/`published`), `createExamSlot`
  (`POST .../{periodId}/slots`), `updateExamSlot` / `deleteExamSlot`
  (`/api/academics/exam-slots/{slotId}`; `ExamSlot`, `ExamSlotInput`), `generateExamSeating`
  (`POST .../{slotId}/seating`, `ExamSeatingStrategy` `by_section`/`alphabetical`/`mixed`,
  `keep_existing`; `ExamSeatingResult`), `moveExamSeat` (`PUT .../{slotId}/seats/{studentId}`;
  409 when another exam uses the seat), `setExamInvigilators` (`PUT .../{slotId}/invigilators`),
  `getExamPeriodSeating` (`GET .../{periodId}/seating`) and `getExamPeriodClashes`
  (`GET .../{periodId}/clashes`, `ExamClash`). Apps: `getStudentExamTimetable`
  (`GET /api/academics/students/{studentId}/exam-timetable`, `student:read` + row scope;
  published periods only, with room, seat and the school's timezone) and `getMyInvigilationDuties`
  (`GET /api/academics/me/invigilation-duties`). Rooms: `createRoom` (`POST /api/academics/rooms`)
  and `updateRoom` (`PATCH /api/academics/rooms/{roomId}`), both `timetable:manage`; `Room` adds
  `exam_capacity` (nullable).
- Class rank and percentile (migration 000257; docs/database/academic-grading.md "Class rank and
  percentile"). New `listTopStudents`
  (`GET /api/grading/years/{yearId}/programs/{gradeLevelId}/top-students`, `result:finalize`;
  query `term_id`, `limit` 1–100, default 10) returning `TopStudents`. `GradeProgramBody` takes
  optional `rank_enabled`, `rank_basis` (`RankBasis`: `average`, `gpa`, `weighted_gpa`),
  `rank_scope` (`RankScope`: `section`, `grade_level`) and `rank_visibility` (`RankVisibility`:
  `staff`, `students_and_parents`); `GradeProgram` returns them; a GPA basis on a grade that is not
  a GPA is a 400. `FinalizedStudentResult` adds `class_rank` (`ClassRank`, nullable: `status`
  `ranked` / `not_ranked` / `pending`, `basis`, `scope`, `rank`, `cohort_size`, `percentile`),
  shown to students and parents only when the grade allows. `CertificateContentOverall` and
  `TranscriptYearOverall` add optional `class_rank` (`DocumentClassRank`), absent on documents
  issued before or without a visible rank.
- Graduation requirements (migration 000258; docs/modules/graduation-requirements.md), tag
  "Graduation requirements". Sets: `listGraduationRequirementSets`
  (`GET /api/grading/graduation-requirement-sets`, `academicConfig:read`),
  `createGraduationRequirementSet` (`POST`), `updateGraduationRequirementSet`
  (`PUT .../{setId}`) and `deleteGraduationRequirementSet` (`DELETE .../{setId}`), all
  `academicConfig:manage`, with `GraduationRequirementSet` / `GraduationRequirementSetInput` and
  rule types `GraduationRuleType` (`total_credits`, `group_credits`, `subjects_passed`,
  `cumulative_gpa`, `cumulative_average`, `external_exam`). Checks: `getStudentGraduationRequirements`
  (`GET /api/grading/students/{studentId}/graduation-requirements`, `grade:read` + row scope;
  students and parents get only the sets shown to them, `GraduationChecklist`),
  `previewGraduationRequirementSet` (`GET .../{setId}/preview?student_id=`, `GraduationPreview`) and
  `getGraduationRequirementsReport` (`GET /api/grading/graduation-requirements/report`,
  `GraduationReport`), both `academicConfig:manage`. Each rule is `met`, `not_met` or `pending`
  (`GraduationStatus`). `TranscriptContent` adds an optional `graduation_requirements`
  (`TranscriptGraduationRequirement`: name, status, rules met and total), absent when no set applied
  and on transcripts issued before.

- Credits, course levels and the weighted GPA (migration 000253; docs/database/academic-grading.md
  "Credits, course levels and the weighted GPA"). No new paths. `CreateSubjectConfigBody` /
  `UpdateSubjectConfigBody` take optional `credits` (0–100, nullable), `course_level` (≤ 40,
  nullable) and `gpa_boost` (0–5, default 0); `SubjectConfig` returns them. `FinalizedSubjectResult`
  adds `weighted_gpa_points`, `credits` and `course_level`; `FinalizedStudentResult` and
  `ResultPreviewStudent` add `weighted_gpa`, `credits_attempted` and `credits_earned`;
  `ResultPreviewSubject` adds `credits` and `course_level`. Certificate and transcript content gain
  the same optional subject (`credits`, `course_level`, `weighted_gpa_points`) and overall
  (`weighted_gpa`, `credits_attempted`, `credits_earned`) fields, absent when not set and on
  documents issued before; `TranscriptCumulative` / `TranscriptReadinessCumulative` add optional
  `weighted_gpa`, `credits_attempted` and `credits_earned`. New validation warning code
  `CREDITS_DIFFER_FROM_COEFFICIENT`.
- Predicted grades (migration 000254; docs/modules/predicted-grades.md). `GradeProgram` and
  `GradeProgramBody` gain `predicted_grades_enabled` and `predicted_grades_visibility`
  (`PredictedGradesVisibility`: `staff` or `students_and_parents`; defaults `false` / `staff`).
  New: `getSectionPredictedGrades` (`GET /api/grading/sections/{sectionId}/subjects/{subjectId}/predicted-grades`,
  `SectionPredictedGrades`, `grade:read`, the subject's teachers in the section and leadership),
  `savePredictedGrades` (`PUT` the same path, `SavePredictedGradesBody`, `grade:update` or
  `result:finalize`; labels must be on the subject's scale; refused with the new
  `PREDICTED_GRADES_DISABLED` problem code unless the grade's program has them switched on) and
  `getStudentPredictedGrades` (`GET /api/grading/students/{studentId}/predicted-grades`,
  `StudentPredictedGrades`, `grade:read`; the student and linked parents only when the program shows
  them, and never the teacher's note).

- The Student AI programme's dashboards (phase 6; docs/billing/ai-programme.md "Dashboards").
  School (`aiRevenueShare:read`: the school admin, the principal and finance):
  `schoolGetAiProgrammeDashboard` (`GET /api/school/ai-revenue-share/summary`,
  `AiProgrammeDashboard`: enrolled and opted in today, the conversion in force and its tier, the
  next tier and the opt-ins it takes, the large-school floor, upload consistency and its target, the
  share rate, the ledger's totals, the year's earnings -- share earned plus the margin on Student AI
  tuition lines, collected or estimated -- and the licence's invoices). Console (`platform:read`,
  web): `platformGetAiProgrammeDashboard` (`GET /api/platform/schools/{schoolId}/ai-revenue-share/summary`,
  `PlatformAiProgrammeDashboard`, adds `studafyNet`) and `platformListAiProgrammeSchools`
  (`GET /api/platform/ai-revenue-share/schools`, `AiProgrammeSchoolList`). Read-only.

- The Student AI programme's phases integrated (no new paths). The revenue share's `commitment`
  fields reference the licence's own `LicenseCommitment` enum (the separate
  `AiRevenueShareCommitment` schema is gone; same values). Upload consistency
  (`UploadConsistency`) measures the classes of students holding a Student AI programme opt-in with
  a seat (000235). The family view's `student_ai_lines` follow the parent's opt-in (months and
  status; no amount).

- Student AI opt-in and programme seats (migration 000235; docs/billing/ai-programme.md, phase 2).
  School (`license:read` / `license:manage`): `getSchoolStudentAi` (`GET /api/school/license/student-ai`,
  `SchoolAiOptInOverview`), `openStudentAiWindow` (`POST .../student-ai/windows`,
  `OpenAiOptInWindowBody`, 201 `AiOptInWindow`), `closeStudentAiWindow`
  (`POST .../windows/{windowId}/close`), `listStudentAiStudents` (`GET .../student-ai/students`,
  `AiOptInStudentList`), `recordStudentAiOptIns` (`POST .../student-ai/opt-ins`,
  `RecordAiOptInsBody` -> `RecordAiOptInsResult`), `transferStudentAiOptIn` and
  `releaseStudentAiOptIn` (`POST .../opt-ins/{optInId}/transfer|release`). Parent (new permission
  `studentAi:optIn`, PARENT only): `getParentStudentAi` (`GET /api/parent/student-ai`,
  `ParentAiOffers`: `schoolName`, per child the state, window, `period` (`ParentAiOfferPeriod`:
  start/end month) and `optIn` (`ParentAiOptIn`) -- never a price, total or amount, which the school
  tells parents) and `optInParentStudentAi` (`POST /api/parent/student-ai/opt-ins`,
  `ParentAiOptInBody`: `studentId`, `acceptTerms`, `termsVersion` -- no price echoed; 201
  `ParentAiOptIn`, no price). New error codes `AI_OPTIN_NO_LICENCE`,
  `AI_OPTIN_PRICE_MISSING`, `AI_OPTIN_WINDOW_INVALID`, `AI_OPTIN_MINIMUM_NOT_ACKNOWLEDGED`,
  `AI_OPTIN_WINDOW_CLOSED`, `AI_OPTIN_WINDOW_ALREADY_OPEN`, `AI_OPTIN_WINDOW_NOT_FOUND`,
  `AI_OPTIN_NOT_ELIGIBLE`, `AI_OPTIN_ALREADY_OPTED_IN`, `AI_OPTIN_YEAR_OVER`,
  `AI_OPTIN_TERMS_REQUIRED`, `AI_OPTIN_TERMS_CHANGED` (409: the parent accepted an older terms
  version), `AI_OPTIN_NOT_FOUND`, `AI_OPTIN_ENDED`,
  `AI_OPTIN_STUDENT_NOT_LEFT` and `LICENSE_SEAT_PROGRAMME_LOCKED` (the school's and the console's
  `DELETE .../seats/{seatId}` now answer 409 for a seat a Student AI opt-in holds). `LicenseSeat` adds
  `programme`; `SchoolLicense`, `LicenseQuote` add `commitment` (`LicenseCommitment`: `full_year` |
  `month_to_month`), and `LicenseQuoteBody` / `LicenseQuoteReplaceBody` take an optional
  `commitment`; `LicenseChangeRequest` adds `source` (`school` | `ai_optin`). Notification types
  `AI_OPTIN_AVAILABLE`, `AI_OPTIN_CONFIRMED`, `AI_OPTIN_SUMMARY`.

- The Student AI line on tuition (migration 000238; docs/billing/student-ai-tuition-line.md).
  `FamilyStudentSection` (`GET /api/finance/families/{familyId}`) adds `student_ai_lines`
  (`FamilyStudentAiLine[]`, which parents read: academic year, start and end month, `late_start`,
  `stopped_from`, `status` -- no price, total, currency or amount, since the school tells parents
  the price; never the licence price or a revenue share). Finance (`StudentAiFinanceLine` keeps the
  monthly price x months = total, invoiced and planned amounts): `getStudentAiBillingSettings` and
  `updateStudentAiBillingSettings` (`GET`/`PUT /api/finance/student-ai/settings`,
  `StudentAiBillingSettings`, body `UpdateStudentAiBillingSettingsBody`, response
  `StudentAiSettingsResult`), `listStudentAiLines` (`GET /api/finance/student-ai/lines`,
  `StudentAiFinanceLineList`) and `syncStudentAiLines` (`POST /api/finance/student-ai/sync`,
  `StudentAiSyncSummary`); reads on `billing:read`, changes on `billing:update`.

- The Student AI programme's settings, versioned (migration 000234; docs/billing/ai-programme.md).
  Super admin only (`platform:read` to read, `platform:manage` to save, web channel):
  `platformGetAiProgramme` (`GET /api/platform/ai-programme`), `platformListAiProgrammeVersions` and
  `platformSaveAiProgrammeVersion` (`GET`/`POST /api/platform/ai-programme/versions`, body
  `AiProgrammeVersionBody`: every setting, a `reason` and `basedOnVersionId`),
  `platformGetSchoolAiProgramme` (`GET /api/platform/schools/{schoolId}/ai-programme`:
  `SchoolAiProgramme` with the global version, the school's override version and the effective
  `AiProgrammeValues`), `platformListSchoolAiProgrammeOverrides`
  (`GET .../ai-programme/overrides`), `platformSaveSchoolAiProgrammeOverride`
  (`PUT .../ai-programme/override`, `AiProgrammeOverrideBody`: any subset, null inherits),
  `platformClearSchoolAiProgrammeOverride` (`POST .../ai-programme/override/clear`),
  `platformPreviewSchoolAiProgramme` (`POST .../ai-programme/preview`: effective values and
  `AiProgrammeIssue[]`, saves nothing), `platformGetLicenseAiProgramme`
  (`GET /api/platform/schools/{schoolId}/licenses/{licenseId}/ai-programme`: what the licence was
  signed with next to the current values) and `platformReapplyLicenseAiProgramme`
  (`POST .../ai-programme/reapply`, with a reason). New error codes `AI_PROGRAMME_VALUE_OUT_OF_RANGE`,
  `AI_PROGRAMME_TIERS_INVALID`, `AI_PROGRAMME_SHARE_ABOVE_MAX`, `AI_PROGRAMME_CURRENCY_INVALID`,
  `AI_PROGRAMME_REASON_REQUIRED` (422) and `AI_PROGRAMME_VERSION_CONFLICT` (409).
  `PlatformSchoolLicense` (and `ConsoleLicense`) add `aiProgramme` (`LicenseAiProgrammeStamp`).
  The AI-stop date on `LicenseInvoiceInstalment.aiStopDate` and `LicenseAiStop` now follows the
  licence's own grace period (default 30 days).

- Upload consistency for the Student AI content bonus (migration 000236 adds an index only;
  docs/billing/ai-upload-consistency.md). Read-only: `getSchoolUploadConsistency`
  (`GET /api/school/license/upload-consistency`, `license:read`, the caller's own school) and
  `platformGetSchoolUploadConsistency`
  (`GET /api/platform/schools/{schoolId}/ai-programme/upload-consistency`, `platform:read`, web
  channel). Optional `from` and `to` (YYYY-MM-DD, together, at most 400 days apart; default: the
  current licence's start to today). Response `UploadConsistency`: school days, the school's
  `consistencyBps`, `UploadConsistencyClass[]` and `UploadConsistencyTeacher[]`, `basis`
  (`UploadPeriodBasis`) and `bonus` (`UploadConsistencyBonus`: the content-bonus tier on the
  licence's values, the next tier and `targetBps`; no amounts).

- The Student AI revenue share engine (migration 000237; docs/billing/ai-programme.md, "Revenue share
  engine"). Super admin only (`platform:read` / `platform:manage`, web channel):
  `platformListAiRevenueShare` (`GET /api/platform/schools/{schoolId}/ai-revenue-share`, query
  `licenseId`, `status`: `AiRevenueShareLedger` -- `AiRevenueShareEntry[]`, `AiRevenueShareTotals[]`
  per currency, `AiRevenueSharePayout[]`), `platformGetLicenseAiRevenueShare`
  (`GET /api/platform/schools/{schoolId}/licenses/{licenseId}/ai-revenue-share`:
  `AiLicenseRevenueShare` with the licence's `AiConversionMeasurementPeriod[]` and the
  `AiRevenueShareRate` in force), `platformMeasureLicenseConversion`
  (`POST .../licenses/{licenseId}/ai-revenue-share/measure`, `AiConversionRemeasureBody` with a
  `reason`; 409 `AI_REVENUE_SHARE_CONVERSION_LOCKED` once locked), `platformRecomputeAiRevenueShare`
  (`POST .../ai-revenue-share/recompute`: `AiRevenueShareRecomputeResult`) and
  `platformRecordAiRevenueSharePayout` (`POST .../ai-revenue-share/payouts`,
  `AiRevenueSharePayoutBody`; 409 `AI_REVENUE_SHARE_PAYOUT_CHANGED` / `AI_REVENUE_SHARE_NOTHING_DUE`).
  School: `schoolGetAiRevenueShare` (`GET /api/school/ai-revenue-share`, new permission
  `aiRevenueShare:read` held by ORG_ADMIN, PRINCIPAL and FINANCE). `LicenseInvoiceLineKind` adds
  `ai_share_credit`: the revenue share credited on an invoice (a negative line; the invoice's
  `creditTotalMinor`, total and earliest unpaid instalments come down by it).

- The school chooses its licence length and payment plan; AI stops 30 days after an unpaid
  instalment (migration 000233, ADR-021 amendment). `CreateLicenseChangeRequestBody` takes optional
  `months` (1-36), `startsOn`, `paymentPlan` (`monthly`, `yearly`, `custom`) and, for custom,
  `paymentProposal` (`LicenseProposedInstalment[]`: `dueDate`, `shareBps` adding up to 10000; 422
  `LICENSE_PAYMENT_SCHEDULE_INVALID` otherwise); `LicenseChangeRequest` echoes them.
  `LicensePaymentPlan` adds `yearly`. `LicenseQuoteBody` takes `changeRequestId` (404 when not an
  open request of the school); quote bodies take `termsChangeReason`, required when the quote's
  length, start or plan departs from the request (422 `LICENSE_TERMS_CHANGE_REASON_REQUIRED`).
  `LicenseQuote` adds `yearTotals` (`LicenseYearTotal[]`), `changeRequestId`, `requestedTerms`
  (`LicenseRequestedTerms`), `termsChanges` (`LicenseTermsChange[]`) and `termsChangeReason`;
  `LicenseQuoteCalculateBody` takes `changeRequestId` and `LicenseQuoteCalculation` adds
  `yearTotals` and `termsChanges`. Accepting a quote resolves its request.
  `LicenseInvoiceDetail` adds `yearTotals` and `aiStopped`; `LicenseInvoiceInstalment` adds
  `aiStopDate`. `SchoolLicense` (and the platform/console licence views) add
  `nonpaymentSuspendedAt` and `nextAiStop` (`LicenseAiStop`). `LicensePaymentResult` adds
  `licenseResumed`. New notification types `LICENSE_AI_STOP_WARNING` and `LICENSE_AI_STOPPED`
  (in-app + push). New domain event `licenseInvoice.paymentEmail` (billing emails for an overdue
  instalment, the 7-day AI cutoff warning and the stop; consumed by the email dispatcher).

- `MARKS_RELEASED` notification type (migration 000230, in-app + push, never emailed): approving a
  mark sheet or a single assessment notifies the students with released marks and their parents;
  the route is `/students/{studentId}/marks`. New domain event `marks.released`.
- Releasing marks one assessment at a time (migration 000229): `submitAssessmentRelease`
  (`POST .../sections/{sectionId}/subjects/{subjectId}/assessments/{assessmentId}/release`,
  `grade:update`) sends one complete assessment for leadership approval, always `submitted` even
  where sheets need no approval step (409
  `RESULTS_INCOMPLETE` while a student's mark is missing, 409 `CONFLICT_STATE_MISMATCH` when it or
  its period's sheet is already sent); `GET /api/grading/years/{yearId}/assessment-releases`
  (`listAssessmentReleases`) and `POST /api/grading/assessment-releases/{releaseId}/decision`
  (`decideAssessmentRelease`: approve, return or reopen/withdraw with a reason), both
  `approval:review`. `MarkSheetAssessment` adds `release_id`, `release_status`,
  `release_submitted_at`, `release_decided_at`, `release_return_reason`, `released` and
  `missing_count`; `ReleasedMarkSubject` adds `period_approved` and `ReleasedAssessment` adds
  `released_at` (`approved_at` stays the whole period's approval, null while only single
  assessments are released); `GradingOverview.counts` adds `assessment_releases_awaiting_approval`.
- `POST /api/academics/materials/{materialId}/retry` (`retryMaterial`, needs `material:update`):
  sends a `failed` material back to `scanning` (its `ingest_error` cleared) and enqueues the malware
  scan, as confirm does. 409 `CONFLICT_STATE_MISMATCH` for any other state, 409
  `MATERIAL_STORAGE_CONFIRM_FAILED` when its file is no longer in storage.
- Stripe Sandbox support (docs/billing/stripe-modes.md): `StorageAddOnOffer.testMode` (true while
  payments run on Stripe Sandbox keys: test cards only, no real money), `SystemHealth.stripeMode`
  (`live`, `sandbox` or `not_configured`), and the Stripe webhook's `outcome` gains `ignored` for an
  event from the other account mode (answered 200, never applied).
- Storage billing works like an app-store subscription (migration 000224, ADR-022).
  `StorageAddOnChangePreview` adds `timing` (`now`: more storage on the same interval, charged at
  once; `renewal`: less storage or the other interval, applied at the next renewal with nothing
  charged) and `effectiveAt`; `chargeNow` is true only when something is charged now.
  `StorageAddOnCurrent` adds `pendingChange` (the change scheduled for the renewal). A change is
  refused with 409 `STORAGE_ADDON_CHANGE_PENDING` while one is scheduled and 409
  `STORAGE_ADDON_UNSETTLED` while a payment is due or an earlier change left an amount pending. New
  `POST /api/subscriptions/storage/change/undo` (409 `STORAGE_ADDON_NO_PENDING_CHANGE`),
  `GET /api/subscriptions/storage/billing` (`StorageAddOnBilling`: card, next bill, invoices) and
  `POST /api/subscriptions/storage/payment-method` (a card-only Stripe Billing Portal page),
  `GET /api/subscriptions/storage/cards` (`StorageAddOnCard[]`: brand, last 4, expiry, `isDefault`)
  and `POST /api/subscriptions/storage/cards/setup` (save a new card, nothing charged). The change
  body takes optional `paymentMethodId` (the card to charge; only that card is tried; 422
  `STORAGE_ADDON_CARD_INVALID` when it is not the school's) and `useForRenewals` (default false).
  Platform:
  `GET /api/platform/schools/{schoolId}/storage-subscription` (`PlatformStorageSubscription`) and
  `POST /api/platform/schools/{schoolId}/storage-subscription/invoices/{invoiceId}/refund`
  (`PlatformStorageRefund`; 422 `STORAGE_ADDON_REFUND_INVALID`). `GET /api/platform/health` adds
  `storageIncidents` (`PlatformStorageIncidents`): storage changes that charged more than confirmed,
  refunded automatically or left for review.
- A school can decline a licence quote (migration 000223): `POST
/api/school/license/quotes/{quoteId}/decline` (`license:manage`) with an optional `reason`
  (`DeclineLicenseQuoteBody`, at most 1000 characters) answers the `LicenseQuote`. Only a sent quote
  within its validity can be declined (409 `LICENSE_QUOTE_NOT_EDITABLE` / `LICENSE_QUOTE_EXPIRED`); a
  declined quote cannot be accepted. `LicenseQuoteStatus` adds `declined`, and `LicenseQuote` adds
  `declinedAt`, `declinedBy` and `declineReason`. The school's quote list includes declined quotes.
- Licence payment plans (migration 000221, ADR-021). `LicenseQuoteBody`, `LicenseQuoteReplaceBody`
  and `LicenseQuoteCalculateBody` take optional `paymentPlan` (`LicensePaymentPlan`: `in_full`,
  `monthly`, `custom`; default `in_full`) and, for `custom`, `paymentSchedule`
  (`LicenseCustomInstalment[]`: `amountMinor`, `dueDate`; adding up to the total, dates in order and
  not in the past, at most 24; otherwise 422 `LICENSE_PAYMENT_SCHEDULE_INVALID`). `LicenseQuote` adds
  `paymentPlan`, `paymentSchedule` and `schedulePreview` (`LicenseScheduledInstalment[]`, as if
  accepted today); `LicenseQuoteCalculation` adds `paymentPlan`, `schedulePreview` and
  `scheduleErrors`. `LicenseInvoice` adds `paymentPlan`; `LicenseInvoiceDetail` adds `instalments`
  (`LicenseInvoiceInstalment`: amount, paid, balance, due date, status, overdue, `current`, its own
  `paymentLink`). New `PUT|DELETE
/api/platform/schools/{schoolId}/license-invoices/{invoiceId}/instalments/{instalmentId}/payment-link`
  (404 `LICENSE_INSTALMENT_NOT_FOUND`).
- `GET /api/platform/health` (`PlatformSystemHealth`) adds `storageDuplicates`
  (`PlatformStorageDuplicates`). It lists schools charged for a second storage add-on (000219):
  every one not yet settled and those settled in the last 30 days, open ones first. Each item gives
  the duplicate and kept Stripe subscription ids, `source` (`checkout`, resolved automatically, or
  `event`, left for a person), `status` (`pending`, `resolved`, `needs_review`), the refund and
  anything not refunded, and the last error.

### Changed

- **(breaking)** `SetupStepProgress.counts` is now an array of `{key, done, total}`
  (`students_parents`, `students_placed`, `classes`), empty for other steps, instead of a nullable
  `SetupStepCounts` object (removed). Only the web portal reads the setup guide, and it ships with
  this change.
- Credits attempted and earned (results, previews, certificates, transcripts) now count every
  complete, non-exempt subject that has credits, including subjects left out of the average and
  descriptive (pass/fail) subjects, not only the subjects counted in the average. No schema change.
  Results finalized earlier keep their stored totals; the cumulative credits of transcripts issued
  from now on use the new rule.

- `getAiStoreConfig` (`GET /api/subscriptions/ai/store/config`, `AiStoreConfig`): new
  `unavailableReason` value `covered_by_school` and a nullable `schoolName`. A student holding a
  school seat (a licence in force, or a Student AI programme opt-in with a seat, including one whose
  licence has not started) is never sold the add-on in the app (owner, 2026-11-18); a student
  without one is, even at a school with a licence. `registerAiStorePurchase` still accepts a
  genuine completed purchase for a seated student (the store has taken the money) and then stops its
  renewal through the seat-overlap path (Google Play cancelled; App Store purchaser notified).
  `MyFeature.schoolOffers` is now informational only: a person without a seat may buy in the app.

- `AiRevenueShareRecomputeResult` adds `recorded`: the console's recompute now also records the
  revenue share of payments made on a licence this period before it entered the programme (as
  opening its first opt-in window does).

- `GET /api/academics/materials` and `GET /api/academics/materials/{materialId}`: a caller who is
  not school staff (students, parents, guests) sees only `ready` materials; another state is left
  out of the list and answers 404 by id. Staff still see every state.
- `POST /api/academics/materials/upload` also replaces the caller's own `failed` attempt at the same
  file in the class (as it already did an unconfirmed `uploaded` one) and frees its stored file.
- `LicenseInvoice.paymentLink` is now the link of the instalment to pay now, and the invoice-level
  `PUT|DELETE …/license-invoices/{invoiceId}/payment-link` sets that instalment's link (one
  instalment for an invoice paid at once, so nothing changes for those). A licence now activates once
  its first instalment is paid in full; an invoice's `dueDate` is its earliest unpaid instalment's.
- **(breaking)** `POST /api/subscriptions/storage/change` (`changeStorageAddOnTier`) now charges
  only an amount the school confirmed. The body requires `prorationDate` and `expectedAmountMinor`
  (the `prorationDate` and `amountDueNowMinor` of a preview) and `requestKey` (a UUID per
  confirmation; repeating it never charges twice). When the change would now cost anything else, or
  the preview is older than 30 minutes, it answers 409 `STORAGE_ADDON_PRICE_CHANGED` and nothing is
  charged. Only the web portal calls it, and it ships with this change.
- `POST /api/subscriptions/storage/checkout` answers 409 `STORAGE_ADDON_PURCHASE_PENDING` while a
  storage payment for the school is already paid or being confirmed at Stripe, and closes every
  earlier open storage checkout before it makes a new one, so only one can ever be paid.

### Fixed

- Student import columns kept as parent records reach the parent they belong to:
  `ImportColumnTarget` and `ApplyImportColumnBody` take `parent_slot` (`ImportParentSlot`:
  `parent1`, the file's first parent; `parent2`, its second; `both`; default `parent1`, the old
  behaviour). Before, a parent column was always written to the first parent, so the second parent
  (often the father) never got it. `UnmappedColumn` adds `parent2_count`; `parent_count` is the
  first parents' count, as before.

### Added

- Licence invoices can carry an online payment link (Revolut). `LicenseInvoice` (and the list and
  detail shapes built on it) adds `paymentLink`: the link while the invoice is issued or partly paid,
  `null` otherwise. The super admin sets or replaces it with
  `PUT /api/platform/schools/{schoolId}/license-invoices/{invoiceId}/payment-link`
  (`platformSetLicenseInvoicePaymentLink`, body `LicensePaymentLinkBody` `{ url }`) and removes it
  with `DELETE` on the same path (`platformClearLicenseInvoicePaymentLink`); both answer the
  `LicenseInvoice`. A link must be https on `revolut.com`, `revolut.me` or a subdomain, at most 500
  characters (422 `LICENSE_PAYMENT_LINK_INVALID`); a paid or void invoice answers 409
  `LICENSE_INVOICE_NOT_PAYABLE`. Payments made through the link are still recorded by hand.

- `POST /api/subscriptions/storage/change/preview` (`previewStorageAddOnChange`,
  `StorageAddOnChangePreview`): the exact prorated amount charged now and the next bill, from
  Stripe's invoice preview. Nothing is charged or changed.

- Platform console school administration (super admin only, web only):
  `PATCH /api/platform/schools/{schoolId}/profile` (`UpdatePlatformSchoolProfile`, with a required
  `reason`) edits a school's name, contact email, country, currency, default language and timezone;
  country and currency are refused (409) once the school has billing records, and an email another
  school uses is refused (409). `GET /api/platform/schools/{schoolId}/usage` (`PlatformSchoolUsage`)
  returns accounts per role (active and not yet activated), open invitations, storage against the
  cap, AI add-ons and this month's feature use, last sign-in, and the active licence's seats.
  `POST`/`GET /api/platform/schools/{schoolId}/exports` (`CreatePlatformSchoolExport`,
  `PlatformSchoolExport`, `PlatformSchoolExportList`) file and list whole-school data exports, and
  `GET /api/platform/schools/{schoolId}/exports/{exportId}` issues a one-hour download link once an
  export completes (audited). `PlatformSchoolSummary` gains `storageBytesUsed`, `storageCapBytes`
  and `lastActivityAt`; `PlatformSchoolDetail` gains `locale` and `timezone`;
  `GET /api/platform/schools` gains `sort` (`created`, `name`, `students`, `storage`,
  `lastActivity`), `order`, `activity=inactive30d` and `storage=nearCap`.
- Manual grants (000211), for storage and tiers paid in cash or by transfer: `POST
/api/platform/schools/{schoolId}/grants` (`PlatformCreateManualGrant`) gives a school a storage
  cap (`kind: "storage"`, `capBytes`: the 100 GB and 1 TB tiers or any custom figure) or one person
  an active tier of their own audience (`kind: "tier"`, `userId`, `planCode`), from `startsAt`
  (default now) to `endsAt`, with a required `reason` and an optional amount, currency and receipt
  (uploaded through `.../license-payments/upload-url`). `POST
.../grants/{grantId}/revoke` (`PlatformRevokeManualGrant`) stops one now; `GET
/api/platform/grants` and `GET /api/platform/schools/{schoolId}/grants` list them
  (`PlatformManualGrantList`, `filter`: active, expiring within 14 days, ended, all); `GET
.../grants/{grantId}/receipt-file` links the receipt. platform:read / platform:manage, web only.
  New error codes `MANUAL_GRANT_NOT_FOUND`, `MANUAL_GRANT_ALREADY_REVOKED`,
  `MANUAL_GRANT_TIER_INVALID`. A storage grant raises the upload cap while in force (the largest of
  the included storage, a live add-on and any grant); a tier grant counts in `GET /api/me/features`
  as a purchase alongside store subscriptions and license seats.
- `GET /api/subscriptions/storage/offer` gains `granted` (`StorageAddOnGrant`: `capBytes`,
  `endsAt`), the in-force manual storage grant or null.
- `GET /api/platform/finance` gains `manualPaymentsLast30Days` (`PlatformManualPaymentTotals`):
  amounts recorded on manual grants in the last 30 days, per currency.
- Platform console account support: `GET /api/platform/schools/{schoolId}/users/{userId}`
  (`PlatformSupportUser`, `PlatformSupportLinkedPerson`) is a read-only panel of one account — its
  school, roles, status, activation, sign-in methods and lockout, live session count, latest
  invitation, linked children or parents by name, and whether it is the operator's own (`isSelf`)
  or another platform administrator's (`actionable: false`). Actions, each with a required `reason`
  (`PlatformSupportActionBody`) recorded in the school's and the operator's audit log:
  `POST .../invitation/resend` (`PlatformSupportInvitationResent`; the token is only emailed),
  `POST .../sessions/revoke` (`PlatformSupportSignedOut`), `POST .../unlock`
  (`PlatformSupportUnlocked`), `POST .../deactivate` and `POST .../reactivate`
  (`PlatformSupportStatusChanged`). Reading needs `platform:read`, actions `platform:manage`; web
  only. Another SUPER_ADMIN's account is refused; there is no impersonation route.
- Platform console operations (000214), all web-only and `platform:read`, writes `platform:manage`:
  `GET`/`POST /api/platform/announcements` and `PATCH /api/platform/announcements/{announcementId}`
  (`PlatformAnnouncement`, `CreatePlatformAnnouncement`, `UpdatePlatformAnnouncement` with a
  required `reason` and `endNow`) schedule Studafy-wide banners for everyone or school staff only,
  with `info`, `warning` or non-dismissible `maintenance` severity; `GET /api/platform/activity`
  (`PlatformActivityList`, keyset `cursor`, filters `actorId`, `action`, `targetTable`, `schoolId`,
  `from`, `to`) and `GET /api/platform/activity/operators` (`PlatformOperatorList`) list what
  SUPER_ADMIN and SUPPORT_AGENT accounts did, with the school each change touched;
  `GET /api/platform/health` (`PlatformSystemHealth`) reports job queues, scheduled runs,
  notification dead letters, payment webhook failures, email bounces and the latest storage
  orphan report, plus `notAvailable` signals; `GET /api/platform/feature-flags`
  (`PlatformFlagOverviewList`) shows every flag's deployment default and per-school overrides.
  `GET /api/platform-banners` (`PlatformBannerList`) returns the banners live for any signed-in
  user, web or mobile.
- Moving students to the next year: `GET /api/academics/promotions/preview?source_year_id=&target_year_id=`
  (`PromotionPreview`, `PromotionPreviewStudent`, `PromotionTargetSection`) proposes a target-year
  destination for every student placed in the source year from their current annual result
  (`PromotionReason`: promoted to the next grade's section with the same name, retained, graduating
  from the top grade, awaiting a resit, or needing a decision when there is no result or no matching
  section); `POST /api/academics/promotions/apply` (`ApplyPromotionBody`, up to 100
  `PromotionDecision`s, returning `PromotionResult`) places students with the existing section
  placement, marks graduates `graduated`, or skips them. Re-running is a no-op; the source year is
  never changed. Web only; needs `timetable:manage` and `academicConfig:manage`. Admission numbers
  in the preview are null without `billing:read`.
- Report card notes (000209): `GET`/`PUT /api/grading/report-card-settings` (`ReportCardSettings`,
  `UpdateReportCardSettingsBody`) choose which sections report cards and certificates show (subject
  comments, class teacher comment, principal comment, attendance, conduct; all default to shown)
  and the school's conduct ratings (`ReportCardConductRating`; the default four when none are
  saved). Reading needs `academicConfig:read`, changing `academicConfig:manage`.
  `GET /api/grading/sections/{sectionId}/report-notes?term_id=` returns a section's draft notes
  (`SectionReportNotes`); `PUT` on it (`SaveStudentNotesBody`) writes class teacher comments and
  conduct ratings (teachers of the section) and principal comments (school leadership), and
  `PUT /api/grading/sections/{sectionId}/subjects/{subjectId}/report-comments`
  (`SaveSubjectCommentsBody`) writes a subject teacher's comments. Writes need `grade:update` or
  `result:finalize`, and are refused once the period is finalized (`RESULTS_ALREADY_FINALIZED`).
  Finalizing freezes the notes and the period's attendance in days: `FinalizedStudentResult` gains
  `report` (`ReportCardNotes`, with `ReportCardConduct` and `ReportCardAttendance`; null for results
  finalized earlier), `FinalizedSubjectResult` gains `comment`, and `CertificateContent` gains
  optional `report` and `subjects[].comment` (absent on certificates issued earlier).

- Academic transcripts (000207): every finalized end-of-year result of a student on one immutable
  document with cumulative figures. `GET /api/grading/students/{studentId}/transcript-readiness`
  (`TranscriptReadiness`: state `ready` / `issued` / `needs_reissue` / `blocked`, the reasons, the
  covered years and `TranscriptReadinessCumulative`). `POST
/api/grading/students/{studentId}/transcripts` issues one (`AcademicTranscript`, 409
  `CERTIFICATE_BLOCKED` when a covered year is incomplete or there are none, 409
  `CONFLICT_STATE_MISMATCH` when one is already issued). `GET
/api/grading/students/{studentId}/transcripts` (`AcademicTranscriptList`) and `GET
/api/grading/transcripts/{transcriptId}` read them; `POST .../reissue` and `.../revoke` take a
  `CertificateReasonBody`. `TranscriptContent` holds the years oldest first (`TranscriptYear`,
  `TranscriptSubject` with `gpa_points` and `average_weight`) and `TranscriptCumulative`
  (`average_percentage` and `gpa` weighted by each subject's average weight across all years; `gpa`
  is null with `gpa_unavailable_reason` and `subjects_without_gpa_points` when a counted subject has
  no GPA points). `needs_reissue` and `stale_reasons` (`corrected`, `new_results`) flag a transcript
  whose results changed since. Readiness, issue, reissue and revoke need
  `academicCertificate:issue`; reading needs `grade:read` and is limited to school leadership, the
  student and a linked parent.

- Grading result formats and a third exam system (000206). `ExamStructure` gains `three_periods`
  (first, second and third period exams, a final exam, quizzes and homework) and `ExamWeights` and
  category kinds gain `third_period`. `GradeProgram` / `GradeProgramBody` gain `result_format`
  (`ResultFormat`: `percentage` (default), `out_of`, `gpa`) and `result_scale_max` (the maximum for
  `out_of`, up to 1000, or `gpa`, up to 10; null for `percentage`). Results gain
  `result_display` (`ResultDisplay`: `format`, `value`, `max`) on `ResultPreview` students and
  `FinalizedStudentResult`, and `CertificateContentOverall` gains optional `display`; certificates
  and results finalized earlier have none and stay percentages. A GPA averages the subjects'
  grade-band GPA points by subject weight; `value` is null when a counted subject has none, which
  the publish check reports as `GPA_POINTS_MISSING` (and `GPA_POINTS_ABOVE_MAX` for points above
  the maximum).

- Descriptive grading (000210), for subjects graded without numbers: `grading_method` takes
  `descriptive` (subject configs, `MarkSheetConfig`). A descriptive subject's assessments are
  skills; it never counts in the numeric average (`include_in_average` is forced false, retakes,
  weights and the final-exam rule are dropped). Each grade has a descriptor scale:
  `GradeProgram.descriptors` (`GradeDescriptor`: `position`, `label`, optional `points`,
  `not_achieved`), replaced through `GradeProgramBody.descriptors` (`GradeDescriptorBody`; a
  descriptor that marks use cannot be removed, 409). A grade gets a default scale (Excellent / Very
  good / Good / Needs improvement, or the Arabic equivalent) the first time a subject is made
  descriptive. `MarkSheet.descriptors` lists the scale; marks carry `descriptor_id`
  (`MarkSheetMark`, `GradingSaveMarksBodyEntry`, `GradingCorrectionBodyMark`), and a graded mark in
  a descriptive subject has a descriptor and no score. Results: `FinalizedSubjectResult` gains
  `is_descriptive`, `average_points` and `skills` (`DescriptiveSkillResult`),
  `ResultPreviewSubject` gains `is_descriptive`, fail reasons gain `DESCRIPTOR_NOT_ACHIEVED` (with
  `descriptor`), and `ReleasedMarkAttempt` gains `descriptor_label`. Certificates issued from now on
  mark such subjects `descriptive` with their `skills` (`CertificateContentSkill`). A subject with
  recorded marks cannot switch between marks and descriptors (409).
  Transcripts: `TranscriptSubject` gains optional `descriptive` and `skills` (`TranscriptSkill`), and
  descriptive subjects never count in the cumulative average or GPA. `TranscriptCumulative` gains
  `gpa_unavailable_reason` value `mixed_gpa_scales` (the covered years were shown as GPAs out of
  different maximums, e.g. 4 and 5), with `mixed_gpa_scales` (`TranscriptGpaScale`: each year and its
  maximum) and `gpa_scale_max` (the maximum all GPA years share, otherwise null).

- Paid storage add-on (000205): `GET /api/subscriptions/storage/offer` (`StorageAddOnOffer`: the
  school's usage and cap, its live add-on `StorageAddOnCurrent`, and each `StorageAddOnTier`
  (`storage_100gb`, `storage_1tb`) with its `StorageAddOnPrice`s in the school's currency, USD
  when none is set in it, plus `availableOnline`). `POST /api/subscriptions/storage/checkout`
  starts a hosted checkout. `POST /api/subscriptions/storage/change` moves a live add-on to another
  tier or interval, prorated: more storage is charged now and applied only once paid (402
  `STORAGE_ADDON_PAYMENT_FAILED` otherwise). `POST /api/subscriptions/storage/cancel` and
  `/cancel/reverse` stop or keep renewal (`StorageAddOnCancellation`). The offer needs
  `license:read`; the rest need `license:manage`. All are web only. New error codes are
  `STORAGE_ADDON_ALREADY_ACTIVE`, `STORAGE_ADDON_NOT_ACTIVE` and `STORAGE_ADDON_UNAVAILABLE` (409,
  or the school's provider can't sell it online), and `STORAGE_ADDON_PAYMENT_FAILED`. While an
  add-on is live, `BillingOverview.storage.capBytes` reports its cap.

- Parent directory: `GET /api/parents` (`ParentListQuery`: `search`, `cursor`, `limit`) and
  `GET /api/parents/{parentUserId}` return `ParentList` / `ParentSummary`: each parent's name,
  email, phone, status, Studafy ID (`member_code`) and children (`ParentChild`, with
  relationship and this year's `class_label`). Requires `user:read`, web only. A child's
  `admission_number` is null unless the caller holds `billing:read`, as on the student list.

- Contact phone for parents and teachers (000203): `UserWithRoles` / `UserListItem` gain `phone`
  (nullable). `CreateUserBody` and `CreateTeacherBody` take optional `phone`; `UpdateUserBody`
  takes `phone` (null removes it). A phone is 6 to 20 digits with `+ - ( ) .` and spaces; Arabic
  digits are read as 0-9. The student import's diff rows (`ImportDiffRow`, `ImportDiffParent`) gain
  `parent_phone`, and the import requires a phone for every parent a line names (new import fields
  `parent_phone`, `parent2_phone`). The Teachers import template requires one for every teacher.

- Exam window filters: `GET /api/academics/exams` (`ExamQuery`) takes optional `ends_after` and
  `starts_before` (ISO 8601 instants), so a "coming up" read gets only the exams in its window
  instead of the class's whole history. The mobile teacher home passes them.

- Login slips: `POST /api/users/member-setup-codes` (`IssueMemberSetupCodesRequest`) takes optional
  `include_pending` (also re-issue unused, unexpired codes: a reprint, which invalidates earlier
  slips) and `after` (page by member ID). `IssuedMemberSetupCodes` gains `last` (send it as `after`),
  and each item (`IssuedMemberSetupCode`, now a named schema) gains `class_label` (a student's grade
  and section this year) and `children` (a parent's linked children by name), for printing slips.

- Excel student import template: `GET /api/imports/students/template` takes
  `StudentImportTemplateQuery` (`format=csv|xlsx`, `lang=en|ar`). `format=xlsx` returns an Excel
  workbook with dropdowns of the school's grades and sections, its record fields as columns, and
  instructions ([student-import-mapping-guide.md](../modules/student-import-mapping-guide.md#excel-template-and-excel-upload)).
  The default is still the CSV template.

- Student import without email, with families, two parents and placement (migration 000198;
  [student-import-mapping-guide.md](../modules/student-import-mapping-guide.md#parents)):
  `StudentImportColumnMapping` gains `grade`, `section`, `family`, `parent2_name`, `parent2_email`
  and `parent2_relationship`, and `email` is no longer required. `ImportDiffRow` gains `parent2`
  (`ImportDiffParent`), `family`, `grade`, `section`, `placement` and `placement_conflict`;
  `parent` gains `kept` and `parent_conflict` gains `PARENT_EMAIL_IN_OTHER_FAMILY`. `ImportDiff`
  totals and `ImportSummary` gain `placed` and `placement_conflicts`. The CSV template now shows
  email-less students, a family and two parents.

- Realtime handshake tickets (QA-14, F-05; [protocol.md](../../apps/realtime/docs/protocol.md#handshake-ticket)),
  under the new "Realtime" tag: `GET /api/realtime/ticket` (`RealtimeTicket`). Bearer-authenticated;
  returns a single-use, 30-second ticket for the caller's own session, which the realtime gateway's
  `/ws?ticket=` handshake requires. The gateway no longer accepts the access token itself.
- Staging QA login (QA-02; [qa-staging-access.md](../runbooks/qa-staging-access.md)):
  `POST /api/auth/login/qa` (`QaLoginRequest`), answering with the existing login response. Signs in
  only the `qa` identities of schools flagged `is_qa_tenant` (migration 000183) with the shared
  `QA_LOGIN_PASSWORD`. Answers 404 when that password is unset, which is always the case in
  production.
- Custom lists (migration 000182; [custom-lists.md](../modules/custom-lists.md)), under the new
  "Custom lists" tag. School-defined tables with typed columns (`RecordColumnFieldType`: every record
  field type but `document`, and `RecordFieldSensitivity`) whose rows may link to a student, parent,
  member of staff or class:
  - Lists: `GET/POST /api/custom-lists` (`CustomListList`, `CustomListSummary`,
    `CreateCustomListBody`, `NewCustomListColumn`, `CustomListAudience`, `CustomListLinks`),
    `GET/PATCH/DELETE /api/custom-lists/{listId}` (`CustomListDetail`, `UpdateCustomListBody`).
  - Columns: `POST /api/custom-lists/{listId}/columns`, `PATCH …/columns/{columnId}`
    (`CustomListColumn`, `UpdateCustomListColumnBody`), `PUT …/column-order`
    (`ReorderCustomListColumnsBody`). Type and sensitivity cannot change once a column exists.
  - Rows: `GET/POST /api/custom-lists/{listId}/rows` (`CustomListRowPage`, `CustomListRow`,
    `CustomListRowLink`, `CustomListCell`, `CreateCustomListRowBody`, `CustomListRowLinkInput`,
    `CustomListCellInput`). The list query takes `q`, `filter_column`, `filter_value`, `sort`,
    `order`, `link_kind`, `limit` and `offset`. `PATCH/DELETE …/rows/{rowId}`
    (`UpdateCustomListRowBody`).
  - Sensitive cells: `POST …/rows/{rowId}/cells/{columnId}/reveal` (`RevealedCustomListCell`),
    audited.
  - CSV export: `GET …/export?lang=en|ar` (`text/csv`). Sensitive columns are always left out.
  - Link picker: `GET …/link-candidates?kind=&q=` (`CustomListLinkCandidates`,
    `CustomListLinkCandidate`). Up to 10 subjects of a kind the list allows, holding the matching
    role, that the caller can see, matched by name or school key, for a person to choose from.
  - A subject's Lists panel: `GET /api/custom-lists/linked/{subjectKind}/{subjectId}`
    (`CustomListLinkedRows`, `CustomListLinkedEntry`, `CustomListRef`, `CustomListLinkKind`).
  - A sheet as a new list: `POST /api/custom-lists/imports/preview` and `…/apply`
    (`CustomListImportBody`, `CustomListImportList`, `ApplyCustomListImportBody`,
    `CustomListImportColumnInput`,
    `CustomListImportKey`, `CustomListImportPreview`, `CustomListImportResult`). Rows link by
    school-issued key only (`member_id`, `admission_number`, `employee_number`, `class_code`), and
    only on an exact match. Nothing is written without the preview's token.
  - New permissions: `customList:manage` (ORG_ADMIN, PRINCIPAL), `customList:use` (every school
    staff role, narrowed by each list's audience: `admins`, `leadership` or `staff`) and
    `customList:readSensitive` (ORG_ADMIN, PRINCIPAL).
  - New error codes: `CUSTOM_LIST_NOT_FOUND`, `CUSTOM_LIST_INVALID`, `CUSTOM_LIST_NAME_TAKEN`,
    `CUSTOM_LIST_LIMIT_REACHED`, `CUSTOM_LIST_LINK_INVALID` and `CUSTOM_LIST_PREVIEW_STALE`.
  - Global search: new type `custom_lists` (`CustomListSearchHit`) in `SearchType`,
    `GlobalSearchResults` and `GlobalSearchTotals`. It matches list names only, never a row value.
- Staff and class records (migrations 000180, 000181;
  [student-records.md](../modules/student-records.md#staff-and-class-records)), under the new
  "Staff and class records" tag:
  - `RecordSubjectKind` gains `staff` and `class`, so `/api/record-templates/{subjectKind}…` and
    `GET /api/record-forms/{subjectKind}` serve them. A staff field must be `staff_only`; a class
    field `staff_only` or `teachers`, and never sensitive (422 `RECORD_FIELD_INVALID`). The form
    route now needs the subject's own update permission (`staffRecord:update`, `timetable:manage`).
  - `GET/PUT /api/staff/{staffUserId}/records`, `POST …/{fieldId}/reveal`,
    `PUT/PATCH/DELETE …/{fieldId}/document`, `GET …/{fieldId}/document/download`
    (`StaffRecordParam`, `StaffRecordFieldParam`), gated on the new permissions `staffRecord:read`,
    `staffRecord:update` and `staffRecord:readSensitive`. A PRINCIPAL's response leaves sensitive
    fields out.
  - `GET /api/me/staff-record` and `GET /api/me/staff-record/{fieldId}/document/download`
    (`SelfRecordFieldParam`): a member of staff's own non-sensitive fields; 403 for anyone holding
    no staff role.
  - `GET/PUT /api/classes/{classId}/records`, `PUT/PATCH/DELETE …/{fieldId}/document`,
    `GET …/{fieldId}/document/download` (`ClassRecordParam`, `ClassRecordFieldParam`): read with the
    new `classRecord:read`, edited with `timetable:manage`. No reveal: class fields are never
    sensitive.
  - `GET /api/records/missing/staff` (`RecordMissingStaffList`, `RecordMissingStaff`) and
    `GET /api/records/missing/classes` (`RecordMissingClassList`, `RecordMissingClass`).
  - `POST /api/record-imports/{subjectKind}/preview` and `…/apply` (`RecordImportSubjectKind`,
    `RecordImportParam`, `RecordImportColumnBody`, `ApplyRecordImportColumnBody`,
    `RecordImportNewField`, `RecordColumnFieldType`, `RecordImportPreview`,
    `RecordImportPreviewRow`, `RecordImportTotals`, `RecordImportApplyResult`): keep an unknown
    column of the users or classes CSV import as a record field, for the subjects the caller
    created in the last 24 hours (others are `skipped`).
  - Storage content classes `staffRecord.document`, `staffRecord.sensitiveDocument` and
    `classRecord.document`.

- Student import history, original files and unmapped columns (migration 000179;
  [student-import-mapping-guide.md](../modules/student-import-mapping-guide.md#import-history-and-unmapped-columns)):
  - `POST /api/imports/students/upload` gains optional `source_key` (`UploadImportQuery`): the temp
    key of the same file staged under the new content class `import.source` (`text/csv`, 25 MiB,
    `student:import`). The stored bytes must equal the body (400 `STORAGE_CHECKSUM_MISMATCH`); the
    file is kept as the import's original. `ImportRecord` gains `source_file` (`ImportSourceFile`:
    `file_name`, `size_bytes`, `uploaded_at`, `stored`, `expires_at`, `removed_at`,
    `removed_reason`).
  - `GET /api/imports/students` items are now `ImportListItem`: `ImportRecord` plus
    `uploaded_by_name`, `confirmed_by_name`, `unmapped_column_count`, `cells_available`.
  - `GET /api/imports/students/{importId}/source` (one-minute signed URL, audited;
    `ImportSourceDownload`) and `DELETE /api/imports/students/{importId}/source` (204). 404
    `IMPORT_SOURCE_NOT_FOUND` once the file is gone.
  - `GET /api/imports/students/{importId}/columns` (`UnmappedColumns`, `UnmappedColumn`): unmapped
    columns with a suggested field type, suggested options, `suggested_sensitive`,
    `sensitive_reason` and what each was applied to.
  - `POST /api/imports/students/{importId}/columns/preview` (`ImportColumnTarget` →
    `ImportColumnPreview`, `ImportColumnPreviewRow`) and `POST …/columns/apply`
    (`ApplyImportColumnBody` → `ImportColumnApplyResult`): write a completed import's unmapped
    column to an existing or new (`ImportColumnNewField`) student or parent record field, for the
    people the import itself wrote. Both need `studentRecord:update` too; a new field needs
    `recordTemplate:manage`. New error codes: `IMPORT_COLUMN_NOT_FOUND`,
    `IMPORT_CELLS_UNAVAILABLE`, `IMPORT_COLUMN_PREVIEW_STALE`, `IMPORT_RECORD_DRAFT_PENDING`.
  - `GET`/`PUT /api/imports/students/settings` (`ImportSettings`, `UpdateImportSettingsBody`):
    how long originals and leftover cells are kept, 1-180 days (default 180).
  - `GET /api/platform/import-signals/unmapped-headers` (`platform:read`, `UnmappedHeaderSignal`):
    normalized unmapped header text with school and import counts, shown once 3 schools share it.
  - `ContentClass` (storage uploads) gains `import.source`.

- `GET /api/privacy/dsr` (`privacy:manageDsr`): the school's per-person export and erasure
  requests, newest first, optionally for one `subject_user_id` (`DataSubjectRequestListQuery`,
  `SchoolDataSubjectRequestList`, `SchoolDataSubjectRequest` = `DataSubjectRequest` plus
  `subject_display_name`). A closure's whole-school request is not listed; a download link is
  still signed per request by `GET /api/privacy/dsr/{requestId}`.
- Finance corrections through the refund maker-checker queue (migration 000177):
  - `POST /api/finance/invoices/{invoiceId}/cancellation` and
    `POST /api/finance/payments/{paymentId}/reversal` (maker, `billing:update`; body
    `CorrectionRequestBody`: `reason_code`, required `reason_notes`; params `CorrectionInvoiceParam`,
    `CorrectionPaymentParam`). Each creates a pending request; the existing
    `POST /api/finance/refunds/{refundId}/approve` (`billing:refund`, a different user) cancels the
    Sales Invoice or Payment Entry in ERPNext and completes it. 409 `INVOICE_NOT_CANCELLABLE` (not
    submitted, or a payment or credit note is against it), `PAYMENT_NOT_REVERSIBLE` (not confirmed,
    or no invoice), `ADJUSTMENT_ALREADY_REQUESTED` (one open or completed request per invoice or
    payment).
  - `Refund` gains `kind` (named enum `RefundKind`: `credit_note`, `invoice_cancellation`,
    `payment_reversal`); `RefundQuery` gains `kind`. `ReasonCode` gains `write_off`: a credit note
    that clears what is still owed, refused above the outstanding balance with 400
    `WRITE_OFF_EXCEEDS_OUTSTANDING`.
  - `PaymentStatus` gains `reversed`.
- `GET /api/finance/reports/collections-by-method` (`report:viewFinancial`): confirmed payments per
  day, currency and method between `from_date` and `to_date` (at most 400 days), with range totals
  (`CollectionsByMethodQuery`, `CollectionsByMethodReport`, `CollectionsByMethodRow`,
  `CollectionsByMethodTotal`). Read from Studafy's payment records, not ERPNext.
- Sales tax (VAT) settings (migration 000178): `GET /api/finance/tax-settings` (`billing:read`),
  `PUT /api/finance/tax-settings` (`organization:manageSettings`) (`TaxSettings`,
  `UpdateTaxSettingsBody`). Off by default; when on, the billing worker adds an ERPNext "On Net
  Total" tax row to every invoice it generates and zero-rates exempt fee categories.
  `InvoiceDetail` gains `net_total`, `taxes` (`InvoiceTax[]`) and `tax_registration_number`; the
  payment receipt prints the registration number.
- `GET /api/finance/students/{studentId}` (`billing:read`): one student's identity, enrolment status
  and family for finance's per-student account page (`FinanceStudentIdentity`,
  `FinanceStudentIdParam`), withdrawn students included.
- `GET /api/finance/payments`: `payment_mode`, `date_from`, `date_to` and `search` (payment or
  invoice number, student name or admission number); `PaymentList` gains `totals`
  (`PaymentTotal[]`: confirmed money matching the filters, every page, per currency).
- `GET /api/finance/invoices`: `issued_from`, `issued_to`, `due_from`, `due_to` (inclusive; a
  backwards range is a 400).

- Global search covers twenty record types (`GET /api/search`, migration 000171):
  - Named query enum `SearchType` (`students`, `users`, `invoices`, `materials`, `classes`,
    `sections`, `subjects`, `grade_levels`, `academic_years`, `terms`, `rooms`, `families`,
    `announcements`, `events`, `incidents`, `evaluations`, `fee_structures`, `scholarships`,
    `expenses`, `notifications`); `SearchQuery` gains `types` (array of `SearchType`, repeated or
    comma-separated; omitted = all) and `offset` (0–1000, default 0).
  - `GlobalSearchResult` gains `types` (the requested `SearchType[]`, echoed) and `totals`
    (`GlobalSearchTotals`, one integer per type: total matches the caller can see, 0 when not
    requested or not permitted). `results` is now the named `GlobalSearchResults` and always carries
    all twenty arrays.
  - New hit schemas: `ClassSearchHit`, `SectionSearchHit`, `SubjectSearchHit`,
    `GradeLevelSearchHit`, `AcademicYearSearchHit`, `TermSearchHit`, `RoomSearchHit`,
    `FamilySearchHit`, `AnnouncementSearchHit`, `EventSearchHit`, `IncidentSearchHit`,
    `EvaluationSearchHit`, `FeeStructureSearchHit`, `ScholarshipSearchHit`, `ExpenseSearchHit`,
    `NotificationSearchHit`. Each section is gated by the permission its own list endpoint requires
    (incidents: `principalDashboard:view` and `disciplineIncident:read`; notifications: the
    caller's own inbox) and narrowed by the same row scope.

- School-defined student and parent records (see
  [`docs/modules/student-records.md`](../modules/student-records.md)), tag "Student and parent
  records":
  - Template editor (`recordTemplate:manage`): `GET /api/record-templates/{subjectKind}`,
    `POST …/fields`, `PATCH …/fields/{fieldId}` (edit or `archived`), `PUT …/field-order`,
    `POST …/publish` (`RecordTemplate`, `RecordTemplateField`, `CreateRecordFieldBody`,
    `UpdateRecordFieldBody`, `ReorderRecordFieldsBody`, `RecordTemplateVersion`). 409
    `RECORD_FIELD_LOCKED` for a published field's type or a sensitive field made standard; 409
    `RECORD_NOTHING_TO_PUBLISH`.
  - `GET /api/record-forms/{subjectKind}` (`studentRecord:update`): the published form (`RecordForm`,
    `RecordFieldDefinition`).
  - Records for `/api/students/{studentId}` and `/api/parents/{parentUserId}`: `GET`/`PUT …/records`
    (`SubjectRecords`, `RecordEntry`, `UpdateRecordsBody`, `RecordAnswerInput`, `RecordValue`);
    `POST …/records/{fieldId}/reveal` (`studentRecord:readSensitive`, audited, `RevealedRecordValue`);
    `PUT`/`PATCH`/`DELETE …/records/{fieldId}/document` and `GET …/document/download`
    (`AttachRecordDocumentBody`, `UpdateRecordDocumentBody`, `RecordDocument`,
    `RecordDocumentDownload`). Sensitive values are always `value: null` with a `mask` outside the
    reveal call. Record responses carry `Cache-Control: no-store`.
  - Missing information (`studentRecord:read`): `GET /api/records/missing/students`,
    `…/parents`, `…/summary` (`RecordMissingQuery` with the named `RecordMissingIssue` filter,
    echoed as `issue`; `RecordMissingStudentList`, `RecordMissingParentList`, `RecordMissingSummary`).
  - `POST /api/students` and `POST /api/users` (PARENT only): optional `records`
    (`RecordAnswerInput[]`), written in the same transaction; needs `studentRecord:update`.
  - Storage content classes `record.document` and `record.sensitiveDocument` for
    `POST /api/storage/uploads/request-upload`.
  - Error codes `RECORD_TEMPLATE_NOT_PUBLISHED`, `RECORD_NOTHING_TO_PUBLISH`,
    `RECORD_FIELD_NOT_FOUND`, `RECORD_FIELD_INVALID`, `RECORD_FIELD_LOCKED`,
    `RECORD_FIELD_NOT_DOCUMENT`, `RECORD_FIELD_NOT_SENSITIVE`, `RECORD_VALUE_INVALID`,
    `RECORD_SUBJECT_NOT_FOUND`, `RECORD_DOCUMENT_NOT_FOUND`, `RECORD_KEY_UNAVAILABLE`.
  - Student import: `StudentImportColumnMapping.records` (template field id -> source column),
    `ImportDiffRow.records` (`ImportDiffRecordValue`, sensitive values masked),
    `ImportDiffRow.parent_conflict`, `parent_group_line`, `parent_email`, `parent_name`,
    `ImportDiff.totals.parent_conflicts`, and `ImportSummary.parent_conflicts` / `record_answers`.

- Linking parents and children (see
  [`docs/modules/finance-module-guide.md`](../modules/finance-module-guide.md#how-parents-and-children-get-linked)):
  - `POST /api/users`: optional `children` (`CreateUserChild`: `student_id`, `relationship`) links a
    new PARENT to students in the same transaction. It is refused with 400 for any other role or a
    student listed twice, with 404 for a student outside the school (nothing is created), and with 403
    without `parent:link`. The response now documents 404.
  - `GET /api/finance/unlinked/students`, `GET /api/finance/unlinked/parents` and
    `GET /api/finance/unlinked/summary` (`billing:read`): enrolled students with no guardian and
    PARENT accounts with no children, searchable and offset-paginated (`FinanceUnlinkedQuery`;
    `FinanceUnlinkedStudentList`, `FinanceUnlinkedParentList`, `FinanceUnlinkedSummary`).
  - `POST /api/finance/invoices/batches/preflight` (`billing:read`, writes nothing): resolves a
    batch's targets (`InvoiceBatchPreflightBody`, same rules as `CreateInvoiceBatchBody`) and
    reports `total_count`, `unlinked_count` and the first 100 `unlinked_students`
    (`InvoiceBatchPreflight`, `InvoiceBatchUnlinkedStudent`).

- Paid features and school licensing (see
  [`docs/billing/feature-licensing.md`](../billing/feature-licensing.md)):
  - `GET /api/me/features`: the caller's paid features with their verdicts.
  - School licenses and seats: `/api/school/license` (overview, seats, eligible people, change
    requests) and the super admin's `/api/platform/schools/{schoolId}/licenses` console.
  - License billing: the school's quotes, invoices, receipts and payments under
    `/api/school/license/{quotes,invoices,payments,receipts}`; the super admin's price settings,
    bank details, calculator (`POST /api/platform/licenses/quote`), cross-school invoices, pending
    receipts and finance totals under `/api/platform/licenses/*`, and quotes, invoices, payments and
    receipts under `/api/platform/schools/{schoolId}/license-*`.
  - AI routes answer `429 FEATURE_LIMIT_REACHED` when a tier's monthly unit limit is used up.
  - The super admin's license console: `GET /api/platform/features`,
    `PATCH /api/platform/features/{featureKey}`, `GET`/`POST /api/platform/tiers`,
    `PUT /api/platform/tiers/{planId}`, `GET /api/platform/licenses` (across schools, with
    expiring / nearly-full / unpaid filters), `GET /api/platform/licenses/change-requests`,
    `GET /api/platform/licenses/usage` and `GET /api/platform/schools/{schoolId}/license-console`.
  - The school's side: `GET /api/school/license/people` (everyone in an audience with their seat
    and personal subscription end date) and `GET /api/school/license/tiers` (what each tier gives,
    without prices).
- Finance family accounts (`/api/finance/families`, payments, profile, reminders, statements),
  payment receipts (`GET /api/finance/payments/{paymentId}/receipt`), reminders and the sibling
  discount (`/api/finance/sibling-discount`).
- Year-scoped academic grading under `/api/grading/*`: scales, programs, subject configs, teacher
  assignments, mark sheets and marks, results preview and finalization, certificates.
- Public account deletion without the app or a session (ST-302; see
  [`docs/modules/account-deletion.md`](../modules/account-deletion.md#web-deletion-flow-no-sign-in)).
  Both unauthenticated (`security: []`), CSRF-exempt and `auth-strict` rate-limited:
  - `POST /api/account/deletion-requests` (`AccountDeletionRequest`: `email`, `captcha_token`)
    emails a one-hour, single-use deletion link if the address has accounts. Always `202` with the
    same `AccountDeletionRequestAccepted` body, so it does not disclose whether an address is
    registered. `400 CAPTCHA_INVALID` on a failed Turnstile check.
  - `POST /api/account/deletion-requests/confirm` (`AccountDeletionConfirm`: `token`) deletes every
    active account under that address through the same pipeline as `POST /api/account/deletion`,
    answering `202` with `AccountDeletionConfirmed`: `accounts[]` (`school_name`, `request_id`,
    `completes_by`) and `retained_records`. `400 VERIFICATION_TOKEN_INVALID` for an unknown,
    expired or used token.
- `POST /api/account/deletion` — self-service account deletion (ST-301; see
  [`docs/modules/account-deletion.md`](../modules/account-deletion.md)). Bearer-authenticated
  only; the caller is the subject. Signs out every session, detaches the account from the school,
  stops AI add-on billing and files an erasure request, answering `202` with an `AccountDeletion`
  body: `request_id`, `status`, `requested_at`, `completes_by`, `ai_subscriptions_canceled` and
  `retained_records` (`RetainedRecord`: `category`, `description`, `legal_basis`). New `Account`
  tag and error code `APPLE_TOKEN_REVOCATION_FAILED`.
- `POST /api/auth/login/review`: email/password login for the App Store / Play reviewer demo
  tenant only (ST-303; see [`docs/runbooks/app-review-access.md`](../runbooks/app-review-access.md)).
  Public, rate-limited `auth-strict`, and answers 404 unless `REVIEW_LOGIN_PASSWORD` is configured.
  Returns the same token pair as `POST /api/auth/login/oauth`, whose response schema it reuses.
- Error code `REVIEW_TENANT_BILLING_DISABLED` (403), returned by school checkout and online fee
  payment for the reviewer demo tenant.
- Student CSV column mapping and staging (ST-299; see
  [`docs/modules/student-import-mapping-guide.md`](../modules/student-import-mapping-guide.md)):
  - `PUT /api/imports/students/{importId}/mapping` re-maps an unconfirmed import's staged rows,
    with an optional `save_as`.
  - `GET /api/imports/students/{importId}/diff` is the dry-run diff (create / update / unchanged /
    conflict) against live data.
  - `GET|POST /api/imports/students/mappings` and
    `PATCH|DELETE /api/imports/students/mappings/{mappingId}` manage per-school saved column
    mappings.
  - `POST /api/imports/students/upload` takes an optional `mapping_id` query parameter and accepts
    any CSV layout (header row detection, `,`/`;`/tab delimiters).
  - `ImportRecord` gains `confirmed_by`, `header_line`, `source_headers` and `column_mapping`.
  - `ImportSummary` gains optional `students_updated` and `conflicts`.
  - Error codes `IMPORT_MAPPING_NOT_FOUND`, `IMPORT_MAPPING_NAME_EXISTS` and
    `IMPORT_MAPPING_INVALID`.

- `POST /api/subscriptions/webhook/tap` — Tap Payments charge webhooks. Authenticated by the
  `hashstring` HMAC (keyed with the Tap secret key), not a bearer token; the charge is re-read from
  Tap before use. Normalized to the same billing events as the Stripe webhook. ST-298.
- `POST /api/finance/online-payments` — start a hosted online payment for an invoice's full
  outstanding balance, at the payment provider for the school's region (Tap Payments in AE, BH,
  EG, JO, KW, OM, QA, SA; Stripe elsewhere). Open to a parent linked to the student and to staff
  with `billing:update`. ST-298.
- `GET /api/finance/online-payments/{paymentId}` — an online fee payment's status; visible to the
  payer and to staff with `billing:read`. ST-298.
- `501` and `502` problem responses. A `502` on the checkout routes and
  `GET /api/subscriptions/current/invoices` means the payment provider failed; a `501` means the
  school's provider has no equivalent for the operation. ST-298.

- `GET /meta/mobile-versions` — the forced-update floor endpoint from ST-257
  (`GET /api/mobile/config`), also served under this canonical name. Same handler, same schema,
  same unauthenticated posture; `/api/mobile/config` stays mounted unchanged because the released
  native app already calls it. ST-283.
- `POST /api/auth/sessions/revoke-others` — self-service "sign out other sessions": revokes every
  live token family the caller holds except the one behind the presented refresh token (the cookie
  for a web caller, `refresh_token` in the body otherwise), and denylists the access tokens they
  minted. Answers 400 rather than guessing when the current session cannot be identified, since a
  wrong guess would end the very session the request came in on. ST-280.
- `POST /api/announcements` — compose a school/role/class-targeted announcement, published
  immediately or, when `scheduled_at` is in the future, by the workers' publish sweep.
  `mandatory: true` sends as the un-optoutable `ADMIN_ANNOUNCEMENT` type; `mandatory: false` as
  `ANNOUNCEMENT`, which recipients may disable. Callers holding `notification:send` but not
  `notification:manage` may compose only a non-mandatory notice to a class they teach. ST-194 / ST-238.
- `GET /api/announcements` — keyset-paginated school announcement history, newest first, with each
  row's reach snapshot (`recipient_count` / `notified_count`). `notification:manage`. ST-194.
- `POST /api/privacy/dsr` — file a GDPR export or erasure request for one user
  (`PRIVACY_DSR_MANAGE`). ST-268.
- `GET /api/privacy/dsr/{requestId}` — read a data subject request's status and, once a completed
  export, a short-lived download URL. ST-268.
- `POST /api/privacy/me/dsr` — self-service: file a GDPR export or erasure request for the
  caller's own account. Bearer-authenticated only, no permission gate — the subject is always the
  caller, never a body parameter. Backs the mobile app store's account-deletion requirement (Apple
  5.1.1(v) / Google Play Data Safety); see `apps/mobile/store/review-checklist.md`.
- `GET /api/privacy/me/dsr` — the caller's own data subject request history, most recent first.
- `GET /api/ai/health` — unauthenticated black-box check reporting whether the `AI_LLM_ENABLED`
  kill switch is on. Backs the public status page's `ai` component
  (`infra/terraform/modules/monitoring`, since removed with the AWS stack); deliberately does not call the Anthropic provider. ST-264.
- `GET /api/search` — role-scoped Postgres full-text search across students, users, invoices, and
  materials, grouped per type. A section is populated only when the caller holds that type's own
  read permission (`STUDENT_READ` / `USER_READ` / `BILLING_READ` / `MATERIAL_READ`); row-level
  security within a populated section matches that type's own list endpoint. Every call is
  recorded as a `read` audit entry against `global_search`. ST-278.
- Pictures on questions in a `questions` assignment: `QuestionInput.image` takes either
  `upload_key` (a picture staged through `POST /api/storage/uploads/request-upload` with the new
  `assignment.question_image` content class, confirmed by the save) or `keep_from_question_id`
  (keep a picture already on the set). `AssignmentQuestion.image` returns it with a short-lived
  `download_url`, and is absent for a question with no picture. A question may now be a picture
  with an empty `prompt`.

### Changed

- Deleting a file now frees its storage. `DELETE /api/academics/materials/{materialId}` (with the
  material's thumbnail and preview), `DELETE /api/academics/assignments/{assignmentId}` (its
  attachments and question pictures, when it is deleted rather than archived),
  `DELETE /api/academics/assignments/{assignmentId}/attachments/{attachmentId}`,
  `DELETE /api/academics/submissions/{submissionId}/attachments/{attachmentId}` and a question save
  that drops a picture all remove the stored object once the change has committed and release its
  bytes from the school's storage quota. A file another row still points at is kept (000204
  `app.referenced_storage_keys`). An expense receipt that is replaced is a finance record and is
  never removed: `PATCH /api/finance/expenses/{expenseId}` and
  `POST /api/finance/expenses/{expenseId}/attachments` record the old and new
  `attachment_storage_key` in the audit log instead. No request or response shape changed.

- `GET /api/privacy/dsr/{requestId}` (`DataSubjectRequest`): a completed export's `download_url` now
  points at the export's ZIP archive (`dsr-exports/<school>/<request>/export.zip`: a README, the data
  as JSON with one file per table, `manifest.json`, and copies of the person's files) instead of a
  bare `manifest.json`, and works for an hour instead of 15 minutes. A key outside the request's own
  export prefix is never signed. `download_url` and `download_url_expires_at` gained descriptions.
  Same fields and types; not breaking.

- **(breaking)** `POST /api/inquiries` (`SubmitInquiry`): `phone` is now required. It must look like
  a phone number: digits with `+`, `-`, `(`, `)`, `.` and spaces, 6 to 20 digits in all; anything
  else answers 400. The sales team calls schools back, and an email address alone was too easy to
  miss. The only client, the website's "Talk to us" form, now asks for it. Migration: send a phone
  number.

- The student import's column calls take `ImportSubjectKind` (`student` | `parent`) for
  `subject_kind` in `ImportColumnTarget`, `ApplyImportColumnBody`, `ImportColumnPreview` and
  `UnmappedColumn.applied`, rather than `RecordSubjectKind`, which now also lists `staff` and
  `class`. Same accepted values as before.

- `GET /api/search` matching: the phrase is normalized (case, Arabic harakat/tatweel, alef forms,
  ى → ي, ة → ه), split into letter/digit words and matched as all of them with the last one as a
  prefix (`oma` → Omar, `inv-00` → INV-0012), replacing `websearch_to_tsquery`; names fall back to
  trigram matching (word similarity ≥ 0.5) when nothing matches exactly (for students, classes
  and subjects: nothing in the whole school, so a name outside the caller's scope gives an empty
  section rather than look-alikes). Existing hit shapes are
  unchanged; `rank` is the trigram similarity for a typo match. The audit entry also records
  `types`, `offset` and per-type `totals`.

- Student import no longer matches parents by email (see
  [`docs/modules/finance-module-guide.md`](../modules/finance-module-guide.md#how-parents-and-children-get-linked))
  **(breaking)**: `ImportDiffRow.parent` is now `create | sibling | conflict` (`existing` is gone);
  a `parent_email` that belongs to an existing account is `parent: "conflict"` with
  `parent_conflict: "PARENT_ACCOUNT_EXISTS"`, and the student is still imported with no link.
  `ImportDiffRow.link` is now `create` or null (`update` / `unchanged` are gone).
  `ImportDiff.totals.links_updated` is replaced by `parent_conflicts`.
  `PARENT_EMAIL_BELONGS_TO_STUDENT` now means only a new student in the same file; a live
  student's email is `PARENT_ACCOUNT_EXISTS`.

- `POST /api/students`: `guardians` now require `parent:link` on top of `student:create` (403
  otherwise). Each guardian is linked through the same checked, audited path as
  `POST /api/students/{studentId}/guardians`, so an unknown parent is now 404 (it was 400) and a
  parent listed twice is 400. The response now documents 404. Every role that can create students
  already holds `parent:link`.
- `PUT /api/academics/assignments/{assignmentId}/questions` takes at most 20 questions (was 100)
  and 2-4 options per multiple-choice question (was 2-6).
- Handing in a `questions` assignment now marks it and releases the grade at once: the returned
  submission is `status: graded`, `grade_status: published`, with `score` set and
  `graded_by_user_id` null. A released quiz cannot be resubmitted until the teacher returns it.

- `POST /api/school/license/change-requests` also takes `studentPlanId` / `teacherPlanId` /
  `parentPlanId` (a tier wanted per audience), and every `LicenseChangeRequest` now carries
  `studentTier` / `teacherTier` / `parentTier`.
- `GET /api/me/features` adds `schoolName` and, per feature, `schoolSeat`, `schoolOffers` and
  `renewalStop`.
- `GET /api/subscriptions/ai/offer` adds `schoolSeat` and `schoolOffers` per student;
  `POST /api/subscriptions/ai/checkout` answers `409 AI_SUBSCRIPTION_COVERED_BY_SCHOOL` for a
  student holding a school-license seat.
- `POST /api/account/deletion` now also emails the account a confirmation (`account.deleted`
  outbox event), and its audit entry records `source: "account_settings"` (`"web_request"` for the
  public flow above). No change to the HTTP contract. ST-302.
- `POST /api/subscriptions/checkout` is now web-origin only, like every other subscription purchase
  route: a `mobile` or `api` session gets `403 CHANNEL_NOT_AUTHORIZED` (already a documented
  response). The app stores forbid a native app from starting an outside purchase of a digital
  good; no client called it from mobile. ST-304 (see
  [`apps/mobile/docs/store_payment_routing.md`](../../apps/mobile/docs/store_payment_routing.md)).

### Fixed

- **Security:** academic year, term, class enrolment and exam writes were guarded only by
  sign-in, and row-level security fences them to the school, not to a role, so any signed-in
  member of a school (a student or parent included) could create, change or delete years, terms and
  exams, enrol, withdraw or transfer students, or roll the year over (closing it and archiving
  every enrolment). `POST /api/academics/years`, `PATCH`/`DELETE /api/academics/years/{yearId}`,
  `POST /api/academics/years/{yearId}/rollover`, `POST /api/academics/years/{yearId}/terms`,
  `PATCH`/`DELETE /api/academics/terms/{termId}`,
  `POST /api/academics/classes/{classId}/enrollments`,
  `DELETE /api/academics/classes/{classId}/enrollments/{studentId}`,
  `POST /api/academics/classes/{classId}/enrollments/transfer`, `POST /api/academics/exams` and
  `PATCH`/`DELETE /api/academics/exams/{examId}` now require `timetable:manage` (ORG_ADMIN,
  PRINCIPAL), like the subjects, classes and sections they belong with; anyone else gets 403.
  Reads are unchanged.
- `GET /api/finance/invoices`, `GET /api/finance/invoices/{invoiceId}` and
  `GET /api/finance/invoices/batches/{batchId}/items` returned nothing (404 for the detail) to a
  FINANCE caller: they joined the student's name under the caller's own row-level security, which
  hides every student from a role without `student:read`. They now read through the finance
  identity transaction, like the other finance lists.
- `GET /api/finance/invoices`, `GET /api/finance/invoices/batches` and
  `GET /api/finance/invoices/batches/{batchId}/items` never returned a `next_cursor`, so no list got
  past its first page.

- `POST /api/students` with `guardians` wrote no `parent_child_links` audit row; it now writes one
  per link, like the Guardians tab.
- `GET /api/teachers/me` answered `403 CHANNEL_NOT_AUTHORIZED` to mobile sessions (and required
  `TEACHER_READ`), because the web-only `/api/teachers/{teacherId}` guards matched `me` as an id.
  The id is now constrained to a UUID; `/me` is reachable from every channel as documented. ST-303.
- `GET /api/imports/students` never returned a `next_cursor`: it fetched one row past the page and
  then compared the row count against that same inflated limit. It now pages. ST-299.
