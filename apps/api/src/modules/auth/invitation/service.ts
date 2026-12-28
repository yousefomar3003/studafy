import { createHash, randomBytes } from "node:crypto";

import { DOMAIN_EVENTS } from "@studafy/constants";
import { HTTPException } from "hono/http-exception";

import { emit } from "../../../lib/events/emitter";
import { decodeKeysetCursor, encodeKeysetCursor } from "../../../lib/keyset-cursor";
import { likeContains } from "../../../lib/sql/like";
import { emitAuditLog } from "../../../middleware/auditEmitter";

import {
  INVITATIONS_ACTIVE_UNIQUE,
  invitationPendingError,
  isUniqueViolationOn,
} from "./email-availability";

import type { InvitationStatus } from "./schemas";
import type { Logger } from "../../../logger";
import type { Role } from "@studafy/constants";
import type { TransactionSql } from "postgres";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const DEFAULT_INVITATION_EXPIRY_DAYS = 7;

/**
 * How long the armed school's invitations last: its `invitation_expiry_days` setting (School
 * settings, "Invitations"), or the default when the school has no settings row or no school is
 * armed.
 */
export async function schoolInvitationExpiryDays(tx: TransactionSql): Promise<number> {
  const [row] = await tx<{ invitation_expiry_days: number }[]>`
    SELECT invitation_expiry_days FROM app.school_settings
    WHERE school_id = nullif(current_setting('app.school_id', true), '')::uuid
  `;
  return row?.invitation_expiry_days ?? DEFAULT_INVITATION_EXPIRY_DAYS;
}

export interface CreateInvitationParams {
  email: string;
  role: Role;
  /** The person's name as the admin typed it; their display name once they accept. */
  fullName?: string | null;
  /** Caller-supplied expiry in days. Falls back to the school's setting, then the default. */
  expiryDays?: number;
  /** ID of the user issuing the invitation. */
  invitedByUserId?: string;
}

export interface CreateInvitationResult {
  /** The raw, one-time-use invitation token. Returned to the caller exactly once. */
  token: string;
  invitationId: string;
  email: string;
  role: Role;
  expiresAt: Date;
}

export interface RevokeInvitationResult {
  invitationId: string;
  email: string;
  role: Role;
  revokedAt: Date;
}

export interface RegenerateInvitationResult {
  /** The new invitation's ID. */
  invitationId: string;
  /** The raw, one-time-use token for the new invitation. */
  token: string;
  email: string;
  role: Role;
  expiresAt: Date;
  /** The old invitation's ID that was revoked. */
  revokedInvitationId: string;
  revokedAt: Date;
}

export interface ListInvitationsParams {
  limit: number;
  cursor?: string;
  status?: InvitationStatus;
  role?: Role;
  search?: string;
}

