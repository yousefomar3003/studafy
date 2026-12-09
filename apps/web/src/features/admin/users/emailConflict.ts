import { ApiError } from "@studafy/api-client";
import { ERROR_CODES } from "@studafy/constants";

/**
 * The email field's message (a catalog key) for a 409 the API refused an email with because the
 * school already has it: an account (USER_EMAIL_DUPLICATE) or an open invitation
 * (INVITATION_ALREADY_PENDING). Undefined for any other error. Shared by every form that creates an
 * account with an email (`CreateUserModal`, the members `AddMemberModal`).
 */
export function emailConflictKey(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code === ERROR_CODES.USER_EMAIL_DUPLICATE) return "adminPeople.users.create.emailTaken";
  if (error.code === ERROR_CODES.INVITATION_ALREADY_PENDING) {
    return "adminPeople.users.create.emailInvited";
  }
  return undefined;
}
