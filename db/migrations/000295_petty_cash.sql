-- Petty cash boxes and their cash counts (apps/api/src/modules/finance/petty-cash).
--
-- A box is a small float of cash a staff member (its custodian) keeps for small purchases. Each box
-- is its own ERPNext Cash ledger under the company's cash group, created by the API: top-ups are
-- Journal Entries from a bank ledger into it, small expenses are the ordinary journal-entry expenses
-- paid from it (apps/api/src/modules/finance/expenses), and its balance is ERPNext's.
--
-- A cash count records what the custodian counted against what the books say the box holds. A
-- difference is posted to the company's "Cash Over and Short" ledger with the reason given, by the
-- Journal Entry named in `journal_entry`.
--
-- Expand only: two new tenant tables, nothing existing changes.

SET ROLE studafy_admin;

CREATE TABLE app.petty_cash_boxes (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_petty_cash_boxes PRIMARY KEY,
  school_id uuid NOT NULL,
  name text NOT NULL,
  gl_account text NOT NULL,
  custodian_user_id uuid,
  currency_id uuid NOT NULL,
  -- The most the box should hold; NULL for no limit. A top-up past it is refused.
  float_limit_minor bigint,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_petty_cash_boxes_id_school UNIQUE (id, school_id),
  CONSTRAINT uq_petty_cash_boxes_gl_account UNIQUE (school_id, gl_account),
  CONSTRAINT fk_petty_cash_boxes_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_petty_cash_boxes_currency FOREIGN KEY (currency_id)
    REFERENCES app.currencies (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Deleting a user's account leaves the box without a custodian, never deletes the box.
  CONSTRAINT fk_petty_cash_boxes_custodian FOREIGN KEY (custodian_user_id, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (custodian_user_id),
  CONSTRAINT fk_petty_cash_boxes_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (created_by),
  CONSTRAINT ck_petty_cash_boxes_name CHECK (
    name = btrim(name) AND name <> '' AND char_length(name) <= 100
  ),
  CONSTRAINT ck_petty_cash_boxes_gl_account CHECK (gl_account = btrim(gl_account) AND gl_account <> ''),
  CONSTRAINT ck_petty_cash_boxes_float_limit CHECK (float_limit_minor IS NULL OR float_limit_minor > 0),
  CONSTRAINT ck_petty_cash_boxes_timestamps CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX uq_petty_cash_boxes_name ON app.petty_cash_boxes (school_id, lower(name));
CREATE INDEX idx_petty_cash_boxes_currency_fk ON app.petty_cash_boxes (currency_id);
CREATE INDEX idx_petty_cash_boxes_custodian_fk
  ON app.petty_cash_boxes (custodian_user_id, school_id) WHERE custodian_user_id IS NOT NULL;
CREATE INDEX idx_petty_cash_boxes_created_by_fk
  ON app.petty_cash_boxes (created_by, school_id) WHERE created_by IS NOT NULL;

COMMENT ON TABLE app.petty_cash_boxes IS
  'Petty cash boxes (000295): each an ERPNext Cash ledger with a custodian and an optional float limit.';
COMMENT ON COLUMN app.petty_cash_boxes.gl_account IS
  'ERPNext Account docname of the box''s own Cash ledger, under the company''s cash group.';
COMMENT ON COLUMN app.petty_cash_boxes.custodian_user_id IS
  'The staff member who keeps the box. NULL when none is named or their account was deleted.';
COMMENT ON COLUMN app.petty_cash_boxes.float_limit_minor IS
  'The most the box should hold, in minor units; NULL for no limit. A top-up that would pass it is refused.';

CREATE TABLE app.petty_cash_counts (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_petty_cash_counts PRIMARY KEY,
  school_id uuid NOT NULL,
  box_id uuid NOT NULL,
  count_date date NOT NULL,
  counted_minor bigint NOT NULL,
  -- What ERPNext said the box held on count_date when the count was entered.
  book_minor bigint NOT NULL,
  -- counted - book: negative is a shortage, positive an overage.
  difference_minor bigint NOT NULL,
  reason text,
  journal_entry text,
  counted_by uuid,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_petty_cash_counts_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_petty_cash_counts_box FOREIGN KEY (box_id, school_id)
    REFERENCES app.petty_cash_boxes (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_petty_cash_counts_counted_by FOREIGN KEY (counted_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (counted_by),
  CONSTRAINT ck_petty_cash_counts_counted CHECK (counted_minor >= 0),
  CONSTRAINT ck_petty_cash_counts_difference CHECK (difference_minor = counted_minor - book_minor),
  -- A difference is always explained and posted; a count that agrees needs neither.
  CONSTRAINT ck_petty_cash_counts_reason CHECK (
    reason IS NULL OR (reason = btrim(reason) AND reason <> '' AND char_length(reason) <= 500)
  ),
  CONSTRAINT ck_petty_cash_counts_posted CHECK (
    (difference_minor = 0) OR (reason IS NOT NULL AND journal_entry IS NOT NULL)
  )
);

CREATE INDEX idx_petty_cash_counts_box
  ON app.petty_cash_counts (school_id, box_id, count_date DESC, created_at DESC);
CREATE INDEX idx_petty_cash_counts_box_fk ON app.petty_cash_counts (box_id, school_id);
CREATE INDEX idx_petty_cash_counts_counted_by_fk
  ON app.petty_cash_counts (counted_by, school_id) WHERE counted_by IS NOT NULL;

COMMENT ON TABLE app.petty_cash_counts IS
  'Petty cash counts (000295): counted vs book on a date; a difference is posted to Cash Over and Short.';
COMMENT ON COLUMN app.petty_cash_counts.difference_minor IS
  'counted_minor - book_minor: negative is a shortage, positive an overage.';
COMMENT ON COLUMN app.petty_cash_counts.journal_entry IS
  'The submitted ERPNext Journal Entry that posted the difference to Cash Over and Short; NULL when the count agreed.';

REVOKE ALL PRIVILEGES ON TABLE app.petty_cash_boxes FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.petty_cash_boxes TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'petty_cash_boxes');

REVOKE ALL PRIVILEGES ON TABLE app.petty_cash_counts FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE app.petty_cash_counts TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'petty_cash_counts');

RESET ROLE;
