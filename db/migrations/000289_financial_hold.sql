-- Financial hold: a school can hold back a student's move to the next year, or the release of their
-- report cards to the parent app, while the student owes more than the school's threshold. Common
-- in MENA schools; off unless the school turns it on.
--
--   * app.financial_hold_settings   -- one row per school. The threshold is "owes at least
--                                       min_outstanding_minor (in currency_id) that is at least
--                                       min_days_overdue days past due": either part may be left out
--                                       (no amount: any amount; no days: whether due yet or not), but
--                                       an enabled hold needs at least one. blocks_promotion and
--                                       blocks_report_cards say what a hold stops.
--   * app.financial_hold_overrides  -- finance or an admin lets one student through anyway, with a
--                                       reason. Active until revoked; one active override per student.
--   * app.student_financial_holds() -- the one place the rule is computed, for the promotion apply,
--                                       the report card reads and the finance/admin badges. SECURITY
--                                       DEFINER so a parent's or principal's transaction can ask
--                                       without reading finance tables itself; it answers only for
--                                       the armed school (app.school_id) and only yes/no plus the
--                                       figures the badge shows.
--
-- Expand only: two new tenant tables and a function.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE TABLE app.financial_hold_settings (
  school_id uuid CONSTRAINT pk_financial_hold_settings PRIMARY KEY,
  is_enabled boolean NOT NULL DEFAULT false,
  min_outstanding_minor bigint,
  currency_id uuid,
  min_days_overdue integer,
  blocks_promotion boolean NOT NULL DEFAULT true,
  blocks_report_cards boolean NOT NULL DEFAULT false,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_financial_hold_settings_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_financial_hold_settings_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_financial_hold_settings_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_financial_hold_settings_amount CHECK (
    (min_outstanding_minor IS NULL OR min_outstanding_minor > 0)
    AND (min_outstanding_minor IS NULL OR currency_id IS NOT NULL)
  ),
  CONSTRAINT ck_financial_hold_settings_days CHECK (
    min_days_overdue IS NULL OR min_days_overdue BETWEEN 0 AND 3650
  ),
  CONSTRAINT ck_financial_hold_settings_enabled CHECK (
    NOT is_enabled OR (
      (min_outstanding_minor IS NOT NULL OR min_days_overdue IS NOT NULL)
      AND (blocks_promotion OR blocks_report_cards)
    )
  ),
  CONSTRAINT ck_financial_hold_settings_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_financial_hold_settings_currency_fk
  ON app.financial_hold_settings (currency_id) WHERE currency_id IS NOT NULL;
CREATE INDEX idx_financial_hold_settings_updated_by_fk
  ON app.financial_hold_settings (updated_by, school_id);

COMMENT ON TABLE app.financial_hold_settings IS
  'The school''s financial hold (000289): off by default. When on, a student owing at least min_outstanding_minor that is at least min_days_overdue past due is held: no placement in the next year (blocks_promotion) and/or no report cards in the parent app (blocks_report_cards), unless overridden.';
COMMENT ON COLUMN app.financial_hold_settings.min_outstanding_minor IS
  'Minor units of currency_id. NULL: any amount past the days threshold holds.';
COMMENT ON COLUMN app.financial_hold_settings.min_days_overdue IS
  'Only invoices at least this many days past due count. NULL: everything still owed counts, due or not.';

REVOKE ALL PRIVILEGES ON TABLE app.financial_hold_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.financial_hold_settings TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'financial_hold_settings');

