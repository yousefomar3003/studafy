-- Payroll staff without a Studafy account, and the school's suppliers (finance setup gaps F2.7, F2.8).
--
-- 1. Payroll-only staff. MENA private schools employ bus drivers, cleaners, guards and nannies who
--    never use the portal. Until now a payroll profile had to be a Studafy user with a staff role, so
--    finance had to invite each of them first. A profile may now have no user: it then carries the
--    person's own details, and runs pay it exactly like anyone else. Such a person has no login, so
--    their payslip is printed or saved as a PDF by finance; they never see it in the app.
--
--      app.payroll_staff_profiles.user_id        now nullable: NULL for someone with no account.
--      app.payroll_staff_profiles.full_name      the name of someone with no account, as finance
--      app.payroll_staff_profiles.full_name_ar   types it, in English and/or Arabic (at least one).
--                                                Must be NULL when the profile has a user: a user's
--                                                name is their account's.
--      app.payroll_staff_profiles.national_id    national ID or residence (iqama) number. Any profile.
--      app.payroll_staff_profiles.job_title      e.g. "Bus driver". Any profile.
--      app.payroll_staff_profiles.phone          a contact number. Any profile.
--      app.payroll_staff_profiles.contact_email  an email for someone with no account (an account's
--                                                email is the user's own). Any profile.
--      app.payroll_run_lines.user_id             now nullable, copied from the profile. A NULL never
--                                                matches app.scope_user_id(), so the "own payslips"
--                                                policies of 000296 show such a line to finance only.
--      app.payroll_run_lines.staff_name_ar       the Arabic name, copied like staff_name, for an
--                                                Arabic payslip. NULL for staff with an account.
--
-- 2. Suppliers. A supplier bill (ERPNext Purchase Invoice) names an ERPNext Supplier, which
--    Studafy could not create. The API now creates, renames and disables Suppliers on the school's
--    ERPNext site; ERPNext stays the record. app.supplier_cache holds one row per Supplier Studafy has
--    created or listed, so each has a stable id the audit log and the API refer to.
--
-- Expand only: two NOT NULLs relaxed (no reader assumes them beyond the joins the API changes with
-- this migration), nullable columns with shape checks, one new tenant table.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

-- 1. Payroll staff without an account -------------------------------------------------------------

ALTER TABLE app.payroll_staff_profiles ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE app.payroll_staff_profiles
  ADD COLUMN full_name text,
  ADD COLUMN full_name_ar text,
  ADD COLUMN national_id text,
  ADD COLUMN job_title text,
  ADD COLUMN phone text,
  ADD COLUMN contact_email text;

ALTER TABLE app.payroll_staff_profiles
  ADD CONSTRAINT ck_payroll_staff_profiles_full_name CHECK (
    full_name IS NULL
    OR (full_name = btrim(full_name) AND full_name <> '' AND char_length(full_name) <= 200)
  ),
  ADD CONSTRAINT ck_payroll_staff_profiles_full_name_ar CHECK (
    full_name_ar IS NULL
    OR (full_name_ar = btrim(full_name_ar) AND full_name_ar <> '' AND char_length(full_name_ar) <= 200)
  ),
  -- Someone with an account is named by it; someone without one has a name of their own.
  ADD CONSTRAINT ck_payroll_staff_profiles_person CHECK (
    CASE WHEN user_id IS NULL
      THEN full_name IS NOT NULL OR full_name_ar IS NOT NULL
      ELSE full_name IS NULL AND full_name_ar IS NULL
    END
  ),
  ADD CONSTRAINT ck_payroll_staff_profiles_national_id CHECK (
    national_id IS NULL
    OR (national_id = btrim(national_id) AND national_id <> '' AND char_length(national_id) <= 40)
  ),
  ADD CONSTRAINT ck_payroll_staff_profiles_job_title CHECK (
    job_title IS NULL
    OR (job_title = btrim(job_title) AND job_title <> '' AND char_length(job_title) <= 120)
  ),
  ADD CONSTRAINT ck_payroll_staff_profiles_phone CHECK (
    phone IS NULL OR phone ~ '^\+?[0-9][0-9 ()-]{5,29}$'
  ),
  ADD CONSTRAINT ck_payroll_staff_profiles_contact_email CHECK (
    contact_email IS NULL
    OR (contact_email = btrim(contact_email) AND char_length(contact_email) <= 254
        AND contact_email ~ '^[^@\s]+@[^@\s]+$')
  );

-- One profile per national ID: the same person added twice is the usual duplicate.
CREATE UNIQUE INDEX uq_payroll_staff_profiles_national_id
  ON app.payroll_staff_profiles (school_id, national_id) WHERE national_id IS NOT NULL;

COMMENT ON TABLE app.payroll_staff_profiles IS
  'A member of staff on the school''s payroll: a Studafy user holding a staff role, or (user_id NULL, 000309) someone with no account named by full_name / full_name_ar; with their employee number and bank details.';
COMMENT ON COLUMN app.payroll_staff_profiles.user_id IS
  'The staff user paid, or NULL for someone with no Studafy account (a driver, cleaner, guard): their payslips are printed by finance, never shown in the app.';
COMMENT ON COLUMN app.payroll_staff_profiles.full_name IS
  'Name of a person with no account, in Latin script as finance typed it. NULL when the profile has a user.';
COMMENT ON COLUMN app.payroll_staff_profiles.full_name_ar IS
  'Arabic name of a person with no account. NULL when the profile has a user.';
COMMENT ON COLUMN app.payroll_staff_profiles.national_id IS
  'National ID or residence (iqama) number, unique within the school.';
COMMENT ON COLUMN app.payroll_staff_profiles.job_title IS 'Job title, e.g. bus driver, as finance typed it.';
COMMENT ON COLUMN app.payroll_staff_profiles.phone IS 'A contact phone number.';
COMMENT ON COLUMN app.payroll_staff_profiles.contact_email IS
  'A contact email for someone with no account; an account''s email is the user''s own.';

ALTER TABLE app.payroll_run_lines ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE app.payroll_run_lines ADD COLUMN staff_name_ar text;

COMMENT ON COLUMN app.payroll_run_lines.user_id IS
  'The staff user paid, copied from the profile; NULL for someone with no account, whose payslip only finance sees.';
COMMENT ON COLUMN app.payroll_run_lines.staff_name_ar IS
  'Arabic name of a person with no account, copied when the line was computed; an Arabic payslip prints it. NULL otherwise.';

-- 2. Suppliers -----------------------------------------------------------------------------------

CREATE TABLE app.supplier_cache (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_supplier_cache PRIMARY KEY,
  school_id uuid NOT NULL,
  erpnext_name text NOT NULL,
  supplier_name text NOT NULL,
  tax_id text,
  disabled boolean NOT NULL DEFAULT false,
  created_by uuid,
  last_synced_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_supplier_cache_id_school UNIQUE (id, school_id),
  CONSTRAINT uq_supplier_cache_erpnext UNIQUE (school_id, erpnext_name),
  CONSTRAINT fk_supplier_cache_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_supplier_cache_created_by FOREIGN KEY (created_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE SET NULL (created_by),
  CONSTRAINT ck_supplier_cache_erpnext_name CHECK (
    erpnext_name = btrim(erpnext_name) AND erpnext_name <> '' AND char_length(erpnext_name) <= 140
  ),
  CONSTRAINT ck_supplier_cache_supplier_name CHECK (
    supplier_name = btrim(supplier_name) AND supplier_name <> '' AND char_length(supplier_name) <= 140
  ),
  CONSTRAINT ck_supplier_cache_tax_id CHECK (
    tax_id IS NULL OR (tax_id = btrim(tax_id) AND tax_id <> '' AND char_length(tax_id) <= 40)
  ),
  CONSTRAINT ck_supplier_cache_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_supplier_cache_created_by_fk
  ON app.supplier_cache (created_by, school_id) WHERE created_by IS NOT NULL;

COMMENT ON TABLE app.supplier_cache IS
  'The school''s ERPNext Suppliers (000309), created from Studafy or seen when Studafy listed them. ERPNext is the record; this row gives each a stable id.';
COMMENT ON COLUMN app.supplier_cache.erpnext_name IS
  'ERPNext Supplier docname: what a supplier bill (Purchase Invoice) names as its supplier.';
COMMENT ON COLUMN app.supplier_cache.supplier_name IS 'The supplier''s name, Arabic or English, as ERPNext holds it.';
COMMENT ON COLUMN app.supplier_cache.tax_id IS 'The supplier''s tax number (Jordan: الرقم الضريبي), when given.';
COMMENT ON COLUMN app.supplier_cache.created_by IS
  'The staff user who added the supplier from Studafy. NULL for one made in ERPNext, or once that user is deleted.';

REVOKE ALL PRIVILEGES ON TABLE app.supplier_cache FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.supplier_cache TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'supplier_cache');

RESET ROLE;
