-- Cheques, and who took each payment at the counter.
--
-- Cheques are the main way families in Jordan and the Gulf pay school fees, and a cash-up has to
-- say which cashier took which money. Expand only: new nullable columns and wider CHECKs.
--
--   app.payment_cache.payment_mode        gains 'cheque' (ERPNext's "Cheque" Mode of Payment).
--   app.payment_cache.recorded_by         the staff user who recorded the payment in Studafy. NULL
--                                         for a payment recorded before this column existed, or one
--                                         projected from ERPNext with no Studafy request behind it.
--   app.payment_cache.reference_no        the cheque number or bank/terminal reference, as sent to
--   app.payment_cache.reference_date      ERPNext (reference_no, reference_date). A cheque's date may
--                                         be later than the day it was received (post-dated).
--   app.payment_cache.drawee_bank         the bank a cheque is drawn on. ERPNext's Payment Entry has
--                                         no field for it, so Studafy keeps it.
--   app.refund_requests.payout_mode       gains 'cheque': a refund handed back as a school cheque.
--   app.refund_requests.reason_code       gains 'bounced_cheque': the reason a cheque payment is
--                                         reversed when the bank returns it unpaid.
--
-- RLS and grants are table-level and unchanged.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

ALTER TABLE app.payment_cache
  ADD COLUMN IF NOT EXISTS recorded_by uuid,
  ADD COLUMN IF NOT EXISTS reference_no text,
  ADD COLUMN IF NOT EXISTS reference_date date,
  ADD COLUMN IF NOT EXISTS drawee_bank text;

ALTER TABLE app.payment_cache
  DROP CONSTRAINT IF EXISTS ck_payment_cache_payment_mode,
  ADD CONSTRAINT ck_payment_cache_payment_mode CHECK (
    payment_mode IS NULL OR payment_mode IN ('cash', 'bank_transfer', 'card_external', 'cheque')
  ),
  ADD CONSTRAINT ck_payment_cache_reference_no CHECK (
    reference_no IS NULL
    OR (reference_no = btrim(reference_no) AND reference_no <> '' AND char_length(reference_no) <= 140)
  ),
  ADD CONSTRAINT ck_payment_cache_drawee_bank CHECK (
    drawee_bank IS NULL
    OR (drawee_bank = btrim(drawee_bank) AND drawee_bank <> '' AND char_length(drawee_bank) <= 140)
  ),
  -- Deleting a user's account clears the cashier on their payments, never the payments.
  ADD CONSTRAINT fk_payment_cache_recorded_by
    FOREIGN KEY (recorded_by, school_id) REFERENCES app.users (id, school_id)
    ON UPDATE RESTRICT ON DELETE SET NULL (recorded_by);

-- The cash-up groups a day's payments by cashier.
CREATE INDEX IF NOT EXISTS idx_payment_cache_school_date_recorded_by
  ON app.payment_cache (school_id, payment_date, recorded_by);

COMMENT ON COLUMN app.payment_cache.recorded_by IS
  'The staff user who recorded the payment in Studafy (the cashier). NULL for a payment recorded before 000287 or directly in ERPNext.';
COMMENT ON COLUMN app.payment_cache.reference_no IS
  'Cheque number or bank/terminal reference, as sent to ERPNext''s reference_no.';
COMMENT ON COLUMN app.payment_cache.reference_date IS
  'Cheque date or bank reference date, as sent to ERPNext''s reference_date. May be after payment_date (a post-dated cheque).';
COMMENT ON COLUMN app.payment_cache.drawee_bank IS
  'The bank a cheque is drawn on. Kept by Studafy: ERPNext''s Payment Entry has no field for it.';

ALTER TABLE app.refund_requests
  DROP CONSTRAINT IF EXISTS ck_refund_requests_payout_mode,
  ADD CONSTRAINT ck_refund_requests_payout_mode CHECK (
    payout_mode IN ('cash', 'bank_transfer', 'card_external', 'cheque', 'credit')
  ),
  DROP CONSTRAINT IF EXISTS ck_refund_requests_reason_code,
  ADD CONSTRAINT ck_refund_requests_reason_code CHECK (
    reason_code IN (
      'overpayment', 'withdrawal', 'discount_adjustment', 'error_correction', 'write_off',
      'bounced_cheque'
    )
  );

RESET ROLE;
