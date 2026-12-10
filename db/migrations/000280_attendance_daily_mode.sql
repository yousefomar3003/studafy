-- Attendance once a day, and the school's working days.
--
-- Until now every register belonged to one subject class (app.attendance_sessions.class_id NOT
-- NULL), so a student with eight subjects needed eight registers a day, and attendance, reports and
-- alerts ignored the school week the timetable already keeps (school_settings.school_days, 000122).
-- This adds, forward-only and without touching a stored register:
--
--   * app.school_settings.attendance_mode       -- 'per_subject' (the default: today's behaviour)
--                                                  or 'daily' (one register per section per day).
--   * app.school_settings.attendance_settings_saved_at
--                                               -- when the school first saved its attendance
--                                                  settings; the setup guide's done condition.
--   * app.attendance_settings_history           -- which mode and which school days were in force
--                                                  from which date. Written only by a trigger on
--                                                  school_settings: a change to either column takes
--                                                  effect from the school's NEXT local day, so
--                                                  today's registers and every past one keep the
--                                                  rules they were taken under. The timetable's
--                                                  school-week editor writes the same column, so the
--                                                  two stay in step with no second copy of the week.
--   * app.school_calendar(from, to)             -- per date: the mode in force and whether it was a
--                                                  school day. Everything below reads it. School
--                                                  days are enforced only from the day after the
--                                                  school first saves its attendance settings:
--                                                  until then every date is a school day, exactly
--                                                  as before this migration.
--   * app.grade_levels.attendance_mode          -- optional per-grade override of the school's mode
--                                                  (e.g. KG and primary daily, secondary per
--                                                  subject), versioned the same way in
--                                                  app.grade_level_attendance_mode_history and
--                                                  resolved per register by app.attendance_mode_for().
--   * app.sections.homeroom_teacher_id          -- optional; may take that section's daily register.
--   * app.attendance_sessions.section_id        -- a daily register is a session for a SECTION
--                                                  (class_id NULL, period NULL); a subject register
--                                                  keeps class_id (section_id NULL). Exactly one is
--                                                  set. The same rows, records, registries, record
--                                                  versions (corrections) and partitions serve both,
--                                                  so corrections, exports and partition maintenance
--                                                  need no second code path.
--   * app.student_attendance_days(...)          -- each student's attendance for each SCHOOL day, in
--                                                  both modes: the daily register when there is one,
--                                                  else that day's subject registers folded with the
--                                                  report-card rule (the report card's per-day fold: attended any
--                                                  register = present/late; otherwise absent if any
--                                                  absence, else excused), plus absent_any, the
--                                                  alert engine's rule (absent from any register).
--   * app.student_absence_days(...)             -- the alert engine's window (000056), now read from
--                                                  the day view: school days only, both modes.
--   * app.school_setup_done_steps()             -- new ORG_ADMIN step `attendance_settings`.
--
-- WHY A COLUMN ON attendance_sessions, NOT A NEW TABLE. A daily register is the same thing as a
-- subject register -- a dated roster of outcomes with the same lifecycle -- taken for a different
-- group. Keeping it in app.attendance_sessions means app.attendance_records, its business-key
-- registry, the correction chain (000054), the correction window (000055) and monthly partition
-- maintenance all apply unchanged. Every existing reader that inner-joins app.classes on class_id
-- (the per-subject endpoints, report cards, the student overview, the per-class report) simply does
-- not see daily registers, which is what keeps the existing endpoints' responses byte-identical.
--
-- BUSINESS KEY. The registry's UNIQUE NULLS NOT DISTINCT key gains section_id:
-- (school_id, class_id, section_id, session_date, period). A subject register has section_id NULL,
-- so its key behaves exactly as before; a daily register has class_id and period NULL, so it is one
-- per section per date. One constraint, same name, no sentinel values.
--
-- VISIBILITY. role_scope_visibility on sessions reads a subject register by class as before
-- (000133), and a daily register by section: school admins and principals, the attendance officer,
-- and the section's homeroom teacher. Records additionally become readable to the homeroom teacher
-- only for their own section's daily registers. A homeroom teacher gets no wider read of students:
-- the daily roster (names only) comes from app.section_register_roster, a definer function that
-- answers only for a section the caller may take. app.create_attendance_partitions is amended so
-- future monthly leaves carry the same predicates.
--
-- Existing schools: attendance_mode defaults to per_subject, and each school's history starts at
-- -infinity with its current mode and school days, so nothing changes until a school changes a
-- setting. Depends on 000012, 000037, 000054, 000056, 000122, 000133, 000147, 000242, 000277.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. The mode, and when the school saved its attendance settings
-- ---------------------------------------------------------------------------------------------------

CREATE TYPE app.attendance_mode AS ENUM ('per_subject', 'daily');
REVOKE ALL ON TYPE app.attendance_mode FROM PUBLIC;
GRANT USAGE ON TYPE app.attendance_mode TO studafy_app, studafy_system;

ALTER TABLE app.school_settings
  ADD COLUMN attendance_mode app.attendance_mode NOT NULL DEFAULT 'per_subject',
  ADD COLUMN attendance_settings_saved_at timestamptz;

COMMENT ON COLUMN app.school_settings.attendance_mode IS
  'How attendance is taken (000280): per_subject (one register per subject class) or daily (one register per section per day). A change applies from the school''s next day; see app.attendance_settings_history.';
COMMENT ON COLUMN app.school_settings.attendance_settings_saved_at IS
  'When the school first saved its attendance settings (000280); the setup guide''s attendance_settings step.';

-- ---------------------------------------------------------------------------------------------------
-- 2. Which mode and school days were in force from which date
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.attendance_settings_history (
  school_id uuid NOT NULL,
  -- The first school-local date these settings govern. '-infinity' for the settings a school
  -- started with (or had when this migration ran).
  effective_from date NOT NULL,
  attendance_mode app.attendance_mode NOT NULL,
  school_days smallint[] NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_attendance_settings_history PRIMARY KEY (school_id, effective_from),
  -- Settings history is part of the settings row: it goes when the school's settings go.
  CONSTRAINT fk_attendance_settings_history_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT ck_attendance_settings_history_school_days CHECK (
    cardinality(school_days) BETWEEN 1 AND 7
    AND school_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
  )
);

COMMENT ON TABLE app.attendance_settings_history IS
  'The attendance mode and school days in force from each date (000280). Written only by app.record_attendance_settings_history(); read through app.school_calendar().';

-- Derived state, written only by the definer trigger below: the runtime roles read it.
REVOKE ALL PRIVILEGES ON TABLE app.attendance_settings_history FROM PUBLIC, studafy_app, studafy_system;
GRANT SELECT ON TABLE app.attendance_settings_history TO studafy_app, studafy_system;

SELECT app.apply_tenant_isolation('app', 'attendance_settings_history');

-- A new settings row governs from -infinity (a school with no settings row was already on the
-- defaults it is created with). A change to the mode or the school days governs from the school's
-- next local day; two changes on the same day leave the last one. The write runs in the changed
-- row's own tenant context (restored afterwards), so a settings write made outside one (provisioning,
-- the migration owner seeding fixtures) still records its history instead of failing the FORCED
-- tenant policy.
CREATE FUNCTION app.record_attendance_settings_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  starts date;
  previous_school text := pg_catalog.current_setting('app.school_id', true);
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.attendance_mode IS NOT DISTINCT FROM OLD.attendance_mode
     AND NEW.school_days IS NOT DISTINCT FROM OLD.school_days THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    starts := '-infinity'::date;
  ELSE
    starts := (CURRENT_TIMESTAMP AT TIME ZONE NEW.timezone)::date + 1;
  END IF;

  PERFORM pg_catalog.set_config('app.school_id', NEW.school_id::text, true);

  INSERT INTO app.attendance_settings_history (school_id, effective_from, attendance_mode, school_days)
  VALUES (NEW.school_id, starts, NEW.attendance_mode, NEW.school_days)
  ON CONFLICT ON CONSTRAINT pk_attendance_settings_history DO UPDATE
    SET attendance_mode = EXCLUDED.attendance_mode,
        school_days = EXCLUDED.school_days,
        recorded_at = CURRENT_TIMESTAMP;

  PERFORM pg_catalog.set_config('app.school_id', COALESCE(previous_school, ''), true);

  RETURN NULL;
