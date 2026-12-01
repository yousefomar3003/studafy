-- Guided setup: a checklist per school role (school admin, principal, finance) with progress.
--
-- A new school's staff do not know what to set up, or in what order, and nothing told them what was
-- still missing. The guided setup shows each role its list ("4 of 10 done") and, later, emails a
-- reminder to the people who stall. The list itself (ids, order, titles, the page each step opens)
-- lives in packages/setup-guide; this migration holds what has to be in the database:
--
--   * app.school_setup_done_steps()           -- which steps the school's REAL DATA shows done. A
--                                                step is never ticked by hand. SECURITY DEFINER:
--                                                the caller's own role scopes would hide other areas
--                                                (a FINANCE user cannot read the grading set-up, a
--                                                principal cannot read invoices), and the answer
--                                                must not depend on who asks. It returns step ids
--                                                only, never a row.
--   * app.school_setup_not_applicable_steps() -- steps that do not apply to the school at all (Student
--                                                AI billing at a school that does not offer Student
--                                                AI); left off the list, not counted.
--   * app.school_setup_skips                  -- a skippable step the school marked "not needed"
--                                                (coordinators, graduation requirements, ...). A step
--                                                the data shows done is done whatever this says.
--   * app.setup_reminders                     -- one row per person for the reminder emails: when
--                                                they became eligible, how many reminders went out,
--                                                when their progress last moved, and their
--                                                unsubscribe link token. Written by the workers'
--                                                reminder job (studafy_system) and by the person
--                                                themself through the API (their own row only).
--   * app.school_settings.setup_reminders_enabled -- the school admin can turn the reminders off for
--                                                the whole school.
--   * app.resolve_setup_reminder_token(text)  -- the public unsubscribe link carries only a token:
--                                                this finds whose it is across schools, like
--                                                app.resolve_accounts_for_deletion_request (000115).
--   * The `setupGuide.reminderEmail` outbox event and the `setup-reminder` email template: the
--     reminder job writes one event per email and the email dispatcher sends it, with its
--     suppression list, like every other transactional email. As in 000233 section 6,
--     idx_outbox_events_school_email_claim (000199) and app.outbox_pending_school_ids('email') gain
--     the event name; they must name exactly EMAIL_EVENT_NAMES
--     (apps/workers/src/queues/notifications/email/resolve.ts). The index is rebuilt in this
--     transaction (not CONCURRENTLY): the outbox is briefly write-locked while it builds. The new
--     enum value is unused here, so it is added inside the transaction.
--
-- THE CHECKS (each reads the school's active academic year where it says "the year"; with no
-- active year those steps are not done). "Most" means at least 80%.
--
--   school admin
--     school_profile        the school settings were saved at least once (updated_at > created_at:
--                           time zone, language and exam system all live there; there is no logo)
--     academic_year         an active year exists and has at least one term
--     grades_sections       every grade level in use has a section in the year (and one grade exists)
--     students_parents      enrolled students exist and most have a parent linked
--     teachers_staff        a working teacher (not terminated or archived) holds the teacher role
--     finance_access        an active or invited person holds the FINANCE role
--     records               a record template has a published version
--     timetable             a timetable version of the year is approved
--     login_slips           most students, parents, teachers and attendance officers have signed in
--     first_announcement    an announcement has been published
--   principal
--     grading_system        a grading scale exists for the year
--     subjects              every grade with a section in the year has a subject (grade default)
--     weights               the year has subjects, and every weighted one adds up to 100%: term
--                           categories to 100 (if any) and term weights + annual categories to 100,
--                           the same rule as @studafy/grading-engine summarizeWeights
--     teacher_assignments   every subject every section of the year takes has a teacher
--     coordinators          a subject coordinator is set for the year
--     report_card           the report card settings were saved
--     exam_weeks            an exam week (draft or published) exists in the year
--     lesson_plan_approvals the academic planning settings (plan lead days) were saved
--     graduation_requirements an active requirement set has at least one requirement
--   finance
--     fee_structure         an active, not cancelled fee structure exists for the year
--     instalments           a fee schedule or an instalment exists
--     discounts             the sibling discount is on, or an active scholarship exists
--     student_ai_billing    the Student AI billing choice was saved (not applicable unless the
--                           school offers Student AI)
--     first_invoices        a not cancelled invoice was issued since the year started
--
-- Depends on 000002/000025 (tenant isolation), 000039 (school settings), 000115 (token lookup
-- pattern), 000199/000233 (email claim index, pending discovery), 000246 (studafy_system).

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. The school-wide switch
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.school_settings
  ADD COLUMN setup_reminders_enabled boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN app.school_settings.setup_reminders_enabled IS
  'Whether the guided-setup reminder emails go out to this school''s staff (000274).';

