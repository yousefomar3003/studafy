-- Student AI: monthly statements, and access as soon as the parent pays (owner's rules of
-- 2026-11-28, docs/billing/ai-programme.md). These replace two of the 2026-11-18 rules (000251,
-- 000252):
--
-- * One statement a month, not a week. On the 1st, each school is billed for the opt-in months
--   its parents paid for in the previous calendar month, less its share, due in
--   `license.invoice_due_days` (30). The school only ever passes on money it has already collected.
--   `ai_programme_weekly_statements` becomes `ai_programme_statements`; its week columns become
--   `period_start` / `period_end` (a calendar month).
--
-- * A month of Student AI turns on when the parent's tuition invoice carrying it is paid in full
--   (`student_ai_months` collected), not when the school pays Studafy. `activated` now only means
--   that the school has paid Studafy for the month.
--
-- * Two ways it stops, read by `app.student_ai_access` for the entitlement resolver:
--     - grace: a month the opt-in charges but the parent has not paid yet keeps Student AI for 7
--       days from the later of the month's 1st and the due date of the tuition carrying it, then
--       stops until it is paid. The grace days are part of that month: paying gives the rest of it.
--     - the school is late: while one of its statement invoices is unpaid past its due date, none
--       of its programme seats give Student AI, until it is paid.
--
-- Statements made before this (weekly) keep their dates: the new period check is NOT VALID, so it
-- holds for every new statement without rewriting old ones.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. Weekly statements become monthly statements
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE app.ai_programme_weekly_statements RENAME TO ai_programme_statements;
ALTER TABLE app.ai_programme_statements RENAME COLUMN week_start TO period_start;
ALTER TABLE app.ai_programme_statements RENAME COLUMN week_end TO period_end;

ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT pk_ai_programme_weekly_statements TO pk_ai_programme_statements;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT uq_ai_programme_weekly_statements_id_school TO uq_ai_programme_statements_id_school;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT uq_ai_programme_weekly_statements_week TO uq_ai_programme_statements_period;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT fk_ai_programme_weekly_statements_school TO fk_ai_programme_statements_school;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT fk_ai_programme_weekly_statements_currency TO fk_ai_programme_statements_currency;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT fk_ai_programme_weekly_statements_invoice TO fk_ai_programme_statements_invoice;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT ck_ai_programme_weekly_statements_figures TO ck_ai_programme_statements_figures;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT ck_ai_programme_weekly_statements_status TO ck_ai_programme_statements_status;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT ck_ai_programme_weekly_statements_note TO ck_ai_programme_statements_note;
ALTER TABLE app.ai_programme_statements
  RENAME CONSTRAINT ck_ai_programme_weekly_statements_timestamps TO ck_ai_programme_statements_timestamps;
ALTER INDEX app.idx_ai_programme_weekly_statements_status RENAME TO idx_ai_programme_statements_status;

-- A statement covers one calendar month: its first and last day.
ALTER TABLE app.ai_programme_statements DROP CONSTRAINT ck_ai_programme_weekly_statements_week;
ALTER TABLE app.ai_programme_statements
  ADD CONSTRAINT ck_ai_programme_statements_period CHECK (
    extract(day FROM period_start) = 1
    AND period_end = (period_start + interval '1 month' - interval '1 day')::date
  ) NOT VALID;

-- The trigger function names the columns, so it is replaced rather than renamed.
DROP TRIGGER trg_ai_programme_weekly_statements_before_update ON app.ai_programme_statements;
DROP FUNCTION app.ai_programme_weekly_statements_before_update();

