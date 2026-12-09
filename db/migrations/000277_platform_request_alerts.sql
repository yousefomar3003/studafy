-- Tell Studafy's staff when a school asks to take part.
--
-- Before this, a new school sign-up application was emailed to the onboarding inbox (platform
-- setting onboarding.application_notification_email, 000139) and nothing appeared in the app, and a
-- licence change request from a school (more seats, another tier, a new licence; 000163) told
-- nobody: the super admins found it by opening the license console. Now both raise an in-app (and
-- push) notification for every active super admin, and an email to the onboarding inbox:
--
--   new application    -> email: the existing `team` stream (apps/workers/src/queues/notifications/
--                          email/school-applications.ts), unchanged.
--                         in-app: a new `staff` stream over the same rows in the same file, claimed
--                          by app.school_applications.staff_alerted_at (section 2).
--   change request     -> one `licenseChangeRequest.created` outbox event, emitted by the API in the
--                          transaction that inserts the request (createChangeRequest). Two consumers
--                          stamp it independently: the outbox notify consumer (notify_dispatched_at,
--                          school-events.ts) writes the in-app notices, and the email dispatcher
--                          (email_dispatched_at) emails the onboarding inbox (section 3).
--
-- A super admin's notification belongs to their own (platform) school, written by arming that
-- school's scope for the insert, like the licence reminders (000166). Push follows from the inbox
-- row as for every other notice (push-consumer.ts, 000216).
--
-- ## 1. app.notification_type gains SCHOOL_APPLICATION_SUBMITTED and LICENSE_CHANGE_REQUESTED
--
-- Mirrors NOTIFICATION_TYPES in packages/constants/src/notifications.ts. Optional and
-- immediate-only, like LICENSE_RECEIPT_UPLOADED (000166): left out of
-- ck_notification_preferences_mandatory_enabled and ck_notification_preferences_digest_eligible
-- (000083). Existing users have no preference row for them, which the dispatcher reads as enabled.
--
-- ## 2. app.school_applications: the staff alert's claim columns
--
-- Same bounded-retry shape as the two email streams (000139): stamped in the transaction that
-- writes the notices, so an application alerts once; an attempt that fails is counted and the row
-- is given up after MAX_NOTIFY_ATTEMPTS. Every application already on file is stamped as alerted
-- (at its creation time), so the release does not notify about history.
--
-- ## 3. The outbox indexes and discovery predicate gain licenseChangeRequest.created
--
-- idx_outbox_events_school_email_claim (000199, rebuilt by 000274) and
-- idx_outbox_events_school_notify_pending (000230), and app.outbox_pending_school_ids for 'email'
-- and 'notify', must name exactly EMAIL_EVENT_NAMES (email/resolve.ts) and NOTIFY_EVENT_NAMES
-- (school-events.ts). Rebuilt in this transaction (not CONCURRENTLY), as 000274 did: the outbox is
-- briefly write-locked while they build. The new enum values are unused in this transaction, so
-- they are added inside it (PostgreSQL 12+).
--
-- ## 4. app.email_template gains 'license-change-request' (the email_deliveries row of that email)
--
-- ## 5. The onboarding inbox setting now covers change requests too: its description says so.
--
-- Depends on 000139 (school applications), 000163 (change requests), 000199/000230/000274 (outbox
-- indexes and discovery), 000246 (studafy_system).

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. Notification types
-- ---------------------------------------------------------------------------------------------------

ALTER TYPE app.notification_type ADD VALUE IF NOT EXISTS 'SCHOOL_APPLICATION_SUBMITTED';
ALTER TYPE app.notification_type ADD VALUE IF NOT EXISTS 'LICENSE_CHANGE_REQUESTED';

-- ---------------------------------------------------------------------------------------------------
-- 2. The staff alert on school applications
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.school_applications
  ADD COLUMN staff_alerted_at timestamptz,
  ADD COLUMN staff_alert_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN staff_last_alert_error text,
  ADD CONSTRAINT ck_school_applications_staff_alert_attempts CHECK (staff_alert_attempts >= 0),
  ADD CONSTRAINT ck_school_applications_staff_last_alert_error CHECK (
    staff_last_alert_error IS NULL OR char_length(staff_last_alert_error) <= 1000
  );

UPDATE app.school_applications SET staff_alerted_at = created_at WHERE staff_alerted_at IS NULL;

CREATE INDEX idx_school_applications_pending_staff_alert
  ON app.school_applications (created_at) WHERE staff_alerted_at IS NULL;

COMMENT ON COLUMN app.school_applications.staff_alerted_at IS
  'When every active super admin was told in-app about this application (000277). NULL: not yet.';
COMMENT ON COLUMN app.school_applications.staff_alert_attempts IS
  'Failed attempts to write the super admins'' in-app alert; given up after MAX_NOTIFY_ATTEMPTS (000277).';
COMMENT ON COLUMN app.school_applications.staff_last_alert_error IS
  'Why the last attempt to alert the super admins failed (000277).';

-- ---------------------------------------------------------------------------------------------------
-- 3. Outbox: the change request event, for the email and notify consumers
-- ---------------------------------------------------------------------------------------------------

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
      'setupGuide.reminderEmail',
      'licenseChangeRequest.created'
    );

DROP INDEX IF EXISTS app.idx_outbox_events_school_notify_pending;

CREATE INDEX idx_outbox_events_school_notify_pending
  ON app.outbox_events (school_id, id)
  WHERE notify_dispatched_at IS NULL
    AND event_name IN (
      'assignment.published',
      'submission.graded',
      'attendance.sessionSubmitted',
      'material.published',
      'marks.released',
      'licenseChangeRequest.created'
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
      -- idx_outbox_events_school_email_claim (000199, rebuilt by 000277)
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
            'setupGuide.reminderEmail',
            'licenseChangeRequest.created'
          )
          AND (event.email_next_attempt_at IS NULL
               OR event.email_next_attempt_at <= CURRENT_TIMESTAMP)
      );
    ELSIF p_consumer = 'notify' THEN
      -- idx_outbox_events_school_notify_pending (000230, rebuilt by 000277)
      pending := EXISTS (
        SELECT 1 FROM app.outbox_events AS event
        WHERE event.school_id = candidate
          AND event.notify_dispatched_at IS NULL
          AND event.event_name IN (
            'assignment.published',
            'submission.graded',
            'attendance.sessionSubmitted',
            'material.published',
            'marks.released',
            'licenseChangeRequest.created'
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

-- ---------------------------------------------------------------------------------------------------
-- 4. The email's template
-- ---------------------------------------------------------------------------------------------------

ALTER TYPE app.email_template ADD VALUE IF NOT EXISTS 'license-change-request';

-- ---------------------------------------------------------------------------------------------------
-- 5. The onboarding inbox setting
-- ---------------------------------------------------------------------------------------------------

UPDATE app.platform_settings
SET description =
  'Email address that receives a notification for every new school sign-up application and every licence change request from a school.'
WHERE key = 'onboarding.application_notification_email';

RESET ROLE;
