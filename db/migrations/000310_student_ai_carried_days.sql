-- Student AI: the days a late payment cost a student are carried forward (owner's rule of
-- 2026-12-22, docs/billing/ai-programme.md). Until now a month the parent paid after its grace week
-- gave only the rest of that month (000272). Now the days the student was without Student AI in
-- that month, from the end of its grace week to the day it was paid, are given back after the
-- payment, on days that would otherwise have none. The grace days are not given back, and the
-- school's statements do not change: it is billed for the month as before.
--
-- The entitlement resolver works the days out (apps/api/src/modules/features/student-ai-carry.ts);
-- `app.student_ai_access` gains what it needs for that, keeping every key it had:
--
--   paid_detail   each month the parent paid for (not void), the day Studafy saw it paid
--                 (`collected_on`) and the first day of that month without Student AI while it was
--                 not paid yet (`grace_until`, worked out as for an owed month, from the due date of
--                 the tuition portion that carried it)
--
-- Expand only: the function keeps its signature, so callers that read the old keys are unchanged.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- What the entitlement resolver needs to decide a programme seat (apps/api features/grants.ts), in
-- the armed school. It runs without an acting user, where the months' role-scope policy would hide
-- them, hence SECURITY DEFINER. Dates are the school's local calendar dates, except `collected_on`
-- (the UTC day the payment was recorded).
--
--   paid           months the parent paid for (not void)
--   paid_detail    the same months, each with the day it was paid (collected_on) and the first day
--                  it had no Student AI while it was not paid yet (grace_until): 7 days after the
--                  later of the month's 1st and the due date of the tuition portion carrying it
--   owed           months the student's opt-in charges that are not paid yet, each with the first
--                  day it no longer has Student AI: 7 days after the later of the month's 1st and the
--                  due date of the tuition portion carrying it
--   overdue_since  the earliest due date of the school's unpaid statement invoices, or null
--   time_zone      the school's time zone, to know which month and day it is there
CREATE OR REPLACE FUNCTION app.student_ai_access(student uuid)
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
    SELECT m.month,
           m.collected_on,
           (GREATEST(m.month, p.due_date) + 7) AS grace_until
    FROM app.student_ai_months AS m
    JOIN app.student_ai_fee_portions AS p
      ON p.id = m.portion_id AND p.school_id = m.school_id,
         school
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
    'paid_detail', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('month', month::text,
                                           'collected_on', collected_on::text,
                                           'grace_until', grace_until::text)
                        ORDER BY month)
       FROM paid),
      '[]'::jsonb),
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
  'What decides a Student AI programme seat in the armed school (000272, 000310): the months the parent paid for (with the day each was paid and its grace end, for the days carried forward), the months owed with their grace end, the earliest due date of the school''s unpaid statement invoices, and the school''s time zone.';

RESET ROLE;