-- What a statement is for and its figures never change; its status moves forward only.
CREATE FUNCTION app.ai_programme_statements_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  IF (NEW.school_id, NEW.period_start, NEW.period_end, NEW.currency_id, NEW.months_count,
      NEW.gross_minor, NEW.share_minor, NEW.net_minor, NEW.licence_share_count,
      NEW.licence_share_minor, NEW.created_at)
     IS DISTINCT FROM
     (OLD.school_id, OLD.period_start, OLD.period_end, OLD.currency_id, OLD.months_count,
      OLD.gross_minor, OLD.share_minor, OLD.net_minor, OLD.licence_share_count,
      OLD.licence_share_minor, OLD.created_at)
  THEN
    RAISE EXCEPTION 'a statement''s figures cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_ai_programme_statements_ledger',
            TABLE = 'ai_programme_statements', SCHEMA = 'app';
  END IF;
  IF NOT (
    CASE OLD.status
      WHEN 'awaiting_approval' THEN NEW.status IN ('held', 'approved', 'rejected')
      WHEN 'held' THEN NEW.status IN ('held', 'approved', 'rejected')
      -- Approved: only its invoice is linked, once.
      WHEN 'approved' THEN NEW.status = 'approved' AND OLD.invoice_id IS NULL
        AND (NEW.decided_at, NEW.decided_by, NEW.decision_note)
            IS NOT DISTINCT FROM (OLD.decided_at, OLD.decided_by, OLD.decision_note)
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'a statement cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_ai_programme_statements_ledger',
            TABLE = 'ai_programme_statements', SCHEMA = 'app';
  END IF;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION app.ai_programme_statements_before_update() FROM PUBLIC;

CREATE TRIGGER trg_ai_programme_statements_before_update
  BEFORE UPDATE ON app.ai_programme_statements
  FOR EACH ROW EXECUTE FUNCTION app.ai_programme_statements_before_update();

ALTER TRIGGER trg_ai_programme_weekly_statements_no_delete ON app.ai_programme_statements
  RENAME TO trg_ai_programme_statements_no_delete;

COMMENT ON TABLE app.ai_programme_statements IS
  'A school''s Student AI monthly statement: the opt-in months its parents paid for that month (owed to Studafy, less its share) and its licence shares that became final; a super admin approves, holds or rejects it (000251, monthly since 000272).';
COMMENT ON COLUMN app.ai_programme_statements.period_start IS
  'The first day of the calendar month the statement covers (UTC dates). Statements before 000272 covered a Monday-to-Sunday week.';
COMMENT ON COLUMN app.ai_programme_statements.period_end IS
  'The last day of the calendar month the statement covers.';

COMMENT ON COLUMN app.license_invoices.kind IS
  'licence: seats and terms (quotes); ai_statement: a Student AI monthly statement''s net, which never starts or stops a licence (000251, 000272).';

-- ---------------------------------------------------------------------------------------------------
-- 2. Access: from the parent's payment, with a grace week, stopped while the school is late
-- ---------------------------------------------------------------------------------------------------

COMMENT ON TABLE app.student_ai_months IS
  'One student''s month of Student AI the school collected from the parent (the tuition invoice paid in full). The student has Student AI that month from then on (000272); it is billed to the school on a monthly statement, and activated once the school pays it.';

DROP FUNCTION app.student_ai_active_months(uuid);

-- What the entitlement resolver needs to decide a programme seat (apps/api features/grants.ts), in
-- the armed school. It runs without an acting user, where the months' role-scope policy would hide
-- them, hence SECURITY DEFINER. Dates are the school's local calendar dates.
--
--   paid           months the parent paid for (not void)
--   owed           months the student's opt-in charges that are not paid yet, each with the first
--                  day it no longer has Student AI: 7 days after the later of the month's 1st and the
--                  due date of the tuition portion carrying it
--   overdue_since  the earliest due date of the school's unpaid statement invoices, or null
--   time_zone      the school's time zone, to know which month and day it is there
CREATE FUNCTION app.student_ai_access(student uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT NULLIF(pg_catalog.current_setting('app.school_id', true), '')::uuid AS id
  ),
  paid AS (
    SELECT m.month
    FROM app.student_ai_months AS m, school
    WHERE m.school_id = school.id AND m.student_id = student AND m.status <> 'void'
  ),
  charged AS (
    SELECT generate_series(i.start_month, i.end_month, interval '1 month')::date AS month
    FROM app.student_ai_fee_items AS i, school
    WHERE i.school_id = school.id AND i.student_id = student
      AND i.status = 'active' AND i.billing = 'auto'
  ),
  owed AS (
    SELECT c.month,
           (GREATEST(
              c.month,
              (SELECT min(p.due_date)
               FROM app.student_ai_fee_portions AS p, school
               WHERE p.school_id = school.id AND p.student_id = student
                 AND c.month >= p.first_month
                 AND c.month < (p.first_month + make_interval(months => p.month_count))::date)
            ) + 7) AS grace_until
    FROM charged AS c
    WHERE NOT EXISTS (SELECT 1 FROM paid WHERE paid.month = c.month)
  )
  SELECT jsonb_build_object(
    'paid', COALESCE((SELECT jsonb_agg(month::text ORDER BY month) FROM paid), '[]'::jsonb),
    'owed', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('month', month::text, 'grace_until', grace_until::text)
                        ORDER BY month)
       FROM owed),
      '[]'::jsonb),
    'overdue_since', (
      SELECT min(inv.due_date)::text
      FROM app.license_invoices AS inv, school
      WHERE inv.school_id = school.id AND inv.kind = 'ai_statement'
        AND inv.status IN ('issued', 'partially_paid')),
    'time_zone', COALESCE(
      (SELECT s.timezone FROM app.school_settings AS s, school WHERE s.school_id = school.id),
      'UTC')
  )
$function$;

REVOKE ALL ON FUNCTION app.student_ai_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.student_ai_access(uuid) TO studafy_app;

COMMENT ON FUNCTION app.student_ai_access(uuid) IS
  'What decides a Student AI programme seat in the armed school (000272): the months the parent paid for, the months owed with their grace end, the earliest due date of the school''s unpaid statement invoices, and the school''s time zone.';

RESET ROLE;