END
$function$;

REVOKE ALL ON FUNCTION app.record_attendance_settings_history() FROM PUBLIC, studafy_app, studafy_system;

CREATE TRIGGER trg_school_settings_attendance_history
AFTER INSERT OR UPDATE OF attendance_mode, school_days
ON app.school_settings
FOR EACH ROW EXECUTE FUNCTION app.record_attendance_settings_history();

-- Every existing settings row starts its history with what it has now. Per school, because tenant
-- isolation is FORCED on both tables and the sentinel context above matches no row.
DO $backfill$
DECLARE
  target_school_id uuid;
BEGIN
  FOR target_school_id IN SELECT id FROM app.schools LOOP
    PERFORM pg_catalog.set_config('app.school_id', target_school_id::text, true);
    INSERT INTO app.attendance_settings_history
      (school_id, effective_from, attendance_mode, school_days)
    SELECT settings.school_id, '-infinity'::date, settings.attendance_mode, settings.school_days
    FROM app.school_settings AS settings
    WHERE settings.school_id = target_school_id
    ON CONFLICT ON CONSTRAINT pk_attendance_settings_history DO NOTHING;
  END LOOP;
  PERFORM pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
END
$backfill$;

-- ---------------------------------------------------------------------------------------------------
-- 2b. Per grade level: an optional override of the school's mode
-- ---------------------------------------------------------------------------------------------------

-- NULL (every existing grade) means "same as the school". Saved from the attendance settings.
ALTER TABLE app.grade_levels
  ADD COLUMN attendance_mode app.attendance_mode;

COMMENT ON COLUMN app.grade_levels.attendance_mode IS
  'How this grade takes attendance (000280), overriding the school''s attendance_mode; NULL means the same as the school. A change applies from the school''s next day; see app.grade_level_attendance_mode_history.';

