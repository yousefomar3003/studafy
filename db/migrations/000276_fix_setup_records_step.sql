-- Setup guide: the `records` step is done only once a record template is published.
--
-- 000274 checked `template.published_version IS NOT NULL`, but that column is
-- `int NOT NULL DEFAULT 0` (000170), so the step ticked as soon as a template row existed -- the
-- first draft field creates one -- before the school had published anything. A version above 0
-- means at least one publish.
--
-- CREATE OR REPLACE keeps the function's owner, grants and comment. The body is 000274's, with
-- only that condition changed.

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
  -- The school's active academic year ("the year" in every check below).
  current_year AS (
    SELECT academic_year.id, academic_year.starts_on
    FROM app.academic_years AS academic_year, school
    WHERE academic_year.school_id = school.id AND academic_year.status = 'active'
    ORDER BY academic_year.starts_on DESC, academic_year.id
    LIMIT 1
  ),
  -- Sections of the year, and the subjects each takes: a section's own config replaces the grade
  -- default for that subject, and an excluded one means the section does not take it.
  year_sections AS (
    SELECT section.id, section.grade_level_id, section.academic_year_id, section.school_id
    FROM app.sections AS section
    JOIN current_year ON current_year.id = section.academic_year_id
    JOIN school ON school.id = section.school_id
    JOIN app.grade_levels AS grade
      ON grade.id = section.grade_level_id AND grade.school_id = section.school_id
    WHERE section.archived_at IS NULL AND grade.archived_at IS NULL
  ),
  section_subjects AS (
    SELECT section.id AS section_id, section.academic_year_id, config.subject_id,
           (pg_catalog.array_agg(config.is_excluded ORDER BY (config.section_id IS NULL)))[1]
             AS excluded
    FROM year_sections AS section
    JOIN app.subject_configs AS config
      ON config.school_id = section.school_id
     AND config.academic_year_id = section.academic_year_id
     AND config.grade_level_id = section.grade_level_id
     AND (config.section_id IS NULL OR config.section_id = section.id)
    GROUP BY section.id, section.academic_year_id, config.subject_id
  ),
  year_configs AS (
    SELECT config.id, config.grading_method
    FROM app.subject_configs AS config
    JOIN current_year ON current_year.id = config.academic_year_id
    JOIN school ON school.id = config.school_id
    WHERE NOT config.is_excluded
  ),
  checks (step_id, done) AS (
    VALUES
    -- School admin -----------------------------------------------------------------------------
    ('school_profile', EXISTS (
      SELECT 1 FROM app.school_settings AS settings JOIN school ON school.id = settings.school_id
      WHERE settings.updated_at > settings.created_at
    )),
    ('academic_year', EXISTS (
      SELECT 1 FROM app.terms AS term JOIN current_year ON current_year.id = term.academic_year_id
    )),
    ('grades_sections', EXISTS (SELECT 1 FROM current_year) AND EXISTS (
      SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
      WHERE grade.archived_at IS NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM app.grade_levels AS grade JOIN school ON school.id = grade.school_id
      WHERE grade.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM year_sections WHERE year_sections.grade_level_id = grade.id)
    )),
    ('students_parents', (
      SELECT pg_catalog.count(*) > 0
         AND 5 * pg_catalog.count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM app.parent_child_links AS link
               WHERE link.school_id = student.school_id AND link.student_id = student.id
             )) >= 4 * pg_catalog.count(*)
      FROM app.students AS student JOIN school ON school.id = student.school_id
      WHERE student.status = 'enrolled'
    )),
    ('teachers_staff', EXISTS (
      SELECT 1
      FROM app.teachers AS teacher
      JOIN school ON school.id = teacher.school_id
      JOIN app.user_roles AS role
        ON role.school_id = teacher.school_id AND role.user_id = teacher.user_id
       AND role.role = 'INSTRUCTOR'
      WHERE teacher.employment_status NOT IN ('terminated', 'archived')
    )),
    ('finance_access', EXISTS (
      SELECT 1
      FROM app.user_roles AS role
      JOIN school ON school.id = role.school_id
      JOIN app.users AS person ON person.id = role.user_id AND person.school_id = role.school_id
      WHERE role.role = 'FINANCE' AND person.status IN ('active', 'invited')
        AND person.archived_at IS NULL
    )),
    ('records', EXISTS (
      SELECT 1 FROM app.record_templates AS template JOIN school ON school.id = template.school_id
      WHERE template.published_version > 0
    )),
    ('timetable', EXISTS (
      SELECT 1
      FROM app.timetable_versions AS version
      JOIN current_year ON current_year.id = version.academic_year_id
      JOIN school ON school.id = version.school_id
      WHERE version.status = 'approved'
    )),
    ('login_slips', (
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
    ('first_announcement', EXISTS (
      SELECT 1 FROM app.announcements AS announcement
      JOIN school ON school.id = announcement.school_id
      WHERE announcement.status = 'published'
    )),
    -- Principal --------------------------------------------------------------------------------
    ('grading_system', EXISTS (
      SELECT 1 FROM app.grade_scales AS scale
      JOIN current_year ON current_year.id = scale.academic_year_id
      JOIN school ON school.id = scale.school_id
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
    )),
    ('teacher_assignments', EXISTS (
      SELECT 1 FROM section_subjects WHERE NOT section_subjects.excluded
    ) AND NOT EXISTS (
      SELECT 1 FROM section_subjects AS taken
      WHERE NOT taken.excluded
        AND NOT EXISTS (
          SELECT 1 FROM app.section_subject_teachers AS assignment
          JOIN school ON school.id = assignment.school_id
          WHERE assignment.academic_year_id = taken.academic_year_id
            AND assignment.section_id = taken.section_id
            AND assignment.subject_id = taken.subject_id
        )
    )),
    ('coordinators', EXISTS (
      SELECT 1 FROM app.subject_coordinators AS coordinator
      JOIN current_year ON current_year.id = coordinator.academic_year_id
      JOIN school ON school.id = coordinator.school_id
    )),
    ('report_card', EXISTS (
      SELECT 1 FROM app.report_card_settings AS settings JOIN school ON school.id = settings.school_id
    )),
    ('exam_weeks', EXISTS (
      SELECT 1 FROM app.exam_periods AS period
      JOIN current_year ON current_year.id = period.academic_year_id
      JOIN school ON school.id = period.school_id
    )),
    ('lesson_plan_approvals', EXISTS (
      SELECT 1 FROM app.academic_planning_settings AS settings
      JOIN school ON school.id = settings.school_id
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
    -- Finance ----------------------------------------------------------------------------------
    ('fee_structure', EXISTS (
      SELECT 1 FROM app.fee_structure_cache AS structure
      JOIN school ON school.id = structure.school_id
      WHERE structure.is_active AND pg_catalog.lower(structure.erpnext_status) <> 'cancelled'
        AND (structure.academic_year_id IS NULL
             OR structure.academic_year_id = (SELECT current_year.id FROM current_year))
    )),
    ('instalments', EXISTS (
      SELECT 1 FROM app.fee_schedule_cache AS schedule JOIN school ON school.id = schedule.school_id
      WHERE pg_catalog.lower(schedule.erpnext_status) <> 'cancelled'
    ) OR EXISTS (
      SELECT 1 FROM app.installment_cache AS instalment
      JOIN school ON school.id = instalment.school_id
    )),
    ('discounts', EXISTS (
      SELECT 1 FROM app.sibling_discount_settings AS sibling
      JOIN school ON school.id = sibling.school_id
      WHERE sibling.is_enabled
    ) OR EXISTS (
      SELECT 1 FROM app.scholarships AS scholarship JOIN school ON school.id = scholarship.school_id
      WHERE scholarship.is_active
    )),
    ('student_ai_billing', EXISTS (
      SELECT 1 FROM app.student_ai_billing_settings AS settings
      JOIN school ON school.id = settings.school_id
    )),
    ('first_invoices', EXISTS (
      SELECT 1 FROM app.invoice_cache AS invoice JOIN school ON school.id = invoice.school_id
      WHERE pg_catalog.lower(invoice.erpnext_status) <> 'cancelled'
        AND invoice.issued_date
          >= COALESCE((SELECT current_year.starts_on FROM current_year), DATE '-infinity')
    ))
  )
  SELECT COALESCE(
    pg_catalog.array_agg(checks.step_id ORDER BY checks.step_id) FILTER (WHERE checks.done),
    ARRAY[]::text[]
  )
  FROM checks
$function$;
