-- School structure import: grades, sections, subjects per grade and who teaches what, from one Excel
-- workbook (apps/api/src/modules/imports/structure-*.ts).
--
-- Upload -> preview -> confirm, like the student import (000044, 000114), but additive only: every
-- staged row is classified against the school's live data as `create` (missing, would be created),
-- `exists` (already there, kept exactly as it is) or `error` (unknown grade, unknown teacher,
-- duplicate in the file, missing value, ...). Confirming creates the `create` rows through the same
-- services the academic setup pages use, in one transaction, re-checking each against live data
-- first; nothing that already exists is ever updated or deleted.
--
--   * app.structure_imports      -- one uploaded workbook: the academic year it targets, who uploaded
--                                   and confirmed it, the preview counts and, once confirmed, the
--                                   result counts. Statuses reuse app.import_status: `validated`
--                                   after upload (rows with errors do not block the rest),
--                                   `completed` once confirmed. Confirmation runs synchronously in
--                                   the request, so `confirmed`/`processing`/`failed` are not used.
--   * app.structure_import_rows  -- one row per data line of each sheet: the raw cells as uploaded
--                                   (keyed by the template's column names) and the parsed, resolved
--                                   values the preview showed, with its action and issue code. The
--                                   confirm's outcome per row (created / skipped / failed) is
--                                   written back on the same row.
--
-- Expand only: two new tenant tables, nothing existing changes. Depends on 000002/000025 (tenant
-- isolation), 000007 (users), 000009 (academic years), 000044 (app.import_status).

SET ROLE studafy_admin;

-- ---------------------------------------------------------------------------------------------------
-- 1. Imports
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.structure_imports (
  id uuid DEFAULT gen_random_uuid() CONSTRAINT pk_structure_imports PRIMARY KEY,
  school_id uuid NOT NULL,
  academic_year_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  confirmed_by uuid,
  status app.import_status NOT NULL DEFAULT 'validated',
  file_name text NOT NULL,
  idempotency_key text,
  -- The preview: data lines staged, and how many of them would be created, are kept, have an error.
  row_count integer NOT NULL DEFAULT 0,
  create_rows integer NOT NULL DEFAULT 0,
  exists_rows integer NOT NULL DEFAULT 0,
  error_rows integer NOT NULL DEFAULT 0,
  -- The confirm: rows created, skipped because they existed by then, and refused when created.
  created_rows integer,
  skipped_rows integer,
  failed_rows integer,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmed_at timestamptz,
  CONSTRAINT uq_structure_imports_id_school UNIQUE (id, school_id),
  CONSTRAINT fk_structure_imports_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_structure_imports_academic_year FOREIGN KEY (academic_year_id, school_id)
    REFERENCES app.academic_years (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_structure_imports_uploaded_by FOREIGN KEY (uploaded_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_structure_imports_confirmed_by FOREIGN KEY (confirmed_by, school_id)
    REFERENCES app.users (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_structure_imports_status CHECK (status IN ('validated', 'completed')),
  CONSTRAINT ck_structure_imports_file_name CHECK (
    file_name = btrim(file_name) AND file_name <> '' AND char_length(file_name) <= 255
  ),
  CONSTRAINT ck_structure_imports_idempotency_key CHECK (
    idempotency_key IS NULL OR (idempotency_key <> '' AND char_length(idempotency_key) <= 255)
  ),
  CONSTRAINT ck_structure_imports_counts CHECK (
    row_count >= 0 AND create_rows >= 0 AND exists_rows >= 0 AND error_rows >= 0
    AND create_rows + exists_rows + error_rows = row_count
  ),
  CONSTRAINT ck_structure_imports_result CHECK (
    (status = 'completed') = (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL
      AND created_rows IS NOT NULL AND skipped_rows IS NOT NULL AND failed_rows IS NOT NULL)
    AND (created_rows IS NULL OR created_rows >= 0)
    AND (skipped_rows IS NULL OR skipped_rows >= 0)
    AND (failed_rows IS NULL OR failed_rows >= 0)
  ),
  CONSTRAINT ck_structure_imports_timestamps CHECK (updated_at >= created_at)
);

-- The confirm's retry key, per school (like uq_student_imports_idempotency_key).
CREATE UNIQUE INDEX uq_structure_imports_idempotency_key
  ON app.structure_imports (school_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
-- The history list: newest first, keyset-paginated on (created_at, id).
CREATE INDEX idx_structure_imports_school_created
  ON app.structure_imports (school_id, created_at DESC, id DESC);
CREATE INDEX idx_structure_imports_academic_year_fk
  ON app.structure_imports (academic_year_id, school_id);
CREATE INDEX idx_structure_imports_uploaded_by_fk
  ON app.structure_imports (uploaded_by, school_id);
CREATE INDEX idx_structure_imports_confirmed_by_fk
  ON app.structure_imports (confirmed_by, school_id) WHERE confirmed_by IS NOT NULL;

COMMENT ON TABLE app.structure_imports IS
  'School structure imports from the Excel template (000275): additive only, never updates or deletes existing grades, sections, subjects or teacher assignments.';

REVOKE ALL PRIVILEGES ON TABLE app.structure_imports FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.structure_imports TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'structure_imports');

-- ---------------------------------------------------------------------------------------------------
-- 2. Staged rows
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE app.structure_import_rows (
  school_id uuid NOT NULL,
  import_id uuid NOT NULL,
  sheet text NOT NULL,
  -- 1-based row in the uploaded sheet, so an admin can find it in their own workbook.
  line_number integer NOT NULL,
  -- The cells as uploaded, keyed by the template's column names (name_en, grade, teacher, ...).
  source jsonb NOT NULL,
  -- The trimmed values and what they resolved to (existing ids, the teacher's name, a new subject's
  -- code), as the preview showed them.
  parsed jsonb NOT NULL,
  action text NOT NULL,
  -- A closed issue code (unknown_grade, duplicate_in_file, ...) the web translates; NULL unless the
  -- action is `error`.
  issue text,
  -- Written by the confirm for `create` rows: created, skipped (it existed by then) or failed.
  outcome text,
  outcome_issue text,
  CONSTRAINT pk_structure_import_rows PRIMARY KEY (school_id, import_id, sheet, line_number),
  CONSTRAINT fk_structure_import_rows_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- Cascade: staged rows have no meaning without their import.
  CONSTRAINT fk_structure_import_rows_import FOREIGN KEY (import_id, school_id)
    REFERENCES app.structure_imports (id, school_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  CONSTRAINT ck_structure_import_rows_sheet CHECK (
    sheet IN ('grades', 'sections', 'subjects', 'teaching')
  ),
  CONSTRAINT ck_structure_import_rows_line_number CHECK (line_number >= 1),
  CONSTRAINT ck_structure_import_rows_source CHECK (jsonb_typeof(source) = 'object'),
  CONSTRAINT ck_structure_import_rows_parsed CHECK (jsonb_typeof(parsed) = 'object'),
  CONSTRAINT ck_structure_import_rows_action CHECK (action IN ('create', 'exists', 'error')),
  CONSTRAINT ck_structure_import_rows_issue CHECK (
    (action = 'error') = (issue IS NOT NULL)
    AND (issue IS NULL OR issue ~ '^[a-z][a-z0-9_]{0,63}$')
  ),
  CONSTRAINT ck_structure_import_rows_outcome CHECK (
    (outcome IS NULL OR (action = 'create' AND outcome IN ('created', 'skipped', 'failed')))
    AND (outcome_issue IS NULL OR (
      outcome IN ('skipped', 'failed') AND char_length(outcome_issue) BETWEEN 1 AND 500
    ))
  )
);

COMMENT ON TABLE app.structure_import_rows IS
  'One staged data row of a structure import (000275), classified create / exists / error against the school''s live data.';

REVOKE ALL PRIVILEGES ON TABLE app.structure_import_rows FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE app.structure_import_rows TO studafy_app;
SELECT app.apply_tenant_isolation('app', 'structure_import_rows');

RESET ROLE;
