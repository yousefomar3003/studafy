-- Courses get their own Arabic name (subjects have had one since 000264).
--
--   app.courses.name_ar   the course's Arabic name, e.g. "الجبر ١" for "Algebra I". NULL when the
--                         school keeps none: readers then fall back to the subject's Arabic name
--                         (app.subject_names_ar), and after that to the English course name.
--
-- Expand only: a nullable column with the same shape check as the other name_ar columns. Table
-- grants and row policies already cover it.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

ALTER TABLE app.courses ADD COLUMN name_ar text;
ALTER TABLE app.courses ADD CONSTRAINT ck_courses_name_ar CHECK (
  name_ar IS NULL OR (name_ar = btrim(name_ar) AND name_ar <> '' AND char_length(name_ar) <= 200)
);

COMMENT ON COLUMN app.courses.name_ar IS
  'Arabic name; NULL falls back to the subject''s Arabic name, then to name.';

RESET ROLE;
