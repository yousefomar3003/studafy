-- Year-end carry-over: which invoices are "previous years' balance".
--
-- ERPNext invoices are not bound to an academic year and nothing moves in the ledger when a year
-- ends: an unpaid invoice simply stays owed. What changes is how Studafy presents it: next to this
-- year's charges, the family statement, the family and student finance pages and the overdue list
-- show what is carried over from earlier years separately.
--
--   * app.invoice_cache.academic_year_id  -- the academic year an invoice bills for: its fee
--                                             structure's year, stamped by the billing worker when it
--                                             generates the invoice, and backfilled here for invoices
--                                             generated from a batch. NULL for invoices with no fee
--                                             structure (opening balances, invoices raised in ERPNext).
--   * app.invoice_is_previous_year()      -- the rule, in one place: an opening balance
--                                             (erpnext_payload.is_opening = 'Yes') is always carried
--                                             over; otherwise an invoice belongs to an earlier year
--                                             when its year (or, without one, its issue date) starts
--                                             before the school's active academic year. No active year:
--                                             nothing but opening balances is carried over.
--
-- Expand only: one nullable column (no rewrite), its FK and index, a backfill, and a function.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

ALTER TABLE app.invoice_cache ADD COLUMN IF NOT EXISTS academic_year_id uuid;

ALTER TABLE app.invoice_cache
  ADD CONSTRAINT fk_invoice_cache_academic_year FOREIGN KEY (academic_year_id, school_id)
    REFERENCES app.academic_years (id, school_id) ON UPDATE RESTRICT ON DELETE RESTRICT
    NOT VALID;
ALTER TABLE app.invoice_cache VALIDATE CONSTRAINT fk_invoice_cache_academic_year;

CREATE INDEX IF NOT EXISTS idx_invoice_cache_academic_year_fk
  ON app.invoice_cache (academic_year_id, school_id) WHERE academic_year_id IS NOT NULL;

COMMENT ON COLUMN app.invoice_cache.academic_year_id IS
  'The academic year the invoice bills for (its fee structure''s year), stamped by the billing worker (000290). NULL when the invoice has no fee structure: an opening balance, or one raised in ERPNext.';

-- Batch-generated invoices: their batch names the fee structure, which names the year. Runs as the
-- owner with RLS forced, so each school's rows are updated under its own scope.
DO $backfill$
DECLARE
  target_school_id uuid;
BEGIN
  FOR target_school_id IN SELECT id FROM app.schools LOOP
    PERFORM pg_catalog.set_config('app.school_id', target_school_id::text, true);
    UPDATE app.invoice_cache AS ic
    SET academic_year_id = fsc.academic_year_id
    FROM app.invoice_batch_items AS item
    JOIN app.invoice_batches AS batch
      ON batch.id = item.batch_id AND batch.school_id = item.school_id
    JOIN app.fee_structure_cache AS fsc
      ON fsc.school_id = batch.school_id AND fsc.erpnext_docname = batch.fee_structure_erpnext_name
    WHERE ic.school_id = target_school_id
      AND item.school_id = ic.school_id
      AND item.erpnext_docname = ic.erpnext_docname
      AND ic.academic_year_id IS NULL
      AND fsc.academic_year_id IS NOT NULL;
  END LOOP;
  PERFORM pg_catalog.set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
END
$backfill$;

CREATE FUNCTION app.invoice_is_previous_year(
  p_school_id uuid,
  p_academic_year_id uuid,
  p_issued_date date,
  p_payload jsonb
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $function$
  SELECT coalesce(p_payload ->> 'is_opening', 'No') = 'Yes'
      OR coalesce((
           SELECT coalesce(
                    (SELECT y.starts_on FROM app.academic_years AS y
                     WHERE y.id = p_academic_year_id AND y.school_id = p_school_id),
                    p_issued_date
                  ) < current_year.starts_on
           FROM app.academic_years AS current_year
           WHERE current_year.school_id = p_school_id AND current_year.status = 'active'
         ), false)
$function$;

ALTER FUNCTION app.invoice_is_previous_year(uuid, uuid, date, jsonb) OWNER TO studafy_admin;
REVOKE ALL ON FUNCTION app.invoice_is_previous_year(uuid, uuid, date, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.invoice_is_previous_year(uuid, uuid, date, jsonb)
  TO studafy_app, studafy_system;

COMMENT ON FUNCTION app.invoice_is_previous_year(uuid, uuid, date, jsonb) IS
  'True when an invoice is carried over from before the school''s active academic year (000290): an opening balance, or an invoice whose year (else issue date) starts before the active year. Presentation only; the ledger is untouched.';

RESET ROLE;
