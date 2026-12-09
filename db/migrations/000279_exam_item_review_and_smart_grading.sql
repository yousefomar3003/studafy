-- Exam mode (ST-171): per-question review after submit, a short explanation per item, and smarter
-- short-answer grading.
--
--   app.exam_items.explanation          one or two sentences, in the material's language, on why
--                                       the right answer is right -- written by the generation
--                                       worker with the rest of the item. NULL for items generated
--                                       before this migration (and for any item whose explanation
--                                       the model left out); clients hide it then. Like the answer
--                                       key, it is only ever returned once the session is
--                                       submitted.
--   app.exam_item_answers.graded_by     how the verdict was reached: 'exact' (MCQ option match,
--                                       normalized short-answer equality, or unanswered) or 'ai'
--                                       (a short answer the submit-time AI judge ruled on). Every
--                                       existing row was graded deterministically, so the default
--                                       'exact' is also the correct backfill.
--
-- ck_exam_sessions_submission_before_expiry is relaxed. 000102 required submitted_at <= expires_at,
-- but the submit route accepts a hand-in up to AI_EXAM_SUBMIT_GRACE_SECONDS (30 s) after
-- expires_at -- the client auto-submits at its own 00:00, so skew and latency land honest hand-ins
-- a few seconds late -- and submitted_at is stamped when the answers are written, after the AI
-- judge (bounded by AI_EXAM_GRADING_TIMEOUT_MS, 10 s). A hand-in the route had accepted could then
-- fail this CHECK and answer 500. The route stays the enforcement point (it checks the deadline
-- against when the request arrived); the CHECK keeps a generous storage-level bound of two minutes
-- past expires_at, covering the grace, the judge and clock skew between the API and the database.
--
-- Additive only (docs/database/migration-policy.md): a nullable column, a column with a constant
-- default (no table rewrite), and a CHECK replaced by a strictly looser one. Code running before
-- this migration keeps working against the new shape: it never writes explanation, and its
-- answer inserts take graded_by's default.
--
-- Depends on 000102 (the exam tables).

SET ROLE studafy_admin;

-- Validating the new CHECKs scans these tables, whose forced RLS applies the tenant_isolation
-- predicate even to the owner (see 000114, 000198, 000210). Every existing row satisfies them by
-- construction (explanation is NULL, graded_by takes its default, and the session bound is looser
-- than the one it replaces), so the nil tenant's empty scan is exact.
SELECT pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);

SET LOCAL lock_timeout = '5s';

ALTER TABLE app.exam_items
  ADD COLUMN explanation text,
  ADD CONSTRAINT ck_exam_items_explanation CHECK (
    explanation IS NULL OR (explanation = btrim(explanation) AND explanation <> '')
  );

COMMENT ON COLUMN app.exam_items.explanation IS
  'Why the right answer is right, in the material''s language; shown only after submit. NULL for items generated before 000279.';

ALTER TABLE app.exam_item_answers
  ADD COLUMN graded_by text NOT NULL DEFAULT 'exact',
  ADD CONSTRAINT ck_exam_item_answers_graded_by CHECK (graded_by IN ('exact', 'ai'));

COMMENT ON COLUMN app.exam_item_answers.graded_by IS
  'exact: option match, normalized short-answer equality, or unanswered. ai: a short answer judged for meaning at submit (000279).';

ALTER TABLE app.exam_sessions DROP CONSTRAINT ck_exam_sessions_submission_before_expiry;
ALTER TABLE app.exam_sessions
  ADD CONSTRAINT ck_exam_sessions_submission_before_expiry CHECK (
    submitted_at IS NULL OR expires_at IS NULL
    OR submitted_at <= expires_at + interval '2 minutes'
  );

RESET ROLE;
