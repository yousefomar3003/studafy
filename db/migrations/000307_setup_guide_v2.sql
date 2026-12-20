-- Setup guide v2: one phased plan, grouped per role, and the done checks it needs.
--
-- packages/setup-guide now lays every role's steps out in groups inside five school-wide phases,
-- adds the steps the old lists missed, moves `subjects` to the school admin and `timetable` to the
-- principal, and removes `instalments` (a payment plan is just an invoice batch with due dates, so
-- the step could only be finished by issuing the invoices that required it). This migration
-- teaches the database when every new step is done or does not apply, and fixes the old checks
-- that ticked too early or never:
--
--   * app.school_settings gains four "saved" stamps (all timestamptz, NULL until saved):
--       profile_saved_at            language or time zone saved (settings PATCH)      school_profile
--       exam_settings_saved_at      exam system saved (settings PATCH)                exam_system
--       alerts_saved_at             alerts / parent app options saved (settings PATCH) alerts_parent_app
--       remedial_settings_saved_at  remedial plan sharing saved (remedial settings)   remedial_sharing
--     `school_profile` used to be ticked by any write that bumped updated_at, the remedial toggle
--     included, and never looked at the time zone. Backfill: a school keeps its tick when its
--     settings were saved (updated_at > created_at) and its time zone is not the registration
--     default (Africa/Casablanca), or it is in Morocco, where that default is right. A school that
--     shares remedial plans with families saved that setting.
--   * app.grade_levels.stage ('kg', 'primary', 'secondary' or NULL: not said): the principal's
--     "Secondary school" group applies when a live grade is secondary. Backfilled from the grade's
--     name (English or Arabic): 11, 12 or 13, الحادي عشر, الثاني عشر, توجيهي, ثانوي, IGCSE,
--     A/AS Level, IB or Diploma is secondary; KG, روضة, تمهيدي, nursery or pre-K is kindergarten;
--     any other grade number or ordinal (Jordan's basic grades 1-10) is primary. Anything else
--     stays NULL. The grade API reads and writes it from now on.
--   * app.school_setup_step_counts()          -- two more rows next to students_parents (enrolled
--                                                students with a parent linked):
--         students_placed  enrolled students placed in a section of the active year
--         classes          the subjects the year's sections take (not excluded) that have a planned
--                          or active class with that section and subject in the current term
--   * app.school_setup_done_steps()           -- every check, below.
--   * app.school_setup_not_applicable_steps() -- the rows below.
--
-- "The year" is the school's active academic year; "the term" is the term of that year that
-- contains the school's today, else the next to start, else the latest. Pending invitations count
-- for the invitation steps: they create no user row until accepted.
--
-- THE CHECKS (new or changed ones; the others are 000303's):
--   school admin
--     school_profile       profile_saved_at is set
--     principal_access     someone active or invited holds PRINCIPAL, or an open invitation for it
--     finance_access       the same for FINANCE (a pending invitation now counts)
--     attendance_officers  someone active or invited holds ATTENDANCE_OFFICER, or an open invitation
--     exam_system          exam_settings_saved_at is set, or the year has subjects (built from it)
--     students_parents     at least 80% of enrolled students have a parent linked AND at least 95%
--                          are placed in a section of the year
--     tax_settings         the VAT settings were saved, on or off
--     sibling_discount     the sibling discount was saved, on or off
--     student_ai_offer     a live licence (awaiting payment, active or suspended) has the Student AI
--                          programme
--     student_ai_optin     the year has a Student AI sign-up window
--     alerts_parent_app    alerts_saved_at is set (extra)
--     extra_admin          two or more school admins, or an open invitation for one (extra)
--     custom_lists         a list that is not archived (extra)
--   principal
--     calendar_holidays    a holiday on the school calendar overlaps the year
--     weights              as before, AND every grade with a section in the year has its grade
--                          rules (a grade_programs row)
--     teacher_assignments  as before, but a subject a section takes is also covered by a planned or
--                          active class of the year with that section and subject (the same rule as
--                          app.teaches_section_subject)
--     homeroom_teachers    the year has sections and every section of a grade that takes one
--                          register a day has a homeroom teacher
--     external_exams       an external exam that is not archived
--     multi_year_results   an active multi-year result configuration
--     tawjihi_equivalency  an active equivalency rule set
--     classes              at least 90% of the subjects the sections take have a class this term
--     timetable            an approved timetable version of the current term (was: any in the year)
--     grading_published    the year's grading is published (active or finalized)
--     evaluation_templates an active staff evaluation criterion
--     electives            a student subject enrolment (elective or exemption) in the year (extra)
--     learning_outcomes    a learning outcome that is not archived (extra)
--     remedial_sharing     remedial_settings_saved_at is set (extra)
--     ministry_export      a ministry export template (extra)
--   finance
--     petty_cash           an active petty cash box
--     fee_structure        an active fee structure SUBMITTED in ERPNext, for the year or for no year
--                          (drafts and deleted ones no longer count: only a submitted one is billed)
--     discounts            an active scholarship (the sibling discount is the admin's own step now)
--     budgets              a budget for the fiscal year that includes the school's today (was: any)
--     payslip_settings     the payslip settings were saved (extra)
--   removed: instalments
--
-- NOT APPLICABLE (new rows; student_ai_billing and einvoicing are 000303's):
--     homeroom_teachers        neither the school nor any live grade takes one register a day
--     external_exams, graduation_requirements, multi_year_results
--                              no live grade is secondary and the step has no data of its own
--     tawjihi_equivalency      not (a secondary grade in a school in Jordan) and no rule set saved
--     student_ai_optin         no live licence with a student plan, or the school bills Student AI
--                              itself (auto_billing off); unless the year already has a window
--
-- CREATE OR REPLACE keeps the three functions' owner (studafy_admin), grants (studafy_app,
-- studafy_system) and SECURITY DEFINER: the answer must not depend on the caller's role scopes.
-- Every table they read is tenant-isolated on app.school_id, which the caller's transaction arms;
-- app.invitations has FORCE ROW LEVEL SECURITY (000138) and is read the same way as app.user_roles.
--
-- Rolling back: the repo's migrations go forward only. To undo, a new migration restores 000303's
-- function bodies and 000277's step counts; the new columns are nullable and unused by older code.
--
-- Depends on 000039 (school settings), 000147/000264 (grade levels), 000160 (grading status),
-- 000242 (app.school_today), 000274/000277/000280/000303 (the setup guide functions).

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. "Saved" stamps on the school settings
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.school_settings
  ADD COLUMN profile_saved_at timestamptz,
  ADD COLUMN exam_settings_saved_at timestamptz,
  ADD COLUMN alerts_saved_at timestamptz,
  ADD COLUMN remedial_settings_saved_at timestamptz;

COMMENT ON COLUMN app.school_settings.profile_saved_at IS
  'When the school first saved its language or time zone from the settings page (000307); the setup guide''s school_profile step.';
COMMENT ON COLUMN app.school_settings.exam_settings_saved_at IS
  'When the school first saved its exam system (exam_structure / exam_weights) (000307); the setup guide''s exam_system step.';
COMMENT ON COLUMN app.school_settings.alerts_saved_at IS
  'When the school first saved its attendance alerts, parent app, correction window or discipline visibility options (000307); the setup guide''s alerts_parent_app step.';
COMMENT ON COLUMN app.school_settings.remedial_settings_saved_at IS
  'When the school first saved whether families see remedial plans (000307); the setup guide''s remedial_sharing step.';

-- ---------------------------------------------------------------------------------------------------
-- 2. A grade's school stage
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.grade_levels
  ADD COLUMN stage text,
  ADD CONSTRAINT ck_grade_levels_stage CHECK (stage IN ('kg', 'primary', 'secondary'));

COMMENT ON COLUMN app.grade_levels.stage IS
  'The school stage the grade belongs to (000307): kg, primary (Jordan''s basic grades 1-10) or secondary (11-12; 10-12 in the Gulf). NULL: not said. The setup guide''s secondary-school steps apply when a live grade is secondary.';

-- ---------------------------------------------------------------------------------------------------
-- 3. Backfills, per school (tenant isolation is FORCED and the sentinel context above matches no row)
-- ---------------------------------------------------------------------------------------------------

DO $backfill$
DECLARE
  target_school_id uuid;
BEGIN
  FOR target_school_id IN SELECT id FROM app.schools LOOP
    PERFORM pg_catalog.set_config('app.school_id', target_school_id::text, true);

    -- Keep a genuine school_profile tick: the settings were saved and the time zone is not the
    -- registration default, unless the school is in Morocco, where the default is right.
    UPDATE app.school_settings AS settings
    SET profile_saved_at = settings.updated_at
    WHERE settings.school_id = target_school_id
      AND settings.profile_saved_at IS NULL
      AND settings.updated_at > settings.created_at
      AND (
        settings.timezone <> 'Africa/Casablanca'
        OR EXISTS (
          SELECT 1
          FROM app.schools AS school
          JOIN app.countries AS country ON country.id = school.country_id
          WHERE school.id = settings.school_id AND country.alpha2_code = 'MA'
        )
      );

    -- Sharing remedial plans with families is only ever switched on by saving the setting.
    UPDATE app.school_settings AS settings
    SET remedial_settings_saved_at = settings.updated_at
    WHERE settings.school_id = target_school_id
      AND settings.remedial_settings_saved_at IS NULL
      AND settings.remedial_plans_family_visible;

    -- The stage from the grade's English or Arabic name; secondary first ("الثاني عشر" also holds
    -- the ordinal of grade 2), then kindergarten, then any other grade number or ordinal.
    UPDATE app.grade_levels AS grade
    SET stage = CASE
      WHEN grade.name ~* '(^|[^0-9])1[1-3]([^0-9]|$)'
        OR grade.name ~* '(igcse|a[ -]?levels?|as[ -]levels?|\mib\M|diploma|secondary|tawjihi)'
        OR grade.name ~ '(^|[^٠-٩])١[١-٣]([^٠-٩]|$)'
        OR (grade.name || ' ' || COALESCE(grade.name_ar, ''))
             ~ '(الحادي عشر|الثاني عشر|توجيهي|ثانوي)'
        THEN 'secondary'
      WHEN grade.name ~* '(\mk ?g\M|\mkg[0-9]|kindergarten|nursery|pre[ -]?k|reception)'
        OR (grade.name || ' ' || COALESCE(grade.name_ar, '')) ~ '(روضة|رياض|تمهيدي|بستان|حضانة)'
        THEN 'kg'
      WHEN grade.name ~ '[0-9٠-٩]'
        OR grade.name ~* '(grade|year|primary|elementary|middle|basic)'
        OR (grade.name || ' ' || COALESCE(grade.name_ar, ''))
             ~ '(الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|أساسي|اساسي|ابتدائي|إعدادي|اعدادي|متوسط)'
        THEN 'primary'
    END
    WHERE grade.school_id = target_school_id AND grade.stage IS NULL;
  END LOOP;
  PERFORM pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
END
$backfill$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Counts behind a step
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.school_setup_step_counts()
RETURNS TABLE (step_id text, done_count integer, total_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  ),
  current_year AS (
    SELECT academic_year.id
    FROM app.academic_years AS academic_year, school
    WHERE academic_year.school_id = school.id AND academic_year.status = 'active'
    ORDER BY academic_year.starts_on DESC, academic_year.id
    LIMIT 1
  ),
  -- The term of the year that contains today, else the next to start, else the latest.
  current_term AS (
    SELECT term.id
    FROM app.terms AS term
    JOIN current_year ON current_year.id = term.academic_year_id
    JOIN school ON school.id = term.school_id
    ORDER BY
      CASE
        WHEN app.school_today() BETWEEN term.starts_on AND term.ends_on THEN 0
        WHEN term.starts_on > app.school_today() THEN 1
        ELSE 2
      END,
      CASE WHEN term.starts_on > app.school_today() THEN term.starts_on END ASC,
      term.starts_on DESC,
      term.id
    LIMIT 1
  ),
  year_sections AS (
    SELECT section.id, section.grade_level_id, section.academic_year_id, section.school_id
    FROM app.sections AS section
    JOIN current_year ON current_year.id = section.academic_year_id
    JOIN school ON school.id = section.school_id
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    WHERE section.archived_at IS NULL AND grade.archived_at IS NULL
  ),
  -- A section's own config replaces the grade default for that subject; excluded: not taken.
  section_subjects AS (
    SELECT section.id AS section_id, section.school_id, section.academic_year_id, config.subject_id,
           (pg_catalog.array_agg(config.is_excluded ORDER BY (config.section_id IS NULL)))[1]
             AS excluded
    FROM year_sections AS section
    JOIN app.subject_configs AS config
      ON config.school_id = section.school_id
     AND config.academic_year_id = section.academic_year_id
     AND config.grade_level_id = section.grade_level_id
     AND (config.section_id IS NULL OR config.section_id = section.id)
    GROUP BY section.id, section.school_id, section.academic_year_id, config.subject_id
  ),
  enrolled AS (
    SELECT student.id, student.school_id
    FROM app.students AS student JOIN school ON school.id = student.school_id
    WHERE student.status = 'enrolled'
  )
  -- Enrolled students, and how many of them have a parent linked.
  SELECT 'students_parents'::text,
         (pg_catalog.count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM app.parent_child_links AS link
           WHERE link.school_id = enrolled.school_id AND link.student_id = enrolled.id
         )))::integer,
         pg_catalog.count(*)::integer
  FROM enrolled
  UNION ALL
  -- Enrolled students, and how many of them are placed in a section of the year.
  SELECT 'students_placed'::text,
         (pg_catalog.count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM app.student_sections AS placement
           JOIN current_year ON current_year.id = placement.academic_year_id
           WHERE placement.school_id = enrolled.school_id AND placement.student_id = enrolled.id
         )))::integer,
         pg_catalog.count(*)::integer
  FROM enrolled
  UNION ALL
  -- The subjects the year's sections take, and how many have a class this term.
  SELECT 'classes'::text,
         (pg_catalog.count(*) FILTER (WHERE EXISTS (
           SELECT 1
           FROM app.classes AS class
           JOIN current_term ON current_term.id = class.term_id
           JOIN app.courses AS course
             ON course.id = class.course_id AND course.school_id = class.school_id
           WHERE class.school_id = taken.school_id
             AND class.section_id = taken.section_id
             AND course.subject_id = taken.subject_id
             AND class.status IN ('planned', 'active')
         )))::integer,
         pg_catalog.count(*)::integer
  FROM section_subjects AS taken
  WHERE NOT taken.excluded
