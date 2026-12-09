import { ERROR_CODES } from "@studafy/constants";

import { CodedHttpException } from "../../../coded-http-exception";

import type { TransactionSql } from "postgres";

/** `app.users (school_id, normalized_email)`: one account per email in a school. */
export const USERS_EMAIL_UNIQUE = "uq_users_school_normalized_email";
/** `app.invitations (school_id, normalized_email, role)` while neither revoked nor consumed. */
export const INVITATIONS_ACTIVE_UNIQUE = "uq_invitations_active";

export function emailTakenError(): CodedHttpException {
  return new CodedHttpException(
    409,
    ERROR_CODES.USER_EMAIL_DUPLICATE,
    "A user with this email already exists in this school.",
  );
}

export function invitationPendingError(): CodedHttpException {
  return new CodedHttpException(
    409,
    ERROR_CODES.INVITATION_ALREADY_PENDING,
    "This email already has an invitation that has not been accepted yet. Resend or revoke it instead.",
  );
}

/** A Postgres unique_violation (23505) on the named constraint or index. */
export function isUniqueViolationOn(error: unknown, constraint: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  const pg = error as { code?: unknown; constraint_name?: unknown };
  return pg.code === "23505" && pg.constraint_name === constraint;
}

/**
 * Refuses an email that is already taken in the current tenant (`app.school_id`), before anything is
 * written or emailed: 409 USER_EMAIL_DUPLICATE when an account in this school already has it, 409
 * INVITATION_ALREADY_PENDING when an invitation to it is still open (in any role, expired or not —
 * an expired one still holds its unique slot until it is resent or revoked).
 *
 * Accounts are per school (`app.users` is unique on `(school_id, normalized_email)`, and RLS hides
 * every other school), so the same person in another school does not count, and nothing here can
 * reveal that they exist there.
 */
export async function assertEmailAvailable(
  tx: TransactionSql,
  normalizedEmail: string,
): Promise<void> {
  const [taken] = await tx<{ member: boolean; invited: boolean }[]>`
    SELECT
      EXISTS (
        SELECT 1 FROM app.users
        WHERE school_id = current_setting('app.school_id')::uuid
          AND normalized_email = ${normalizedEmail}
      ) AS member,
      EXISTS (
        SELECT 1 FROM app.invitations
        WHERE school_id = current_setting('app.school_id')::uuid
          AND normalized_email = ${normalizedEmail}
          AND revoked_at IS NULL
          AND consumed_at IS NULL
      ) AS invited
  `;
  if (taken?.member) throw emailTakenError();
  if (taken?.invited) throw invitationPendingError();
}
