-- Invoice batches billed by grade and section.
--
-- Tuition in the region is set per grade, so finance bills "Grade 5 and Grade 6" or "section 5A",
-- not the teaching classes (app.classes) 000107's app.invoice_batch_target_classes points at.
-- Finance cannot read classes at all (no academics read), so that target was never usable from the
-- finance office. A batch's grade and section targets are kept here, beside the class one and in
-- the same normalized shape (one row per batch and grade or section), so a past batch can still
-- say who it billed. Like the class target, they record what was chosen when the batch was
-- created: the students themselves were resolved then (from app.student_sections in the school
-- year being run) into app.invoice_batch_items, and are not re-evaluated as placements change.
--
-- No rows for a batch that billed every student, chosen classes or chosen students.
--
-- Grade levels and sections are names, readable by every role of the school (000147), so these
-- tables need tenant isolation only, as app.invoice_batch_target_classes has.

SET ROLE studafy_admin;

CREATE TABLE app.invoice_batch_target_grades (
  batch_id        uuid NOT NULL,
  school_id       uuid NOT NULL,
  grade_level_id  uuid NOT NULL,

  CONSTRAINT pk_invoice_batch_target_grades PRIMARY KEY (batch_id, grade_level_id),
  CONSTRAINT fk_invoice_batch_target_grades_batch FOREIGN KEY (batch_id, school_id)
    REFERENCES app.invoice_batches (id, school_id) ON DELETE CASCADE,
  CONSTRAINT fk_invoice_batch_target_grades_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id),
  CONSTRAINT fk_invoice_batch_target_grades_grade FOREIGN KEY (grade_level_id, school_id)
    REFERENCES app.grade_levels (id, school_id)
);

CREATE INDEX idx_invoice_batch_target_grades_school
  ON app.invoice_batch_target_grades (school_id, batch_id);
-- Backs fk_invoice_batch_target_grades_grade.
CREATE INDEX idx_invoice_batch_target_grades_grade
  ON app.invoice_batch_target_grades (grade_level_id, school_id);

CREATE TABLE app.invoice_batch_target_sections (
  batch_id    uuid NOT NULL,
  school_id   uuid NOT NULL,
  section_id  uuid NOT NULL,

  CONSTRAINT pk_invoice_batch_target_sections PRIMARY KEY (batch_id, section_id),
  CONSTRAINT fk_invoice_batch_target_sections_batch FOREIGN KEY (batch_id, school_id)
    REFERENCES app.invoice_batches (id, school_id) ON DELETE CASCADE,
  CONSTRAINT fk_invoice_batch_target_sections_school FOREIGN KEY (school_id)
    REFERENCES app.schools (id),
  CONSTRAINT fk_invoice_batch_target_sections_section FOREIGN KEY (section_id, school_id)
    REFERENCES app.sections (id, school_id)
);

CREATE INDEX idx_invoice_batch_target_sections_school
  ON app.invoice_batch_target_sections (school_id, batch_id);
-- Backs fk_invoice_batch_target_sections_section.
CREATE INDEX idx_invoice_batch_target_sections_section
  ON app.invoice_batch_target_sections (section_id, school_id);

SELECT app.apply_tenant_isolation('app', 'invoice_batch_target_grades');
SELECT app.apply_tenant_isolation('app', 'invoice_batch_target_sections');

REVOKE ALL PRIVILEGES ON TABLE app.invoice_batch_target_grades FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE app.invoice_batch_target_grades TO studafy_app;

REVOKE ALL PRIVILEGES ON TABLE app.invoice_batch_target_sections FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE app.invoice_batch_target_sections TO studafy_app;

RESET ROLE;
