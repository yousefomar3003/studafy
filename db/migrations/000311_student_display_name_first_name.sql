-- A student's name, wherever the database builds one for display, is the real first and last name
-- ("Bader Alhindi"), never the preferred name in place of the first name. A preferred name is free
-- text an import fills with whatever its column held: a family name typed there made a student
-- read "Alhindi Alhindi" in the attendance register and parent-teacher messages while their account
-- said "Bader Alhindi". The API and the apps follow the same rule.
--
-- The three functions keep their signatures, owners and grants (CREATE OR REPLACE); only the name
-- expression and the roster's sort change. Search still matches a preferred name (000110, 000171).

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE OR REPLACE FUNCTION app.message_profile_parent_children(p_conversation_id uuid)
RETURNS TABLE (
  student_id uuid,
  student_name text,
  relationship text,
  is_conversation_student boolean,
  class_id uuid,
  class_code text,
  course_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH conv AS (
    SELECT mc.school_id, mc.parent_user_id, mc.teacher_user_id, mc.student_id
    FROM app.message_conversations AS mc
    WHERE mc.school_id = current_setting('app.school_id')::uuid
      AND mc.id = p_conversation_id
      AND mc.teacher_user_id = app.scope_user_id()
  ),
  taught_classes AS (
    SELECT c.id, c.code, co.name AS course_name
    FROM conv
    JOIN app.teachers AS t
      ON t.school_id = conv.school_id AND t.user_id = conv.teacher_user_id
    JOIN app.classes AS c
      ON c.school_id = conv.school_id AND c.status IN ('planned', 'active')
    LEFT JOIN app.courses AS co ON co.id = c.course_id AND co.school_id = c.school_id
    WHERE c.lead_teacher_id = t.id
      OR EXISTS (
        SELECT 1
        FROM app.timetable_slots AS ts
        JOIN app.timetable_versions AS tv
          ON tv.id = ts.timetable_version_id AND tv.school_id = ts.school_id
        WHERE ts.school_id = c.school_id
          AND ts.class_id = c.id
          AND ts.teacher_id = t.id
          AND tv.status = 'approved'
      )
  ),
  children AS (
    SELECT pcl.student_id, pcl.relationship::text AS relationship
    FROM conv
    JOIN app.parent_child_links AS pcl
      ON pcl.school_id = conv.school_id AND pcl.parent_user_id = conv.parent_user_id
  ),
  taught_enrollments AS (
    SELECT DISTINCT e.student_id, tc.id, tc.code, tc.course_name
    FROM conv
    JOIN app.enrollments AS e ON e.school_id = conv.school_id AND e.status = 'active'
    JOIN taught_classes AS tc ON tc.id = e.class_id
    WHERE e.student_id IN (SELECT ch.student_id FROM children AS ch)
  )
  SELECT
    ch.student_id,
    s.first_name || ' ' || s.last_name,
    ch.relationship,
    ch.student_id = conv.student_id,
    te.id,
    te.code,
    te.course_name
  FROM children AS ch
  CROSS JOIN conv
  JOIN app.students AS s ON s.id = ch.student_id AND s.school_id = conv.school_id
  LEFT JOIN taught_enrollments AS te ON te.student_id = ch.student_id
  WHERE te.id IS NOT NULL OR ch.student_id = conv.student_id
$function$;

CREATE OR REPLACE FUNCTION app.section_register_roster(target_section_id uuid)
RETURNS TABLE (student_id uuid, name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT student.id,
         pg_catalog.concat_ws(' ', student.first_name, student.last_name)
  FROM app.student_sections AS placement
  JOIN app.students AS student
    ON student.id = placement.student_id AND student.school_id = placement.school_id
  WHERE placement.school_id = current_setting('app.school_id')::uuid
    AND placement.section_id = target_section_id
    AND student.status = 'enrolled'
    AND app.can_access_section_register(target_section_id)
  ORDER BY pg_catalog.lower(student.first_name),
           pg_catalog.lower(student.last_name), student.id
$function$;

CREATE OR REPLACE FUNCTION app.message_conversation_student_names(p_student_ids uuid[])
RETURNS TABLE (student_id uuid, display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT s.id, s.first_name || ' ' || s.last_name
  FROM app.students AS s
  WHERE s.school_id = current_setting('app.school_id')::uuid
    AND s.id = ANY (p_student_ids)
    AND EXISTS (
      SELECT 1
      FROM app.message_conversations AS mc
      WHERE mc.school_id = s.school_id
        AND mc.student_id = s.id
        AND app.scope_user_id() IN (mc.parent_user_id, mc.teacher_user_id)
    )
$function$;

RESET ROLE;
