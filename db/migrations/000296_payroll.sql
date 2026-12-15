-- Payroll for a school's own staff (finance workstream D).
--
-- Studafy keeps payroll; ERPNext stays the ledger only (no HRMS app). Staff are Studafy users holding
-- a staff role. Each approved monthly run posts one ERPNext Journal Entry (salaries and employer
-- contributions against the payables), and marking it paid posts a second one clearing Payroll
-- Payable against the bank or cash account it was paid from.
--
--   app.payroll_settings          one row per school: the payroll currency, the statutory preset last
--                                 applied, the default account salaries are paid from. Absent until
--                                 finance first saves it, so existing schools change in no way.
--   app.payroll_statutory_rules   the school's statutory contributions (social security, GOSI, ...),
--                                 as rates the school enters or takes from a preset and edits. Not law
--                                 encoded in Studafy: the school checks its own rates.
--   app.payroll_staff_profiles    who is on payroll: a staff user, their employee number, bank, IBAN,
--                                 nationality (for nationality-dependent contributions), start and end
--                                 dates, and whether they are active.
--   app.payroll_salary_versions   the salary itself, effective from a date: basic, recurring
--                                 allowances and deductions, the manual monthly income tax. A change is
--                                 a new version; a run line keeps its own copy of what it paid, so a
--                                 later change never alters an old payslip.
--   app.payroll_salary_components its recurring allowances and deductions, a fixed amount or a percent
--                                 of basic each.
--   app.payroll_runs              one month's run: draft -> approved (accrual journal) -> paid
--                                 (payment journal), or cancelled. At most one live run per month.
--   app.payroll_run_lines         one person's payslip in a run: the computed earnings, deductions and
--                                 employer contributions, frozen once the run is approved.
--
-- Salary data is sensitive. On top of tenant isolation, a RESTRICTIVE policy limits every table to the
-- payroll managers (app.current_user_can_manage_payroll: ORG_ADMIN, FINANCE, SUPER_ADMIN, the roles
-- holding payroll:manage), and a staff member reads only their own run lines. Expand only.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- Who may read and write payroll: the roles holding payroll:manage in packages/constants
-- (ORG_ADMIN, FINANCE; SUPER_ADMIN holds every permission). Keep the two lists in step.
CREATE FUNCTION app.current_user_can_manage_payroll()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM app.user_roles AS ur
    WHERE ur.school_id = current_setting('app.school_id')::uuid
      AND ur.user_id = app.scope_user_id()
      AND ur.role IN ('ORG_ADMIN', 'SUPER_ADMIN', 'FINANCE')
  )
$function$;

ALTER FUNCTION app.current_user_can_manage_payroll() OWNER TO studafy_admin;
REVOKE ALL ON FUNCTION app.current_user_can_manage_payroll() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_can_manage_payroll() TO studafy_app;

COMMENT ON FUNCTION app.current_user_can_manage_payroll() IS
  'True when the current user holds a role with payroll:manage (ORG_ADMIN, FINANCE, SUPER_ADMIN) in the current school.';

-- Settings ------------------------------------------------------------------------------------------

