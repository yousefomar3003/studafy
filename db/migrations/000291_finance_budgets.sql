-- Budgets: what a school plans to spend (and optionally earn) per ERPNext account in a fiscal year
-- (apps/api/src/modules/finance/budgets).
--
-- One row per school, ERPNext fiscal year and ERPNext account (an Expense or Income leaf account of
-- the school's company): the year's amount and, optionally, how it splits over the year's twelve
-- months. Studafy keeps the exact amounts in minor units (JOD has 3 decimals) and is what the budget
-- page, the budget vs actual report and the expense form's warning read. Each row is mirrored to a
-- submitted ERPNext Budget against the company's default cost center (a custom split as a Monthly
-- Distribution), so the books carry the same budget; ERPNext is told to warn, never to stop, when a
-- posting goes over it. Actual spending is always read from ERPNext's general ledger.
--
-- Expand only: one new tenant table, nothing existing changes. Depends on 000002/000025 (tenant
-- isolation), 000005 (currencies), 000007 (users).

SET ROLE studafy_admin;

CREATE TABLE app.finance_budgets (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_finance_budgets PRIMARY KEY,
  school_id uuid NOT NULL,
  fiscal_year text NOT NULL,
  account text NOT NULL,
  root_type text NOT NULL,
  currency_code text NOT NULL,
  annual_amount_minor bigint NOT NULL,
  monthly_split text NOT NULL DEFAULT 'equal',
  monthly_amounts_minor bigint[],
  erpnext_budget_name text,
  erpnext_distribution_name text,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_finance_budgets_account UNIQUE (school_id, fiscal_year, account),
  CONSTRAINT fk_finance_budgets_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_finance_budgets_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_finance_budgets_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_finance_budgets_fiscal_year CHECK (
    fiscal_year = btrim(fiscal_year) AND fiscal_year <> '' AND char_length(fiscal_year) <= 140
  ),
  CONSTRAINT ck_finance_budgets_account CHECK (
    account = btrim(account) AND account <> '' AND char_length(account) <= 140
  ),
  CONSTRAINT ck_finance_budgets_root_type CHECK (root_type IN ('Expense', 'Income')),
  CONSTRAINT ck_finance_budgets_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_finance_budgets_amount CHECK (annual_amount_minor >= 0),
  -- Equal: no months stored (the year's amount over twelve months). Custom: twelve non-negative
  -- amounts from the fiscal year's first month; the API checks they add up to the year's amount.
  CONSTRAINT ck_finance_budgets_split CHECK (
    (monthly_split = 'equal' AND monthly_amounts_minor IS NULL)
    OR (
      monthly_split = 'custom'
      AND cardinality(monthly_amounts_minor) = 12
      AND array_position(monthly_amounts_minor, NULL) IS NULL
      AND 0 <= ALL (monthly_amounts_minor)
    )
  ),
  CONSTRAINT ck_finance_budgets_erpnext_names CHECK (
    (erpnext_budget_name IS NULL OR erpnext_budget_name <> '')
    AND (erpnext_distribution_name IS NULL OR erpnext_distribution_name <> '')
  ),
  CONSTRAINT ck_finance_budgets_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_finance_budgets_created_by_fk ON app.finance_budgets (created_by, school_id);
CREATE INDEX idx_finance_budgets_updated_by_fk ON app.finance_budgets (updated_by, school_id);

REVOKE ALL PRIVILEGES ON TABLE app.finance_budgets FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.finance_budgets TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'finance_budgets');

COMMENT ON TABLE app.finance_budgets IS
  'A school''s budget for one ERPNext account in one ERPNext fiscal year (000291): the exact amounts Studafy shows and checks expenses against, mirrored to a submitted ERPNext Budget. Actuals come from ERPNext''s general ledger.';
COMMENT ON COLUMN app.finance_budgets.fiscal_year IS
  'The ERPNext Fiscal Year name (e.g. ''2026''); its start date is month 1 of monthly_amounts_minor.';
COMMENT ON COLUMN app.finance_budgets.account IS
  'The ERPNext Account name (e.g. ''Utility Expenses - STUD''): a leaf account of the school''s company.';
COMMENT ON COLUMN app.finance_budgets.root_type IS
  'ERPNext''s root type of the account when the budget was saved: Expense (spending to stay under) or Income (a target).';
COMMENT ON COLUMN app.finance_budgets.currency_code IS
  'The company''s currency the amounts are in; its minor unit is app.currencies.minor_unit.';
COMMENT ON COLUMN app.finance_budgets.annual_amount_minor IS
  'The year''s budget in minor units of currency_code.';
COMMENT ON COLUMN app.finance_budgets.monthly_split IS
  'equal: the year''s amount spread evenly over twelve months; custom: monthly_amounts_minor.';
COMMENT ON COLUMN app.finance_budgets.monthly_amounts_minor IS
  'Custom split only: twelve amounts in minor units, from the fiscal year''s first month, adding up to annual_amount_minor.';
COMMENT ON COLUMN app.finance_budgets.erpnext_budget_name IS
  'The submitted ERPNext Budget mirroring this row; replaced (cancel and amend) on every change. NULL until ERPNext accepted it.';
COMMENT ON COLUMN app.finance_budgets.erpnext_distribution_name IS
  'The ERPNext Monthly Distribution carrying a custom split, named after this row''s id.';

RESET ROLE;
