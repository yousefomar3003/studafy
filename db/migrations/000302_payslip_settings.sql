-- Payslip settings: when staff see their payslips and what a payslip shows (finance workstream D).
--
--   app.payroll_payslip_settings   one row per school: when a member of staff can see their own
--                                  payslip (once the month is paid, once it is approved, or never in
--                                  Studafy), and what the printed payslip shows: the employer's
--                                  contributions, the bank details, the year-to-date totals, a note
--                                  at the foot of the page, and the language it is printed in.
--                                  Absent until finance first saves it; the defaults below apply.
--   app.payroll_statutory_rules.name_ar
--                                  a contribution's Arabic name beside its English one (name), so an
--                                  Arabic or bilingual payslip says "الضمان الاجتماعي" rather than
--                                  "Social Security". NULL on rules saved before it: the payslip then
--                                  names the Jordan and Saudi presets in Arabic by their English name.
--
-- Unlike app.payroll_settings, every member of the school can read the row: GET /api/me/payslips
-- needs the visibility rule for a member of staff, and nothing in it is salary data. Only the payroll
-- managers (app.current_user_can_manage_payroll, 000296) may write it. Expand only.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

CREATE TABLE app.payroll_payslip_settings (
  school_id uuid CONSTRAINT pk_payroll_payslip_settings PRIMARY KEY,
  staff_visibility text NOT NULL DEFAULT 'paid',
  show_employer_contributions boolean NOT NULL DEFAULT true,
  show_bank_details boolean NOT NULL DEFAULT true,
  show_year_to_date boolean NOT NULL DEFAULT false,
  language text NOT NULL DEFAULT 'reader',
  footer_note text,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payroll_payslip_settings_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_payroll_payslip_settings_updated_by FOREIGN KEY (updated_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_payroll_payslip_settings_visibility CHECK (
    staff_visibility IN ('paid', 'approved', 'hidden')
  ),
  CONSTRAINT ck_payroll_payslip_settings_language CHECK (
    language IN ('reader', 'en', 'ar', 'bilingual')
  ),
  CONSTRAINT ck_payroll_payslip_settings_footer_note CHECK (
    footer_note IS NULL
    OR (footer_note = btrim(footer_note) AND footer_note <> '' AND char_length(footer_note) <= 300)
  ),
  CONSTRAINT ck_payroll_payslip_settings_timestamps CHECK (updated_at >= created_at)
);

CREATE INDEX idx_payroll_payslip_settings_updated_by_fk
  ON app.payroll_payslip_settings (updated_by, school_id);

COMMENT ON TABLE app.payroll_payslip_settings IS
  'A school''s payslip settings: when staff see their payslips and what the printed payslip shows. No row until finance first saves them; the column defaults apply until then.';
COMMENT ON COLUMN app.payroll_payslip_settings.staff_visibility IS
  'When a member of staff sees their own payslip: paid (once the month is marked paid), approved (once it is approved), or hidden (never in Studafy; finance still prints them).';
COMMENT ON COLUMN app.payroll_payslip_settings.show_employer_contributions IS
  'Whether the payslip lists the employer''s statutory contributions (paid by the school, not deducted from pay).';
COMMENT ON COLUMN app.payroll_payslip_settings.show_bank_details IS
  'Whether the payslip shows the bank name and the last four characters of the IBAN.';
COMMENT ON COLUMN app.payroll_payslip_settings.show_year_to_date IS
  'Whether the payslip shows gross, deductions and net pay since January of the same year.';
COMMENT ON COLUMN app.payroll_payslip_settings.language IS
  'The language a payslip is printed in: reader (whoever opens it), en, ar, or bilingual (both on one page).';
COMMENT ON COLUMN app.payroll_payslip_settings.footer_note IS
  'A short note printed at the foot of every payslip, e.g. whom to contact with questions.';

REVOKE ALL PRIVILEGES ON TABLE app.payroll_payslip_settings FROM PUBLIC, studafy_app;
GRANT SELECT, INSERT, UPDATE ON TABLE app.payroll_payslip_settings TO studafy_app;

SELECT app.apply_tenant_isolation('app', 'payroll_payslip_settings');

-- Reading stays tenant-wide (the self-service endpoints need it); writing is for payroll managers.
CREATE POLICY payroll_payslip_settings_manager_insert ON app.payroll_payslip_settings
  AS RESTRICTIVE FOR INSERT TO studafy_app
  WITH CHECK (app.current_user_can_manage_payroll());
CREATE POLICY payroll_payslip_settings_manager_update ON app.payroll_payslip_settings
  AS RESTRICTIVE FOR UPDATE TO studafy_app
  USING (app.current_user_can_manage_payroll())
  WITH CHECK (app.current_user_can_manage_payroll());

-- The Arabic name of a statutory contribution (000296 kept one name only). -------------------------

ALTER TABLE app.payroll_statutory_rules ADD COLUMN name_ar text;
ALTER TABLE app.payroll_statutory_rules ADD CONSTRAINT ck_payroll_statutory_rules_name_ar CHECK (
  name_ar IS NULL OR (name_ar = btrim(name_ar) AND name_ar <> '' AND char_length(name_ar) <= 80)
);

COMMENT ON COLUMN app.payroll_statutory_rules.name_ar IS
  'The contribution''s name in Arabic, printed on Arabic and bilingual payslips; name is the English one. NULL when the school has not given one.';

RESET ROLE;
