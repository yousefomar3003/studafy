-- School identity: the address, phone and logo a school shows on its documents (setup guide plan
-- F2.1). The name (app.schools.name, and name_ar from 000264) is already stored; nothing let the
-- school admin change it, or add an address, phone or logo, after registration.
--
-- 1. app.school_identity: one row per school, created on the first save. Configuration, not
--    personal data: tenant isolation only (like app.document_language_settings). Every column is
--    optional: a school with no row shows only its name, as before.
--
--      address          free text as it should be printed, e.g. "Khalda, Wasfi Al-Tal St. 15,
--                       Amman"; up to 500 characters, line breaks allowed.
--      phone            the school's public phone, digits with an optional leading + and
--                       spaces, dashes or brackets; 5 to 32 characters.
--      logo_*           the logo image: storage key (under the school's permanent/ prefix),
--                       type (PNG, JPEG or WebP: never SVG, which can carry script), size, and
--                       malware scan state (000192). All four are set together or not at all.
--
-- 2. The logo is scanned like every other upload another person downloads (F-14): the API writes
--    'scanning' with the key and enqueues a scan-upload job (target school_logo); the fail-closed
--    trigger (000247) turns a forgotten 'unscanned' into 'scanning' whenever a key is written.
--
-- 3. app.referenced_storage_keys (000204, 000211) also lists the logo key, so the delete paths and
--    the orphan report never treat a school's logo as unused.
--
-- Expand only: a new table and a function replaced with the same signature.

SET ROLE studafy_admin;

CREATE TABLE app.school_identity (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_school_identity PRIMARY KEY,
  school_id uuid NOT NULL,
  address text,
  phone text,
  logo_storage_key text,
  logo_mime_type text,
  logo_size_bytes bigint,
  logo_scan_status app.upload_scan_status NOT NULL DEFAULT 'unscanned',
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_school_identity_school UNIQUE (school_id),
  CONSTRAINT fk_school_identity_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_school_identity_address CHECK (
    address IS NULL OR (address = btrim(address) AND address <> '' AND char_length(address) <= 500)
  ),
  CONSTRAINT ck_school_identity_phone CHECK (
    phone IS NULL OR (phone ~ '^\+?[0-9][0-9 ()-]{3,30}[0-9]$' AND char_length(phone) <= 32)
  ),
  CONSTRAINT ck_school_identity_logo CHECK (
    (logo_storage_key IS NULL AND logo_mime_type IS NULL AND logo_size_bytes IS NULL)
    OR (
      logo_storage_key IS NOT NULL
      AND logo_mime_type IN ('image/png', 'image/jpeg', 'image/webp')
      AND logo_size_bytes BETWEEN 1 AND 2097152
    )
  ),
  CONSTRAINT ck_school_identity_timestamps CHECK (updated_at >= created_at)
);

COMMENT ON TABLE app.school_identity IS
  'The address, phone and logo a school shows on its documents (000308); no row means none set.';
COMMENT ON COLUMN app.school_identity.address IS 'Postal address as printed; NULL for none.';
COMMENT ON COLUMN app.school_identity.phone IS 'Public phone number; NULL for none.';
COMMENT ON COLUMN app.school_identity.logo_storage_key IS
  'permanent/<school_id>/... key of the logo image (content class school.logo); NULL for none.';
COMMENT ON COLUMN app.school_identity.logo_scan_status IS
  'Malware scan state of the logo (000192). Not served until clean.';

REVOKE ALL PRIVILEGES ON TABLE app.school_identity FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.school_identity TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'school_identity');

CREATE TRIGGER trg_school_identity_scan_fail_closed
  BEFORE INSERT OR UPDATE OF logo_storage_key ON app.school_identity
  FOR EACH ROW EXECUTE FUNCTION app.upload_scan_fail_closed('logo_storage_key', 'logo_scan_status');

-- The logo key joins every other storage-key column in the "still referenced" check.
CREATE OR REPLACE FUNCTION app.referenced_storage_keys(p_keys text[])
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  WITH school AS (SELECT current_setting('app.school_id')::uuid AS id),
  wanted AS (SELECT DISTINCT unnest(p_keys) AS key)
  SELECT w.key FROM wanted AS w, school AS s
  WHERE EXISTS (SELECT 1 FROM app.materials AS t
                WHERE t.school_id = s.id
                  AND (t.storage_key = w.key OR t.thumbnail_key = w.key OR t.preview_key = w.key))
     OR EXISTS (SELECT 1 FROM app.assignment_attachments AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.assignment_questions AS t
                WHERE t.school_id = s.id AND t.image_storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.submission_attachments AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.message_attachments AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.expense_cache AS t
                WHERE t.school_id = s.id AND t.attachment_storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.license_payment_receipts AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.license_payments AS t
                WHERE t.school_id = s.id AND t.receipt_storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.manual_grants AS t
                WHERE t.school_id = s.id AND t.receipt_storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.record_documents AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.student_imports AS t
                WHERE t.school_id = s.id AND t.source_storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.report_export_jobs AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.progress_report_jobs AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.audit_export_jobs AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.finance_report_jobs AS t
                WHERE t.school_id = s.id AND t.object_key = w.key)
     OR EXISTS (SELECT 1 FROM app.data_subject_requests AS t
                WHERE t.school_id = s.id AND t.storage_key = w.key)
     OR EXISTS (SELECT 1 FROM app.school_identity AS t
                WHERE t.school_id = s.id AND t.logo_storage_key = w.key)
$function$;

COMMENT ON FUNCTION app.referenced_storage_keys(text[]) IS
  'The given keys some row of app.school_id still points at (000204, 000211, 000308). Every storage-key column is listed here.';

RESET ROLE;
