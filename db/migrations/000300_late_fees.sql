-- Late fees on overdue school fees: off unless the school turns them on.
--
-- Many schools in the region never charge one, so nothing changes for a school until a school admin
-- saves the settings with is_enabled. Once on, a daily worker job (apps/workers late-fees.ts) finds
-- what is owed past its due date plus the grace days, and raises a separate submitted ERPNext Sales
-- Invoice "Late fee / غرامة تأخير" against the student's own Customer. That invoice is an ordinary
-- invoice from then on: balances, the overdue list and the parent app see it like any other.
--
--   app.school_late_fee_settings   one row per school: how much (a fixed amount or a percentage of
--                                  what is overdue), after how many grace days, once or every
--                                  month, and the most one invoice can be charged in late fees.
--   app.late_fee_exclusions        students or whole families never charged (a scholarship family).
--   app.late_fee_charges           one row per charge, keyed by what was late (an invoice, or one
--                                  instalment of a plan) and the period (once, or the n-th month).
--                                  The unique key is what makes the job safe to run twice.
--
-- Expand only: three new tables. Nothing existing changes.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE TABLE app.school_late_fee_settings (
  school_id uuid CONSTRAINT pk_school_late_fee_settings PRIMARY KEY,
  is_enabled boolean NOT NULL DEFAULT false,
  -- 'fixed': fixed_amount_minor in currency_id. 'percentage': percentage of what is overdue.
  method text NOT NULL DEFAULT 'fixed',
  fixed_amount_minor bigint,
  percentage numeric(5, 2),
  -- The currency of fixed_amount_minor and max_per_invoice_minor. Invoices in another currency are
  -- not charged a fixed amount (the job reports them as skipped).
  currency_id uuid NOT NULL,
  grace_days integer NOT NULL DEFAULT 0,
  -- 'once': one charge per late item. 'monthly': one more on each monthly anniversary of the first.
  recurrence text NOT NULL DEFAULT 'once',
  -- The most one invoice can be charged in late fees in total; NULL for no cap.
  max_per_invoice_minor bigint,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_school_late_fee_settings_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_school_late_fee_settings_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_school_late_fee_settings_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_school_late_fee_settings_method CHECK (method IN ('fixed', 'percentage')),
  CONSTRAINT ck_school_late_fee_settings_recurrence CHECK (recurrence IN ('once', 'monthly')),
  CONSTRAINT ck_school_late_fee_settings_fixed CHECK (
    fixed_amount_minor IS NULL OR fixed_amount_minor > 0
  ),
  CONSTRAINT ck_school_late_fee_settings_percentage CHECK (
    percentage IS NULL OR (percentage > 0 AND percentage <= 100)
  ),
  CONSTRAINT ck_school_late_fee_settings_grace CHECK (grace_days >= 0 AND grace_days <= 365),
  CONSTRAINT ck_school_late_fee_settings_cap CHECK (
    max_per_invoice_minor IS NULL OR max_per_invoice_minor > 0
  ),
  -- Enabled means the chosen method has its amount.
  CONSTRAINT ck_school_late_fee_settings_enabled CHECK (
    NOT is_enabled
    OR (method = 'fixed' AND fixed_amount_minor IS NOT NULL)
    OR (method = 'percentage' AND percentage IS NOT NULL)
  ),
  CONSTRAINT ck_school_late_fee_settings_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_school_late_fee_settings_updated_by_fk
  ON app.school_late_fee_settings (updated_by, school_id);
CREATE INDEX idx_school_late_fee_settings_currency_fk
  ON app.school_late_fee_settings (currency_id);

COMMENT ON TABLE app.school_late_fee_settings IS
  'A school''s late fee rule (000300). Off by default; the daily late-fee job reads it.';
COMMENT ON COLUMN app.school_late_fee_settings.method IS
  '''fixed'': fixed_amount_minor per late item. ''percentage'': percentage of the item''s overdue amount.';
COMMENT ON COLUMN app.school_late_fee_settings.grace_days IS
  'Days after the due date before a late fee is charged.';
COMMENT ON COLUMN app.school_late_fee_settings.recurrence IS
  '''once'': one charge per late item. ''monthly'': another on each monthly anniversary while still owed.';
COMMENT ON COLUMN app.school_late_fee_settings.max_per_invoice_minor IS
  'The most one invoice can be charged in late fees in total (in currency_id); NULL for no cap.';

-- Exactly one of student_id / family_id.
CREATE TABLE app.late_fee_exclusions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  student_id uuid,
  family_id uuid,
  reason text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_late_fee_exclusions PRIMARY KEY (id),
  CONSTRAINT uq_late_fee_exclusions_id_school UNIQUE (id, school_id),
  CONSTRAINT fk_late_fee_exclusions_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_late_fee_exclusions_student FOREIGN KEY (student_id, school_id)
    REFERENCES app.students (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_late_fee_exclusions_family FOREIGN KEY (family_id, school_id)
    REFERENCES app.families (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_late_fee_exclusions_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_late_fee_exclusions_target CHECK (num_nonnulls(student_id, family_id) = 1),
  CONSTRAINT ck_late_fee_exclusions_reason CHECK (
    reason IS NULL OR (reason = btrim(reason) AND reason <> '' AND char_length(reason) <= 500)
  )
);

CREATE UNIQUE INDEX uq_late_fee_exclusions_student
  ON app.late_fee_exclusions (school_id, student_id) WHERE student_id IS NOT NULL;
CREATE UNIQUE INDEX uq_late_fee_exclusions_family
  ON app.late_fee_exclusions (school_id, family_id) WHERE family_id IS NOT NULL;
CREATE INDEX idx_late_fee_exclusions_student_fk
  ON app.late_fee_exclusions (student_id, school_id) WHERE student_id IS NOT NULL;
CREATE INDEX idx_late_fee_exclusions_family_fk
  ON app.late_fee_exclusions (family_id, school_id) WHERE family_id IS NOT NULL;
CREATE INDEX idx_late_fee_exclusions_created_by_fk
  ON app.late_fee_exclusions (created_by, school_id);

COMMENT ON TABLE app.late_fee_exclusions IS
  'Students or families the late-fee job never charges, e.g. a scholarship family (000300).';

CREATE TABLE app.late_fee_charges (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  -- The late invoice, and the instalment of it ('<invoice>#<idx>', as installment_cache keys it)
  -- when it is on a plan; equal to the invoice when it is not.
  source_invoice text NOT NULL,
  source_item text NOT NULL,
  -- 'once', or 'month-<n>' for the n-th monthly charge (1-based).
  period text NOT NULL,
  -- The ERPNext invoice's custom_studafy_idempotency_key: uuid v5 of school, item and period.
  idempotency_key uuid NOT NULL,
  overdue_amount_minor bigint NOT NULL,
  amount_minor bigint NOT NULL,
  currency_id uuid NOT NULL,
  due_date date NOT NULL,
  charged_on date NOT NULL,
  -- The late fee's own ERPNext Sales Invoice.
  erpnext_invoice text,
  status text NOT NULL DEFAULT 'charged',
  waived_at timestamptz,
  waived_by uuid,
  waive_reason text,
  -- The ERPNext credit note (a Sales Invoice return) that waived it.
  waiver_credit_note text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_late_fee_charges PRIMARY KEY (id),
  CONSTRAINT uq_late_fee_charges_id_school UNIQUE (id, school_id),
  CONSTRAINT uq_late_fee_charges_item_period UNIQUE (school_id, source_item, period),
  CONSTRAINT uq_late_fee_charges_idempotency_key UNIQUE (school_id, idempotency_key),
  CONSTRAINT fk_late_fee_charges_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_late_fee_charges_student FOREIGN KEY (student_id, school_id)
    REFERENCES app.students (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_late_fee_charges_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_late_fee_charges_waived_by FOREIGN KEY (waived_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (waived_by),
  CONSTRAINT ck_late_fee_charges_status CHECK (status IN ('charged', 'waived')),
  CONSTRAINT ck_late_fee_charges_amounts CHECK (amount_minor > 0 AND overdue_amount_minor > 0),
  CONSTRAINT ck_late_fee_charges_period CHECK (period = 'once' OR period ~ '^month-[1-9][0-9]*$'),
  CONSTRAINT ck_late_fee_charges_waived CHECK (
    (status = 'waived') = (waived_at IS NOT NULL)
    AND (status <> 'waived' OR (waive_reason IS NOT NULL AND waiver_credit_note IS NOT NULL))
  ),
  CONSTRAINT ck_late_fee_charges_waive_reason CHECK (
    waive_reason IS NULL
    OR (waive_reason = btrim(waive_reason) AND waive_reason <> '' AND char_length(waive_reason) <= 500)
  ),
  CONSTRAINT ck_late_fee_charges_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_late_fee_charges_school_charged_on
  ON app.late_fee_charges (school_id, charged_on DESC);
CREATE INDEX idx_late_fee_charges_source_invoice
  ON app.late_fee_charges (school_id, source_invoice);
CREATE UNIQUE INDEX uq_late_fee_charges_erpnext_invoice
  ON app.late_fee_charges (school_id, erpnext_invoice) WHERE erpnext_invoice IS NOT NULL;
CREATE INDEX idx_late_fee_charges_student_fk ON app.late_fee_charges (student_id, school_id);
CREATE INDEX idx_late_fee_charges_currency_fk ON app.late_fee_charges (currency_id);
CREATE INDEX idx_late_fee_charges_waived_by_fk
  ON app.late_fee_charges (waived_by, school_id) WHERE waived_by IS NOT NULL;

COMMENT ON TABLE app.late_fee_charges IS
  'One late fee charged by the daily job (000300). Unique per late item and period, so the job never charges twice.';
COMMENT ON COLUMN app.late_fee_charges.source_item IS
  'What was late: the invoice, or ''<invoice>#<idx>'' for one instalment of a plan (installment_cache''s key).';
COMMENT ON COLUMN app.late_fee_charges.period IS
  '''once'', or ''month-<n>'' for the n-th monthly charge of a monthly rule.';
COMMENT ON COLUMN app.late_fee_charges.idempotency_key IS
  'The ERPNext invoice''s custom_studafy_idempotency_key; uuid v5 of school, source_item and period.';
COMMENT ON COLUMN app.late_fee_charges.erpnext_invoice IS
  'The late fee''s own submitted ERPNext Sales Invoice.';
COMMENT ON COLUMN app.late_fee_charges.waiver_credit_note IS
  'The ERPNext Sales Invoice return (credit note) that waived the late fee.';

REVOKE ALL PRIVILEGES ON TABLE
  app.school_late_fee_settings, app.late_fee_exclusions, app.late_fee_charges
FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.school_late_fee_settings TO studafy_app;
GRANT SELECT, INSERT, DELETE ON TABLE app.late_fee_exclusions TO studafy_app;
-- The worker inserts charges (as studafy_system); the API reads them and records waivers.
GRANT SELECT, UPDATE ON TABLE app.late_fee_charges TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'school_late_fee_settings');
SELECT app.apply_tenant_isolation('app', 'late_fee_exclusions');
SELECT app.apply_tenant_isolation('app', 'late_fee_charges');

RESET ROLE;
