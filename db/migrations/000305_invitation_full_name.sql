-- Staff invitations carry the person's name (Staff accounts).
--
--   app.invitations.full_name   the invited person's name as the school admin typed it, so the
--                               Staff accounts list shows who each invitation is for, not just an
--                               email. Once the invitation is accepted it becomes the new account's
--                               display name, unless the person gives their own. NULL on invitations
--                               sent before it and on bulk invitations, which have only an email.
--
-- Expand only: a nullable column with a shape check. Table grants and row policies already cover it.

SELECT set_config('app.school_id', '00000000-0000-0000-0000-000000000000', true);
SET ROLE studafy_admin;

ALTER TABLE app.invitations ADD COLUMN full_name text;
ALTER TABLE app.invitations ADD CONSTRAINT ck_invitations_full_name CHECK (
  full_name IS NULL OR (full_name = btrim(full_name) AND full_name <> '' AND char_length(full_name) <= 200)
);

COMMENT ON COLUMN app.invitations.full_name IS
  'The invited person''s name as the school typed it; the account''s display name on acceptance unless they give their own. NULL when only an email was given.';

RESET ROLE;