CREATE TABLE app.financial_hold_overrides (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_financial_hold_overrides PRIMARY KEY,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  reason text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_by uuid,
  revoked_at timestamptz,
  CONSTRAINT fk_financial_hold_overrides_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_financial_hold_overrides_student FOREIGN KEY (student_id, school_id)
    REFERENCES app.students (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_financial_hold_overrides_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_financial_hold_overrides_revoked_by FOREIGN KEY (revoked_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_financial_hold_overrides_reason CHECK (
    reason = btrim(reason) AND reason <> '' AND char_length(reason) <= 500
  ),
  CONSTRAINT ck_financial_hold_overrides_revoked CHECK (
    (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL OR revoked_at >= created_at)
  )
);

CREATE UNIQUE INDEX uq_financial_hold_overrides_active
  ON app.financial_hold_overrides (school_id, student_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_financial_hold_overrides_student_fk
  ON app.financial_hold_overrides (student_id, school_id, created_at DESC);
CREATE INDEX idx_financial_hold_overrides_created_by_fk
  ON app.financial_hold_overrides (created_by, school_id);
CREATE INDEX idx_financial_hold_overrides_revoked_by_fk
  ON app.financial_hold_overrides (revoked_by, school_id) WHERE revoked_by IS NOT NULL;

COMMENT ON TABLE app.financial_hold_overrides IS
  'A student let through the school''s financial hold by finance or an admin, with the reason (000289). Active while revoked_at is NULL; kept after revocation as the record.';

REVOKE ALL PRIVILEGES ON TABLE app.financial_hold_overrides FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.financial_hold_overrides TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'financial_hold_overrides');

-- The hold, per student, for the armed school. A student with no hold-relevant debt is still
-- returned (held = false), so callers can show "not held" without a second query.
CREATE FUNCTION app.student_financial_holds(p_student_ids uuid[])
RETURNS TABLE (
  student_id uuid,
  held boolean,
  overridden boolean,
  blocks_promotion boolean,
  blocks_report_cards boolean,
  qualifying_minor bigint,
  currency_code text,
  oldest_due_date date,
  days_overdue integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (
    SELECT current_setting('app.school_id')::uuid AS id, app.school_today() AS today
  ),
  settings AS (
    SELECT s.*
    FROM app.financial_hold_settings AS s, school
    WHERE s.school_id = school.id AND s.is_enabled
  ),
  debt AS (
    SELECT ic.student_id,
           sum(ic.outstanding_amount_minor) AS qualifying_minor,
           min(ic.due_date) FILTER (WHERE ic.due_date < school.today) AS oldest_due_date
    FROM app.invoice_cache AS ic
    CROSS JOIN school
    CROSS JOIN settings
    WHERE ic.school_id = school.id
      AND ic.student_id = ANY(p_student_ids)
      AND lower(ic.erpnext_status) NOT IN ('draft', 'cancelled')
      AND ic.outstanding_amount_minor > 0
      AND (settings.currency_id IS NULL OR ic.currency_id = settings.currency_id)
      AND (settings.min_days_overdue IS NULL
           OR (ic.due_date IS NOT NULL AND school.today - ic.due_date >= settings.min_days_overdue))
    GROUP BY ic.student_id
  )
  SELECT ids.student_id,
         coalesce(settings.school_id IS NOT NULL
           AND coalesce(debt.qualifying_minor, 0) > 0
           AND coalesce(debt.qualifying_minor, 0) >= coalesce(settings.min_outstanding_minor, 1),
           false) AS held,
         EXISTS (
           SELECT 1 FROM app.financial_hold_overrides AS o, school
           WHERE o.school_id = school.id AND o.student_id = ids.student_id AND o.revoked_at IS NULL
         ) AS overridden,
         coalesce(settings.blocks_promotion, false) AS blocks_promotion,
         coalesce(settings.blocks_report_cards, false) AS blocks_report_cards,
         coalesce(debt.qualifying_minor, 0)::bigint AS qualifying_minor,
         (SELECT c.code FROM app.currencies AS c WHERE c.id = settings.currency_id) AS currency_code,
         debt.oldest_due_date,
         (SELECT school.today - debt.oldest_due_date FROM school)::integer AS days_overdue
  FROM unnest(p_student_ids) AS ids (student_id)
  LEFT JOIN settings ON true
  LEFT JOIN debt ON debt.student_id = ids.student_id
$function$;

ALTER FUNCTION app.student_financial_holds(uuid[]) OWNER TO studafy_admin;
REVOKE ALL ON FUNCTION app.student_financial_holds(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.student_financial_holds(uuid[]) TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.student_financial_holds(uuid[]) IS
  'Per student of the armed school: whether the financial hold (000289) applies, whether it is overridden, what it blocks, and the figures behind it. held is false whenever the hold is off.';

RESET ROLE;
