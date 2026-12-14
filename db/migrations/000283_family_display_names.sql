-- Name a household as a family, not as the parent it was created from.
--
-- A family created automatically (000072's backfill, a student import or a parent link: the API's
-- `ensureFamilyForParent`) took its first parent's name as it was, so finance's invoices, family
-- lists and receipts read "Ahmad Hassan" where the school expects the household. From now on the API
-- names such a family "عائلة <parent>" in a school whose language is Arabic and "Family of <parent>"
-- otherwise (app.school_settings.locale), and this migration renames the existing families that
-- still carry their primary parent's bare name the same way.
--
-- A family whose name differs from its primary parent's name was named by the school and is left as
-- it is. Expand only: no schema change, data only, idempotent (a renamed family no longer matches).

SET ROLE studafy_admin;

DO $rename$
DECLARE
  target_school_id uuid;
BEGIN
  FOR target_school_id IN SELECT id FROM app.schools LOOP
    PERFORM pg_catalog.set_config('app.school_id', target_school_id::text, true);

    UPDATE app.families AS family
    SET display_name = left(
          CASE WHEN coalesce(settings.locale, 'en') LIKE 'ar%'
               THEN 'عائلة ' || btrim(parent.display_name)
               ELSE 'Family of ' || btrim(parent.display_name)
          END,
          200)
    FROM app.users AS parent
    LEFT JOIN app.school_settings AS settings ON settings.school_id = parent.school_id
    WHERE family.school_id = target_school_id
      AND parent.school_id = family.school_id
      AND parent.id = family.primary_parent_user_id
      AND btrim(coalesce(parent.display_name, '')) <> ''
      AND family.display_name = left(btrim(parent.display_name), 200);
  END LOOP;
  PERFORM pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
END
$rename$;

RESET ROLE;
