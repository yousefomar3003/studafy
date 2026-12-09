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

/** Why the school cannot take an email: one of the two 409 codes above. */
export type EmailUnavailableReason =
  typeof ERROR_CODES.USER_EMAIL_DUPLICATE | typeof ERROR_CODES.INVITATION_ALREADY_PENDING;

/**
 * The normalized emails in `normalizedEmails` that the current tenant (`app.school_id`) already
 * has, each with its reason: USER_EMAIL_DUPLICATE when an account in this school has it (this wins
 * when both apply), INVITATION_ALREADY_PENDING when an invitation to it is still open (in any role,
 * expired or not -- an expired one still holds its unique slot until it is resent or revoked).
 * Emails that are free are absent from the map.
 *
 * Accounts are per school (`app.users` is unique on `(school_id, normalized_email)`, and RLS hides
 * every other school), so the same person in another school does not count, and nothing here can
 * reveal that they exist there.
 */
export async function findUnavailableEmails(
  tx: TransactionSql,
  normalizedEmails: readonly string[],
): Promise<Map<string, EmailUnavailableReason>> {
  const unavailable = new Map<string, EmailUnavailableReason>();
  if (normalizedEmails.length === 0) return unavailable;

  const rows = await tx<{ normalized_email: string; member: boolean }[]>`
    SELECT normalized_email, true AS member FROM app.users
    WHERE school_id = current_setting('app.school_id')::uuid
      AND normalized_email = ANY(${normalizedEmails as string[]}::text[])
    UNION ALL
    SELECT normalized_email, false AS member FROM app.invitations
    WHERE school_id = current_setting('app.school_id')::uuid
      AND normalized_email = ANY(${normalizedEmails as string[]}::text[])
      AND revoked_at IS NULL
      AND consumed_at IS NULL
  `;
  for (const row of rows) {
    if (row.member) {
      unavailable.set(row.normalized_email, ERROR_CODES.USER_EMAIL_DUPLICATE);
    } else if (!unavailable.has(row.normalized_email)) {
      unavailable.set(row.normalized_email, ERROR_CODES.INVITATION_ALREADY_PENDING);
    }
  }
  return unavailable;
}

/**
 * Refuses an email that is already taken in the current tenant, before anything is written or
 * emailed: 409 USER_EMAIL_DUPLICATE when an account in this school already has it, 409
 * INVITATION_ALREADY_PENDING when an invitation to it is still open (see `findUnavailableEmails`).
 */
export async function assertEmailAvailable(
  tx: TransactionSql,
  normalizedEmail: string,
): Promise<void> {
  const reason = (await findUnavailableEmails(tx, [normalizedEmail])).get(normalizedEmail);
  if (reason === ERROR_CODES.USER_EMAIL_DUPLICATE) throw emailTakenError();
  if (reason === ERROR_CODES.INVITATION_ALREADY_PENDING) throw invitationPendingError();
}