-- ---------------------------------------------------------------------------------------------------
-- 2. Skipped steps
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.school_setup_skips (
  school_id uuid NOT NULL,
  -- A packages/setup-guide step id. Not a foreign key: the list lives in code.
  step_id text NOT NULL,
  skipped_by uuid NOT NULL,
  skipped_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_school_setup_skips PRIMARY KEY (school_id, step_id),
  CONSTRAINT fk_school_setup_skips_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_school_setup_skips_skipped_by FOREIGN KEY (skipped_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_school_setup_skips_step_id CHECK (step_id ~ '^[a-z][a-z0-9_]{0,63}$')
);
CREATE INDEX idx_school_setup_skips_skipped_by_fk
  ON app.school_setup_skips (skipped_by, school_id);

COMMENT ON TABLE app.school_setup_skips IS
  'Guided-setup steps a school marked as not needed (000274). Only skippable steps count; a step the data shows done stays done.';

-- ---------------------------------------------------------------------------------------------------
-- 3. Reminder state, one row per person
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.setup_reminders (
  school_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- When the person first had an unfinished checklist; the reminder schedule counts from here.
  first_eligible_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  emails_sent integer NOT NULL DEFAULT 0,
  last_sent_at timestamptz,
  -- Done + skipped steps when the job last looked, and when that number last went up.
  last_done_count integer NOT NULL DEFAULT 0,
  progress_at timestamptz,
  -- The unsubscribe link's credential: 64 random hex characters (two v4 UUIDs, 244 random bits).
  unsubscribe_token text NOT NULL DEFAULT (
    pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '')
    || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '')
  ),
  unsubscribed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_setup_reminders PRIMARY KEY (school_id, user_id),
  CONSTRAINT uq_setup_reminders_unsubscribe_token UNIQUE (unsubscribe_token),
  CONSTRAINT fk_setup_reminders_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_setup_reminders_user FOREIGN KEY (user_id, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_setup_reminders_emails_sent CHECK (emails_sent BETWEEN 0 AND 8),
  CONSTRAINT ck_setup_reminders_last_done_count CHECK (last_done_count >= 0),
  CONSTRAINT ck_setup_reminders_unsubscribe_token CHECK (unsubscribe_token ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_setup_reminders_timestamps CHECK (updated_at >= created_at)
);
CREATE INDEX idx_setup_reminders_user_fk ON app.setup_reminders (user_id, school_id);

COMMENT ON TABLE app.setup_reminders IS
  'Guided-setup reminder email state per person: eligibility, emails sent (at most 8), last progress, unsubscribe token (000274).';
COMMENT ON COLUMN app.setup_reminders.last_done_count IS
  'Done + skipped steps across the person''s checklists when the reminder job last looked.';
COMMENT ON COLUMN app.setup_reminders.progress_at IS
  'When last_done_count last went up; NULL until it first does.';
COMMENT ON COLUMN app.setup_reminders.unsubscribed_at IS
  'Set when the person turns reminders off (in the app or from the email link); NULL: they get them.';

-- ---------------------------------------------------------------------------------------------------
-- 4. Grants and RLS
-- ---------------------------------------------------------------------------------------------------

-- 000002's default privileges grant studafy_app full DML on new tables (and 000246's grant
-- studafy_system the same), so revoke from studafy_app as well as PUBLIC before granting exactly
-- what the API needs. studafy_system (the reminder job) keeps its full DML.
REVOKE ALL PRIVILEGES ON TABLE app.school_setup_skips, app.setup_reminders FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, DELETE ON TABLE app.school_setup_skips TO studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.setup_reminders TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'school_setup_skips');
SELECT app.apply_tenant_isolation('app', 'setup_reminders');

