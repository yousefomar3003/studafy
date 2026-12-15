-- Opening balances: what a school moving to Studafy carries over from before.
--
-- Two kinds, both posted to the school's ERPNext as opening documents (is_opening = 'Yes'), so they
-- land in the ledger against ERPNext's "Temporary Opening" account and never count as this year's
-- income:
--
--   * app.opening_balance_imports       -- one batch of student opening balances: an uploaded Excel
--                                           file (upload -> preview -> confirm) or a single amount
--                                           entered by hand on a student's finance page. Confirming
--                                           queues the billing worker's
--                                           `generate-opening-balance-invoices` job, which turns each
--                                           row into a submitted ERPNext Sales Invoice for the
--                                           student's Customer, and counts the results here.
--   * app.opening_balance_import_rows   -- one row of a batch: the cells as given, the student they
--                                           resolved to, the amount in minor units, and whether the
--                                           preview found it creatable, already imported, or wrong.
--                                           `idempotency_key` is derived from the row's content
--                                           (school, student, amount, currency, due date, text), and
--                                           is the invoice's own idempotency key in ERPNext
--                                           (custom_studafy_idempotency_key) and in
--                                           app.erpnext_id_mappings: uploading the same file again
--                                           finds every row already imported and charges nobody twice.
--   * app.ledger_opening_entries        -- the school's opening Journal Entry: starting balances for
--                                           cash, bank and other balance-sheet accounts on the go-live
--                                           date. One live entry per school (posting or posted); a
--                                           reversal cancels it in ERPNext and frees the slot for a
--                                           new one.
--
-- Expand only: three new tenant tables, nothing existing changes.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. Student opening balance batches
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.opening_balance_imports (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_opening_balance_imports PRIMARY KEY,
  school_id uuid NOT NULL,
  source text NOT NULL,
  file_name text,
  currency_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'validated',
  uploaded_by uuid NOT NULL,
  confirmed_by uuid,
  -- The preview: data rows read, and how many are creatable, already imported, or have an error.
  row_count integer NOT NULL DEFAULT 0,
  create_rows integer NOT NULL DEFAULT 0,
  exists_rows integer NOT NULL DEFAULT 0,
  error_rows integer NOT NULL DEFAULT 0,
  -- The worker's run over the creatable rows.
  created_count integer NOT NULL DEFAULT 0,
  already_existed_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmed_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT uq_opening_balance_imports_id_school UNIQUE (id, school_id),
  CONSTRAINT fk_opening_balance_imports_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_opening_balance_imports_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_opening_balance_imports_uploaded_by FOREIGN KEY (uploaded_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_opening_balance_imports_confirmed_by FOREIGN KEY (confirmed_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_opening_balance_imports_source CHECK (source IN ('upload', 'manual')),
  CONSTRAINT ck_opening_balance_imports_file_name CHECK (
    file_name IS NULL
    OR (file_name = btrim(file_name) AND file_name <> '' AND char_length(file_name) <= 255)
  ),
  CONSTRAINT ck_opening_balance_imports_status CHECK (
    status IN ('validated', 'queued', 'processing', 'completed', 'failed')
  ),
  CONSTRAINT ck_opening_balance_imports_counts CHECK (
    row_count >= 0 AND create_rows >= 0 AND exists_rows >= 0 AND error_rows >= 0
    AND create_rows + exists_rows + error_rows = row_count
    AND created_count >= 0 AND already_existed_count >= 0 AND failed_count >= 0
    AND created_count + already_existed_count + failed_count <= create_rows
  ),
  CONSTRAINT ck_opening_balance_imports_confirmed CHECK (
    (status = 'validated') = (confirmed_at IS NULL) AND (confirmed_at IS NULL) = (confirmed_by IS NULL)
  ),
  CONSTRAINT ck_opening_balance_imports_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_opening_balance_imports_school_created
  ON app.opening_balance_imports (school_id, created_at DESC, id DESC);
CREATE INDEX idx_opening_balance_imports_currency_fk
  ON app.opening_balance_imports (currency_id);
CREATE INDEX idx_opening_balance_imports_uploaded_by_fk
  ON app.opening_balance_imports (uploaded_by, school_id);
CREATE INDEX idx_opening_balance_imports_confirmed_by_fk
  ON app.opening_balance_imports (confirmed_by, school_id) WHERE confirmed_by IS NOT NULL;

COMMENT ON TABLE app.opening_balance_imports IS
  'A batch of student opening balances (000288): an uploaded Excel file or one amount entered by hand. Confirmed, the billing worker posts each creatable row to ERPNext as a submitted opening Sales Invoice (is_opening = Yes).';
COMMENT ON COLUMN app.opening_balance_imports.source IS
  'upload: the Excel template, previewed then confirmed. manual: one amount entered on a student''s finance page, confirmed at once.';
COMMENT ON COLUMN app.opening_balance_imports.status IS
  'validated (a preview, nothing posted) -> queued (confirmed, job enqueued) -> processing -> completed | failed (the run itself failed; rows keep their own outcome).';
COMMENT ON COLUMN app.opening_balance_imports.currency_id IS
  'The currency every amount in the batch is in: the school''s ERPNext company currency.';

REVOKE ALL PRIVILEGES ON TABLE app.opening_balance_imports FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.opening_balance_imports TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'opening_balance_imports');

-- ---------------------------------------------------------------------------------------------------
-- 2. Rows
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.opening_balance_import_rows (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_opening_balance_import_rows PRIMARY KEY,
  school_id uuid NOT NULL,
  import_id uuid NOT NULL,
  -- 1-based row in the uploaded sheet (the header is row 1), so the officer can find it.
  line_number integer NOT NULL,
  -- The cells as given.
  admission_number text,
  student_name text,
  amount_text text,
  description text,
  due_date_text text,
  -- What they resolved to.
  student_id uuid,
  amount_minor bigint,
  original_due_date date,
  idempotency_key uuid,
  action text NOT NULL,
  -- A closed issue code the web translates (unknown_student, bad_amount, duplicate_row, ...).
  issue text,
  -- The worker's outcome for a `create` row.
  outcome text,
  erpnext_docname text,
  error_message text,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_opening_balance_import_rows_line UNIQUE (school_id, import_id, line_number),
  CONSTRAINT fk_opening_balance_import_rows_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_opening_balance_import_rows_import FOREIGN KEY (import_id, school_id)
    REFERENCES app.opening_balance_imports (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_opening_balance_import_rows_student FOREIGN KEY (student_id, school_id)
    REFERENCES app.students (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_opening_balance_import_rows_line_number CHECK (line_number >= 1),
  CONSTRAINT ck_opening_balance_import_rows_cells CHECK (
    char_length(coalesce(admission_number, '')) <= 100
    AND char_length(coalesce(student_name, '')) <= 300
    AND char_length(coalesce(amount_text, '')) <= 100
    AND char_length(coalesce(description, '')) <= 140
    AND char_length(coalesce(due_date_text, '')) <= 100
  ),
  CONSTRAINT ck_opening_balance_import_rows_action CHECK (action IN ('create', 'exists', 'error')),
  CONSTRAINT ck_opening_balance_import_rows_issue CHECK (
    (action = 'error') = (issue IS NOT NULL)
    AND (issue IS NULL OR issue ~ '^[a-z][a-z0-9_]{0,63}$')
  ),
  -- Creatable and already-imported rows are fully resolved.
  CONSTRAINT ck_opening_balance_import_rows_resolved CHECK (
    action = 'error'
    OR (student_id IS NOT NULL AND amount_minor > 0 AND idempotency_key IS NOT NULL)
  ),
  CONSTRAINT ck_opening_balance_import_rows_outcome CHECK (
    (outcome IS NULL OR (action = 'create'
      AND outcome IN ('pending', 'created', 'already_existed', 'failed')))
    AND (error_message IS NULL OR (outcome = 'failed' AND char_length(error_message) <= 1000))
  )
);

CREATE INDEX idx_opening_balance_import_rows_import
  ON app.opening_balance_import_rows (import_id, school_id, line_number);
CREATE INDEX idx_opening_balance_import_rows_student_fk
  ON app.opening_balance_import_rows (student_id, school_id) WHERE student_id IS NOT NULL;
-- The worker's queue: an import's rows still to post.
CREATE INDEX idx_opening_balance_import_rows_pending
  ON app.opening_balance_import_rows (school_id, import_id) WHERE outcome = 'pending';

COMMENT ON TABLE app.opening_balance_import_rows IS
  'One student opening balance of a batch (000288): the cells as given, what they resolved to, and the ERPNext invoice the worker posted for it.';
COMMENT ON COLUMN app.opening_balance_import_rows.idempotency_key IS
  'uuidv5 of (school, student, amount, currency, due date, description): the invoice''s key in ERPNext (custom_studafy_idempotency_key) and app.erpnext_id_mappings, so the same balance is never posted twice.';
COMMENT ON COLUMN app.opening_balance_import_rows.action IS
  'The preview''s verdict: create (will be posted), exists (posted by an earlier import, skipped), error (see issue).';
COMMENT ON COLUMN app.opening_balance_import_rows.outcome IS
  'For create rows once confirmed: pending -> created | already_existed | failed.';

REVOKE ALL PRIVILEGES ON TABLE app.opening_balance_import_rows FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.opening_balance_import_rows TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'opening_balance_import_rows');

-- ---------------------------------------------------------------------------------------------------
-- 3. Ledger opening entry
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.ledger_opening_entries (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_ledger_opening_entries PRIMARY KEY,
  school_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'posting',
  posting_date date NOT NULL,
  currency_id uuid NOT NULL,
  total_debit_minor bigint NOT NULL,
  -- The lines as sent: [{account, debit_minor, credit_minor}].
  lines jsonb NOT NULL,
  remark text,
  erpnext_docname text,
  created_by uuid NOT NULL,
  cancelled_by uuid,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  posted_at timestamptz,
  cancelled_at timestamptz,
  CONSTRAINT fk_ledger_opening_entries_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_ledger_opening_entries_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_ledger_opening_entries_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_ledger_opening_entries_cancelled_by FOREIGN KEY (cancelled_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_ledger_opening_entries_status CHECK (
    status IN ('posting', 'posted', 'failed', 'cancelled')
  ),
  CONSTRAINT ck_ledger_opening_entries_total CHECK (total_debit_minor > 0),
  CONSTRAINT ck_ledger_opening_entries_lines CHECK (jsonb_typeof(lines) = 'array'),
  CONSTRAINT ck_ledger_opening_entries_remark CHECK (
    remark IS NULL OR (remark = btrim(remark) AND remark <> '' AND char_length(remark) <= 500)
  ),
  CONSTRAINT ck_ledger_opening_entries_posted CHECK (
    status NOT IN ('posted', 'cancelled') OR (erpnext_docname IS NOT NULL AND posted_at IS NOT NULL)
  ),
  CONSTRAINT ck_ledger_opening_entries_cancelled CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL
      AND cancel_reason IS NOT NULL)
  ),
  CONSTRAINT ck_ledger_opening_entries_cancel_reason CHECK (
    cancel_reason IS NULL
    OR (cancel_reason = btrim(cancel_reason) AND cancel_reason <> '' AND char_length(cancel_reason) <= 500)
  ),
  CONSTRAINT ck_ledger_opening_entries_timestamps CHECK (updated_at >= created_at)
);

-- Posted once per school: a second entry needs the first reversed.
CREATE UNIQUE INDEX uq_ledger_opening_entries_live
  ON app.ledger_opening_entries (school_id) WHERE status IN ('posting', 'posted');
CREATE INDEX idx_ledger_opening_entries_school_created
  ON app.ledger_opening_entries (school_id, created_at DESC);
CREATE INDEX idx_ledger_opening_entries_currency_fk ON app.ledger_opening_entries (currency_id);
CREATE INDEX idx_ledger_opening_entries_created_by_fk
  ON app.ledger_opening_entries (created_by, school_id);
CREATE INDEX idx_ledger_opening_entries_cancelled_by_fk
  ON app.ledger_opening_entries (cancelled_by, school_id) WHERE cancelled_by IS NOT NULL;

COMMENT ON TABLE app.ledger_opening_entries IS
  'The school''s opening Journal Entry in ERPNext (is_opening = Yes, 000288): starting balances of its cash, bank and other balance-sheet accounts on the go-live date. One live entry per school; reversing cancels it in ERPNext.';
COMMENT ON COLUMN app.ledger_opening_entries.status IS
  'posting (sent, outcome being recorded; its id is the ERPNext cheque_no reference used to find it again) -> posted | failed; posted -> cancelled when reversed.';
COMMENT ON COLUMN app.ledger_opening_entries.lines IS
  'The entry''s lines as sent to ERPNext: [{account, debit_minor, credit_minor}], minor units of currency_id.';

REVOKE ALL PRIVILEGES ON TABLE app.ledger_opening_entries FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.ledger_opening_entries TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'ledger_opening_entries');

RESET ROLE;
