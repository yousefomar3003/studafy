-- Import marks from Excel (apps/api/src/modules/grading/marks-import-*.ts).
--
-- Template -> upload -> preview -> confirm for one section's subject (one term, or all of it):
--
--   * the template is generated per section + subject (+ term) with the roster, one column per
--     assessment and the marks already entered; it is never stored;
--   * an upload parses and validates every cell and stores the result here, so confirming needs no
--     second upload: the batch of mark entries the confirm will apply (`entries`), the preview the
--     user saw (`preview`: per student old -> new, and every cell's error with its row and column)
--     and a fingerprint of the mark sheet as it stood (roster, marks, sheet and release statuses);
--   * the confirm re-reads the sheet, refuses it when the fingerprint changed (someone typed or
--     imported in between), and applies `entries` through the same saveMarks code path as
--     PUT .../marks in the request's one transaction. Retrying a confirmed import returns its
--     result without writing again.
--
-- Short-lived: an unconfirmed preview expires after `expires_at` (the API refuses to confirm it and
-- purges expired previews, and confirmed records after 30 days, on the next upload in the school).
--
-- Expand only: one new tenant table, nothing existing changes. Depends on 000002/000025 (tenant
-- isolation), 000007 (users), 000009 (academic years, terms), 000160 (sections' subjects, marks).

SET ROLE studafy_admin;

CREATE TABLE app.mark_imports (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_mark_imports PRIMARY KEY,
  school_id uuid NOT NULL,
  academic_year_id uuid NOT NULL,
  section_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  -- The template's term; NULL: every assessment of the subject (each term's and the annual ones).
  term_id uuid,
  uploaded_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'previewed',
  file_name text NOT NULL,
  -- sha256 (hex) of the mark sheet's state the preview was computed against.
  fingerprint text NOT NULL,
  -- Data rows read, cells that change a mark, cells equal to the mark already there, cell errors.
  row_count integer NOT NULL,
  change_count integer NOT NULL,
  unchanged_count integer NOT NULL,
  error_count integer NOT NULL,
  -- The saveMarks entries the confirm applies (assessment, student, status, score, descriptor).
  entries jsonb NOT NULL,
  -- What the preview showed: the assessments read, each student's changes and every cell error.
  preview jsonb NOT NULL,
  saved_count integer,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz NOT NULL,
  CONSTRAINT uq_mark_imports_id_school UNIQUE (id, school_id),
  CONSTRAINT fk_mark_imports_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_mark_imports_academic_year FOREIGN KEY (academic_year_id, school_id)
    REFERENCES app.academic_years (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Cascade: a preview has no meaning without its section; a section with marks is never deleted.
  CONSTRAINT fk_mark_imports_section FOREIGN KEY (section_id, academic_year_id, school_id)
    REFERENCES app.sections (id, academic_year_id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_mark_imports_subject FOREIGN KEY (subject_id, school_id)
    REFERENCES app.subjects (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_mark_imports_term FOREIGN KEY (term_id, academic_year_id, school_id)
    REFERENCES app.terms (id, academic_year_id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT fk_mark_imports_uploaded_by FOREIGN KEY (uploaded_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT ck_mark_imports_status CHECK (status IN ('previewed', 'confirmed')),
  CONSTRAINT ck_mark_imports_file_name CHECK (
    file_name = btrim(file_name) AND file_name <> '' AND char_length(file_name) <= 255
  ),
  CONSTRAINT ck_mark_imports_fingerprint CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_mark_imports_counts CHECK (
    row_count >= 0 AND change_count >= 0 AND unchanged_count >= 0 AND error_count >= 0
  ),
  CONSTRAINT ck_mark_imports_entries CHECK (jsonb_typeof(entries) = 'array'),
  CONSTRAINT ck_mark_imports_preview CHECK (jsonb_typeof(preview) = 'object'),
  CONSTRAINT ck_mark_imports_result CHECK (
    (status = 'confirmed') = (confirmed_at IS NOT NULL AND saved_count IS NOT NULL)
    AND (saved_count IS NULL OR saved_count >= 0)
  ),
  CONSTRAINT ck_mark_imports_timestamps CHECK (updated_at >= created_at AND expires_at > created_at)
);

-- The purge of expired previews and old confirmed imports, per school.
CREATE INDEX idx_mark_imports_school_expires
  ON app.mark_imports (school_id, status, expires_at);
CREATE INDEX idx_mark_imports_academic_year_fk
  ON app.mark_imports (academic_year_id, school_id);
CREATE INDEX idx_mark_imports_section_fk
  ON app.mark_imports (section_id, academic_year_id, school_id);
CREATE INDEX idx_mark_imports_subject_fk
  ON app.mark_imports (subject_id, school_id);
CREATE INDEX idx_mark_imports_term_fk
  ON app.mark_imports (term_id, academic_year_id, school_id) WHERE term_id IS NOT NULL;
CREATE INDEX idx_mark_imports_uploaded_by_fk
  ON app.mark_imports (uploaded_by, school_id);

COMMENT ON TABLE app.mark_imports IS
  'Short-lived Excel mark imports (000282): the parsed, validated batch for one section''s subject, confirmed through the same code path as typing marks.';

-- Workflow state like app.structure_imports: tenant isolation; the API scopes each import to its
-- uploader and to the section and subject they may enter marks for.
REVOKE ALL PRIVILEGES ON TABLE app.mark_imports FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.mark_imports TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'mark_imports');

RESET ROLE;
