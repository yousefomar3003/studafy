-- Bank statements imported from the bank's CSV or Excel export (apps/api/src/modules/finance/banking).
--
-- Each confirmed upload is one app.bank_statement_imports row; each statement line it carried is
-- one app.bank_statement_lines row and one submitted ERPNext Bank Transaction, which is what
-- ERPNext's reconciliation matches against payments (its allocation and clearance dates live in
-- ERPNext, not here).
--
-- Importing is idempotent: a line's `dedupe_key` is a sha256 of the bank account, date, signed
-- amount, reference and description (plus its occurrence number among identical lines of the same
-- file, so two genuine 1.000 bank charges on one day stay two). The same line uploaded again, in the
-- same file or in an overlapping one, hits uq_bank_statement_lines_dedupe and is skipped. The key is
-- also stamped on the Bank Transaction's transaction_id, so a line created in ERPNext by an attempt
-- that failed before this row committed is adopted rather than created twice.
--
-- Expand only: two new tenant tables, nothing existing changes. Depends on 000293.

SET ROLE studafy_admin;

CREATE TABLE app.bank_statement_imports (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_bank_statement_imports PRIMARY KEY,
  school_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  file_name text NOT NULL,
  imported_by uuid,
  -- Lines in the file, lines created as new Bank Transactions, lines skipped as already imported.
  line_count integer NOT NULL,
  created_count integer NOT NULL,
  duplicate_count integer NOT NULL,
  -- The statement's period and closing balance as the file states them (the balance column of its
  -- last line), when it has one.
  first_date date,
  last_date date,
  closing_balance_minor bigint,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_bank_statement_imports_id_school UNIQUE (id, school_id),
  CONSTRAINT fk_bank_statement_imports_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_statement_imports_bank_account FOREIGN KEY (bank_account_id, school_id)
    REFERENCES app.bank_accounts (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_statement_imports_imported_by FOREIGN KEY (imported_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (imported_by),
  CONSTRAINT ck_bank_statement_imports_file_name CHECK (
    file_name = btrim(file_name) AND file_name <> '' AND char_length(file_name) <= 255
  ),
  CONSTRAINT ck_bank_statement_imports_counts CHECK (
    line_count >= 0 AND created_count >= 0 AND duplicate_count >= 0
    AND created_count + duplicate_count <= line_count
  ),
  CONSTRAINT ck_bank_statement_imports_period CHECK (
    first_date IS NULL OR last_date IS NULL OR first_date <= last_date
  )
);

CREATE INDEX idx_bank_statement_imports_account
  ON app.bank_statement_imports (school_id, bank_account_id, created_at DESC);
CREATE INDEX idx_bank_statement_imports_bank_account_fk
  ON app.bank_statement_imports (bank_account_id, school_id);
CREATE INDEX idx_bank_statement_imports_imported_by_fk
  ON app.bank_statement_imports (imported_by, school_id) WHERE imported_by IS NOT NULL;

COMMENT ON TABLE app.bank_statement_imports IS
  'One confirmed bank statement upload (000294): its counts, period and closing balance.';
COMMENT ON COLUMN app.bank_statement_imports.closing_balance_minor IS
  'The statement''s closing balance in minor units: the balance column of its last line, when the file has one.';

CREATE TABLE app.bank_statement_lines (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_bank_statement_lines PRIMARY KEY,
  school_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  import_id uuid NOT NULL,
  -- The line's position in its file (1-based data row), so a statement reads back in bank order.
  line_number integer NOT NULL,
  line_date date NOT NULL,
  description text NOT NULL DEFAULT '',
  reference text,
  deposit_minor bigint NOT NULL DEFAULT 0,
  withdrawal_minor bigint NOT NULL DEFAULT 0,
  balance_minor bigint,
  dedupe_key text NOT NULL,
  erpnext_bank_transaction text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_bank_statement_lines_dedupe UNIQUE (school_id, bank_account_id, dedupe_key),
  CONSTRAINT fk_bank_statement_lines_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_statement_lines_bank_account FOREIGN KEY (bank_account_id, school_id)
    REFERENCES app.bank_accounts (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_bank_statement_lines_import FOREIGN KEY (import_id, school_id)
    REFERENCES app.bank_statement_imports (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_bank_statement_lines_line_number CHECK (line_number > 0),
  CONSTRAINT ck_bank_statement_lines_description CHECK (char_length(description) <= 1000),
  CONSTRAINT ck_bank_statement_lines_reference CHECK (
    reference IS NULL
    OR (reference = btrim(reference) AND reference <> '' AND char_length(reference) <= 140)
  ),
  -- Exactly one side: a line is money in or money out, never both or neither.
  CONSTRAINT ck_bank_statement_lines_amount CHECK (
    deposit_minor >= 0 AND withdrawal_minor >= 0
    AND (deposit_minor > 0) <> (withdrawal_minor > 0)
  ),
  CONSTRAINT ck_bank_statement_lines_dedupe_key CHECK (dedupe_key ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_bank_statement_lines_account_date
  ON app.bank_statement_lines (school_id, bank_account_id, line_date, line_number);
CREATE INDEX idx_bank_statement_lines_bank_account_fk
  ON app.bank_statement_lines (bank_account_id, school_id);
CREATE INDEX idx_bank_statement_lines_import_fk
  ON app.bank_statement_lines (import_id, school_id);

COMMENT ON TABLE app.bank_statement_lines IS
  'Imported bank statement lines (000294), one per ERPNext Bank Transaction; dedupe_key makes re-imports skip lines already in.';
COMMENT ON COLUMN app.bank_statement_lines.dedupe_key IS
  'sha256 hex of bank account, date, signed amount, reference, description and occurrence number; also the Bank Transaction''s transaction_id.';
COMMENT ON COLUMN app.bank_statement_lines.erpnext_bank_transaction IS
  'The submitted ERPNext Bank Transaction docname the line became.';

REVOKE ALL PRIVILEGES ON TABLE app.bank_statement_imports FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE app.bank_statement_imports TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'bank_statement_imports');

REVOKE ALL PRIVILEGES ON TABLE app.bank_statement_lines FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.bank_statement_lines TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'bank_statement_lines');

RESET ROLE;
