-- The school's bank accounts, as finance sees them (apps/api/src/modules/finance/banking).
--
-- Each row is one real account at a bank, mapped to two ERPNext records the API creates on the
-- school's site: a Bank Account (the doctype bank statements and reconciliation hang off) and the
-- ledger (GL Account) its money is booked to. A school's first bank account usually takes the
-- "Bank" ledger its bank modes of payment already deposit into (provision.py
-- ensure_bank_mode_accounts), so the fee payments taken by transfer, cheque and card show up on its
-- reconciliation screen; later ones get a new ledger under the bank group.
--
-- `statement_mapping` is how this bank's statement export reads (which column is the date, the
-- amount, ...): saved on import so the next upload is one click. Jordanian and Gulf banks each
-- export differently. NULL until the first import.
--
-- Expand only: one new tenant table, nothing existing changes.

SET ROLE studafy_admin;

CREATE TABLE app.bank_accounts (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_bank_accounts PRIMARY KEY,
  school_id uuid NOT NULL,
  bank_name text NOT NULL,
  account_name text NOT NULL,
  iban text,
  account_number text,
  currency_id uuid NOT NULL,
  gl_account text NOT NULL,
  erpnext_bank_account text NOT NULL,
  statement_mapping jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_bank_accounts_id_school UNIQUE (id, school_id),
  -- One Studafy row per ERPNext Bank Account, and one bank account per ledger: reconciling two
  -- accounts against one ledger would clear each other's payments.
  CONSTRAINT uq_bank_accounts_erpnext UNIQUE (school_id, erpnext_bank_account),
  CONSTRAINT uq_bank_accounts_gl_account UNIQUE (school_id, gl_account),
  CONSTRAINT fk_bank_accounts_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_accounts_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_accounts_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (created_by),
  CONSTRAINT ck_bank_accounts_bank_name CHECK (
    bank_name = btrim(bank_name) AND bank_name <> '' AND char_length(bank_name) <= 140
  ),
  CONSTRAINT ck_bank_accounts_account_name CHECK (
    account_name = btrim(account_name) AND account_name <> '' AND char_length(account_name) <= 140
  ),
  CONSTRAINT ck_bank_accounts_iban CHECK (iban IS NULL OR iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'),
  CONSTRAINT ck_bank_accounts_account_number CHECK (
    account_number IS NULL
    OR (account_number = btrim(account_number) AND account_number <> ''
        AND char_length(account_number) <= 64)
  ),
  CONSTRAINT ck_bank_accounts_gl_account CHECK (gl_account = btrim(gl_account) AND gl_account <> ''),
  CONSTRAINT ck_bank_accounts_erpnext CHECK (
    erpnext_bank_account = btrim(erpnext_bank_account) AND erpnext_bank_account <> ''
  ),
  CONSTRAINT ck_bank_accounts_statement_mapping CHECK (
    statement_mapping IS NULL OR jsonb_typeof(statement_mapping) = 'object'
  ),
  CONSTRAINT ck_bank_accounts_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_bank_accounts_currency_fk ON app.bank_accounts (currency_id);
CREATE INDEX idx_bank_accounts_created_by_fk
  ON app.bank_accounts (created_by, school_id) WHERE created_by IS NOT NULL;

COMMENT ON TABLE app.bank_accounts IS
  'The school''s bank accounts (000293), each mapped to an ERPNext Bank Account and its GL ledger.';
COMMENT ON COLUMN app.bank_accounts.gl_account IS
  'ERPNext Account docname the account''s money is booked to (account_type Bank), e.g. "Bank - STUD".';
COMMENT ON COLUMN app.bank_accounts.erpnext_bank_account IS
  'ERPNext Bank Account docname: what Bank Transactions (imported statement lines) belong to.';
COMMENT ON COLUMN app.bank_accounts.statement_mapping IS
  'How this bank''s statement export reads (header row, column per field, date order), saved on import. NULL until the first import.';
COMMENT ON COLUMN app.bank_accounts.created_by IS
  'The staff user who added the account. NULL once that user is deleted.';

REVOKE ALL PRIVILEGES ON TABLE app.bank_accounts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.bank_accounts TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'bank_accounts');

RESET ROLE;