-- The API only ever touches the caller's own reminder row (the "email me" switch). The workers'
-- reminder job runs as studafy_system, which this policy does not name, so it sees every row of
-- the school it arms.
CREATE POLICY setup_reminders_owner ON app.setup_reminders
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());

-- The unsubscribe link's lookup (section 6), switched on only inside that function.
CREATE POLICY setup_reminders_token_lookup ON app.setup_reminders
  AS PERMISSIVE FOR SELECT TO studafy_admin, studafy_system
  USING (
    unsubscribe_token = NULLIF(pg_catalog.current_setting('app.setup_reminder_token', true), '')
  );

-- ---------------------------------------------------------------------------------------------------
-- 5. Which steps are done, and which do not apply
-- ---------------------------------------------------------------------------------------------------

CREATE FUNCTION app.school_setup_done_steps()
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
      WHERE template.published_version IS NOT NULL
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

REVOKE ALL ON FUNCTION app.school_setup_done_steps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.school_setup_done_steps() TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.school_setup_done_steps() IS
  'Ids of the guided-setup steps (packages/setup-guide) the armed school''s data shows done. Definer: answers the same whoever asks; returns ids only (000274).';

CREATE FUNCTION app.school_setup_not_applicable_steps()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  )
  SELECT CASE
    -- Student AI billing applies once the school offers Student AI: a licence on the AI programme,
    -- an opt-in window, or a billing choice already saved.
    WHEN EXISTS (
      SELECT 1 FROM app.school_licenses AS licence JOIN school ON school.id = licence.school_id
      WHERE licence.ai_programme_version_id IS NOT NULL
        AND licence.status IN ('awaiting_payment', 'active', 'suspended')
    ) OR EXISTS (
      SELECT 1 FROM app.ai_optin_windows AS opt_in_window
      JOIN school ON school.id = opt_in_window.school_id
    ) OR EXISTS (
      SELECT 1 FROM app.student_ai_billing_settings AS settings
      JOIN school ON school.id = settings.school_id
    )
    THEN ARRAY[]::text[]
    ELSE ARRAY['student_ai_billing']::text[]
  END
$function$;

REVOKE ALL ON FUNCTION app.school_setup_not_applicable_steps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.school_setup_not_applicable_steps() TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.school_setup_not_applicable_steps() IS
  'Ids of the guided-setup steps that do not apply to the armed school at all (Student AI billing without Student AI); left off its checklists (000274).';

-- ---------------------------------------------------------------------------------------------------
-- 6. The unsubscribe link's lookup
-- ---------------------------------------------------------------------------------------------------