CREATE TABLE app.grade_level_attendance_mode_history (
  school_id uuid NOT NULL,
  grade_level_id uuid NOT NULL,
  -- The first school-local date this override governs.
  effective_from date NOT NULL,
  -- NULL: from this date the grade follows the school's mode again.
  attendance_mode app.attendance_mode,
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_grade_level_attendance_mode_history PRIMARY KEY (grade_level_id, effective_from),
  CONSTRAINT fk_grade_level_attendance_mode_history_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE CASCADE,
  -- Part of the grade: it goes when the grade goes.
  CONSTRAINT fk_grade_level_attendance_mode_history_grade FOREIGN KEY (grade_level_id, school_id)
    REFERENCES app.grade_levels (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE
);

CREATE INDEX idx_grade_level_attendance_mode_history_school
  ON app.grade_level_attendance_mode_history (school_id, grade_level_id, effective_from);

COMMENT ON TABLE app.grade_level_attendance_mode_history IS
  'Each grade level''s attendance-mode override in force from each date (000280). Written only by app.record_grade_level_attendance_mode_history(); read through app.attendance_mode_for().';

REVOKE ALL PRIVILEGES ON TABLE app.grade_level_attendance_mode_history
  FROM PUBLIC, studafy_app, studafy_system;
GRANT SELECT ON TABLE app.grade_level_attendance_mode_history TO studafy_app, studafy_system;

SELECT app.apply_tenant_isolation('app', 'grade_level_attendance_mode_history');

-- Same rule as the school's settings: a grade created with an override governs from -infinity; a
-- change governs from the school's next local day (two on one day leave the last). Runs in the
-- grade's own tenant context, restored afterwards.
CREATE FUNCTION app.record_grade_level_attendance_mode_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  starts date;
  previous_school text := pg_catalog.current_setting('app.school_id', true);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.attendance_mode IS NOT DISTINCT FROM OLD.attendance_mode THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.attendance_mode IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM pg_catalog.set_config('app.school_id', NEW.school_id::text, true);

  IF TG_OP = 'INSERT' THEN
    starts := '-infinity'::date;
  ELSE
    starts := (
      CURRENT_TIMESTAMP AT TIME ZONE COALESCE(
        (SELECT settings.timezone FROM app.school_settings AS settings
         WHERE settings.school_id = NEW.school_id),
        'Africa/Casablanca'
      )
    )::date + 1;
  END IF;

  INSERT INTO app.grade_level_attendance_mode_history
    (school_id, grade_level_id, effective_from, attendance_mode)
  VALUES (NEW.school_id, NEW.id, starts, NEW.attendance_mode)
  ON CONFLICT ON CONSTRAINT pk_grade_level_attendance_mode_history DO UPDATE
    SET attendance_mode = EXCLUDED.attendance_mode,
        recorded_at = CURRENT_TIMESTAMP;

  PERFORM pg_catalog.set_config('app.school_id', COALESCE(previous_school, ''), true);

  RETURN NULL;
END
$function$;

REVOKE ALL ON FUNCTION app.record_grade_level_attendance_mode_history()
  FROM PUBLIC, studafy_app, studafy_system;

CREATE TRIGGER trg_grade_levels_attendance_mode_history
AFTER INSERT OR UPDATE OF attendance_mode
ON app.grade_levels
FOR EACH ROW EXECUTE FUNCTION app.record_grade_level_attendance_mode_history();

-- Per date in [from_date, to_date]: the school's mode in force and whether it was a school day.
-- A school with no history (no settings row yet) is on the defaults: per_subject, Sunday to
-- Thursday (000122's column default, which the timetable also falls back to).
--
-- School days are ENFORCED only from the school-local day after the school first saved its
-- attendance settings (attendance_settings_saved_at). Before that -- every existing school on the
-- day this ships, and every date before a school's first save -- every date is a school day, so
-- registers open on any day and reports, alerts and notices count every day that has registers,
-- exactly as they did before this migration.
--
-- SECURITY INVOKER: it reads the armed school's own rows under tenant isolation.
CREATE FUNCTION app.school_calendar(from_date date, to_date date)
RETURNS TABLE (calendar_date date, attendance_mode app.attendance_mode, is_school_day boolean)
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $function$
  SELECT day.day::date,
         COALESCE(setting.attendance_mode, 'per_subject'::app.attendance_mode),
         day.day::date < COALESCE(enforcement.starts, 'infinity'::date)
           OR pg_catalog.date_part('isodow', day.day)::smallint
                = ANY (COALESCE(setting.school_days, ARRAY[7, 1, 2, 3, 4]::smallint[]))
  FROM pg_catalog.generate_series(
         from_date::timestamp, to_date::timestamp, INTERVAL '1 day'
       ) AS day (day)
  LEFT JOIN (
    SELECT (settings.attendance_settings_saved_at AT TIME ZONE settings.timezone)::date + 1
             AS starts
    FROM app.school_settings AS settings
    WHERE settings.school_id
            = NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid
  ) AS enforcement ON true
  LEFT JOIN LATERAL (
    SELECT history.attendance_mode, history.school_days
    FROM app.attendance_settings_history AS history
    WHERE history.school_id
            = NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid
      AND history.effective_from <= day.day::date
    ORDER BY history.effective_from DESC
    LIMIT 1
  ) AS setting ON true
$function$;

REVOKE ALL ON FUNCTION app.school_calendar(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.school_calendar(date, date) TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.school_calendar(date, date) IS
  'Per date: the attendance mode in force and whether it was a school day, for the armed school (000280).';

-- The mode a register on on_date must follow: the override of the register's grade level in force
-- that day, else the school's mode that day. A daily register's grade is its section's; a subject
-- register's is its class's section's. A class with no section follows the school. Definer, so the
-- answer does not depend on whether the caller may read the section.
CREATE FUNCTION app.attendance_mode_for(
  on_date date,
  target_class_id uuid,
  target_section_id uuid
)
RETURNS app.attendance_mode
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH grade AS (
    SELECT COALESCE(
      (SELECT section.grade_level_id
       FROM app.sections AS section
       WHERE section.id = target_section_id
         AND section.school_id = current_setting('app.school_id')::uuid),
      (SELECT section.grade_level_id
       FROM app.classes AS class
       JOIN app.sections AS section
         ON section.id = class.section_id AND section.school_id = class.school_id
       WHERE class.id = target_class_id
         AND class.school_id = current_setting('app.school_id')::uuid)
    ) AS id
  )
  SELECT COALESCE(
    (SELECT history.attendance_mode
     FROM app.grade_level_attendance_mode_history AS history, grade
     WHERE history.grade_level_id = grade.id
       AND history.school_id = current_setting('app.school_id')::uuid
       AND history.effective_from <= on_date
     ORDER BY history.effective_from DESC
     LIMIT 1),
    (SELECT calendar.attendance_mode FROM app.school_calendar(on_date, on_date) AS calendar),
    'per_subject'::app.attendance_mode
  )
$function$;

REVOKE ALL ON FUNCTION app.attendance_mode_for(date, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.attendance_mode_for(date, uuid, uuid) TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.attendance_mode_for(date, uuid, uuid) IS
  'The attendance mode a register (by class or by section) must follow on a date: its grade level''s override, else the school''s (000280).';

-- ---------------------------------------------------------------------------------------------------
-- 3. Daily registers: a session for a section
-- ---------------------------------------------------------------------------------------------------

-- Propagates to every monthly partition. Existing rows keep class_id and get section_id NULL, so
-- the new CHECK holds for all of them.
ALTER TABLE app.attendance_sessions
  ADD COLUMN section_id uuid,
  ALTER COLUMN class_id DROP NOT NULL,
  ADD CONSTRAINT fk_attendance_sessions_section FOREIGN KEY (section_id, school_id)
    REFERENCES app.sections (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Exactly one of class (a subject register) or section (a daily register); a daily register has
  -- no period.
  ADD CONSTRAINT ck_attendance_sessions_register CHECK (
    (class_id IS NULL) <> (section_id IS NULL) AND (section_id IS NULL OR period IS NULL)
  );

-- A section's daily registers by date (the office's list, the register lookup), and the section
-- foreign key's delete check.
CREATE INDEX idx_attendance_sessions_school_section_date
  ON app.attendance_sessions (school_id, section_id, session_date, id)
  WHERE section_id IS NOT NULL;

COMMENT ON COLUMN app.attendance_sessions.section_id IS
  'Set for a daily register (000280): the section it was taken for; class_id and period are then NULL.';

ALTER TABLE app.attendance_session_keys
  ADD COLUMN section_id uuid,
  ALTER COLUMN class_id DROP NOT NULL,
  DROP CONSTRAINT uq_attendance_session_keys_business_key,
  ADD CONSTRAINT uq_attendance_session_keys_business_key
    UNIQUE NULLS NOT DISTINCT (school_id, class_id, section_id, session_date, period),
  ADD CONSTRAINT ck_attendance_session_keys_register CHECK (
    (class_id IS NULL) <> (section_id IS NULL) AND (section_id IS NULL OR period IS NULL)
  );

-- Body is 000012's with section_id carried alongside class_id.
CREATE OR REPLACE FUNCTION app.sync_attendance_session_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM app.attendance_session_keys
    WHERE school_id = OLD.school_id
      AND attendance_session_id = OLD.id
      AND session_created_at = OLD.created_at;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO app.attendance_session_keys (
      school_id, class_id, section_id, session_date, period, attendance_session_id,
      session_created_at
    ) VALUES (
      NEW.school_id, NEW.class_id, NEW.section_id, NEW.session_date, NEW.period, NEW.id,
      NEW.created_at
    );
    RETURN NEW;
  END IF;

  UPDATE app.attendance_session_keys
  SET school_id = NEW.school_id,
      class_id = NEW.class_id,
      section_id = NEW.section_id,
      session_date = NEW.session_date,
      period = NEW.period,
      session_created_at = NEW.created_at
  WHERE school_id = OLD.school_id
    AND attendance_session_id = OLD.id
    AND session_created_at = OLD.created_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance session % has no business-key registry row', OLD.id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END
$function$;

-- The column list now includes section_id. Dropping and recreating on the parent recreates the
-- clone on every partition.
DROP TRIGGER trg_attendance_sessions_sync_business_key ON app.attendance_sessions;
CREATE TRIGGER trg_attendance_sessions_sync_business_key
AFTER INSERT
   OR UPDATE OF school_id, class_id, section_id, session_date, period, created_at
   OR DELETE
ON app.attendance_sessions
FOR EACH ROW EXECUTE FUNCTION app.sync_attendance_session_key();

-- ---------------------------------------------------------------------------------------------------
-- 4. Homeroom teacher, and who may take a daily register
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.sections
  ADD COLUMN homeroom_teacher_id uuid,
  -- A removed teacher profile clears the homeroom; the section stays.
  ADD CONSTRAINT fk_sections_homeroom_teacher FOREIGN KEY (homeroom_teacher_id, school_id)
    REFERENCES app.teachers (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (homeroom_teacher_id);

-- "Which sections am I the homeroom teacher of" (the helpers below), and the FK's delete check.
CREATE INDEX idx_sections_homeroom_teacher ON app.sections (homeroom_teacher_id, school_id)
  WHERE homeroom_teacher_id IS NOT NULL;

COMMENT ON COLUMN app.sections.homeroom_teacher_id IS
  'Optional homeroom teacher (000280): may take this section''s daily attendance register.';

-- True when the caller is the section's homeroom teacher.
CREATE FUNCTION app.is_homeroom_teacher_of(target_section_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT app.current_user_teacher_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM app.sections AS section
      WHERE section.id = target_section_id
        AND section.school_id = current_setting('app.school_id')::uuid
        AND section.homeroom_teacher_id = app.current_user_teacher_id()
    )
$function$;

-- Who may open, take and read a section's daily register: a school admin or principal, the
-- attendance officer, or the section's homeroom teacher. Nobody else -- a subject teacher of the
-- section included.
CREATE FUNCTION app.can_access_section_register(target_section_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT app.current_user_is_school_admin()
    OR app.current_user_is_attendance_officer()
    OR app.is_homeroom_teacher_of(target_section_id)
$function$;

-- Who may WRITE a section's daily register for on_date (open it, record it, change its status or
-- correct its records): a school admin or principal and the attendance officer on any date; the
-- homeroom teacher only on the school's own today. After that day the homeroom teacher goes through
-- the school's correction flow like everyone else.
CREATE FUNCTION app.can_take_section_register(target_section_id uuid, on_date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT app.current_user_is_school_admin()
    OR app.current_user_is_attendance_officer()
    OR (app.is_homeroom_teacher_of(target_section_id) AND on_date = app.school_today())
$function$;

-- Write scope on sessions (INSERT/UPDATE policies below). Subject registers keep the rules the API
-- already enforces (000133): this predicate adds nothing for them.
CREATE FUNCTION app.can_write_attendance_session(
  target_class_id uuid,
  target_section_id uuid,
  target_session_date date
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT target_section_id IS NULL
    OR app.can_take_section_register(target_section_id, target_session_date)
$function$;

-- Write scope on records, through the session's registry row (one index probe).
CREATE FUNCTION app.can_write_attendance_record(target_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT COALESCE(
    (SELECT register.section_id IS NULL
              OR app.can_take_section_register(register.section_id, register.session_date)
     FROM app.attendance_session_keys AS register
     WHERE register.school_id = current_setting('app.school_id')::uuid
       AND register.attendance_session_id = target_session_id),
    true
  )
$function$;

-- Session visibility: a subject register by its class (000133), a daily register by its section.
CREATE FUNCTION app.can_read_attendance_session(target_class_id uuid, target_section_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN target_class_id IS NOT NULL THEN app.can_read_class_for_attendance(target_class_id)
    WHEN target_section_id IS NOT NULL THEN app.can_access_section_register(target_section_id)
    ELSE false
  END
$function$;

-- The homeroom teacher's one extra read on records: those of their own section's daily registers.
-- Looks the session up in the unpartitioned registry, so it costs one index probe.
CREATE FUNCTION app.reads_homeroom_register(target_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT app.current_user_teacher_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM app.attendance_session_keys AS register
      JOIN app.sections AS section
        ON section.id = register.section_id AND section.school_id = register.school_id
      WHERE register.school_id = current_setting('app.school_id')::uuid
        AND register.attendance_session_id = target_session_id
        AND section.homeroom_teacher_id = app.current_user_teacher_id()
    )
$function$;

CREATE FUNCTION app.can_read_attendance_record(target_student_id uuid, target_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT app.can_read_student_for_attendance(target_student_id)
    OR app.reads_homeroom_register(target_session_id)
$function$;

-- The daily register's roster: the section's enrolled students, display names only, and only for a
-- caller who may take that register (otherwise no rows). Definer, so a homeroom teacher gets the
-- names needed to take the register without gaining a read of the students' records.
CREATE FUNCTION app.section_register_roster(target_section_id uuid)
RETURNS TABLE (student_id uuid, name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT student.id,
         pg_catalog.concat_ws(' ', COALESCE(student.preferred_name, student.first_name),
                              student.last_name)
  FROM app.student_sections AS placement
  JOIN app.students AS student
    ON student.id = placement.student_id AND student.school_id = placement.school_id
  WHERE placement.school_id = current_setting('app.school_id')::uuid
    AND placement.section_id = target_section_id
    AND student.status = 'enrolled'
    AND app.can_access_section_register(target_section_id)
  ORDER BY pg_catalog.lower(COALESCE(student.preferred_name, student.first_name)),
           pg_catalog.lower(student.last_name), student.id
$function$;

REVOKE ALL ON FUNCTION
  app.is_homeroom_teacher_of(uuid),
  app.can_access_section_register(uuid),
  app.can_take_section_register(uuid, date),
  app.can_write_attendance_session(uuid, uuid, date),
  app.can_write_attendance_record(uuid),
  app.can_read_attendance_session(uuid, uuid),
  app.reads_homeroom_register(uuid),
  app.can_read_attendance_record(uuid, uuid),
  app.section_register_roster(uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.is_homeroom_teacher_of(uuid),
  app.can_access_section_register(uuid),
  app.can_take_section_register(uuid, date),
  app.can_write_attendance_session(uuid, uuid, date),
  app.can_write_attendance_record(uuid),
  app.can_read_attendance_session(uuid, uuid),
  app.reads_homeroom_register(uuid),
  app.can_read_attendance_record(uuid, uuid),
  app.section_register_roster(uuid)
TO studafy_app, studafy_system;

-- ---------------------------------------------------------------------------------------------------
-- 5. Row scope: parents, every existing monthly leaf, and future leaves
-- ---------------------------------------------------------------------------------------------------

ALTER POLICY role_scope_visibility ON app.attendance_sessions
  USING (app.can_read_attendance_session(class_id, section_id));

ALTER POLICY role_scope_visibility ON app.attendance_records
  USING (app.can_read_attendance_record(student_id, attendance_session_id));

-- Write scope for daily registers (the homeroom teacher's same-day rule), as RESTRICTIVE INSERT
-- and UPDATE policies beside tenant isolation. Subject registers pass unchanged.
CREATE POLICY register_write_scope_insert ON app.attendance_sessions
  AS RESTRICTIVE FOR INSERT TO studafy_app
  WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date));
CREATE POLICY register_write_scope_update ON app.attendance_sessions
  AS RESTRICTIVE FOR UPDATE TO studafy_app
  USING (app.can_write_attendance_session(class_id, section_id, session_date))
  WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date));
CREATE POLICY register_write_scope_insert ON app.attendance_records
  AS RESTRICTIVE FOR INSERT TO studafy_app
  WITH CHECK (app.can_write_attendance_record(attendance_session_id));
CREATE POLICY register_write_scope_update ON app.attendance_records
  AS RESTRICTIVE FOR UPDATE TO studafy_app
  USING (app.can_write_attendance_record(attendance_session_id))
  WITH CHECK (app.can_write_attendance_record(attendance_session_id));

DO $do$
DECLARE
  leaf record;
BEGIN
  FOR leaf IN
    SELECT child.relname AS name, parent.relname AS parent_name
    FROM pg_catalog.pg_inherits AS inh
    JOIN pg_catalog.pg_class AS child ON child.oid = inh.inhrelid
    JOIN pg_catalog.pg_class AS parent ON parent.oid = inh.inhparent
    JOIN pg_catalog.pg_namespace AS n ON n.oid = parent.relnamespace
    WHERE n.nspname = 'app'
      AND parent.relname IN ('attendance_sessions', 'attendance_records')
  LOOP
    IF leaf.parent_name = 'attendance_sessions' THEN
      EXECUTE pg_catalog.format(
        'ALTER POLICY role_scope_visibility ON app.%I '
        'USING (app.can_read_attendance_session(class_id, section_id))',
        leaf.name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_insert ON app.%I '
        'AS RESTRICTIVE FOR INSERT TO studafy_app '
        'WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date))',
        leaf.name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_update ON app.%I '
        'AS RESTRICTIVE FOR UPDATE TO studafy_app '
        'USING (app.can_write_attendance_session(class_id, section_id, session_date)) '
        'WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date))',
        leaf.name
      );
    ELSE
      EXECUTE pg_catalog.format(
        'ALTER POLICY role_scope_visibility ON app.%I '
        'USING (app.can_read_attendance_record(student_id, attendance_session_id))',
        leaf.name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_insert ON app.%I '
        'AS RESTRICTIVE FOR INSERT TO studafy_app '
        'WITH CHECK (app.can_write_attendance_record(attendance_session_id))',
        leaf.name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_update ON app.%I '
        'AS RESTRICTIVE FOR UPDATE TO studafy_app '
        'USING (app.can_write_attendance_record(attendance_session_id)) '
        'WITH CHECK (app.can_write_attendance_record(attendance_session_id))',
        leaf.name
      );
    END IF;
  END LOOP;
END
$do$;

-- Body identical to 000133's except the two role_scope_visibility predicates.
CREATE OR REPLACE FUNCTION app.create_attendance_partitions(target_month date)
RETURNS text[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
SET timezone = 'UTC'
AS $function$
DECLARE
  month_start timestamptz;
  month_end timestamptz;
  parent text;
  partition_name text;
  created text[] := ARRAY[]::text[];
  existing_oid oid;
  existing_kind "char";
  existing_parent oid;
  existing_bounds text;
  expected_bounds text;
BEGIN
  IF target_month IS NULL THEN
    RAISE EXCEPTION 'target month must not be null' USING ERRCODE = '22023';
  END IF;

  month_start := pg_catalog.date_trunc('month', target_month::timestamptz);
  month_end := month_start + INTERVAL '1 month';
  expected_bounds := pg_catalog.format('FOR VALUES FROM (%L) TO (%L)', month_start, month_end);

  FOREACH parent IN ARRAY ARRAY['attendance_sessions', 'attendance_records'] LOOP
    partition_name := pg_catalog.format(
      '%s_y%sm%s',
      parent,
      pg_catalog.to_char(month_start, 'YYYY'),
      pg_catalog.to_char(month_start, 'MM')
    );

    SELECT c.oid, c.relkind, i.inhparent
    INTO existing_oid, existing_kind, existing_parent
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    LEFT JOIN pg_catalog.pg_inherits AS i ON i.inhrelid = c.oid
    WHERE n.nspname = 'app' AND c.relname = partition_name;

    IF existing_oid IS NOT NULL THEN
      IF existing_kind <> 'r'
         OR existing_parent IS DISTINCT FROM pg_catalog.to_regclass('app.' || pg_catalog.quote_ident(parent))::oid THEN
        RAISE EXCEPTION 'app.% already exists and is not a partition of app.%',
          partition_name, parent
          USING ERRCODE = '42P07';
      END IF;

      SELECT pg_catalog.pg_get_expr(c.relpartbound, c.oid)
      INTO existing_bounds
      FROM pg_catalog.pg_class AS c
      WHERE c.oid = existing_oid;

      IF pg_catalog.regexp_replace(existing_bounds, '[[:space:]]', '', 'g')
         <> pg_catalog.regexp_replace(expected_bounds, '[[:space:]]', '', 'g') THEN
        RAISE EXCEPTION
          'existing partition app.% has bounds % but % were requested; refusing to alter it',
          partition_name, existing_bounds, expected_bounds
          USING ERRCODE = '42P17';
      END IF;

      CONTINUE;
    END IF;

    EXECUTE pg_catalog.format(
      'CREATE TABLE app.%I PARTITION OF app.%I FOR VALUES FROM (%L) TO (%L)',
      partition_name, parent, month_start, month_end
    );
    EXECUTE pg_catalog.format('REVOKE ALL PRIVILEGES ON TABLE app.%I FROM PUBLIC', partition_name);
    EXECUTE pg_catalog.format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.%I TO studafy_app',
      partition_name
    );
    PERFORM app.apply_tenant_isolation('app', partition_name);
    -- ST-085 + 000133 + 000280: a session partition scopes by class or section, a record partition
    -- by student, each with the attendance officer's school-wide arm and the homeroom teacher's
    -- section arm.
    IF parent = 'attendance_sessions' THEN
      EXECUTE pg_catalog.format(
        'CREATE POLICY role_scope_visibility ON app.%I '
        'AS RESTRICTIVE FOR SELECT TO studafy_app '
        'USING (app.can_read_attendance_session(class_id, section_id))',
        partition_name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_insert ON app.%I '
        'AS RESTRICTIVE FOR INSERT TO studafy_app '
        'WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date))',
        partition_name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_update ON app.%I '
        'AS RESTRICTIVE FOR UPDATE TO studafy_app '
        'USING (app.can_write_attendance_session(class_id, section_id, session_date)) '
        'WITH CHECK (app.can_write_attendance_session(class_id, section_id, session_date))',
        partition_name
      );
    ELSE
      EXECUTE pg_catalog.format(
        'CREATE POLICY role_scope_visibility ON app.%I '
        'AS RESTRICTIVE FOR SELECT TO studafy_app '
        'USING (app.can_read_attendance_record(student_id, attendance_session_id))',
        partition_name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_insert ON app.%I '
        'AS RESTRICTIVE FOR INSERT TO studafy_app '
        'WITH CHECK (app.can_write_attendance_record(attendance_session_id))',
        partition_name
      );
      EXECUTE pg_catalog.format(
        'CREATE POLICY register_write_scope_update ON app.%I '
        'AS RESTRICTIVE FOR UPDATE TO studafy_app '
        'USING (app.can_write_attendance_record(attendance_session_id)) '
        'WITH CHECK (app.can_write_attendance_record(attendance_session_id))',
        partition_name
      );
    END IF;

    created := created || partition_name;
  END LOOP;

  RETURN created;
END
$function$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Each student's attendance for each school day
-- ---------------------------------------------------------------------------------------------------

-- One row per student per SCHOOL day in [from_date, to_date] that has attendance:
--
--   source 'daily'        the section's daily register for that day. Wins whenever it exists.
--   source 'per_subject'  that day's subject registers folded into one day, with the report-card
--                         rule: attended any register (present, remote or late) -> 'late' if late
--                         in any, else 'present' ('remote' when every register was remote);
--                         otherwise 'absent' if absent from any, else 'excused'.
--
-- absent_any is the alert engine's rule (000056): absent from at least one register that day.
-- finalized_only: true counts submitted and locked registers (reports); false counts every register
-- that was not cancelled (the alert engine runs as soon as absences are recorded).
--
-- SECURITY INVOKER: callers see exactly the registers and records their row scope allows.
CREATE FUNCTION app.student_attendance_days(
  from_date date,
  to_date date,
  finalized_only boolean DEFAULT true,
  target_student_id uuid DEFAULT NULL
)
RETURNS TABLE (
  student_id uuid,
  attendance_date date,
  source text,
  status app.attendance_status,
  absent_any boolean,
  section_id uuid,
  registers integer
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $function$
  WITH school_days AS (
    SELECT calendar.calendar_date
    FROM app.school_calendar(from_date, to_date) AS calendar
    WHERE calendar.is_school_day
  ),
  taken AS (
    SELECT record.student_id, register.session_date, register.section_id, record.status
    FROM app.attendance_sessions AS register
    JOIN app.attendance_records AS record
      ON record.school_id = register.school_id
     AND record.attendance_session_id = register.id
     AND record.session_created_at = register.created_at
    WHERE register.school_id = current_setting('app.school_id')::uuid
      AND register.session_date BETWEEN from_date AND to_date
      AND register.session_date IN (SELECT school_days.calendar_date FROM school_days)
      AND CASE WHEN finalized_only THEN register.status IN ('submitted', 'locked')
               ELSE register.status <> 'cancelled' END
      AND (target_student_id IS NULL OR record.student_id = target_student_id)
      -- Pruning hints on both partitioned sides (000056): the month of slack absorbs the skew
      -- between when a register was recorded and the day it describes.
      AND register.created_at >= (from_date - 31)::timestamptz
      AND record.created_at >= (from_date - 31)::timestamptz
  ),
  daily AS (
    -- One daily register per section per day; a student moved between sections that day keeps
    -- the earliest-listed section's mark, deterministically.
    SELECT DISTINCT ON (taken.student_id, taken.session_date)
           taken.student_id, taken.session_date, taken.section_id, taken.status
    FROM taken
    WHERE taken.section_id IS NOT NULL
    ORDER BY taken.student_id, taken.session_date, taken.section_id
  ),
  per_subject AS (
    SELECT taken.student_id, taken.session_date,
           pg_catalog.bool_or(taken.status IN ('present', 'remote', 'late')) AS attended,
           pg_catalog.bool_or(taken.status = 'late') AS late,
           pg_catalog.bool_and(taken.status = 'remote') AS all_remote,
           pg_catalog.bool_or(taken.status = 'absent') AS absent,
           pg_catalog.count(*)::integer AS registers
    FROM taken
    WHERE taken.section_id IS NULL
    GROUP BY taken.student_id, taken.session_date
  )
  SELECT daily.student_id, daily.session_date, 'daily'::text, daily.status,
         daily.status = 'absent', daily.section_id, 1
  FROM daily
  UNION ALL
  SELECT subject.student_id, subject.session_date, 'per_subject'::text,
         CASE
           WHEN subject.attended AND subject.late THEN 'late'
           WHEN subject.attended AND subject.all_remote THEN 'remote'
           WHEN subject.attended THEN 'present'
           WHEN subject.absent THEN 'absent'
           ELSE 'excused'
         END::app.attendance_status,
         subject.absent, NULL::uuid, subject.registers
  FROM per_subject AS subject
  WHERE NOT EXISTS (
    SELECT 1 FROM daily
    WHERE daily.student_id = subject.student_id AND daily.session_date = subject.session_date
  )
$function$;

REVOKE ALL ON FUNCTION app.student_attendance_days(date, date, boolean, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.student_attendance_days(date, date, boolean, uuid)
  TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.student_attendance_days(date, date, boolean, uuid) IS
  'Each student''s attendance for each school day, in both attendance modes (000280). Reports, alerts and the day view read it.';

-- The alert engine's window, now from the shared day view: school days only, daily and subject
-- registers alike, the same "absent from any register" rule. Still definer (000056: the worker has
-- no acting user), still pinned to the armed school by the day view's own filter.
CREATE OR REPLACE FUNCTION app.student_absence_days(
  target_student_id uuid,
  from_date date,
  to_date date
)
RETURNS TABLE (session_date date, absent boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT day.attendance_date, day.absent_any
  FROM app.student_attendance_days(from_date, to_date, false, target_student_id) AS day
  ORDER BY day.attendance_date DESC
$function$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Setup guide: `attendance_settings` is done once the school saved its attendance settings
-- ---------------------------------------------------------------------------------------------------

-- CREATE OR REPLACE keeps the function's owner, grants and comment. The body is 000277's with one
-- new check, `attendance_settings`.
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
    -- 000280: saved once from the attendance settings (mode and school days).
    ('attendance_settings', EXISTS (
      SELECT 1 FROM app.school_settings AS settings JOIN school ON school.id = settings.school_id
      WHERE settings.attendance_settings_saved_at IS NOT NULL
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
