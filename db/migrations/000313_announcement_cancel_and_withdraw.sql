-- Announcements can be cancelled before they go out and withdrawn after (apps/api/src/modules/announcements).
--
-- 1. app.announcements.status gains two terminal states:
--      'cancelled'  -- a scheduled announcement stopped before it was published. It never had
--                      recipients. The publish sweep and the immediate-publish path both claim a row
--                      with `UPDATE ... WHERE status = 'scheduled'` (packages/announcements), so a
--                      cancelled row is never published, and a cancel that loses the race to a publish
--                      already holding the row lock finds it 'published' and is refused.
--      'withdrawn'  -- a published announcement taken back. Its inbox rows are deleted (2), so it
--                      leaves every recipient's notification list, unread count, digest and search; its
--                      recipient snapshot stays, so the admin history keeps its reach stats. A push
--                      already delivered to a phone cannot be recalled.
--    cancelled_at/by and withdrawn_at/by record when and by whom. ck_announcements_publish_state is
--    replaced so each status carries exactly its own timestamps.
--
-- 2. app.withdraw_announcement_notifications(announcement_id) deletes the inbox rows a withdrawn
--    announcement wrote. They belong to other users, which notifications_owner_delete (000017) makes
--    undeletable for studafy_app, so -- like app.get_announcement_opted_out_users (000105) -- it is
--    SECURITY DEFINER, with its reach bounded: confined to current_setting('app.school_id'), only the
--    rows app.announcement_recipients links to that announcement, and only once the announcement is
--    'withdrawn'. app.announcement_recipients.notification_id is ON DELETE SET NULL (000189), and
--    notified_at stays, so reach still counts who was told.
--
-- Expand only: nullable columns, a widened check, a function.
--
-- Depends on 000105 (announcements), 000189 (recipient link ON DELETE SET NULL).

SET ROLE studafy_admin;

-- Validating a foreign key scans the referencing table, and forced RLS applies that scan's
-- tenant_isolation predicate even to the owner (see 000179). The new columns are all NULL, so the
-- nil tenant's empty scan loses nothing.
SELECT pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);

-- 1 -------------------------------------------------------------------------------------------------

ALTER TABLE app.announcements
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN withdrawn_by uuid;

ALTER TABLE app.announcements
  DROP CONSTRAINT announcements_status_check,
  DROP CONSTRAINT ck_announcements_publish_state;

ALTER TABLE app.announcements
  ADD CONSTRAINT ck_announcements_status CHECK (
    status IN ('scheduled', 'published', 'cancelled', 'withdrawn')
  ),
  ADD CONSTRAINT ck_announcements_publish_state CHECK (
    (status IN ('published', 'withdrawn')) = (published_at IS NOT NULL)
    AND (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
    AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
    AND (withdrawn_at IS NULL) = (withdrawn_by IS NULL)
  ),
  ADD CONSTRAINT fk_announcements_cancelled_by
    FOREIGN KEY (cancelled_by, school_id) REFERENCES app.users (id, school_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT fk_announcements_withdrawn_by
    FOREIGN KEY (withdrawn_by, school_id) REFERENCES app.users (id, school_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT;

COMMENT ON COLUMN app.announcements.cancelled_at IS
  'When a scheduled announcement was cancelled before publishing (000313). Set only for status cancelled.';
COMMENT ON COLUMN app.announcements.withdrawn_at IS
  'When a published announcement was withdrawn (000313): its inbox rows were deleted, its recipient snapshot kept. Set only for status withdrawn.';

-- 2 -------------------------------------------------------------------------------------------------

CREATE FUNCTION app.withdraw_announcement_notifications(p_announcement_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  school uuid := pg_catalog.current_setting('app.school_id')::uuid;
  deleted_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.announcements AS a
    WHERE a.id = p_announcement_id AND a.school_id = school AND a.status = 'withdrawn'
  ) THEN
    RAISE EXCEPTION 'announcement % is not withdrawn', p_announcement_id USING ERRCODE = '22023';
  END IF;

  DELETE FROM app.notifications AS n
  USING app.announcement_recipients AS r
  WHERE r.school_id = school
    AND r.announcement_id = p_announcement_id
    AND r.notification_id IS NOT NULL
    AND n.id = r.notification_id
    AND n.school_id = school;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$;

ALTER FUNCTION app.withdraw_announcement_notifications(uuid) OWNER TO studafy_admin;
REVOKE ALL ON FUNCTION app.withdraw_announcement_notifications(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.withdraw_announcement_notifications(uuid) TO studafy_app;

RESET ROLE;
