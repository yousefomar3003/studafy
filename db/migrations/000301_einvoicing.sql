-- Government e-invoicing of fee invoices and credit notes: off unless the school turns it on.
--
-- Jordan first: the national e-invoicing system JoFotara (ISTD, "نظام الفوترة الوطني الأردني").
-- Every invoice and credit note a school issues after it turns e-invoicing on is sent to the tax
-- authority as UBL 2.1 XML by a worker job (apps/workers einvoicing.ts), which keeps the outcome
-- here: accepted with the authority's invoice UUID and the QR code the printed invoice must carry,
-- or failed with the reason, retried with backoff. `provider` leaves room for Saudi Arabia (ZATCA)
-- and the UAE (Peppol) later; docs/runbooks/finance-einvoicing.md lists what they would need.
--
--   app.school_einvoicing_settings  one row per school: the provider, whether submissions really go
--                                   out ('production') or are only built and checked ('dry_run',
--                                   the default), the taxpayer's TIN, income source sequence and
--                                   registered name, and the API credentials. The credentials are
--                                   sealed (AES-256-GCM, the records keyring of ADR-019, bound to
--                                   the school and the field) and never returned by the API; only
--                                   a mask is.
--   app.einvoice_documents          one row per ERPNext invoice or credit note: its status, the
--                                   identity sent (our UUID and invoice counter, fixed at the first
--                                   attempt so a retry can never register a second invoice), the
--                                   authority's answer and the QR.
--
-- Whether a fee is taxed, and at what rate, is not decided here: it comes from the school's sales
-- tax settings (000178). Expand only: two new tables.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE TABLE app.school_einvoicing_settings (
  school_id uuid CONSTRAINT pk_school_einvoicing_settings PRIMARY KEY,
  is_enabled boolean NOT NULL DEFAULT false,
  provider text NOT NULL DEFAULT 'jofotara',
  environment text NOT NULL DEFAULT 'dry_run',
  taxpayer_tin text,
  income_source_sequence text,
  registration_name text,
  -- How invoices are reported: 'receivable' (ذمم, paid later: school fees) or 'cash' (نقدي).
  payment_method text NOT NULL DEFAULT 'receivable',
  -- How the tax settings' exempt fee categories are reported: 'Z' exempt or 'O' zero-rated (ISTD's
  -- own codes, the opposite of UN/ECE's).
  exempt_category_code text NOT NULL DEFAULT 'Z',
  client_id_ciphertext bytea,
  client_id_mask text,
  secret_key_ciphertext bytea,
  secret_key_mask text,
  -- The records keyring key both ciphertexts were sealed with.
  credentials_key_id text,
  -- The taxpayer's invoice counter (ICV). Each document takes the next value once, at its first
  -- attempt.
  last_icv bigint NOT NULL DEFAULT 0,
  -- Invoices dated on or after this day are e-invoiced; set when the school first turns it on.
  enabled_from date,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_school_einvoicing_settings_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_school_einvoicing_settings_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_school_einvoicing_settings_provider CHECK (provider IN ('jofotara')),
  CONSTRAINT ck_school_einvoicing_settings_environment CHECK (
    environment IN ('dry_run', 'production')
  ),
  CONSTRAINT ck_school_einvoicing_settings_payment_method CHECK (
    payment_method IN ('receivable', 'cash')
  ),
  CONSTRAINT ck_school_einvoicing_settings_exempt_code CHECK (exempt_category_code IN ('Z', 'O')),
  CONSTRAINT ck_school_einvoicing_settings_tin CHECK (
    taxpayer_tin IS NULL OR taxpayer_tin ~ '^[0-9]{1,20}$'
  ),
  CONSTRAINT ck_school_einvoicing_settings_sequence CHECK (
    income_source_sequence IS NULL OR income_source_sequence ~ '^[0-9]{1,20}$'
  ),
  CONSTRAINT ck_school_einvoicing_settings_registration_name CHECK (
    registration_name IS NULL
    OR (registration_name = btrim(registration_name) AND registration_name <> ''
        AND char_length(registration_name) <= 200)
  ),
  CONSTRAINT ck_school_einvoicing_settings_credentials CHECK (
    (client_id_ciphertext IS NULL) = (client_id_mask IS NULL)
    AND (secret_key_ciphertext IS NULL) = (secret_key_mask IS NULL)
    AND (
      (client_id_ciphertext IS NULL AND secret_key_ciphertext IS NULL)
      OR credentials_key_id IS NOT NULL
    )
  ),
  -- Enabled means the taxpayer is identified; production also needs the credentials.
  CONSTRAINT ck_school_einvoicing_settings_enabled CHECK (
    NOT is_enabled
    OR (
      taxpayer_tin IS NOT NULL AND income_source_sequence IS NOT NULL
      AND registration_name IS NOT NULL AND enabled_from IS NOT NULL
      AND (
        environment <> 'production'
        OR (client_id_ciphertext IS NOT NULL AND secret_key_ciphertext IS NOT NULL)
      )
    )
  ),
  CONSTRAINT ck_school_einvoicing_settings_last_icv CHECK (last_icv >= 0),
  CONSTRAINT ck_school_einvoicing_settings_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_school_einvoicing_settings_updated_by_fk
  ON app.school_einvoicing_settings (updated_by, school_id);

COMMENT ON TABLE app.school_einvoicing_settings IS
  'A school''s government e-invoicing settings (000301). Off by default. Credentials are sealed and never returned.';
COMMENT ON COLUMN app.school_einvoicing_settings.environment IS
  '''dry_run'' builds and checks each document without sending it; ''production'' submits it to the tax authority.';
COMMENT ON COLUMN app.school_einvoicing_settings.income_source_sequence IS
  'JoFotara''s income source sequence (تسلسل مصدر الدخل) the API credentials were issued for.';
COMMENT ON COLUMN app.school_einvoicing_settings.registration_name IS
  'The school''s name exactly as registered with the tax authority.';
COMMENT ON COLUMN app.school_einvoicing_settings.payment_method IS
  'How invoices are reported to JoFotara: ''receivable'' (ذمم) or ''cash'' (نقدي).';
COMMENT ON COLUMN app.school_einvoicing_settings.exempt_category_code IS
  'JoFotara tax category for the tax settings'' exempt fee categories: ''Z'' exempt, ''O'' zero-rated.';
COMMENT ON COLUMN app.school_einvoicing_settings.client_id_ciphertext IS
  'The API Client-Id, sealed with the records keyring (credentials_key_id). Never returned.';
COMMENT ON COLUMN app.school_einvoicing_settings.secret_key_ciphertext IS
  'The API Secret-Key, sealed with the records keyring (credentials_key_id). Never returned.';
COMMENT ON COLUMN app.school_einvoicing_settings.last_icv IS
  'The last invoice counter value (ICV) given to a document.';
COMMENT ON COLUMN app.school_einvoicing_settings.enabled_from IS
  'Invoices and credit notes dated on or after this day are e-invoiced.';

CREATE TABLE app.einvoice_documents (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  provider text NOT NULL,
  erpnext_docname text NOT NULL,
  document_kind text NOT NULL,
  -- For a credit note: the invoice it reverses.
  original_docname text,
  student_id uuid,
  status text NOT NULL DEFAULT 'pending',
  -- What identifies the document to the authority, fixed at the first attempt: a retry resends the
  -- same identity, so the authority answers ALREADY_SUBMITTED instead of registering it twice.
  invoice_number text NOT NULL,
  document_uuid uuid NOT NULL DEFAULT gen_random_uuid(),
  icv bigint,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  government_uuid text,
  government_number text,
  qr_payload text,
  submitted_xml text,
  response jsonb,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_einvoice_documents PRIMARY KEY (id),
  CONSTRAINT uq_einvoice_documents_id_school UNIQUE (id, school_id),
  CONSTRAINT uq_einvoice_documents_docname UNIQUE (school_id, erpnext_docname),
  CONSTRAINT uq_einvoice_documents_uuid UNIQUE (school_id, document_uuid),
  CONSTRAINT fk_einvoice_documents_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_einvoice_documents_student FOREIGN KEY (student_id, school_id)
    REFERENCES app.students (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (student_id),
  CONSTRAINT ck_einvoice_documents_provider CHECK (provider IN ('jofotara')),
  CONSTRAINT ck_einvoice_documents_kind CHECK (document_kind IN ('invoice', 'credit_note')),
  CONSTRAINT ck_einvoice_documents_original CHECK (
    (document_kind = 'credit_note') = (original_docname IS NOT NULL)
  ),
  CONSTRAINT ck_einvoice_documents_status CHECK (
    status IN ('pending', 'submitted', 'accepted', 'validated', 'failed')
  ),
  CONSTRAINT ck_einvoice_documents_accepted CHECK (
    status <> 'accepted' OR (qr_payload IS NOT NULL AND accepted_at IS NOT NULL)
  ),
  CONSTRAINT ck_einvoice_documents_failed CHECK (status <> 'failed' OR last_error IS NOT NULL),
  CONSTRAINT ck_einvoice_documents_attempts CHECK (attempts >= 0),
  CONSTRAINT ck_einvoice_documents_docname CHECK (
    erpnext_docname = btrim(erpnext_docname) AND erpnext_docname <> ''
  ),
  CONSTRAINT ck_einvoice_documents_timestamps CHECK (updated_at >= created_at)
);

-- The worker's queue: what is due to be (re)sent.
CREATE INDEX idx_einvoice_documents_due
  ON app.einvoice_documents (school_id, next_attempt_at)
  WHERE status IN ('pending', 'submitted', 'failed') AND next_attempt_at IS NOT NULL;
CREATE INDEX idx_einvoice_documents_school_status
  ON app.einvoice_documents (school_id, status, created_at DESC);
CREATE INDEX idx_einvoice_documents_student_fk
  ON app.einvoice_documents (student_id, school_id) WHERE student_id IS NOT NULL;

COMMENT ON TABLE app.einvoice_documents IS
  'One ERPNext invoice or credit note sent (or to be sent) to the government e-invoicing system (000301).';
COMMENT ON COLUMN app.einvoice_documents.status IS
  '''pending'' to send; ''submitted'' sent with no answer yet (resent with the same identity); ''accepted'' by the authority; ''validated'' built and checked in dry run; ''failed'' with last_error.';
COMMENT ON COLUMN app.einvoice_documents.invoice_number IS
  'The cbc:ID sent: the ERPNext name with ''/'' replaced.';
COMMENT ON COLUMN app.einvoice_documents.document_uuid IS
  'The cbc:UUID sent. With invoice_number, the authority''s key for the document; never changes.';
COMMENT ON COLUMN app.einvoice_documents.icv IS
  'The invoice counter value sent (AdditionalDocumentReference ICV); taken once from the school''s counter.';
COMMENT ON COLUMN app.einvoice_documents.next_attempt_at IS
  'When the worker sends it next; NULL once accepted, or when it needs the officer (a rejection or attempts exhausted).';
COMMENT ON COLUMN app.einvoice_documents.government_uuid IS
  'The authority''s invoice UUID (JoFotara EINV_INV_UUID).';
COMMENT ON COLUMN app.einvoice_documents.qr_payload IS
  'The QR code text the printed invoice must carry (JoFotara EINV_QR).';
COMMENT ON COLUMN app.einvoice_documents.response IS
  'The authority''s last answer, as returned.';

REVOKE ALL PRIVILEGES ON TABLE app.school_einvoicing_settings, app.einvoice_documents
  FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.school_einvoicing_settings TO studafy_app;
-- The API queues documents (the invoice webhook) and requeues failed ones; the worker sends them.
GRANT SELECT, INSERT, UPDATE ON TABLE app.einvoice_documents TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'school_einvoicing_settings');
SELECT app.apply_tenant_isolation('app', 'einvoice_documents');

RESET ROLE;
