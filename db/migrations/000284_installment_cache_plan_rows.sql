-- Instalments of a payment plan carried by the student's invoice.
--
-- A payment plan used to be posted to ERPNext as one Fee Schedule per student. ERPNext's Fee
-- Schedule bills a program or a student group, never one student, so that could not work on a real
-- school's site. A plan is now the student's own Sales Invoice with one payment schedule row per due
-- date, and app.installment_cache holds those rows: `erpnext_fee_schedule_id` is
-- '<Sales Invoice name>#<schedule row idx>' (@studafy/billing, invoice-instalments.ts).
--
-- The API re-projects an invoice whenever ERPNext tells it about one (the invoice webhook, the
-- re-read after a payment or a credit note, the daily reconciliation), and a cancelled invoice, or
-- a schedule that lost rows, must lose its instalments. That runs as studafy_app, which could insert
-- and update the cache but not delete from it. Tenant isolation still confines the delete to the
-- caller's school.
--
-- Expand only: a privilege and a column comment.

SET ROLE studafy_admin;

GRANT DELETE ON TABLE app.installment_cache TO studafy_app;

COMMENT ON COLUMN app.installment_cache.erpnext_fee_schedule_id IS
  'The instalment''s identity: ''<Sales Invoice name>#<payment schedule row idx>'' for a plan carried by the invoice (000284); a Fee Schedule name for rows from the retired Fee Schedule design.';

RESET ROLE;
