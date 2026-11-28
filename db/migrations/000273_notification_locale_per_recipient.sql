-- Notifications in each person's own language.
--
-- `app.user_notification_settings.locale` (000074) is the person's language for notifications, and
-- the dispatcher already prefers it to the school's. Until now nothing set it: the apps' language
-- switch stayed on the device. The apps now save it (PUT /api/notification-preferences/language),
-- and the notices written outside the dispatcher (licence reminders, Student AI opt-in notices and
-- statements, seat overlaps) read it through this helper instead of the school's language alone.
--
-- SECURITY DEFINER: those writers run as different roles, and the settings row's owner policy
-- would hide another person's row from the runtime role. It returns only two language codes: the
-- recipient's own and the armed school's; the caller narrows them to a language it has templates
-- for, as the dispatcher does (resolveLocale).

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE FUNCTION app.notification_locales(recipient uuid)
RETURNS TABLE (recipient_locale text, school_locale text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT
    -- One settings row per person (keyed by user): found whichever school is armed, so a super
    -- admin told about another school still gets their own language.
    (SELECT settings.locale::text
     FROM app.user_notification_settings AS settings
     WHERE settings.user_id = recipient),
    (SELECT school.locale
     FROM app.school_settings AS school
     WHERE school.school_id = NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid)
$function$;

REVOKE ALL ON FUNCTION app.notification_locales(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notification_locales(uuid) TO studafy_app;

COMMENT ON FUNCTION app.notification_locales(uuid) IS
  'A notification recipient''s language in the armed school: their own (user_notification_settings.locale) and the school''s, for the caller to pick from (000273).';

RESET ROLE;
