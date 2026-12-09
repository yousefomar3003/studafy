-- Setup guide: the `login_slips` step follows the slips the school generated, and the
-- `students_parents` step reports how far along it is.
--
-- `login_slips` ticked only once 80% of students, parents, teachers and attendance officers had
-- signed in. A school admin who had printed every slip saw the step stay open for weeks, with
-- nothing left to do on the page it opens. The step is about handing the slips out, so it now
-- ticks once slips were generated for every group the school has:
--
--   * app.login_slip_generations         -- one row per school and slip group (role): when slips
--                                           were first and last generated, and by whom. Written by
--                                           POST /api/users/member-setup-codes on every call, even
--                                           one that finds nobody left needing a slip: the admin
--                                           went through that group.
--   * app.school_setup_done_steps()      -- `login_slips` is done when, for each of students,
--                                           parents and teachers, slips were generated or the
--                                           school has nobody in that group yet (no active or
--                                           invited, not archived person holding the role), and
--                                           at least one group was generated. An empty group does
--                                           not hold the step back (a school may have no parents
--                                           linked yet); once people join it, it needs its slips
--                                           and the step reopens until they are generated.
--                                           Attendance officers are optional: few schools have
--                                           them. The old rule (most people have signed in) still
--                                           ticks it too, so no school that had the tick loses it:
--                                           people signed in means the slips went out.
--   * app.school_setup_step_counts()     -- "212 of 300": for a step measured over people, how many
--                                           are done out of how many. Only `students_parents`
--                                           today (enrolled students with a parent linked). The
--                                           done check reads the same numbers, so the count and
--                                           the tick never disagree. SECURITY DEFINER for the same
--                                           reason as the done check: the answer must not depend
--                                           on the caller's role scopes.
--
-- Every other check is unchanged. Depends on 000002/000025 (tenant isolation), 000007 (users,
-- user_roles), 000274 and 000276 (the setup guide functions).

SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. When login slips were generated, per school and group
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.login_slip_generations (
  school_id uuid NOT NULL,
  -- The slip group: the role the slips were generated for.
  role app.user_role NOT NULL,
  first_generated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_generated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_generated_by uuid NOT NULL,
  CONSTRAINT pk_login_slip_generations PRIMARY KEY (school_id, role),
  CONSTRAINT fk_login_slip_generations_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_login_slip_generations_generated_by FOREIGN KEY (last_generated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_login_slip_generations_role
    CHECK (role IN ('STUDENT', 'PARENT', 'INSTRUCTOR', 'ATTENDANCE_OFFICER')),
  CONSTRAINT ck_login_slip_generations_timestamps CHECK (last_generated_at >= first_generated_at)
);
CREATE INDEX idx_login_slip_generations_generated_by_fk
  ON app.login_slip_generations (last_generated_by, school_id);

COMMENT ON TABLE app.login_slip_generations IS
  'When a school generated login slips for each group (role), for the setup guide''s login_slips step (000277).';

-- 000002's default privileges grant studafy_app full DML on new tables, so revoke before granting
-- exactly what the API needs: it records a generation (insert, or update the last one).
REVOKE ALL PRIVILEGES ON TABLE app.login_slip_generations FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.login_slip_generations TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'login_slip_generations');

-- ---------------------------------------------------------------------------------------------------
-- 2. Counts behind a step
-- ---------------------------------------------------------------------------------------------------

CREATE FUNCTION app.school_setup_step_counts()
RETURNS TABLE (step_id text, done_count integer, total_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  )
  -- Enrolled students, and how many of them have a parent linked.
  SELECT 'students_parents'::text,
         (pg_catalog.count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM app.parent_child_links AS link
           WHERE link.school_id = student.school_id AND link.student_id = student.id
         )))::integer,
         pg_catalog.count(*)::integer
  FROM app.students AS student JOIN school ON school.id = student.school_id
  WHERE student.status = 'enrolled'
$function$;

REVOKE ALL ON FUNCTION app.school_setup_step_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.school_setup_step_counts() TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.school_setup_step_counts() IS
  'For guided-setup steps measured over people (students_parents): how many are done out of how many, in the armed school. Definer: answers the same whoever asks; returns counts only (000277).';

-- ---------------------------------------------------------------------------------------------------
-- 3. Which steps are done
-- ---------------------------------------------------------------------------------------------------

-- CREATE OR REPLACE keeps the function's owner, grants and comment. The body is 000276's, with
-- `students_parents` reading app.school_setup_step_counts() (same rule: enrolled students exist
-- and at least 80% have a parent linked) and the new `login_slips` rule.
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
  -- The login slip groups the step needs: whether slips were generated for each, and whether the
  -- school has anyone in it to give one to.
  slip_groups AS (
    SELECT
      EXISTS (
        SELECT 1 FROM app.login_slip_generations AS generation
        JOIN school ON school.id = generation.school_id
        WHERE generation.role = slip_group.role
      ) AS generated,
      EXISTS (
        SELECT 1
        FROM app.users AS person
        JOIN school ON school.id = person.school_id
        JOIN app.user_roles AS role
          ON role.school_id = person.school_id AND role.user_id = person.id
         AND role.role = slip_group.role
        WHERE person.status IN ('active', 'invited') AND person.archived_at IS NULL
      ) AS populated
    FROM (
      VALUES ('STUDENT'::app.user_role), ('PARENT'::app.user_role), ('INSTRUCTOR'::app.user_role)
    ) AS slip_group (role)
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
    ('students_parents', COALESCE((
      SELECT counts.total_count > 0 AND 5 * counts.done_count >= 4 * counts.total_count
      FROM app.school_setup_step_counts() AS counts
      WHERE counts.step_id = 'students_parents'
    ), false)),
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

RESET ROLE;