CREATE TABLE app.payroll_settings (
  school_id uuid CONSTRAINT pk_payroll_settings PRIMARY KEY,
  currency_id uuid NOT NULL,
  statutory_preset text NOT NULL DEFAULT 'none',
  default_payment_account text,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payroll_settings_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_settings_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_settings_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_settings_preset CHECK (
    statutory_preset IN ('none', 'jo_ssc', 'sa_gosi', 'custom')
  ),
  CONSTRAINT ck_payroll_settings_payment_account CHECK (
    default_payment_account IS NULL
    OR (default_payment_account = btrim(default_payment_account) AND default_payment_account <> ''
        AND char_length(default_payment_account) <= 140)
  ),
  CONSTRAINT ck_payroll_settings_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_payroll_settings_updated_by_fk ON app.payroll_settings (updated_by, school_id);
CREATE INDEX idx_payroll_settings_currency_fk ON app.payroll_settings (currency_id);

COMMENT ON TABLE app.payroll_settings IS
  'A school''s payroll settings. No row until finance first saves them; payroll then runs in the school''s default currency with no statutory contributions.';
COMMENT ON COLUMN app.payroll_settings.currency_id IS
  'The currency salaries are set and paid in. Must match the ERPNext company currency for a run to post.';
COMMENT ON COLUMN app.payroll_settings.statutory_preset IS
  'The preset the statutory rules were last filled from (none, jo_ssc, sa_gosi) or custom. A label only; the rules are app.payroll_statutory_rules.';
COMMENT ON COLUMN app.payroll_settings.default_payment_account IS
  'The ERPNext bank or cash account salaries are usually paid from, offered first when a run is marked paid.';

CREATE TABLE app.payroll_statutory_rules (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  name text NOT NULL,
  employee_rate numeric(7, 4) NOT NULL DEFAULT 0,
  employer_rate numeric(7, 4) NOT NULL DEFAULT 0,
  base_includes_housing boolean NOT NULL DEFAULT false,
  base_includes_transport boolean NOT NULL DEFAULT false,
  base_includes_other boolean NOT NULL DEFAULT false,
  cap_minor bigint,
  applies_to text NOT NULL DEFAULT 'all',
  country_code text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_statutory_rules PRIMARY KEY (id),
  CONSTRAINT uq_payroll_statutory_rules_school_id UNIQUE (school_id, id),
  CONSTRAINT fk_payroll_statutory_rules_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_statutory_rules_settings FOREIGN KEY (school_id)
    REFERENCES app.payroll_settings (school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT ck_payroll_statutory_rules_name CHECK (
    name = btrim(name) AND name <> '' AND char_length(name) <= 80
  ),
  CONSTRAINT ck_payroll_statutory_rules_rates CHECK (
    employee_rate >= 0 AND employee_rate <= 100 AND employer_rate >= 0 AND employer_rate <= 100
  ),
  CONSTRAINT ck_payroll_statutory_rules_cap CHECK (cap_minor IS NULL OR cap_minor > 0),
  CONSTRAINT ck_payroll_statutory_rules_applies_to CHECK (
    (applies_to = 'all' AND country_code IS NULL)
    OR (applies_to IN ('nationals', 'non_nationals') AND country_code ~ '^[A-Z]{2}$')
  )
);

CREATE INDEX idx_payroll_statutory_rules_school_order
  ON app.payroll_statutory_rules (school_id, sort_order);

COMMENT ON TABLE app.payroll_statutory_rules IS
  'A school''s statutory payroll contributions, replaced as a set when the settings are saved. Rates are the school''s to check; Studafy only offers presets.';
COMMENT ON COLUMN app.payroll_statutory_rules.employee_rate IS
  'Percent of the insurable salary deducted from the employee, e.g. 7.5000.';
COMMENT ON COLUMN app.payroll_statutory_rules.employer_rate IS
  'Percent of the insurable salary the school pays on top, e.g. 14.2500.';
COMMENT ON COLUMN app.payroll_statutory_rules.base_includes_housing IS
  'Whether housing allowances are insurable on top of basic salary.';
COMMENT ON COLUMN app.payroll_statutory_rules.base_includes_transport IS
  'Whether transport allowances are insurable on top of basic salary.';
COMMENT ON COLUMN app.payroll_statutory_rules.base_includes_other IS
  'Whether other allowances are insurable on top of basic salary. All three false means basic only.';
COMMENT ON COLUMN app.payroll_statutory_rules.cap_minor IS
  'Monthly ceiling on the insurable salary, in minor units of the payroll currency. NULL means no ceiling.';
COMMENT ON COLUMN app.payroll_statutory_rules.applies_to IS
  'Whom the rule applies to: all staff, or only nationals / non-nationals of country_code (Saudi GOSI).';
COMMENT ON COLUMN app.payroll_statutory_rules.country_code IS
  'ISO 3166-1 alpha-2 country a nationality-dependent rule compares staff nationality with.';

-- Staff and salaries --------------------------------------------------------------------------------

CREATE TABLE app.payroll_staff_profiles (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  user_id uuid NOT NULL,
  employee_number text NOT NULL,
  nationality text,
  bank_name text,
  iban text,
  start_date date NOT NULL,
  end_date date,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_staff_profiles PRIMARY KEY (id),
  CONSTRAINT uq_payroll_staff_profiles_school_id UNIQUE (school_id, id),
  CONSTRAINT uq_payroll_staff_profiles_user UNIQUE (school_id, user_id),
  CONSTRAINT uq_payroll_staff_profiles_employee_number UNIQUE (school_id, employee_number),
  CONSTRAINT fk_payroll_staff_profiles_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- A payroll record outlives the account: deleting a user who was paid is refused.
  CONSTRAINT fk_payroll_staff_profiles_user FOREIGN KEY (user_id, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_staff_profiles_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_staff_profiles_employee_number CHECK (
    employee_number = btrim(employee_number) AND employee_number <> ''
    AND char_length(employee_number) <= 40
  ),
  CONSTRAINT ck_payroll_staff_profiles_nationality CHECK (
    nationality IS NULL OR nationality ~ '^[A-Z]{2}$'
  ),
  CONSTRAINT ck_payroll_staff_profiles_bank_name CHECK (
    bank_name IS NULL OR (bank_name = btrim(bank_name) AND bank_name <> '' AND char_length(bank_name) <= 140)
  ),
  -- Stored without spaces, upper case: 15 to 34 letters and digits (ISO 13616).
  CONSTRAINT ck_payroll_staff_profiles_iban CHECK (
    iban IS NULL OR iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'
  ),
  CONSTRAINT ck_payroll_staff_profiles_dates CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT ck_payroll_staff_profiles_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_payroll_staff_profiles_created_by_fk
  ON app.payroll_staff_profiles (created_by, school_id);

COMMENT ON TABLE app.payroll_staff_profiles IS
  'A member of staff on the school''s payroll: a Studafy user holding a staff role, with their employee number and bank details.';
COMMENT ON COLUMN app.payroll_staff_profiles.nationality IS
  'ISO 3166-1 alpha-2 nationality, for nationality-dependent contributions (Saudi GOSI). NULL counts as a non-national.';
COMMENT ON COLUMN app.payroll_staff_profiles.iban IS
  'The IBAN salaries are transferred to, upper case without spaces.';
COMMENT ON COLUMN app.payroll_staff_profiles.start_date IS
  'First day of employment; a run for the month someone joins pays them from this day.';
COMMENT ON COLUMN app.payroll_staff_profiles.end_date IS
  'Last day of employment; a run for the month someone leaves pays them to this day, later runs leave them out.';
COMMENT ON COLUMN app.payroll_staff_profiles.is_active IS
  'Whether a new run includes this person. An inactive profile keeps its history.';

CREATE TABLE app.payroll_salary_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  effective_from date NOT NULL,
  currency_id uuid NOT NULL,
  basic_minor bigint NOT NULL,
  income_tax_minor bigint NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_salary_versions PRIMARY KEY (id),
  CONSTRAINT uq_payroll_salary_versions_school_id UNIQUE (school_id, id),
  CONSTRAINT uq_payroll_salary_versions_effective UNIQUE (school_id, profile_id, effective_from),
  CONSTRAINT fk_payroll_salary_versions_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_salary_versions_profile FOREIGN KEY (school_id, profile_id)
    REFERENCES app.payroll_staff_profiles (school_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_salary_versions_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_salary_versions_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_salary_versions_basic CHECK (basic_minor >= 0),
  CONSTRAINT ck_payroll_salary_versions_income_tax CHECK (income_tax_minor >= 0)
);

CREATE INDEX idx_payroll_salary_versions_currency_fk ON app.payroll_salary_versions (currency_id);
CREATE INDEX idx_payroll_salary_versions_created_by_fk
  ON app.payroll_salary_versions (created_by, school_id);

COMMENT ON TABLE app.payroll_salary_versions IS
  'A staff member''s salary from effective_from until the next version. Old payslips keep their own copy, so a new version never changes them.';
COMMENT ON COLUMN app.payroll_salary_versions.basic_minor IS
  'Monthly basic salary in minor units of currency_id.';
COMMENT ON COLUMN app.payroll_salary_versions.income_tax_minor IS
  'Monthly income tax withheld, entered by the school. Studafy does not calculate tax brackets.';

-- A version's recurring allowances and deductions, written with it and never changed after a run used
-- the version.
CREATE TABLE app.payroll_salary_components (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  version_id uuid NOT NULL,
  kind text NOT NULL,
  code text NOT NULL,
  label text,
  amount_minor bigint,
  percent numeric(7, 4),
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT pk_payroll_salary_components PRIMARY KEY (id),
  CONSTRAINT fk_payroll_salary_components_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_salary_components_version FOREIGN KEY (school_id, version_id)
    REFERENCES app.payroll_salary_versions (school_id, id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT ck_payroll_salary_components_kind CHECK (
    (kind = 'allowance' AND code IN ('housing', 'transport', 'other'))
    OR (kind = 'deduction' AND code = 'other')
  ),
  CONSTRAINT ck_payroll_salary_components_label CHECK (
    label IS NULL OR (label = btrim(label) AND label <> '' AND char_length(label) <= 80)
  ),
  -- Exactly one of a fixed amount or a percent of basic salary.
  CONSTRAINT ck_payroll_salary_components_value CHECK (
    (amount_minor IS NOT NULL AND amount_minor >= 0 AND percent IS NULL)
    OR (percent IS NOT NULL AND percent >= 0 AND percent <= 100 AND amount_minor IS NULL)
  )
);

CREATE INDEX idx_payroll_salary_components_version
  ON app.payroll_salary_components (school_id, version_id, sort_order);

COMMENT ON TABLE app.payroll_salary_components IS
  'A salary version''s recurring allowances (housing, transport, other) and deductions, each a fixed monthly amount or a percent of basic salary.';
COMMENT ON COLUMN app.payroll_salary_components.code IS
  'For an allowance: housing, transport or other (statutory rules choose which are insurable). For a deduction: other.';
COMMENT ON COLUMN app.payroll_salary_components.label IS
  'What the payslip calls it; NULL shows the standard name for the code.';
COMMENT ON COLUMN app.payroll_salary_components.amount_minor IS
  'A fixed monthly amount in minor units of the version''s currency.';
COMMENT ON COLUMN app.payroll_salary_components.percent IS 'A percent of basic salary, e.g. 10.0000.';

-- Runs ----------------------------------------------------------------------------------------------

CREATE TABLE app.payroll_runs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  period_month date NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  currency_id uuid NOT NULL,
  posting_date date NOT NULL,
  employee_count integer NOT NULL DEFAULT 0,
  gross_minor bigint NOT NULL DEFAULT 0,
  deductions_minor bigint NOT NULL DEFAULT 0,
  net_minor bigint NOT NULL DEFAULT 0,
  employer_minor bigint NOT NULL DEFAULT 0,
  erpnext_accrual_entry text,
  erpnext_payment_entry text,
  payment_account text,
  payment_reference text,
  paid_on date,
  notes text,
  created_by uuid NOT NULL,
  approved_by uuid,
  approved_at timestamptz,
  paid_by uuid,
  paid_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_runs PRIMARY KEY (id),
  CONSTRAINT uq_payroll_runs_school_id UNIQUE (school_id, id),
  CONSTRAINT fk_payroll_runs_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_runs_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_runs_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_runs_approved_by FOREIGN KEY (approved_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_runs_paid_by FOREIGN KEY (paid_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_runs_cancelled_by FOREIGN KEY (cancelled_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_runs_period CHECK (extract(DAY FROM period_month) = 1),
  CONSTRAINT ck_payroll_runs_status CHECK (status IN ('draft', 'approved', 'paid', 'cancelled')),
  CONSTRAINT ck_payroll_runs_counts CHECK (employee_count >= 0),
  -- Approved means posted: the accrual journal exists. Paid means the payment journal exists too.
  CONSTRAINT ck_payroll_runs_approved CHECK (
    status NOT IN ('approved', 'paid')
    OR (erpnext_accrual_entry IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)
  ),
  CONSTRAINT ck_payroll_runs_paid CHECK (
    status <> 'paid'
    OR (erpnext_payment_entry IS NOT NULL AND paid_by IS NOT NULL AND paid_at IS NOT NULL
        AND paid_on IS NOT NULL AND payment_account IS NOT NULL)
  ),
  CONSTRAINT ck_payroll_runs_payment_reference CHECK (
    payment_reference IS NULL
    OR (payment_reference = btrim(payment_reference) AND payment_reference <> ''
        AND char_length(payment_reference) <= 140)
  ),
  CONSTRAINT ck_payroll_runs_notes CHECK (notes IS NULL OR char_length(notes) <= 1000),
  CONSTRAINT ck_payroll_runs_timestamps CHECK (updated_at >= created_at)
);

-- One live run a month; a cancelled one stays as history beside its replacement.
CREATE UNIQUE INDEX uq_payroll_runs_live_period
  ON app.payroll_runs (school_id, period_month) WHERE status <> 'cancelled';
CREATE INDEX idx_payroll_runs_school_period ON app.payroll_runs (school_id, period_month DESC);
CREATE INDEX idx_payroll_runs_currency_fk ON app.payroll_runs (currency_id);
CREATE INDEX idx_payroll_runs_created_by_fk ON app.payroll_runs (created_by, school_id);
CREATE INDEX idx_payroll_runs_approved_by_fk ON app.payroll_runs (approved_by, school_id);
CREATE INDEX idx_payroll_runs_paid_by_fk ON app.payroll_runs (paid_by, school_id);
CREATE INDEX idx_payroll_runs_cancelled_by_fk ON app.payroll_runs (cancelled_by, school_id);

COMMENT ON TABLE app.payroll_runs IS
  'One month''s payroll: draft (editable), approved (accrual journal posted in ERPNext), paid (payment journal posted), or cancelled.';
COMMENT ON COLUMN app.payroll_runs.period_month IS 'The first day of the month the run pays.';
COMMENT ON COLUMN app.payroll_runs.posting_date IS
  'The date both journals are posted on in ERPNext: the last day of the month unless finance chose another.';
COMMENT ON COLUMN app.payroll_runs.gross_minor IS
  'Sum of every line''s earnings (basic, allowances and one-off additions), in minor units.';
COMMENT ON COLUMN app.payroll_runs.deductions_minor IS
  'Sum of every line''s deductions (statutory employee shares, tax, recurring and one-off deductions).';
COMMENT ON COLUMN app.payroll_runs.net_minor IS 'Sum of net pay: what is transferred to staff.';
COMMENT ON COLUMN app.payroll_runs.employer_minor IS
  'Sum of employer statutory contributions, paid by the school on top of salaries.';
COMMENT ON COLUMN app.payroll_runs.erpnext_accrual_entry IS
  'The ERPNext Journal Entry posted on approval: salary and employer contribution expense against the payables.';
COMMENT ON COLUMN app.payroll_runs.erpnext_payment_entry IS
  'The ERPNext Journal Entry posted when the run was paid: Payroll Payable against the bank or cash account.';
COMMENT ON COLUMN app.payroll_runs.payment_account IS 'The ERPNext bank or cash account salaries were paid from.';
COMMENT ON COLUMN app.payroll_runs.payment_reference IS 'The bank transfer or cheque reference of the payment.';

CREATE TABLE app.payroll_run_lines (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  run_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  user_id uuid NOT NULL,
  salary_version_id uuid NOT NULL,
  employee_number text NOT NULL,
  staff_name text NOT NULL,
  nationality text,
  bank_name text,
  iban text,
  days_in_period integer NOT NULL,
  days_paid integer NOT NULL,
  days_paid_overridden boolean NOT NULL DEFAULT false,
  adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  earnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  deductions jsonb NOT NULL DEFAULT '[]'::jsonb,
  employer_contributions jsonb NOT NULL DEFAULT '[]'::jsonb,
  insurable_minor bigint NOT NULL DEFAULT 0,
  gross_minor bigint NOT NULL DEFAULT 0,
  deductions_minor bigint NOT NULL DEFAULT 0,
  net_minor bigint NOT NULL DEFAULT 0,
  employer_minor bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_payroll_run_lines PRIMARY KEY (id),
  CONSTRAINT uq_payroll_run_lines_profile UNIQUE (school_id, run_id, profile_id),
  CONSTRAINT fk_payroll_run_lines_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_run_lines_run FOREIGN KEY (school_id, run_id)
    REFERENCES app.payroll_runs (school_id, id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_payroll_run_lines_profile FOREIGN KEY (school_id, profile_id)
    REFERENCES app.payroll_staff_profiles (school_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_run_lines_user FOREIGN KEY (user_id, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_run_lines_salary_version FOREIGN KEY (school_id, salary_version_id)
    REFERENCES app.payroll_salary_versions (school_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_run_lines_days CHECK (
    days_in_period BETWEEN 28 AND 31 AND days_paid BETWEEN 0 AND days_in_period
  ),
  CONSTRAINT ck_payroll_run_lines_json CHECK (
    jsonb_typeof(adjustments) = 'array' AND jsonb_typeof(earnings) = 'array'
    AND jsonb_typeof(deductions) = 'array' AND jsonb_typeof(employer_contributions) = 'array'
  ),
  CONSTRAINT ck_payroll_run_lines_amounts CHECK (
    insurable_minor >= 0 AND gross_minor >= 0 AND deductions_minor >= 0 AND employer_minor >= 0
  ),
  CONSTRAINT ck_payroll_run_lines_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_payroll_run_lines_school_user ON app.payroll_run_lines (school_id, user_id);
CREATE INDEX idx_payroll_run_lines_profile_fk ON app.payroll_run_lines (school_id, profile_id);
CREATE INDEX idx_payroll_run_lines_salary_version_fk
  ON app.payroll_run_lines (school_id, salary_version_id);

COMMENT ON TABLE app.payroll_run_lines IS
  'One person''s payslip in a run. The staff details and amounts are copies taken when the line was computed, frozen once the run is approved.';
COMMENT ON COLUMN app.payroll_run_lines.days_paid IS
  'Days of the month paid: fewer than days_in_period for someone who joined or left during it. Basic and recurring allowances are prorated by days_paid / days_in_period.';
COMMENT ON COLUMN app.payroll_run_lines.days_paid_overridden IS
  'True when finance set days_paid by hand rather than from the start and end dates.';
COMMENT ON COLUMN app.payroll_run_lines.adjustments IS
  'One-off amounts for this month: [{kind: overtime|bonus|other_addition|absence|advance_recovery|other_deduction, label, amount_minor}].';
COMMENT ON COLUMN app.payroll_run_lines.earnings IS
  'Computed earnings: [{code, label, amount_minor}] (basic, allowances, one-off additions).';
COMMENT ON COLUMN app.payroll_run_lines.deductions IS
  'Computed deductions: [{code, label, amount_minor, ledger}], ledger naming what the journal credits (statutory, tax, advance, other) or absence, which reduces salary expense.';
COMMENT ON COLUMN app.payroll_run_lines.employer_contributions IS
  'Employer statutory contributions: [{code, label, amount_minor}]. Paid by the school, not deducted from pay.';
COMMENT ON COLUMN app.payroll_run_lines.insurable_minor IS
  'The salary statutory contributions were worked out on (after any ceiling); the largest base when rules differ.';
COMMENT ON COLUMN app.payroll_run_lines.net_minor IS 'Earnings minus deductions: what this person is paid.';

-- Grants and row security ---------------------------------------------------------------------------

REVOKE ALL PRIVILEGES ON TABLE
  app.payroll_settings, app.payroll_statutory_rules, app.payroll_staff_profiles,
  app.payroll_salary_versions, app.payroll_salary_components, app.payroll_runs,
  app.payroll_run_lines
FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.payroll_settings TO studafy_app;
GRANT SELECT, INSERT, DELETE ON TABLE app.payroll_statutory_rules TO studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.payroll_staff_profiles TO studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.payroll_salary_versions TO studafy_app;
GRANT SELECT, INSERT, DELETE ON TABLE app.payroll_salary_components TO studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.payroll_runs TO studafy_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.payroll_run_lines TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'payroll_settings');
SELECT app.apply_tenant_isolation('app', 'payroll_statutory_rules');
SELECT app.apply_tenant_isolation('app', 'payroll_staff_profiles');
SELECT app.apply_tenant_isolation('app', 'payroll_salary_versions');
SELECT app.apply_tenant_isolation('app', 'payroll_salary_components');
SELECT app.apply_tenant_isolation('app', 'payroll_runs');
SELECT app.apply_tenant_isolation('app', 'payroll_run_lines');

CREATE POLICY payroll_settings_manager ON app.payroll_settings
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_statutory_rules_manager ON app.payroll_statutory_rules
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_staff_profiles_manager ON app.payroll_staff_profiles
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_salary_versions_manager ON app.payroll_salary_versions
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_salary_components_manager ON app.payroll_salary_components
  AS RESTRICTIVE FOR ALL TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());

-- A staff member sees the month and status of a run they are paid in, never the rest of it; the
-- API shows them only approved and paid runs.
CREATE POLICY payroll_runs_manager_or_paid_select ON app.payroll_runs
  AS RESTRICTIVE FOR SELECT TO studafy_app
  USING (
    app.current_user_can_manage_payroll()
    OR EXISTS (
      SELECT 1 FROM app.payroll_run_lines AS l
      WHERE l.school_id = payroll_runs.school_id
        AND l.run_id = payroll_runs.id
        AND l.user_id = app.scope_user_id()
    )
  );
CREATE POLICY payroll_runs_manager_insert ON app.payroll_runs
  AS RESTRICTIVE FOR INSERT TO studafy_app
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_runs_manager_update ON app.payroll_runs
  AS RESTRICTIVE FOR UPDATE TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());

-- Own payslips only. Never refers back to app.payroll_runs, so the runs policy above cannot recurse.
CREATE POLICY payroll_run_lines_manager_or_own_select ON app.payroll_run_lines
  AS RESTRICTIVE FOR SELECT TO studafy_app
  USING (app.current_user_can_manage_payroll() OR user_id = app.scope_user_id());
CREATE POLICY payroll_run_lines_manager_insert ON app.payroll_run_lines
  AS RESTRICTIVE FOR INSERT TO studafy_app
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_run_lines_manager_update ON app.payroll_run_lines
  AS RESTRICTIVE FOR UPDATE TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_run_lines_manager_delete ON app.payroll_run_lines
  AS RESTRICTIVE FOR DELETE TO studafy_app
  USING (app.current_user_can_manage_payroll());

RESET ROLE;
