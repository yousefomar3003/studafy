-- Ministry export: the result in the grade's chosen format (plan item 12, "every screen applies the
-- whole academic setup").
--
-- A ministry export column picks one known field (packages/grading-engine MINISTRY_EXPORT_FIELDS).
-- Until now the numbers were the marks, their maximum, the percentage and a GPA: a grade that shows
-- its result out of 20 (or as an IB points total) could not send that number. Two fields are added:
--
--   result      the result in the grade's chosen format, as finalized: the percentage, the mark out
--               of the grade's maximum (16.5 for 82.5% out of 20), the GPA, or the IB points total.
--               On a per-subject row, the subject's result in that format (an IB subject's points).
--   result_max  that format's maximum (100, 20, 4, 45; an IB subject's highest points).
--
-- Additive only (docs/database/migration-policy.md): the field CHECK is replaced by a strictly
-- looser one listing the same fields plus the two new ones. Code running before this migration
-- never writes the new values, so it keeps working against the new shape.
--
-- Depends on 000265 (ministry export templates).

SET ROLE studafy_admin;

-- Validating the new CHECK scans the table, whose forced RLS applies the tenant_isolation predicate
-- even to the owner (see 000114, 000198, 000210, 000279). Every existing row satisfies it by
-- construction (the new list contains the old one), so the nil tenant's empty scan is exact.
SELECT pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);

SET LOCAL lock_timeout = '5s';

ALTER TABLE app.ministry_export_columns DROP CONSTRAINT ck_ministry_export_columns_field;
ALTER TABLE app.ministry_export_columns
  ADD CONSTRAINT ck_ministry_export_columns_field CHECK (field IN (
    'national_id', 'admission_number', 'first_name', 'middle_name', 'last_name', 'full_name',
    'date_of_birth', 'grade_level', 'section', 'academic_year', 'term', 'subject_code',
    'subject_name', 'subject_ministry_code', 'mark', 'max_mark', 'percentage', 'grade_label', 'gpa',
    'status', 'constant', 'result', 'result_max'
  ));

RESET ROLE;