$function$;

COMMENT ON FUNCTION app.school_setup_step_counts() IS
  'For guided-setup steps measured over people or subjects, in the armed school: students_parents (enrolled students with a parent linked), students_placed (enrolled students in a section of the active year) and classes (subjects the year''s sections take with a class this term), as done out of total. Definer: answers the same whoever asks; returns counts only (000277, 000307).';

-- ---------------------------------------------------------------------------------------------------
-- 5. Which steps are done
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.school_setup_done_steps()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  ),
  -- The school's settings row (none until something was saved).
  settings AS (
    SELECT settings.*
    FROM app.school_settings AS settings JOIN school ON school.id = settings.school_id
  ),
  -- The school's active academic year ("the year" in every check below).
  current_year AS (
    SELECT academic_year.id, academic_year.starts_on, academic_year.ends_on,
           academic_year.grading_config_status
    FROM app.academic_years AS academic_year, school
    WHERE academic_year.school_id = school.id AND academic_year.status = 'active'
    ORDER BY academic_year.starts_on DESC, academic_year.id
    LIMIT 1
  ),
  -- The term of the year that contains today, else the next to start, else the latest.
  current_term AS (
    SELECT term.id
    FROM app.terms AS term
    JOIN current_year ON current_year.id = term.academic_year_id
    JOIN school ON school.id = term.school_id
    ORDER BY
      CASE
        WHEN app.school_today() BETWEEN term.starts_on AND term.ends_on THEN 0
        WHEN term.starts_on > app.school_today() THEN 1
        ELSE 2
      END,
      CASE WHEN term.starts_on > app.school_today() THEN term.starts_on END ASC,
      term.starts_on DESC,
      term.id
    LIMIT 1
  ),
  -- Sections of the year, and the subjects each takes: a section's own config replaces the grade
  -- default for that subject, and an excluded one means the section does not take it.
  year_sections AS (
    SELECT section.id, section.grade_level_id, section.academic_year_id, section.school_id,
           section.homeroom_teacher_id
    FROM app.sections AS section
    JOIN current_year ON current_year.id = section.academic_year_id
    JOIN school ON school.id = section.school_id
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    WHERE section.archived_at IS NULL AND grade.archived_at IS NULL
  ),
  section_subjects AS (
    SELECT section.id AS section_id, section.school_id, section.academic_year_id, config.subject_id,
           (pg_catalog.array_agg(config.is_excluded ORDER BY (config.section_id IS NULL)))[1]
             AS excluded
    FROM year_sections AS section
    JOIN app.subject_configs AS config
      ON config.school_id = section.school_id
     AND config.academic_year_id = section.academic_year_id
     AND config.grade_level_id = section.grade_level_id
     AND (config.section_id IS NULL OR config.section_id = section.id)
    GROUP BY section.id, section.school_id, section.academic_year_id, config.subject_id
  ),
  year_configs AS (
    SELECT config.id, config.grading_method
    FROM app.subject_configs AS config
    JOIN current_year ON current_year.id = config.academic_year_id
    JOIN school ON school.id = config.school_id
    WHERE NOT config.is_excluded
  ),
  -- The roles someone active or invited (and not archived) holds, with how many hold each.
  role_holders AS (
    SELECT role.role, pg_catalog.count(DISTINCT person.id) AS people
    FROM app.user_roles AS role
    JOIN school ON school.id = role.school_id
    JOIN app.users AS person ON person.id = role.user_id AND person.school_id = role.school_id
    WHERE person.status IN ('active', 'invited') AND person.archived_at IS NULL
    GROUP BY role.role
  ),
  -- The roles of the invitations still open (sent, not revoked, not accepted, not expired).
  open_invites AS (
    SELECT DISTINCT invitation.role
    FROM app.invitations AS invitation
    JOIN school ON school.id = invitation.school_id
    WHERE invitation.revoked_at IS NULL AND invitation.consumed_at IS NULL
      AND invitation.expires_at > CURRENT_TIMESTAMP
  ),
  counts AS (
    SELECT counts.step_id, counts.done_count, counts.total_count
    FROM app.school_setup_step_counts() AS counts
  ),
  -- The login slip groups the step needs: whether slips were generated for each, and whether the
  -- school has anyone in it to give one to.
  slip_groups AS (
    SELECT
      EXISTS (
        SELECT 1 FROM app.login_slip_generations AS generation
        JOIN school ON school.id = generation.school_id
        WHERE generation.role = slip_group.role
      ) AS generated,
      EXISTS (SELECT 1 FROM role_holders WHERE role_holders.role = slip_group.role) AS populated
    FROM (
      VALUES ('STUDENT'::app.user_role), ('PARENT'::app.user_role), ('INSTRUCTOR'::app.user_role)
    ) AS slip_group (role)
  ),
  checks (step_id, done) AS (
    VALUES
    -- School admin -----------------------------------------------------------------------------
    -- 000307: the language or time zone was saved (another card's save no longer counts).
    ('school_profile', EXISTS (SELECT 1 FROM settings WHERE settings.profile_saved_at IS NOT NULL)),
    ('academic_year', EXISTS (
      SELECT 1 FROM app.terms AS term JOIN current_year ON current_year.id = term.academic_year_id
    )),
    -- 000307: a pending invitation counts as much as an account.
    ('principal_access',
      EXISTS (SELECT 1 FROM role_holders WHERE role_holders.role = 'PRINCIPAL')
      OR EXISTS (SELECT 1 FROM open_invites WHERE open_invites.role = 'PRINCIPAL')),
    ('finance_access',
      EXISTS (SELECT 1 FROM role_holders WHERE role_holders.role = 'FINANCE')
      OR EXISTS (SELECT 1 FROM open_invites WHERE open_invites.role = 'FINANCE')),
    ('teachers_staff', EXISTS (
      SELECT 1
      FROM app.teachers AS teacher
      JOIN school ON school.id = teacher.school_id
      JOIN app.user_roles AS role
        ON role.school_id = teacher.school_id AND role.user_id = teacher.user_id
       AND role.role = 'INSTRUCTOR'
      WHERE teacher.employment_status NOT IN ('terminated', 'archived')
    )),
    ('attendance_officers',
      EXISTS (SELECT 1 FROM role_holders WHERE role_holders.role = 'ATTENDANCE_OFFICER')
      OR EXISTS (SELECT 1 FROM open_invites WHERE open_invites.role = 'ATTENDANCE_OFFICER')),
    -- 000307: the exam system was saved, or the year has subjects (they were built from it).
    ('exam_system',
      EXISTS (SELECT 1 FROM settings WHERE settings.exam_settings_saved_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM year_configs)),
    ('grades_sections', EXISTS (SELECT 1 FROM current_year) AND EXISTS (
      SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
      WHERE grade.archived_at IS NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
      WHERE grade.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM year_sections WHERE year_sections.grade_level_id = grade.id)
    )),
    ('subjects', EXISTS (SELECT 1 FROM year_sections) AND NOT EXISTS (
      SELECT 1 FROM year_sections AS section
      WHERE NOT EXISTS (
        SELECT 1 FROM app.subject_configs AS config
        WHERE config.school_id = section.school_id
          AND config.academic_year_id = section.academic_year_id
          AND config.grade_level_id = section.grade_level_id
          AND config.section_id IS NULL AND NOT config.is_excluded
      )
    )),
    -- 000280: saved once from the attendance settings (mode and school days).
    ('attendance_settings', EXISTS (
      SELECT 1 FROM settings WHERE settings.attendance_settings_saved_at IS NOT NULL
    )),
    ('records', EXISTS (
      SELECT 1 FROM app.record_templates AS template JOIN school ON school.id = template.school_id
      WHERE template.published_version > 0
    )),
    -- 000307: most students have a parent linked AND nearly all (95%) are placed in a section.
    ('students_parents', COALESCE((
      SELECT linked.total_count > 0
         AND 5 * linked.done_count >= 4 * linked.total_count
         AND 20 * placed.done_count >= 19 * placed.total_count
      FROM counts AS linked, counts AS placed
      WHERE linked.step_id = 'students_parents' AND placed.step_id = 'students_placed'
    ), false)),
    -- 000307: the VAT settings and the sibling discount were saved, on or off.
    ('tax_settings', EXISTS (
      SELECT 1 FROM app.school_tax_settings AS tax JOIN school ON school.id = tax.school_id
    )),
    -- 000303: e-invoicing is on and sending for real (a dry run does not count).
    ('einvoicing', EXISTS (
      SELECT 1 FROM app.school_einvoicing_settings AS einvoicing
      JOIN school ON school.id = einvoicing.school_id
      WHERE einvoicing.is_enabled AND einvoicing.environment = 'production'
    )),
    ('sibling_discount', EXISTS (
      SELECT 1 FROM app.sibling_discount_settings AS sibling
      JOIN school ON school.id = sibling.school_id
    )),
    -- 000303: the late fee rule and the financial hold were saved, on or off.
    ('late_fee_rule', EXISTS (
      SELECT 1 FROM app.school_late_fee_settings AS late_fee
      JOIN school ON school.id = late_fee.school_id
    )),
    ('financial_hold', EXISTS (
      SELECT 1 FROM app.financial_hold_settings AS hold
      JOIN school ON school.id = hold.school_id
    )),
    -- 000307: a live licence carries the Student AI programme.
    ('student_ai_offer', EXISTS (
      SELECT 1 FROM app.school_licenses AS licence JOIN school ON school.id = licence.school_id
      WHERE licence.ai_programme_version_id IS NOT NULL
        AND licence.status IN ('awaiting_payment', 'active', 'suspended')
    )),
    ('login_slips', (
      -- Slips generated for every group that has anyone in it, and for at least one group.
      SELECT pg_catalog.bool_and(slip_groups.generated OR NOT slip_groups.populated)
         AND pg_catalog.bool_or(slip_groups.generated)
      FROM slip_groups
    ) OR (
      -- Or most people have already signed in (000274's rule): the slips clearly went out.
      SELECT pg_catalog.count(*) > 0
         AND 5 * pg_catalog.count(*) FILTER (WHERE person.last_login_at IS NOT NULL)
           >= 4 * pg_catalog.count(*)
      FROM app.users AS person
      JOIN school ON school.id = person.school_id
      WHERE person.status IN ('active', 'invited') AND person.archived_at IS NULL
        AND EXISTS (
          SELECT 1 FROM app.user_roles AS role
          WHERE role.school_id = person.school_id AND role.user_id = person.id
            AND role.role IN ('STUDENT', 'PARENT', 'INSTRUCTOR', 'ATTENDANCE_OFFICER')
        )
    )),
    -- 000307: the year's Student AI sign-up window was opened.
    ('student_ai_optin', EXISTS (
      SELECT 1 FROM app.ai_optin_windows AS opt_in_window
      JOIN current_year ON current_year.id = opt_in_window.academic_year_id
      JOIN school ON school.id = opt_in_window.school_id
    )),
    ('first_announcement', EXISTS (
      SELECT 1 FROM app.announcements AS announcement
      JOIN school ON school.id = announcement.school_id
      WHERE announcement.status = 'published'
    )),
    -- Extras (000307).
    ('alerts_parent_app', EXISTS (
      SELECT 1 FROM settings WHERE settings.alerts_saved_at IS NOT NULL
    )),
    ('extra_admin',
      COALESCE((SELECT role_holders.people > 1 FROM role_holders
                WHERE role_holders.role = 'ORG_ADMIN'), false)
      OR EXISTS (SELECT 1 FROM open_invites WHERE open_invites.role = 'ORG_ADMIN')),
    ('custom_lists', EXISTS (
      SELECT 1 FROM app.custom_lists AS list JOIN school ON school.id = list.school_id
      WHERE list.archived_at IS NULL
    )),
    -- Principal --------------------------------------------------------------------------------
    -- 000307: a holiday on the school calendar falls in the year.
    ('calendar_holidays', EXISTS (
      SELECT 1 FROM app.school_events AS event
      JOIN school ON school.id = event.school_id
      CROSS JOIN current_year
      WHERE event.kind = 'holiday'
        AND event.starts_on <= current_year.ends_on AND event.ends_on >= current_year.starts_on
    )),
    ('lesson_plan_approvals', EXISTS (
      SELECT 1 FROM app.academic_planning_settings AS planning
      JOIN school ON school.id = planning.school_id
    )),
    ('grading_system', EXISTS (
      SELECT 1 FROM app.grade_scales AS scale
      JOIN current_year ON current_year.id = scale.academic_year_id
      JOIN school ON school.id = scale.school_id
    )),
    -- 000307: and every grade with a section in the year has its grade rules (a program).
    ('weights', EXISTS (SELECT 1 FROM year_configs) AND NOT EXISTS (
      SELECT 1 FROM year_configs AS config
      WHERE config.grading_method = 'weighted'
        AND (
          (SELECT pg_catalog.count(*) > 0
                  AND pg_catalog.abs(COALESCE(pg_catalog.sum(category.weight), 0) - 100) > 0.001
           FROM app.subject_config_categories AS category
           WHERE category.subject_config_id = config.id AND category.scope = 'term')
          OR pg_catalog.abs(
               COALESCE((SELECT pg_catalog.sum(term_weight.weight)
                         FROM app.subject_config_term_weights AS term_weight
                         WHERE term_weight.subject_config_id = config.id), 0)
               + COALESCE((SELECT pg_catalog.sum(category.weight)
                           FROM app.subject_config_categories AS category
                           WHERE category.subject_config_id = config.id
                             AND category.scope = 'annual'), 0)
               - 100
             ) > 0.001
        )
    ) AND NOT EXISTS (
      SELECT 1 FROM year_sections AS section
      WHERE NOT EXISTS (
        SELECT 1 FROM app.grade_programs AS program
        WHERE program.school_id = section.school_id
          AND program.academic_year_id = section.academic_year_id
          AND program.grade_level_id = section.grade_level_id
      )
    )),
    ('report_card', EXISTS (
      SELECT 1 FROM app.report_card_settings AS report_card
      JOIN school ON school.id = report_card.school_id
    )),
    -- 000307: a planned or active class with the section and subject covers it too (the same rule
    -- as app.teaches_section_subject).
    ('teacher_assignments', EXISTS (
      SELECT 1 FROM section_subjects WHERE NOT section_subjects.excluded
    ) AND NOT EXISTS (
      SELECT 1 FROM section_subjects AS taken
      WHERE NOT taken.excluded
        AND NOT EXISTS (
          SELECT 1 FROM app.section_subject_teachers AS assignment
          WHERE assignment.school_id = taken.school_id
            AND assignment.academic_year_id = taken.academic_year_id
            AND assignment.section_id = taken.section_id
            AND assignment.subject_id = taken.subject_id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM app.classes AS class
          JOIN app.courses AS course
            ON course.id = class.course_id AND course.school_id = class.school_id
          WHERE class.school_id = taken.school_id
            AND class.academic_year_id = taken.academic_year_id
            AND class.section_id = taken.section_id
            AND course.subject_id = taken.subject_id
            AND class.status IN ('planned', 'active')
        )
    )),
    -- 000307: every section of a grade that takes one register a day has a homeroom teacher.
    ('homeroom_teachers', EXISTS (SELECT 1 FROM year_sections) AND NOT EXISTS (
      SELECT 1
      FROM year_sections AS section
      JOIN app.grade_levels AS grade
        ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
      LEFT JOIN settings ON true
      WHERE COALESCE(grade.attendance_mode, settings.attendance_mode, 'per_subject') = 'daily'
        AND section.homeroom_teacher_id IS NULL
    )),
    ('coordinators', EXISTS (
      SELECT 1 FROM app.subject_coordinators AS coordinator
      JOIN current_year ON current_year.id = coordinator.academic_year_id
      JOIN school ON school.id = coordinator.school_id
    )),
    -- 000307: the secondary-school configurations.
    ('external_exams', EXISTS (
      SELECT 1 FROM app.external_exams AS exam JOIN school ON school.id = exam.school_id
      WHERE exam.archived_at IS NULL
    )),
    ('graduation_requirements', EXISTS (
      SELECT 1 FROM app.graduation_requirement_sets AS requirement_set
      JOIN school ON school.id = requirement_set.school_id
      WHERE requirement_set.is_active
        AND EXISTS (
          SELECT 1 FROM app.graduation_requirements AS requirement
          WHERE requirement.school_id = requirement_set.school_id
            AND requirement.set_id = requirement_set.id
        )
    )),
    ('multi_year_results', EXISTS (
      SELECT 1 FROM app.multi_year_result_configs AS config
      JOIN school ON school.id = config.school_id
      WHERE config.is_active
    )),
    ('tawjihi_equivalency', EXISTS (
      SELECT 1 FROM app.equivalency_rule_sets AS rule_set
      JOIN school ON school.id = rule_set.school_id
      WHERE rule_set.is_active
    )),
    -- 000307: nine in ten of the subjects the sections take have a class this term.
    ('classes', COALESCE((
      SELECT counts.total_count > 0 AND 10 * counts.done_count >= 9 * counts.total_count
      FROM counts WHERE counts.step_id = 'classes'
    ), false)),
    -- 000307: an approved timetable of the current term (versions are per term).
    ('timetable', EXISTS (
      SELECT 1
      FROM app.timetable_versions AS version
      JOIN current_term ON current_term.id = version.term_id
      JOIN school ON school.id = version.school_id
      WHERE version.status = 'approved'
    )),
    -- 000307: the year's grading is published; no mark can be entered before.
    ('grading_published', EXISTS (
      SELECT 1 FROM current_year
      WHERE current_year.grading_config_status IN ('active', 'finalized')
    )),
    ('exam_weeks', EXISTS (
      SELECT 1 FROM app.exam_periods AS period
      JOIN current_year ON current_year.id = period.academic_year_id
      JOIN school ON school.id = period.school_id
    )),
    ('evaluation_templates', EXISTS (
      SELECT 1 FROM app.evaluation_criteria_templates AS criterion
      JOIN school ON school.id = criterion.school_id
      WHERE criterion.is_active
    )),
    -- Extras (000307).
    ('electives', EXISTS (
      SELECT 1 FROM app.student_subject_enrollments AS enrolment
      JOIN current_year ON current_year.id = enrolment.academic_year_id
      JOIN school ON school.id = enrolment.school_id
    )),
    ('learning_outcomes', EXISTS (
      SELECT 1 FROM app.learning_outcomes AS outcome JOIN school ON school.id = outcome.school_id
      WHERE outcome.archived_at IS NULL
    )),
    ('remedial_sharing', EXISTS (
      SELECT 1 FROM settings WHERE settings.remedial_settings_saved_at IS NOT NULL
    )),
    ('ministry_export', EXISTS (
      SELECT 1 FROM app.ministry_export_templates AS template
      JOIN school ON school.id = template.school_id
    )),
    -- Finance ----------------------------------------------------------------------------------
    ('bank_accounts', EXISTS (
      SELECT 1 FROM app.bank_accounts AS account JOIN school ON school.id = account.school_id
    )),
    ('petty_cash', EXISTS (
      SELECT 1 FROM app.petty_cash_boxes AS box JOIN school ON school.id = box.school_id
      WHERE box.is_active
    )),
    -- 000307: only a submitted fee structure can be billed (drafts and deleted ones do not count).
    ('fee_structure', EXISTS (
      SELECT 1 FROM app.fee_structure_cache AS structure
      JOIN school ON school.id = structure.school_id
      WHERE structure.is_active AND pg_catalog.lower(structure.erpnext_status) = 'submitted'
        AND (structure.academic_year_id IS NULL
             OR structure.academic_year_id = (SELECT current_year.id FROM current_year))
    )),
    -- 000307: scholarships only; the sibling discount is the school admin's own step.
    ('discounts', EXISTS (
      SELECT 1 FROM app.scholarships AS scholarship JOIN school ON school.id = scholarship.school_id
      WHERE scholarship.is_active
    )),
    -- 000303: student opening balances were posted (some row became, or already was, an opening
    -- invoice), or the opening entry for cash and bank was posted.
    ('opening_balances', EXISTS (
      SELECT 1 FROM app.opening_balance_imports AS batch
      JOIN school ON school.id = batch.school_id
      WHERE batch.created_count + batch.already_existed_count > 0
    ) OR EXISTS (
      SELECT 1 FROM app.ledger_opening_entries AS entry
      JOIN school ON school.id = entry.school_id
      WHERE entry.status = 'posted'
    )),
    ('student_ai_billing', EXISTS (
      SELECT 1 FROM app.student_ai_billing_settings AS billing
      JOIN school ON school.id = billing.school_id
    )),
    ('first_invoices', EXISTS (
      SELECT 1 FROM app.invoice_cache AS invoice JOIN school ON school.id = invoice.school_id
      WHERE pg_catalog.lower(invoice.erpnext_status) <> 'cancelled'
        AND invoice.issued_date
          >= COALESCE((SELECT current_year.starts_on FROM current_year), DATE '-infinity')
    )),
    -- 000303: the payroll settings were saved and an active person on payroll has a salary, or a
    -- payroll run got as far as approved.
    ('payroll_setup', (
      EXISTS (
        SELECT 1 FROM app.payroll_settings AS payroll JOIN school ON school.id = payroll.school_id
      ) AND EXISTS (
        SELECT 1
        FROM app.payroll_staff_profiles AS profile
        JOIN school ON school.id = profile.school_id
        WHERE profile.is_active
          AND EXISTS (
            SELECT 1 FROM app.payroll_salary_versions AS salary
            WHERE salary.school_id = profile.school_id AND salary.profile_id = profile.id
          )
      )
    ) OR EXISTS (
      SELECT 1 FROM app.payroll_runs AS run JOIN school ON school.id = run.school_id
      WHERE run.status IN ('approved', 'paid')
    )),
    -- 000307: a budget for the fiscal year that includes today ("2026" or "2026-2027").
    ('budgets', EXISTS (
      SELECT 1 FROM app.finance_budgets AS budget JOIN school ON school.id = budget.school_id
      WHERE pg_catalog.strpos(
        budget.fiscal_year,
        pg_catalog.date_part('year', app.school_today())::integer::text
      ) > 0
    )),
    -- Extra (000307).
    ('payslip_settings', EXISTS (
      SELECT 1 FROM app.payroll_payslip_settings AS payslip
      JOIN school ON school.id = payslip.school_id
    ))
  )
  SELECT COALESCE(
    pg_catalog.array_agg(checks.step_id ORDER BY checks.step_id) FILTER (WHERE checks.done),
    ARRAY[]::text[]
  )
  FROM checks
$function$;

COMMENT ON FUNCTION app.school_setup_done_steps() IS
  'Ids of the guided-setup steps (packages/setup-guide) the armed school''s data shows done. Definer: answers the same whoever asks; returns ids only (000274, guide v2 000307).';

-- ---------------------------------------------------------------------------------------------------
-- 6. Which steps do not apply
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.school_setup_not_applicable_steps()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  ),
  current_year AS (
    SELECT academic_year.id
    FROM app.academic_years AS academic_year, school
    WHERE academic_year.school_id = school.id AND academic_year.status = 'active'
    ORDER BY academic_year.starts_on DESC, academic_year.id
    LIMIT 1
  ),
  in_jordan AS (
    SELECT EXISTS (
      SELECT 1
      FROM app.schools AS this_school
      JOIN school ON school.id = this_school.id
      JOIN app.countries AS country ON country.id = this_school.country_id
      WHERE country.alpha2_code = 'JO'
    ) AS yes
  ),
  -- A live grade is secondary (app.grade_levels.stage, 000307).
  secondary AS (
    SELECT EXISTS (
      SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
      WHERE grade.archived_at IS NULL AND grade.stage = 'secondary'
    ) AS yes
  ),
  checks (step_id, not_applicable) AS (
    VALUES
    -- Student AI billing applies once the school offers Student AI: a licence on the AI programme,
    -- an opt-in window, or a billing choice already saved (000274).
    ('student_ai_billing', NOT (
      EXISTS (
        SELECT 1 FROM app.school_licenses AS licence JOIN school ON school.id = licence.school_id
        WHERE licence.ai_programme_version_id IS NOT NULL
          AND licence.status IN ('awaiting_payment', 'active', 'suspended')
      ) OR EXISTS (
        SELECT 1 FROM app.ai_optin_windows AS opt_in_window
        JOIN school ON school.id = opt_in_window.school_id
      ) OR EXISTS (
        SELECT 1 FROM app.student_ai_billing_settings AS billing
        JOIN school ON school.id = billing.school_id
      )
    )),
    -- E-invoicing is Jordan's JoFotara today: it applies to a school in Jordan, or to one that
    -- already saved e-invoicing settings (000303).
    ('einvoicing', NOT (
      (SELECT in_jordan.yes FROM in_jordan) OR EXISTS (
        SELECT 1 FROM app.school_einvoicing_settings AS einvoicing
        JOIN school ON school.id = einvoicing.school_id
      )
    )),
    -- 000307: homeroom teachers take the register only where the school or a live grade takes one
    -- register a day.
    ('homeroom_teachers', NOT (
      EXISTS (
        SELECT 1 FROM app.school_settings AS settings JOIN school ON school.id = settings.school_id
        WHERE settings.attendance_mode = 'daily'
      ) OR EXISTS (
        SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
        WHERE grade.archived_at IS NULL AND grade.attendance_mode = 'daily'
      )
    )),
    -- 000307: the secondary-school steps apply with a secondary grade, or once the step has data.
    ('external_exams', NOT (
      (SELECT secondary.yes FROM secondary) OR EXISTS (
        SELECT 1 FROM app.external_exams AS exam JOIN school ON school.id = exam.school_id
        WHERE exam.archived_at IS NULL
      )
    )),
    ('graduation_requirements', NOT (
      (SELECT secondary.yes FROM secondary) OR EXISTS (
        SELECT 1 FROM app.graduation_requirement_sets AS requirement_set
        JOIN school ON school.id = requirement_set.school_id
      )
    )),
    ('multi_year_results', NOT (
      (SELECT secondary.yes FROM secondary) OR EXISTS (
        SELECT 1 FROM app.multi_year_result_configs AS config
        JOIN school ON school.id = config.school_id
      )
    )),
    -- Tawjihi is Jordan's secondary certificate.
    ('tawjihi_equivalency', NOT (
      ((SELECT secondary.yes FROM secondary) AND (SELECT in_jordan.yes FROM in_jordan))
      OR EXISTS (
        SELECT 1 FROM app.equivalency_rule_sets AS rule_set
        JOIN school ON school.id = rule_set.school_id
      )
    )),
    -- 000307: parents can sign up only with a student plan on a live licence and Studafy billing
    -- it; a window already opened this year keeps the step on the list.
    ('student_ai_optin', NOT EXISTS (
      SELECT 1 FROM app.ai_optin_windows AS opt_in_window
      JOIN current_year ON current_year.id = opt_in_window.academic_year_id
      JOIN school ON school.id = opt_in_window.school_id
    ) AND (
      NOT EXISTS (
        SELECT 1 FROM app.school_licenses AS licence JOIN school ON school.id = licence.school_id
        WHERE licence.status IN ('awaiting_payment', 'active')
          AND licence.student_plan_id IS NOT NULL
      ) OR EXISTS (
        SELECT 1 FROM app.student_ai_billing_settings AS billing
        JOIN school ON school.id = billing.school_id
        WHERE NOT billing.auto_billing
      )
    ))
  )
  SELECT COALESCE(
    pg_catalog.array_agg(checks.step_id ORDER BY checks.step_id) FILTER (WHERE checks.not_applicable),
    ARRAY[]::text[]
  )
  FROM checks
$function$;

COMMENT ON FUNCTION app.school_setup_not_applicable_steps() IS
  'Ids of the guided-setup steps that do not apply to the armed school at all (Student AI without Student AI, JoFotara outside Jordan, homeroom teachers without daily registers, secondary-school steps without a secondary grade); left off its checklists (000274, 000303, 000307).';

RESET ROLE;