export interface InvitationWithStatusRow {
  id: string;
  email: string;
  fullName: string | null;
  role: Role;
  status: InvitationStatus;
  expiresAt: Date;
  revokedAt: Date | null;
  consumedAt: Date | null;
  invitedByUserId: string | null;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Token helpers
// ---------------------------------------------------------------------------

/**
 * Generate a cryptographically random 256-bit (32-byte) invitation token, hex-encoded.
 *
 * The raw token is the sole bearer credential: anyone who presents it can accept the invitation.
 * It is never stored — only its SHA-256 digest is persisted (see `hashToken`).
 */
export function generateToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Compute the SHA-256 digest of a raw invitation token. The resulting 32-byte buffer is what
 * gets stored in `app.invitations.token_hash`.
 */
export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

// ---------------------------------------------------------------------------
// Service factory
// ---------------------------------------------------------------------------

export interface InvitationServiceOptions {
  /**
   * Expiry in days when the caller does not pass one. Omitted: the school's
   * `invitation_expiry_days` setting (schoolInvitationExpiryDays).
   */
  defaultExpiryDays?: number;
  /** Clock override for deterministic testing. Returns epoch ms. */
  now?: () => number;
}

/**
 * Build an invitation service scoped to a single database transaction.
 *
 * The service is transaction-scoped because the DB insert, audit log write, and outbox event
 * emission must all participate in the same atomic unit. The caller owns the transaction lifecycle
 * via `withTenantTx` (or equivalent) and passes the transaction handle in.
 */
export function createInvitationService(options: InvitationServiceOptions = {}) {
  const defaultExpiryDays = async (tx: TransactionSql) =>
    options.defaultExpiryDays ?? (await schoolInvitationExpiryDays(tx));

  return {
    /**
     * Create an invitation within an existing transaction.
     *
     * 1. Generates a 256-bit random token.
     * 2. Computes its SHA-256 hash.
     * 3. Inserts the hash + metadata into `app.invitations`.
     * 4. Writes an audit log entry.
     * 5. Emits `invitation.sent` into the outbox for email dispatch.
     *
     * @returns The raw token (returned once) + invitation metadata.
     * @throws CodedHttpException(409 INVITATION_ALREADY_PENDING) if an open invitation already
     *   exists for this email+role. Nothing is emailed: the outbox event is never written.
     */
    async create(
      tx: TransactionSql,
      params: CreateInvitationParams,
      logger: Logger,
    ): Promise<CreateInvitationResult> {
      const expiryDays = params.expiryDays ?? (await defaultExpiryDays(tx));
      if (expiryDays < 1 || expiryDays > 365) {
        throw new HTTPException(400, { message: "Expiry must be between 1 and 365 days" });
      }

      const token = generateToken();
      const tokenHash = hashToken(token);
      const normalizedEmail = params.email.toLowerCase().trim();
      const now = options.now?.() ?? Date.now();
      const expiresAt = new Date(now + expiryDays * 24 * 60 * 60 * 1000);

      // Callers that must refuse an existing member check `assertEmailAvailable` first; this
      // insert only relies on the partial unique index uq_invitations_active to reject a second
      // open invitation for the same (school, email, role) — e.g. two concurrent requests.
      const result = await tx`
        INSERT INTO app.invitations (
          school_id,
          email,
          normalized_email,
          full_name,
          role,
          token_hash,
          invited_by_user_id,
          expires_at
        ) VALUES (
          current_setting('app.school_id')::uuid,
          ${params.email},
          ${normalizedEmail},
          ${params.fullName ?? null},
          ${params.role}::app.user_role,
          ${tokenHash}::bytea,
          ${params.invitedByUserId ?? null}::uuid,
          ${expiresAt.toISOString()}::timestamptz
        )
        RETURNING id, email, role, expires_at
      `.catch((error: unknown) => {
        if (isUniqueViolationOn(error, INVITATIONS_ACTIVE_UNIQUE)) throw invitationPendingError();
        throw error;
      });

      if (result.length === 0) {
        throw new HTTPException(500, { message: "Failed to create invitation" });
      }

      const row = result[0]!;

      // Audit log — records the issuance. The raw token is deliberately excluded from the
      // audit payload; only the invitation id, email, and role are recorded.
      await emitAuditLog(tx, {
        action: "insert",
        targetTable: "invitations",
        targetId: row.id,
        newValues: {
          email: params.email,
          full_name: params.fullName ?? null,
          role: params.role,
          expires_at: expiresAt.toISOString(),
        },
      });

      // Outbox event — the workers relay consumer will pick this up and dispatch the email.
      await emit(tx, DOMAIN_EVENTS.INVITATION_SENT, {
        invitationId: row.id,
        email: params.email,
        role: params.role,
        expiresAt: expiresAt.toISOString(),
        invitedByUserId: params.invitedByUserId ?? null,
        token,
      });

      logger.info(
        { invitation_id: row.id, email: params.email, role: params.role },
        "invitation created",
      );

      return {
        token,
        invitationId: row.id,
        email: params.email,
        role: params.role,
        expiresAt,
      };
    },

    /**
     * Revoke an active invitation by setting revoked_at. The invitation must exist, belong to
     * the current tenant, and not already be revoked or consumed.
     *
     * Revocation is immediate: any subsequent use of the raw token will fail because the token
     * acceptor checks for revoked_at IS NULL.
     *
     * @throws HTTPException(404) if the invitation does not exist, is already revoked, or is consumed.
     */
    async revoke(
      tx: TransactionSql,
      invitationId: string,
      logger: Logger,
    ): Promise<RevokeInvitationResult> {
      const rows = await tx`
        UPDATE app.invitations
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE id = ${invitationId}::uuid
          AND school_id = current_setting('app.school_id')::uuid
          AND revoked_at IS NULL
          AND consumed_at IS NULL
        RETURNING id, email, role, revoked_at
      `;

      if (rows.length === 0) {
        throw new HTTPException(404, { message: "Invitation not found" });
      }

      const row = rows[0]!;

      await emitAuditLog(tx, {
        action: "update",
        targetTable: "invitations",
        targetId: row.id,
        oldValues: { revoked_at: null },
        newValues: { revoked_at: row.revoked_at },
      });

      await emit(tx, DOMAIN_EVENTS.INVITATION_REVOKED, {
        invitationId: row.id,
        email: row.email,
        role: row.role,
      });

      logger.info({ invitation_id: row.id, email: row.email }, "invitation revoked");

      return {
        invitationId: row.id,
        email: row.email,
        role: row.role,
        revokedAt: new Date(row.revoked_at),
      };
    },

    /**
     * Regenerate an invitation: atomically revoke the current one and issue a fresh token.
     *
     * This is a single transaction consisting of:
     * 1. SET revoked_at on the old invitation (invalidating the old token).
     * 2. INSERT a new invitation with the same email/role/invitedBy but a new token hash.
     *
     * The partial unique index uq_invitations_active allows the insert once the old row is revoked,
     * and the transaction ensures both writes succeed or neither does.
     *
     * @throws HTTPException(404) if the invitation does not exist, is already revoked, or is consumed.
     */
    async regenerate(
      tx: TransactionSql,
      invitationId: string,
      logger: Logger,
    ): Promise<RegenerateInvitationResult> {
      // Step 1: Revoke the old invitation.
      const revoked = await tx`
        UPDATE app.invitations
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE id = ${invitationId}::uuid
          AND school_id = current_setting('app.school_id')::uuid
          AND revoked_at IS NULL
          AND consumed_at IS NULL
        RETURNING id, email, normalized_email, full_name, role, invited_by_user_id, revoked_at
      `;

      if (revoked.length === 0) {
        throw new HTTPException(404, { message: "Invitation not found" });
      }

      const old = revoked[0]!;

      // Step 2: Issue a new token and insert a fresh invitation.
      const token = generateToken();
      const tokenHash = hashToken(token);
      const now = options.now?.() ?? Date.now();
      const expiresAt = new Date(now + (await defaultExpiryDays(tx)) * 24 * 60 * 60 * 1000);

      const created = await tx`
        INSERT INTO app.invitations (
          school_id,
          email,
          normalized_email,
          full_name,
          role,
          token_hash,
          invited_by_user_id,
          expires_at
        ) VALUES (
          current_setting('app.school_id')::uuid,
          ${old.email},
          ${old.normalized_email},
          ${old.full_name},
          ${old.role}::app.user_role,
          ${tokenHash}::bytea,
          ${old.invited_by_user_id}::uuid,
          ${expiresAt.toISOString()}::timestamptz
        )
        RETURNING id, email, role, expires_at
      `;

      const newRow = created[0]!;

      // Audit: record the revocation of the old invitation.
      await emitAuditLog(tx, {
        action: "update",
        targetTable: "invitations",
        targetId: old.id,
        oldValues: { revoked_at: null },
        newValues: { revoked_at: old.revoked_at },
      });

      // Audit: record the issuance of the new invitation.
      await emitAuditLog(tx, {
        action: "insert",
        targetTable: "invitations",
        targetId: newRow.id,
        newValues: {
          email: old.email,
          role: old.role,
          expires_at: expiresAt.toISOString(),
        },
      });

      // Domain events.
      await emit(tx, DOMAIN_EVENTS.INVITATION_REVOKED, {
        invitationId: old.id,
        email: old.email,
        role: old.role,
      });

      await emit(tx, DOMAIN_EVENTS.INVITATION_SENT, {
        invitationId: newRow.id,
        email: old.email,
        role: old.role,
        expiresAt: expiresAt.toISOString(),
        invitedByUserId: old.invited_by_user_id,
        token,
      });

      logger.info(
        { old_invitation_id: old.id, new_invitation_id: newRow.id, email: old.email },
        "invitation regenerated",
      );

      return {
        invitationId: newRow.id,
        token,
        email: old.email,
        role: old.role,
        expiresAt,
        revokedInvitationId: old.id,
        revokedAt: new Date(old.revoked_at),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

/**
 * List invitations for the school, keyset-paginated by (created_at, id) DESC — same shape as
 * `listUsers` in the users module.
 *
 * `status` is not a stored column (see the `app.invitations` migration comment: expiry-at-use is
 * evaluated in the application transaction, never by a mutable-time check constraint). It is derived
 * per row from revoked_at/consumed_at/expires_at with a CASE expression, wrapped in a subquery so the
 * `status` filter can compare against the derived value rather than repeating the CASE in a WHERE
 * clause.
 *
 * `full_name` is the account's current display name once the invitation is accepted, so a later
 * rename shows here too; until then (or when the account has no name) it is the name as invited.
 * The account is found by email, unique within a school and matched on activation.
 */
export async function listInvitations(
  tx: TransactionSql,
  schoolId: string,
  params: ListInvitationsParams,
): Promise<{ rows: InvitationWithStatusRow[]; next_cursor: string | null }> {
  const statusFilter = params.status ? tx` AND status = ${params.status}` : tx``;

  const roleFilter = params.role ? tx` AND role = ${params.role}::app.user_role` : tx``;

  const searchFilter = params.search
    ? tx` AND (email ILIKE ${likeContains(params.search)} OR full_name ILIKE ${likeContains(params.search)})`
    : tx``;

  const cursorFilter = params.cursor
    ? (() => {
        const { created_at, id } = decodeKeysetCursor(params.cursor!);
        return tx` AND (created_at, id) < (COALESCE((SELECT k.created_at FROM app.invitations k WHERE k.id = ${id}::uuid), ${created_at}::timestamptz), ${id}::uuid)`;
      })()
    : tx``;

  const limit = params.limit + 1; // fetch one extra to detect next page

  const rows = await tx<
    {
      id: string;
      email: string;
      full_name: string | null;
      role: Role;
      status: InvitationStatus;
      expires_at: Date;
      revoked_at: Date | null;
      consumed_at: Date | null;
      invited_by_user_id: string | null;
      created_at: Date;
    }[]
  >`
    SELECT id, email, full_name, role, status, expires_at, revoked_at, consumed_at, invited_by_user_id,
           created_at
    FROM (
      SELECT i.id, i.email, COALESCE(u.display_name, i.full_name) AS full_name, i.role, i.expires_at,
             i.revoked_at, i.consumed_at, i.invited_by_user_id, i.created_at,
             CASE
               WHEN i.revoked_at IS NOT NULL THEN 'revoked'
               WHEN i.consumed_at IS NOT NULL THEN 'consumed'
               WHEN i.expires_at <= CURRENT_TIMESTAMP THEN 'expired'
               ELSE 'pending'
             END AS status
      FROM app.invitations i
      LEFT JOIN app.users u
        ON u.school_id = i.school_id
       AND u.normalized_email = i.normalized_email
       AND i.consumed_at IS NOT NULL
      WHERE i.school_id = ${schoolId}
    ) invitations_with_status
    WHERE TRUE
      ${statusFilter}
      ${roleFilter}
      ${searchFilter}
      ${cursorFilter}
    ORDER BY created_at DESC, id DESC
    LIMIT ${limit}
  `;

  const hasMore = rows.length > params.limit;
  const sliced = hasMore ? rows.slice(0, params.limit) : rows;
  const next_cursor =
    hasMore && sliced.length > 0
      ? encodeKeysetCursor(sliced[sliced.length - 1]!.created_at, sliced[sliced.length - 1]!.id)
      : null;

  return {
    rows: sliced.map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      status: row.status,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      consumedAt: row.consumed_at,
      invitedByUserId: row.invited_by_user_id,
      createdAt: row.created_at,
    })),
    next_cursor,
  };
}