-- The link carries only the token, and the school is not known yet. Same shape as
-- app.resolve_accounts_for_deletion_request (000115, 000245): a non-matching tenant plus a
-- transaction-local setting that switches on setup_reminders_token_lookup for exactly this token,
-- both put back before returning (QA-018).
CREATE FUNCTION app.resolve_setup_reminder_token(p_token text)
RETURNS TABLE (school_id uuid, user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  previous_school_id text := pg_catalog.current_setting('app.school_id', true);
  previous_token text := pg_catalog.current_setting('app.setup_reminder_token', true);
BEGIN
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'setup reminder token must be 64 lowercase hex characters'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
  PERFORM pg_catalog.set_config('app.setup_reminder_token', p_token, true);

  RETURN QUERY
  SELECT reminder.school_id, reminder.user_id
  FROM app.setup_reminders AS reminder
  WHERE reminder.unsubscribe_token = p_token;

  PERFORM pg_catalog.set_config(
    'app.school_id',
    COALESCE(NULLIF(previous_school_id, ''), '00000000-0000-0000-0000-000000000000'),
    true
  );
  PERFORM pg_catalog.set_config('app.setup_reminder_token', COALESCE(previous_token, ''), true);
END
$function$;

REVOKE ALL ON FUNCTION app.resolve_setup_reminder_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_setup_reminder_token(text) TO studafy_app;

COMMENT ON FUNCTION app.resolve_setup_reminder_token(text) IS
  'Whose guided-setup reminders an unsubscribe token turns off (school, user), across schools, for the public unsubscribe link (000274).';

-- ---------------------------------------------------------------------------------------------------
-- 7. The reminder email: outbox event and template
-- ---------------------------------------------------------------------------------------------------

ALTER TYPE app.email_template ADD VALUE IF NOT EXISTS 'setup-reminder';

SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS app.idx_outbox_events_school_email_claim;

CREATE INDEX idx_outbox_events_school_email_claim
  ON app.outbox_events (school_id, id)
  WHERE email_dispatched_at IS NULL
    AND event_name IN (
      'invitation.sent',
      'school.verificationEmailSent',
      'digest.sent',
      'notification.digestSent',
      'subscription.dunningSent',
      'subscription.seatDriftReported',
      'aiSubscription.paused',
      'aiSubscription.resumed',
      'account.deletionRequested',
      'account.deleted',
      'aiSubscription.purchaseConfirmed',
      'licenseInvoice.paymentEmail',
      'setupGuide.reminderEmail'
    );

CREATE OR REPLACE FUNCTION app.outbox_pending_school_ids(p_consumer text)
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  previous_school text := pg_catalog.current_setting('app.school_id', true);
  candidate uuid;
  pending boolean;
BEGIN
  IF p_consumer IS NULL OR p_consumer NOT IN ('relay', 'email', 'entitlement', 'notify', 'push') THEN
    RAISE EXCEPTION 'unknown outbox consumer %', p_consumer USING ERRCODE = '22023';
  END IF;

  FOR candidate IN SELECT school.id FROM app.schools AS school ORDER BY school.id LOOP
    PERFORM pg_catalog.set_config('app.school_id', candidate::text, true);

    IF p_consumer = 'relay' THEN
      -- idx_outbox_events_school_unrelayed (000022)
      pending := EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate AND event.relayed_at IS NULL
      );
    ELSIF p_consumer = 'email' THEN
      -- idx_outbox_events_school_email_claim (000199, rebuilt by 000274)
      pending := EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate
          AND event.email_dispatched_at IS NULL
          AND event.event_name IN (
            'invitation.sent',
            'school.verificationEmailSent',
            'digest.sent',
            'notification.digestSent',
            'subscription.dunningSent',
            'subscription.seatDriftReported',
            'aiSubscription.paused',
            'aiSubscription.resumed',
            'account.deletionRequested',
            'account.deleted',
            'aiSubscription.purchaseConfirmed',
            'licenseInvoice.paymentEmail',
            'setupGuide.reminderEmail'
          )
          AND (event.email_next_attempt_at IS NULL
               OR event.email_next_attempt_at <= CURRENT_TIMESTAMP)
      );
    ELSIF p_consumer = 'notify' THEN
      -- idx_outbox_events_school_notify_pending (000230)
      pending := EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate
          AND event.notify_dispatched_at IS NULL
          AND event.event_name IN (
            'assignment.published',
            'submission.graded',
            'attendance.sessionSubmitted',
            'material.published',
            'marks.released'
          )
      );
    ELSIF p_consumer = 'push' THEN
      -- idx_notifications_push_pending (000216)
      pending := EXISTS (
        SELECT 1 FROM app.notifications AS notification
        WHERE notification.school_id = candidate
          AND notification.push_dispatched_at IS NULL
      );
    ELSE
      -- idx_outbox_events_school_entitlement_pending (000080) and
      -- idx_outbox_events_school_user_entitlement_pending (000162)
      pending := EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate
          AND event.entitlement_applied_at IS NULL
          AND event.event_name IN ('subscription.statusChanged', 'aiSubscription.statusChanged')
      ) OR EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate
          AND event.entitlement_applied_at IS NULL
          AND event.event_name = 'userEntitlement.changed'
      );
    END IF;

    IF pending THEN
      RETURN NEXT candidate;
    END IF;
  END LOOP;

  PERFORM pg_catalog.set_config('app.school_id', COALESCE(previous_school, ''), true);
  RETURN;
END
$function$;

RESET ROLE;
