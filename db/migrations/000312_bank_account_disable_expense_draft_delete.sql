-- Finance tables get edit and delete where the books allow it (apps/api/src/modules/finance).
--
-- 1. A bank account can be disabled (archived) and enabled again. It is never deleted: its imported
--    statement lines and imports reference it (000294, ON DELETE RESTRICT) and ERPNext keeps its
--    Bank Account and Bank Transactions. A disabled account keeps its history and stays
--    reconcilable, but takes no new statement imports and no bank mode of payment; its ERPNext Bank
--    Account is disabled with it.
-- 2. A draft expense can be deleted. Its ERPNext draft (a Purchase Invoice or Journal Entry never
--    submitted, so nothing was posted) is deleted with it. studafy_app could insert and update the
--    expense cache but not delete from it; tenant isolation still confines the delete to the
--    caller's school, and the API refuses anything but a draft.
--
-- Expand only: a column with a default, a privilege and comments.

SET ROLE studafy_admin;

ALTER TABLE app.bank_accounts ADD COLUMN disabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN app.bank_accounts.disabled IS
  'Archived (000312): kept with its statements and reconciliation, but offered for no new statement import or mode of payment. Mirrors the ERPNext Bank Account''s disabled flag.';

GRANT DELETE ON TABLE app.expense_cache TO studafy_app;

RESET ROLE;
